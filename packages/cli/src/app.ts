/**
 * The composition root of the Loom CLI, and the only module that imports
 * `@mimir/core` or `@mimir/wire` (lint-enforced). It builds the Engine over the
 * host `[host]` names, the project binding over the clone's git config, and the
 * Loom Application, and hands commands only the ports they read through.
 */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';

import { Application, processHandle } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { interaction } from '@loomcli/plugins/interaction';
import { mcp } from '@loomcli/plugins/mcp';
import { selfUpdate } from '@loomcli/plugins/self-update';
import { skills } from '@loomcli/plugins/skills';
import { MimirError, refuseNonCanonicalId } from '@mimir/contract';
import type { Engine } from '@mimir/contract';
import {
  artifactSummaryToWire,
  artifactToWire,
  assertDateFilters,
  assertWritable,
  BINDING_CONFIG_KEY,
  bindClone,
  bindingScope,
  configDeclaresStore,
  configPath,
  credentialsPath,
  CredentialsOriginError,
  dateFilterWindows,
  findingLine,
  gitPortAt,
  INSTALLATION_PROTOCOL_RESPONSE,
  hostOrigin,
  MAX_SEARCH_LIMIT,
  nodeToWire,
  overviewScratchpadToWire,
  overviewToWire,
  parseDateFilterTokens,
  parseInstant,
  parseFilterToken,
  parseIdentity,
  planHostUrl,
  promoteToWire,
  readConfig,
  readCredentials,
  runInstallationCommand,
  readRuntimeConfig,
  recordedPairing,
  requireTimeZone,
  resolveBinding,
  scratchpadReceiptToWire,
  scratchpadToWire,
  searchHitToWire,
  seedToWire,
  setToWire,
  sqliteStorePath,
  treeToWire,
  triageToWire,
  urlOrigin,
  writeCredentials,
  writeHostUrlPlan,
} from '@mimir/core';
import type { DoctorFinding, GitPort, GlobalConfig } from '@mimir/core';
import { RemoteEngine } from '@mimir/wire/client';
import { HostClient, HostRequestError } from '@mimir/wire/host-client';
import type { HostFetch } from '@mimir/wire/host-client';
import { versionWindow } from '@mimir/wire/version-window';

import { agreeCommand, agreementCommand } from './commands/agreement';
import { annotateCommand } from './commands/annotate';
import { artifactsCommand } from './commands/artifacts';
import { attachCommand } from './commands/attach';
import { bindCommand, LEGACY_BINDING_FILE } from './commands/bind';
import { createCommand } from './commands/create';
import { decideCommand, decisionAnswerCommand, decisionsCommand } from './commands/decisions';
import { landVerb, deliveriesCommand } from './commands/deliveries';
import { declineVerb, limitationVerb } from './commands/delivery-lists';
import { dependCommand, undependCommand } from './commands/depend';
import { doctorCommand } from './commands/doctor';
import { getCommand } from './commands/get';
import { groomCommand } from './commands/groom';
import { approveVerb } from './commands/guidance-rulings';
import { dismissCommand, inboxCommand, readCommand } from './commands/inbox';
import { installationInstallCommand, installationProtocolCommand } from './commands/installation';
import { itemCommand } from './commands/item';
import {
  abandonVerb,
  archiveVerb,
  blockVerb,
  doneVerb,
  parkVerb,
  queueVerb,
  reopenVerb,
  returnVerb,
  stageVerb,
  startVerb,
  submitVerb,
  unarchiveVerb,
  unblockVerb,
  unparkVerb,
  unqueueVerb,
} from './commands/lifecycle';
import { listCommand } from './commands/list';
import { nextCommand } from './commands/next';
import { overviewCommand } from './commands/overview';
import { pairCommand } from './commands/pair';
import { moveCommand, reorderCommand } from './commands/place';
import { progressCommand, recordProgressCommand } from './commands/progress';
import { projectsCommand } from './commands/projects';
import { rulesCommand } from './commands/rules';
import { scratchCommand } from './commands/scratch';
import { searchCommand } from './commands/search';
import { promoteCommand, rejectCommand, resolveCommand, seedCommand } from './commands/seed';
import { seedsCommand } from './commands/seeds';
import { statusCommand } from './commands/status';
import { storeCommand } from './commands/store';
import { tagCommand, untagCommand } from './commands/tag';
import { checkVerb, exceptVerb } from './commands/task-checks';
import { treeCommand } from './commands/tree';
import { triageCommand } from './commands/triage';
import { updateCommand } from './commands/update';
import { versionCommand } from './commands/version';
import { workflowCommand } from './commands/workflow';
import { failures, MimirUsageError } from './failures';
import { LAST_LOCAL_VERSION } from './last-local-version';
import type { Diagnosis, Machine } from './machine';
import { LostAnswerError, mcpBridge } from './mcp-bridge';
import type { McpSend } from './mcp-bridge';
import { nodeTableColumns } from './node-table-columns';
import type { Ports } from './ports';
import { abortableSleep } from './sleep';
import { VERSION } from './version';

/**
 * Where board work goes: the paired host, or a refusal that says how to pair.
 * The host is every store's only owner, so no source here opens one.
 */
export type WorkSource = {
  /** The Engine for one ask; a config, credentials, or pairing refusal surfaces here. */
  engine: () => Promise<Engine>;
  /** One MCP request to the host's `/device/mcp`, with the pairing the install holds now. */
  mcp: McpSend;
  /** Client diagnostics, which read config and credentials before building the Engine. */
  diagnose: () => Promise<Diagnosis>;
  /** Why `mimir store` cannot act here, and what can. */
  storeRefusal: () => MimirError;
};

/** Where the CLI's work state and binding come from. */
export type CliSource = {
  work: WorkSource;
  /** The clone the binding is read from and written to. */
  git: GitPort;
  /** The words of the run, which a failure's hint reads; none means no leading-dash hint. */
  argv?: () => readonly string[];
  /** The machine-local services (MMR-553); a command that needs them refuses when absent. */
  machine?: MachineSource;
};

/** The edges the machine-local commands act through. */
export type MachineSource = {
  /** The directory the retired binding file is looked for in. */
  cwd: string;
  /** The files and edges `pair` acts through; a context without it refuses `pair`. */
  pair?: PairSource;
};

/** The edges `mimir pair` acts through, so tests drive it against an in-process host. */
export type PairSource = {
  /** The config file whose `[host] url` pairing writes. */
  configFile: string;
  /** The credentials file pairing writes. */
  credentialsFile: string;
  /** Sends the host requests; defaults to the global `fetch`. */
  fetch?: HostFetch;
  /** The machine's hostname; defaults to the operating system's. */
  hostname?: () => string;
  /** Epoch milliseconds; defaults to the clock. */
  now?: () => number;
  /** Wait between polls; defaults to a timer that a cancelled run ends. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Where an earlier version kept a local board; defaults to the installation's. */
  oldStoreFile?: string;
};

/** A machine service that refuses: its command has no source in this context. */
const refuse = (what: string) => (): never => {
  throw new MimirUsageError(`${what} is unavailable in this context`);
};

/** How to carry a board an earlier version kept locally onto a host. */
const MOVE_BOARD = `export the board with the last version that can (mimir self-update ${LAST_LOCAL_VERSION}, then mimir store export board.json) and import it on a host, as docs/guides/move-to-a-host.md describes`;

/** The old local board's file when one is there. It is only looked at from outside, never opened. */
const oldStoreAt = (file: string): string | undefined =>
  (statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 0 ? file : undefined;

/** The refusal for an install whose config yields no `[host]`, naming any local board an earlier version left. */
function unpairedRefusal(
  configFile: string,
  oldStoreFile: string,
  next = 'run mimir pair <url>. To start a host first, see docs/guides/host.md',
): MimirError {
  if (configDeclaresStore(configFile)) {
    return new MimirError(
      'invariant',
      `${configFile} declares [store], and the CLI no longer opens a store of its own`,
      `if [store] names Postgres, run the host against that database (docs/guides/host.md). Otherwise ${MOVE_BOARD}. Then remove [store] and run mimir pair <url>`,
    );
  }
  // `[store]` is absent here, so the file itself is what could not be read as TOML.
  if (readConfig(configFile).store.problem === 'malformed') {
    return new MimirError(
      'invariant',
      `${configFile} is not valid TOML`,
      'fix its syntax, then run the command again',
    );
  }
  const old = oldStoreAt(oldStoreFile);
  if (old !== undefined) {
    return new MimirError(
      'invariant',
      `this install is not paired with a host, and ${old} may hold its old local board`,
      `if that board already moved, run mimir pair <url>. Otherwise ${MOVE_BOARD}, then pair`,
    );
  }
  return new MimirError('invariant', 'this install is not paired with a host', next);
}

/** One client check's failure, as the finding `doctor` reports. */
function clientFinding(check: string, locator: string, error: MimirError): DoctorFinding {
  return {
    check,
    code: check,
    evidence: {},
    locator,
    message: error.message,
    node: 'client',
    remedy: error.hint ?? 'check the host configuration',
    scopeKey: 'client',
    severity: 'error',
    stem: 'client',
    where: `client · ${check.slice('remote-'.length)}`,
  };
}

/** The work source of an install that names no host: every ask for the board refuses. */
export function unpairedSource(files: { configFile: string; oldStoreFile: string }): WorkSource {
  const refusal = () => unpairedRefusal(files.configFile, files.oldStoreFile);
  return {
    diagnose: () => {
      const findings = [clientFinding('remote-config', files.configFile, refusal())];
      return Promise.resolve({ findings, lines: findings.map(findingLine), passed: [] });
    },
    engine: () => Promise.reject(refusal()),
    mcp: () => Promise.reject(refusal()),
    storeRefusal: () =>
      unpairedRefusal(
        files.configFile,
        files.oldStoreFile,
        'to export or import a board, run mimir-host store on its host. To use the CLI, run mimir pair <url>',
      ),
  };
}

/** `doctor` and `store`: doctor checks the client, and store refuses before it reads or writes anything. */
function machineWork(work: WorkSource): Pick<Machine, 'doctor' | 'store'> {
  const refuseStore = (): never => {
    throw work.storeRefusal();
  };
  return {
    doctor: { diagnose: work.diagnose },
    store: {
      documentExists: refuseStore,
      export: refuseStore,
      import: refuseStore,
      readDocument: refuseStore,
      writeDocument: refuseStore,
    },
  };
}

/** Sends one request to the host; `fetch` outside tests. */
export type HostSend = (request: Request) => Promise<Response>;

type WireFetch = NonNullable<ConstructorParameters<typeof RemoteEngine>[0]['fetch']>;

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

/** A tRPC answer: an object holding a `result` or an `error` object. */
const isEnvelope = (body: unknown): boolean =>
  isObject(body) && (isObject(Reflect.get(body, 'result')) || isObject(Reflect.get(body, 'error')));

/** The refusal of a token the host does not hold, with the command that gets a new one. */
function refuseToken(origin: string, response: Response): void {
  if (response.status === 401) {
    throw new MimirError(
      'invariant',
      `the host at ${origin} refused this device's token`,
      `mimir pair ${origin}`,
    );
  }
}

/** Refuse a redirect, which would carry the bearer token to wherever it points. */
function refuseRedirect(origin: string, response: Response): void {
  if (response.status < 300 || response.status >= 400) {
    return;
  }
  // Only the target's origin is shown: the parser normalizes it, so a
  // hostile Location header cannot write raw text to the terminal.
  const target = urlOrigin(response.headers.get('location'));
  throw new MimirError(
    'invariant',
    `the host at ${origin} redirected${target === undefined ? '' : ` to ${target}`}`,
    target === undefined
      ? 'set [host] url to the address the host serves, then pair with it'
      : `if the host now serves ${target}, pair with it: mimir pair ${target}`,
  );
}

/**
 * The wire's fetch: each request goes to the host as sent, and the transport
 * failures a CLI can act on become refusals with their remedy. A redirect is
 * refused rather than followed, so the bearer token goes only to the origin it
 * was issued by.
 */
function hostFetch(origin: string, send: HostSend): WireFetch {
  return async (input, init) => {
    let response: Response;
    try {
      response = await send(new Request(input, { ...init, redirect: 'manual' }));
    } catch (error) {
      throw new MimirError(
        'invariant',
        `cannot reach the host at ${origin}${error instanceof Error ? ` (${error.message})` : ''}`,
        'check that the host is running and that this machine can reach it',
      );
    }
    refuseToken(origin, response);
    refuseRedirect(origin, response);
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new MimirError(
        'invariant',
        `the host at ${origin} is unavailable (HTTP ${String(response.status)})`,
        'check that the host is running, then retry',
      );
    }
    // Something other than a host (a proxy's error page, another service, the
    // console's HTML shell) answers without the tRPC envelope the wire reads:
    // one JSON object holding a `result` or an `error` object.
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new MimirError(
        'invariant',
        `the host at ${origin} did not finish its response`,
        'check the host and proxy are responding, then retry; check the host logs if it persists',
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (!isEnvelope(body)) {
      throw new MimirError(
        'invariant',
        `the host at ${origin} answered HTTP ${String(response.status)} without a Mimir response`,
        'check that [host] url names a mimir host',
      );
    }
    return { json: () => Promise.resolve(body), ok: response.ok };
  };
}

/** The failures of a request that never reached a host, so nothing was carried out. */
const NEVER_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH']);

/**
 * Send one MCP request to the host's `/device/mcp`, once, and return the
 * JSON-RPC answer. An answer that is not one becomes a refusal with its remedy.
 * Only a host that has the path refuses the token there, so any other answer is
 * from a host too old for the bridge, such as the console's page.
 */
function hostMcp({ origin, token }: { origin: string; token: string }, send: HostSend): McpSend {
  return async (body, signal) => {
    const request = new Request(`${origin}/device/mcp`, {
      body,
      headers: {
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`,
        // A connection kept from an earlier call may be dead by this one, which would lose it.
        // Bun ignores `keepalive` on a Request, so the header says it.
        connection: 'close',
        'content-type': 'application/json',
      },
      method: 'POST',
      redirect: 'manual',
      signal,
    });
    let response: Response;
    let text: string;
    try {
      response = await send(request);
      text = await response.text();
    } catch (error) {
      // The code alone: a transport error's words can quote the request.
      const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : undefined;
      const cause = typeof code === 'string' ? ` (${code})` : '';
      const remedy = 'check that the host is running and that this machine can reach it';
      if (typeof code === 'string' && NEVER_SENT.has(code)) {
        throw new MimirError('invariant', `cannot reach the host at ${origin}${cause}`, remedy);
      }
      throw new LostAnswerError(`the host at ${origin} did not answer${cause}`, remedy);
    }
    refuseToken(origin, response);
    refuseRedirect(origin, response);
    if (response.status >= 500) {
      throw new LostAnswerError(
        `the host at ${origin} could not complete the request (HTTP ${String(response.status)})`,
        'check that the host is running, and its logs if this persists',
      );
    }
    if (response.status === 413) {
      throw new MimirError(
        'validation',
        'the call is larger than the host accepts, so nothing was written',
        'send a shorter text, or keep a long document outside the board and link it',
      );
    }
    const answered = jsonObject(text);
    if (answered !== undefined && 'jsonrpc' in answered) {
      return answered;
    }
    throw new MimirError(
      'invariant',
      `the host at ${origin} does not serve MCP to paired devices (HTTP ${String(response.status)} at /device/mcp)`,
      'update the host first, then retry. If it is up to date, a proxy in front of it must forward /device/mcp',
    );
  };
}

/** The object a JSON text holds, if it holds one. */
function jsonObject(text: string): object | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The Engine with every failure that is not already a refusal (a fault inside
 * the host, an answer the wire cannot read) turned into one that names the
 * host, so it never reaches the user as an unhandled exception.
 */
function hostEngine(engine: Engine, origin: string): Engine {
  return new Proxy(engine, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== 'function') {
        return value;
      }
      return async (...args: unknown[]) => {
        try {
          return await Reflect.apply(value, target, args);
        } catch (error) {
          if (error instanceof MimirError) {
            throw error;
          }
          throw new MimirError(
            'invariant',
            `the host at ${origin} could not complete the request${error instanceof Error ? ` (${error.message})` : ''}`,
            "check the host's logs, or run mimir-host doctor inside the host container",
          );
        }
      };
    },
  });
}

/**
 * The host the config names, reached through RemoteEngine with this device's
 * bearer token and this CLI's version. The config and credentials are checked
 * on first ask, before any request is sent.
 */
export function remoteSource(options: {
  config: GlobalConfig;
  /** The config file the refusals name. */
  configFile: string;
  credentialsFile: string;
  fetch?: HostSend;
}): WorkSource {
  const origin = () => hostOrigin(options.config, options.configFile);
  // Bun's fetch tracing (BUN_CONFIG_VERBOSE_FETCH) would print the bearer token to stderr.
  const send = options.fetch ?? ((request: Request) => fetch(request, { verbose: false }));
  const engineFor = (
    { origin: host, token }: { origin: string; token: string },
    sendRequest = send,
  ) =>
    hostEngine(
      new RemoteEngine({
        fetch: hostFetch(host, sendRequest),
        headers: { authorization: `Bearer ${token}` },
        url: `${host}/trpc`,
        version: VERSION,
      }),
      host,
    );
  const engine = async () => engineFor(readCredentials(origin(), options.credentialsFile));
  return {
    diagnose: async () => {
      const findings: DoctorFinding[] = [];
      const passed: string[] = [];
      let check = 'remote-config';
      let locator = options.configFile;
      try {
        const host = origin();
        passed.push('host configuration');
        check = 'remote-credentials';
        locator = options.credentialsFile;
        if (!existsSync(options.credentialsFile)) {
          throw new MimirError(
            'invariant',
            `no device credentials at ${locator}`,
            `mimir pair ${host}`,
          );
        }
        let stat;
        try {
          stat = statSync(options.credentialsFile);
        } catch {
          throw new MimirError(
            'invariant',
            `cannot read device credentials at ${locator}`,
            `mimir pair ${host}`,
          );
        }
        if (!stat.isFile()) {
          throw new MimirError(
            'invariant',
            `${locator} is not a credentials file`,
            `mimir pair ${host}`,
          );
        }
        if ((stat.mode & 0o7777) !== 0o600) {
          throw new MimirError(
            'invariant',
            `${locator} must have mode 0600`,
            `chmod 600 ${locator}`,
          );
        }
        const credentials = readCredentials(host, options.credentialsFile);
        passed.push('credentials file (0600)');
        check = 'remote-origin';
        passed.push('credentials origin');
        check = 'remote-health';
        locator = `${host}/health`;
        const health = await new HostClient({
          fetch: (input, init) => send(new Request(input, init)),
          origin: host,
        }).health();
        passed.push('host health');
        check = 'remote-version';
        const verdict = versionWindow(VERSION, health.version, health.minClient);
        if (verdict !== 'inside') {
          const remedy = {
            'above-host': 'update the host first, then retry',
            'below-minimum': 'update this CLI, then retry',
            malformed: 'check the CLI and host versions, and update them to compatible releases',
          }[verdict];
          const message =
            verdict === 'malformed'
              ? `CLI ${VERSION} cannot be compared with the host version window`
              : `CLI ${VERSION} is outside the host version window (host ${health.version}, minimum ${health.minClient})`;
          throw new MimirError('invariant', message, remedy);
        }
        passed.push('version window');
        check = 'remote-token';
        locator = `${host}/trpc/projects`;
        // A diagnostic must finish even when health answers but the wire stalls.
        await engineFor(credentials, (request) =>
          send(new Request(request, { signal: AbortSignal.timeout(15_000) })),
        ).projects({});
        passed.push('device token');
      } catch (error) {
        if (error instanceof CredentialsOriginError) {
          passed.push('credentials file (0600)');
          check = 'remote-origin';
        }
        if (!(error instanceof MimirError)) {
          throw error;
        }
        findings.push(clientFinding(check, locator, error));
      }
      return {
        findings,
        guidance: 'record health: run mimir-host doctor inside the host container',
        lines: findings.map(findingLine),
        passed,
      };
    },
    engine,
    mcp: async (body, signal) =>
      hostMcp(readCredentials(origin(), options.credentialsFile), send)(body, signal),
    storeRefusal: () =>
      new MimirError(
        'invariant',
        `this install's store lives on the host at ${origin()}`,
        'export or import the board inside the host container: mimir-host store --help',
      ),
  };
}

/**
 * Where a run's work state comes from: the host when the config has a
 * `[host]` section, usable or not, so a broken one refuses with its own fix;
 * otherwise the refusal of an unpaired install. Each ask reads the config
 * again, so an MCP session that outlives a pairing or a repair sees it.
 */
export function workStateSource(files: {
  configFile: string;
  credentialsFile: string;
  oldStoreFile: string;
}): WorkSource {
  const current = (): WorkSource => {
    const config = readRuntimeConfig(files.configFile);
    return config.host === undefined ? unpairedSource(files) : remoteSource({ config, ...files });
  };
  return {
    diagnose: () => current().diagnose(),
    engine: () => current().engine(),
    mcp: (body, signal) => current().mcp(body, signal),
    storeRefusal: () => current().storeRefusal(),
  };
}

/** The clone and pairing services for a context that supplies none: every use is a usage error. */
function unavailableMachine(): Pick<Machine, 'binding' | 'pair'> {
  return {
    binding: {
      bind: refuse('bind'),
      check: refuse('bind'),
      configKey: BINDING_CONFIG_KEY,
      legacyFilePresent: () => false,
    },
    pair: {
      configFile: '',
      declaresStore: refuse('pair'),
      file: refuse('pair'),
      health: refuse('pair'),
      hostname: refuse('pair'),
      now: refuse('pair'),
      oldStore: refuse('pair'),
      origin: refuse('pair'),
      poll: refuse('pair'),
      preflight: refuse('pair'),
      previous: refuse('pair'),
      save: refuse('pair'),
      sleep: refuse('pair'),
      window: refuse('pair'),
    },
  };
}

/** A failure writing the pairing's files, as a refusal that names the cause and the fix. */
function saveFailure(error: unknown): MimirError {
  if (error instanceof MimirError) {
    return error;
  }
  return new MimirError(
    'invariant',
    `could not save the pairing${error instanceof Error ? ` (${error.message})` : ''}`,
    'check the permissions of the config directory, then run mimir pair again',
  );
}

/**
 * The pairing services over the host's pre-credential routes and the config
 * and credentials files. A poll that cannot reach the host reads as a
 * `unreachable` answer, which the wait outlasts; every other failure is
 * thrown with its remedy.
 */
function pairingOver(source: PairSource): Machine['pair'] {
  const client = (origin: string) => new HostClient({ fetch: source.fetch, origin });
  const now = source.now ?? Date.now;
  return {
    configFile: source.configFile,
    declaresStore: () => configDeclaresStore(source.configFile),
    file: (origin, device) => client(origin).requestPairing(device),
    health: (origin) => client(origin).health(),
    hostname: source.hostname ?? hostname,
    now,
    oldStore: () => oldStoreAt(source.oldStoreFile ?? sqliteStorePath()),
    origin: urlOrigin,
    poll: async (origin, pollSecret, signal) => {
      try {
        return await client(origin).pollPairing(pollSecret, signal);
      } catch (error) {
        if (error instanceof HostRequestError && error.transient) {
          return { status: 'unreachable' };
        }
        throw error;
      }
    },
    // Before a request is filed, so no approval is spent on a write that cannot land.
    preflight: (origin) => {
      const { target } = planHostUrl(origin, source.configFile);
      assertWritable(target);
      assertWritable(source.credentialsFile);
    },
    previous: () => {
      const origin = urlOrigin(readConfig(source.configFile).host?.url);
      if (origin === undefined) {
        return undefined;
      }
      const recorded = recordedPairing(source.credentialsFile);
      return { device: recorded?.origin === origin ? recorded.device : undefined, origin };
    },
    save: ({ device, origin, token }) => {
      try {
        // The config is planned first: the file can change during the wait, and a
        // refusal after the credentials were replaced would break the old pairing.
        const plan = planHostUrl(origin, source.configFile);
        mkdirSync(dirname(source.credentialsFile), { mode: 0o700, recursive: true });
        writeCredentials(
          { device, issuedAt: new Date(now()).toISOString(), origin, token },
          source.credentialsFile,
        );
        writeHostUrlPlan(plan);
      } catch (error) {
        throw saveFailure(error);
      }
    },
    sleep: source.sleep ?? abortableSleep,
    window: (host) => versionWindow(VERSION, host.version, host.minClient),
  };
}

/** The clone and pairing services over one source. */
function machineOver(
  source: MachineSource,
  git: GitPort,
  getEngine: () => Promise<Engine>,
): Pick<Machine, 'binding' | 'pair'> {
  return {
    binding: {
      bind: async (key) => {
        const { recordedRemote } = await bindClone(await getEngine(), git, key);
        return recordedRemote === undefined ? {} : { recordedRemote };
      },
      // Lazy: a git-config binding answers without asking the host.
      check: (notify) =>
        resolveBinding(
          { projectsByRemote: async (args) => (await getEngine()).projectsByRemote(args) },
          git,
          notify,
        ),
      configKey: BINDING_CONFIG_KEY,
      legacyFilePresent: () => existsSync(join(source.cwd, LEGACY_BINDING_FILE)),
    },
    pair: source.pair === undefined ? unavailableMachine().pair : pairingOver(source.pair),
  };
}

/**
 * The ports over one source. Each ask gets its Engine from the source and none
 * is kept, so an open MCP session reads its binding from the host it is paired with now.
 */
export function corePorts(source: CliSource): Ports {
  const getEngine = source.work.engine;
  const machine: Machine = {
    ...(source.machine === undefined
      ? unavailableMachine()
      : machineOver(source.machine, source.git, getEngine)),
    ...machineWork(source.work),
    version: VERSION,
  };
  return {
    engine: getEngine,
    grammar: {
      assertDates: assertDateFilters,
      dateFilters: (tokens, field, zone) => {
        const filters = parseDateFilterTokens((op) => tokens[op], field);
        // Resolved now and the window thrown away: a bad date is refused before the store opens.
        dateFilterWindows(filters, zone);
        return filters;
      },
      filterToken: parseFilterToken,
      idKind: (token) => {
        refuseNonCanonicalId(token);
        return parseIdentity(token)?.kind;
      },
      instant: parseInstant,
      maxSearchLimit: MAX_SEARCH_LIMIT,
      projectKey: (token) => {
        refuseNonCanonicalId(token);
        return parseIdentity(token)?.key;
      },
      timeZone: requireTimeZone,
    },
    installation: {
      install: runInstallationCommand,
      protocolResponse: INSTALLATION_PROTOCOL_RESPONSE,
    },
    machine,
    scope: (notify) => bindingScope(getEngine, source.git, notify)(),
    wire: {
      artifact: artifactToWire,
      artifactSummary: artifactSummaryToWire,
      node: nodeToWire,
      overview: overviewToWire,
      promotion: promoteToWire,
      scratchReceipt: scratchpadReceiptToWire,
      scratchRow: overviewScratchpadToWire,
      scratchpad: scratchpadToWire,
      searchHit: searchHitToWire,
      seed: seedToWire,
      set: setToWire,
      tree: treeToWire,
      triage: triageToWire,
    },
  };
}

/**
 * The Loom Application over one source. Mimir's failures come first, so a
 * refusal's own hint leads help's pointer. Loom's self-update replaces a
 * binary its `install.sh` placed (MMR-554); the old CLI printed no update
 * notices, so neither does this one. Mimir's own receipt follows the
 * replacement through core's installation record.
 */
export function createApp(source: CliSource) {
  const ports = corePorts(source);
  return (
    new Application('mimir', {
      description: 'Query and manage work state.',
      plugins: [
        failures(source.argv),
        help(),
        format({ short: 'f' }),
        nodeTableColumns(ports.grammar),
        // --no-input: a scripted run answers every question from its flags.
        interaction(),
        // Loom declares `mcp` and its install, uninstall, and config; the bridge serves it.
        mcp({ authorize: () => false }),
        mcpBridge({ binding: ports.machine.binding.check, send: source.work.mcp }),
        // The repository's skills/ folder, one subfolder per skill. A source run
        // reads it from disk; loom build carries it into the bundle or binary, so
        // the installed skill matches this binary (MMR-24).
        skills({ folder: new URL('../../../skills/', import.meta.url) }),
        selfUpdate({ notices: false }),
      ],
      version: VERSION,
    })
      .command(getCommand(ports))
      .command(agreementCommand(ports))
      .command(progressCommand(ports))
      .command(nextCommand(ports))
      .command(listCommand(ports))
      .command(projectsCommand(ports))
      .command(statusCommand(ports))
      .command(treeCommand(ports))
      .command(overviewCommand(ports))
      .command(artifactsCommand(ports))
      .command(searchCommand(ports))
      .command(seedsCommand(ports))
      .command(deliveriesCommand(ports))
      .command(inboxCommand(ports))
      .command(readCommand(ports))
      .command(dismissCommand(ports))
      .command(decisionsCommand(ports))
      .command(rulesCommand(ports))
      .command(workflowCommand(ports))
      .command(decideCommand(ports))
      .command(decisionAnswerCommand(ports, 'confirm'))
      .command(decisionAnswerCommand(ports, 'overturn'))
      .command(seedCommand(ports))
      .command(promoteCommand(ports))
      .command(rejectCommand(ports))
      .command(resolveCommand(ports))
      .command(triageCommand(ports))
      .command(scratchCommand(ports))
      .command(itemCommand(ports))
      .command(limitationVerb(ports))
      .command(declineVerb(ports))
      .command(agreeCommand(ports))
      .command(recordProgressCommand(ports))
      .command(approveVerb(ports))
      .command(checkVerb(ports))
      .command(exceptVerb(ports))
      // MMR-551: structure and node writes.
      .command(createCommand(ports))
      .command(updateCommand(ports))
      .command(annotateCommand(ports))
      .command(attachCommand(ports))
      .command(dependCommand(ports))
      .command(undependCommand(ports))
      .command(moveCommand(ports))
      .command(reorderCommand(ports))
      .command(groomCommand(ports))
      .command(tagCommand(ports))
      .command(untagCommand(ports))
      // MMR-553: the machine-local commands.
      .command(bindCommand(ports))
      .command(doctorCommand(ports))
      .command(pairCommand(ports))
      .command(storeCommand(ports))
      .command(versionCommand(ports))
      // The installer's handshake, hidden from help.
      .command(installationProtocolCommand(ports))
      .command(installationInstallCommand(ports))
      // MMR-550: the fifteen uniform lifecycle verbs.
      .command(queueVerb(ports))
      .command(unqueueVerb(ports))
      .command(startVerb(ports))
      .command(submitVerb(ports))
      .command(stageVerb(ports))
      .command(landVerb(ports))
      .command(returnVerb(ports))
      .command(doneVerb(ports))
      .command(abandonVerb(ports))
      .command(reopenVerb(ports))
      .command(parkVerb(ports))
      .command(unparkVerb(ports))
      .command(blockVerb(ports))
      .command(unblockVerb(ports))
      .command(archiveVerb(ports))
      .command(unarchiveVerb(ports))
  );
}

/** Run this process's argv against the host `[host]` names. */
export async function runMimir(): Promise<number> {
  // The entry runs before any run exists, so it binds the real process's handle once and
  // reads its facts there; the same handle then drives the run.
  const handle = processHandle();
  const files = {
    configFile: configPath(),
    credentialsFile: credentialsPath(),
    oldStoreFile: sqliteStorePath(),
  };
  const app = createApp({
    argv: () => handle.argv,
    git: gitPortAt(handle.cwd()),
    machine: { cwd: handle.cwd(), pair: files },
    work: workStateSource(files),
  });
  return await app.run({ process: handle });
}
