import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { buildStore, findingsProviderOf, LocalEngine, MimirError, SQLITE_FILE } from '@mimir/core';
import { assertHostVersion, createEngineHandler } from '@mimir/wire/server';

import { createGrantAccess, grantReadsIn, padProjectIn } from './access-grant';
import { createAgentConsole } from './agent-console';
import { RUNNER_TIMING } from './agent-runner';
import type { RunQuery } from './agent-runner';
import { hostAgentRunner } from './agent-runtime';
import { agentStartupWarnings } from './agent-settings';
import { createBriefScheduler } from './brief-schedule';
import type { BriefScheduler } from './brief-schedule';
import { createBriefsAnnouncer } from './briefs-announcer';
import type { syncClone } from './clones';
import type { HostConfig } from './config';
import { createEngineViews } from './engine-view';
import { gitCredentialsWarnings } from './git-credentials';
import { readInboxPage } from './inbox-page';
import { resolveKindSettings } from './kind-settings';
import { createMcpHandler } from './mcp';
import { createNotifier } from './notifier';
import { createPairingHandlers } from './pairing';
import { createPushChannel } from './push-channel';
import type { PushFetch } from './push-send';
import { isPushReady, pushStartupWarnings } from './push-settings';
import { createT3Adapter } from './t3';
import type { T3Fetch } from './t3-http';
import { t3StartupWarnings } from './t3-settings';

/** A timer the notifier arms; the host unrefs it so an open window never keeps the process alive. */
export type NotifierTimer = ReturnType<typeof setTimeout>;

/** The notifier's clocks and timers: the host's own, or a test's to drive time itself. */
export type NotifierTiming = {
  clearTimeout: (timer: NotifierTimer) => void;
  monotonicNow: () => number;
  setTimeout: (run: () => void, ms: number) => NotifierTimer;
  wallNow: () => number;
};

const REAL_NOTIFIER_TIMING: NotifierTiming = {
  clearTimeout: (timer) => clearTimeout(timer),
  monotonicNow: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  wallNow: Date.now,
};

/**
 * What a caller may replace in `openHost`: a test drives the notifier's time
 * through it, and stands in for the push services.
 */
export type HostDependencies = {
  /** The agent runtime's SDK `query` and clone sync; a test scripts a run with them. */
  agentRuntime?: { query?: RunQuery; syncClone?: typeof syncClone };
  /** False keeps the daily brief's schedule off, for a test that drives runs itself. */
  briefSchedule?: boolean;
  notifierTiming?: NotifierTiming;
  pushFetch?: PushFetch;
  /** The `fetch` the T3 adapter calls T3 with. */
  t3Fetch?: T3Fetch;
};

/** Open the host-owned store and finish migrations before exposing handlers. */
export async function openHost(
  config: HostConfig,
  version: string,
  log: (line: string) => void = (line) => console.error(line),
  {
    agentRuntime = {},
    briefSchedule = true,
    notifierTiming = REAL_NOTIFIER_TIMING,
    pushFetch,
    t3Fetch,
  }: HostDependencies = {},
) {
  assertHostVersion(version);
  if (config.store.backend === 'sqlite') {
    try {
      await mkdir(config.dataDirectory, { recursive: true });
      await access(config.dataDirectory, constants.W_OK);
      const file = join(config.dataDirectory, SQLITE_FILE);
      try {
        await access(file, constants.W_OK);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
          throw error;
        }
      }
    } catch {
      throw new Error('MIMIR_DATA_DIR must name a writable SQLite directory');
    }
  }
  try {
    const built = await buildStore(
      { store: config.store },
      {
        onMigration: (name) => log(`host: applied migration ${name}`),
        sqliteFile: join(config.dataDirectory, SQLITE_FILE),
        upgrade: true,
      },
    );
    // The host owns doctor; core only receives the per-project counts console.review shows.
    const engineOver = (over: typeof built.store) =>
      new LocalEngine(over, { findings: findingsProviderOf(built.doctor.facet) });
    // The notifier's own reads; every consumer that writes takes a view with a caller.
    const store = engineOver(built.store);
    // The Web Push channel: its server functions answer
    // whatever its settings allow, but the notifier sends through it only when
    // it is set up with no problem.
    const push = createPushChannel({
      ...(pushFetch === undefined ? {} : { fetch: pushFetch }),
      kindSettings: built.kindSettings,
      log,
      secrets: built.secrets,
      settings: config.push,
      subscriptions: built.pushSubscriptions,
    });
    // Operator notifications: one Engine per caller, and `createEngineViews`
    // names the view each consumer gets.
    const notifier = createNotifier<NotifierTimer>({
      channels: isPushReady(config.push) ? [push] : [],
      clearTimer: (timer) => notifierTiming.clearTimeout(timer),
      log,
      monotonicNow: notifierTiming.monotonicNow,
      reads: {
        inbox: () => store.inbox({}),
        kindSettings: () => resolveKindSettings(built.kindSettings),
        review: (input) => store.console.review(input),
      },
      setTimer: (run, ms) => {
        const timer = notifierTiming.setTimeout(run, ms);
        timer.unref();
        return timer;
      },
      wallNow: notifierTiming.wallNow,
    });
    const views = createEngineViews(
      (caller) => engineOver(built.store.withCaller(caller)),
      notifier.marks,
    );
    const authorize = createGrantAccess({
      engineFor: ({ kind, name }) =>
        kind === 'device' ? views.device(name) : views.accessGrant(name),
      padProject: padProjectIn(built.store),
      reads: grantReadsIn(built.store),
      verifyDevice: built.tokens.verify,
      verifyGrant: built.accessGrants.verify,
    });
    const mcp = createMcpHandler({ authorize, log, version });
    const pairing = createPairingHandlers({ log, tokens: built.tokens });
    // An optional integration's bad setting warns and degrades; it never refuses startup.
    for (const warning of [
      ...t3StartupWarnings(config.t3),
      ...pushStartupWarnings(config.push),
      ...gitCredentialsWarnings(config.gitCredentials),
      ...agentStartupWarnings(config.agent),
    ]) {
      log(warning);
    }
    // A run whose runner stopped heartbeating, such as one a crashed container
    // held, frees the slot here. A live run on an overlapping container keeps
    // heartbeating, so boot alone never interrupts it.
    const interrupted = await built.runs.recoverStale(RUNNER_TIMING.staleAfterMs);
    if (interrupted.length > 0) {
      log(
        `host: interrupted ${interrupted.length} agent run${interrupted.length === 1 ? '' : 's'} whose runner stopped heartbeating`,
      );
    }
    // The agent runtime: host-internal, started only by host server code.
    const agent = hostAgentRunner({
      config,
      engine: views.agentRuns,
      log,
      runs: built.runs,
      ...agentRuntime,
    });
    // The daily brief's schedule: only where agent runs are set up.
    let scheduler: BriefScheduler | undefined;
    if (briefSchedule && config.agent.enabled) {
      scheduler = createBriefScheduler({
        agent,
        // The pass's one push, through the same channel the notifier uses.
        announce: createBriefsAnnouncer({
          channels: isPushReady(config.push) ? [push] : [],
          log,
          wallNow: notifierTiming.wallNow,
        }),
        due: () => built.store.briefs.due(),
        log,
        runnerId: randomUUID(),
        runs: built.runs,
        schedule: config.agent.briefSchedule,
      });
    }
    const t3 = createT3Adapter({
      engine: views.t3,
      ...(t3Fetch === undefined ? {} : { fetch: t3Fetch }),
      log,
      secrets: built.secrets,
      settings: config.t3,
      version,
    });
    // The first read of the inbox, before any request: it emits nothing and never refuses startup.
    await notifier.boot();
    // Started after boot and not awaited: a pass the host missed at the hour runs now, beside serving.
    void scheduler?.start();
    return {
      // Remote clients' grants, and the Engine each one's token admits a request to.
      accessGrants: built.accessGrants,
      agent,
      // The agent runtime's console surface (MMR-633): the task card, Now, and Groom with agent.
      agentConsole: createAgentConsole({ agent, engine: views.console, log, runs: built.runs }),
      authorizeGrant: (request: Request) => authorize(request, 'grant'),
      close: async () => {
        await scheduler?.stop();
        notifier.close();
        await built.close();
      },
      // The record-health facet: a host concern, not an Engine method.
      doctor: built.doctor.facet,
      engine: views.console,
      // The MCP endpoint of a paired device's `mimir mcp`: the one remote agents use, for the other kind of token.
      handleDeviceMcp: (request: Request) => mcp(request, 'device'),
      // The remote agents' MCP endpoint, served through their access grants alone.
      handleMcp: (request: Request) => mcp(request, 'grant'),
      handlePairingPoll: pairing.poll,
      handlePairingRequest: pairing.request,
      handleT3Callback: t3.callback,
      handleTrpc: createEngineHandler(views.device, { verifyToken: built.tokens.verify, version }),
      // The inbox page's rows, read as the operator sees the inbox.
      inboxPage: () => readInboxPage(views.console, built.kindSettings),
      kindSettings: built.kindSettings,
      // The host's log line sink, for console functions that log beside the adapters.
      log,
      // The Web Push channel's console operations: a host concern beside the Engine.
      push,
      // Host-only run records; never reached through the Engine or the wire.
      runs: built.runs,
      // The T3 adapter: a host concern beside the Engine.
      t3,
      tokens: built.tokens,
    };
  } catch (error) {
    if (error instanceof MimirError && error.hint?.includes('newer schema')) {
      throw new Error(`${error.message}; update the image; a newer schema is never downgraded`, {
        cause: error,
      });
    }
    throw error;
  }
}
