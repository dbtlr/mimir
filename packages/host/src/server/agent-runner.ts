import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { Options, SDKMessage, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { Engine } from '@mimir/contract';
import { briefOutputSchema, projectOneLine, renderBriefPrompt } from '@mimir/core';
import type { Run, RunClosingState, RunStore, RunUsage } from '@mimir/core';

import { isEngineRefusal } from '../api/errors';
import { budgetDay, remainingTokens } from './agent-budget';
import { createAgentGate, createBriefGate } from './agent-gate';
import {
  briefGrantToolNames,
  createBriefGrant,
  createRunGrant,
  grantToolNames,
} from './agent-grant';
import {
  buildBriefRunOptions,
  buildRunOptions,
  presentManagedPolicy,
  READER_AGENT,
  runDirectoryFor,
  runPaths,
} from './agent-options';
import { agentState, currentAgent } from './agent-settings';
import type { AgentConnection, AgentSettings, EnabledAgentSettings } from './agent-settings';
import type { AgentMisconfiguration, AgentState } from './agent-states';
import {
  createUsageMeter,
  NO_USAGE,
  PER_TURN_OUTPUT_ALLOWANCE,
  settledUsage,
  SPAWN_ALLOWANCE,
  usageTotal,
} from './agent-usage';
import type { UsageMeter } from './agent-usage';
import { usableRemote } from './clones';
import type { CloneSyncOptions, CloneSyncResult } from './clones';
import type { GitCredentialsSetting } from './git-credentials';

/*
 * The agent runner (ADR 0041): admits one run at a time against the daily
 * budget, syncs the project's clone, runs the Agent SDK behind the gate and
 * the run grant, keeps the run's row current while it streams, and settles
 * it. Host-internal: the console's server functions and the operator's
 * `mimir-host brief run` reach it, and no Mimir wire, `mimir` CLI, or MCP
 * surface does.
 */

/** How often the runner's timers fire. */
export type RunnerTiming = {
  /** How often the owning runner marks its row alive. */
  heartbeatMs: number;
  /**
   * A running row whose heartbeat is older than this is interrupted at boot
   * and admission, and shown stale in `status`.
   */
  staleAfterMs: number;
  /** The least time between streamed usage writes. */
  recordEveryMs: number;
  /** How long a cancelled run's query may run on before the runner aborts it. */
  cancelGraceMs: number;
  /** How long a brief run's query may run before the runner stops it; the run then fails. */
  briefTimeLimitMs: number;
};

/**
 * How long a run cancelled after its query exists may take to end with a
 * result before the runner aborts it (ADR 0041's 2026-11-09 refinement): a
 * main turn and a reader's turn back to back near the per-turn output
 * allowance at typical output speed.
 */
export const CANCEL_GRACE_MS = 300_000;

/*
 * A brief run's limits beside the budget's per-run token ceiling, which every
 * run shares. In the trials the writer made 19 to 37 board lookups per brief
 * (ADR 0048). Each lookup is at most one turn, and the answer and its schema
 * retries take a few more, so 60 turns leave room for the most lookups made
 * one at a time. Every turn re-reads the context, which starts at the packed
 * page (up to 150 kB, about 40k tokens) and grows by a few thousand tokens a
 * lookup: about 40 turns process roughly 3M tokens, mostly cache reads,
 * within the default 4M ceiling. A turn takes seconds to tens of seconds, so
 * 37 lookups one at a time take several minutes; 20 minutes leaves room for
 * a slow day, and a run past it fails and saves nothing.
 */

/** The most turns one brief run may take. */
export const BRIEF_MAX_TURNS = 60;

/** How long a brief run may take before the runner stops it. */
export const BRIEF_TIME_LIMIT_MS = 20 * 60_000;

/**
 * The runner's timing. A heartbeat every 15 seconds against a 2-minute stale
 * window tolerates seven missed beats (a slow database, a long pause), so a
 * live run is never interrupted by another host's admission, while a crashed
 * host frees the one running slot within two minutes. Usage is written at
 * most every 5 seconds: the row stays current for the console, and a run
 * streaming many messages a second does not write on each.
 */
export const RUNNER_TIMING: RunnerTiming = {
  briefTimeLimitMs: BRIEF_TIME_LIMIT_MS,
  cancelGraceMs: CANCEL_GRACE_MS,
  heartbeatMs: 15_000,
  recordEveryMs: 5_000,
  staleAfterMs: 120_000,
};

/** The SDK's `query`, narrowed to what the runner uses, so tests can script a stream. */
export type RunQuery = (params: {
  prompt: string;
  options: Options;
}) => AsyncIterable<SDKMessage> & { close?: () => void };

/** What a run is told: its system prompt and its first message. MMR-633 writes the grooming brief. */
export type RunBrief = { systemPrompt: string; prompt: string };

/** A groom run: an agent grooms one `todo` task from the project's code. */
export type StartRunInput = {
  /** The run's project key. */
  project: string;
  /** The `todo` task the run acts on, in that project. */
  task: string;
  kind: 'groom';
  brief: RunBrief;
  trigger: 'console';
};

/**
 * A brief run (ADR 0048): the writer reads the project's packed page and its
 * board and returns the project's daily brief, which the host saves.
 */
export type StartBriefRunInput = {
  /** The run's project key. */
  project: string;
  /** A brief run belongs to its project alone; a task named here is refused, never dropped. */
  task?: string | null;
  kind: 'brief';
  /** `console` for a request (Refresh, `mimir-host brief run`); `schedule` for the morning's pass. */
  trigger: 'console' | 'schedule';
};

/**
 * A brief run's system prompt. The task itself, the packed page, and the
 * brief's form are in the prompt the run is given.
 */
export const BRIEF_SYSTEM_PROMPT =
  "You write one project's daily brief. You can read the project's board with your tools; nothing you do changes it. When the brief is ready, return it once with the StructuredOutput tool.";

/** Why a run of any kind did not start: the runtime, the budget, or the one running slot. */
export type RuntimeRefusal =
  | { reason: 'unconfigured' }
  | ({ reason: 'misconfigured' } & AgentMisconfiguration)
  | { reason: 'disconnected' }
  /** Claude Code managed policy would apply to the run whatever its options say. */
  | { reason: 'managed-policy'; paths: string[] }
  /** The day's usage plus the run's ceiling does not fit the daily budget. */
  | {
      reason: 'budget';
      usedTokens: number;
      runTokens: number;
      dailyTokens: number;
      /** When the budget day resets. */
      resetsAt: Date;
      /** The budget day's IANA time zone, whose midnight `resetsAt` is. */
      timezone: string;
    }
  /**
   * Another run holds the one running slot. `running` is null when that run
   * ended before it could be read, so starting again may be admitted.
   */
  | { reason: 'busy'; running: SlotHolder | null };

/** The run holding the one running slot, as a refusal names it. */
export type SlotHolder = {
  id: string;
  kind: Run['kind'];
  project: string;
  /** Null for a run that belongs to its project alone, such as a brief run. */
  task: string | null;
  startedAt: string;
};

/** Why a groom run did not start. */
export type RunRefusal =
  | RuntimeRefusal
  /** No task by that id in the project. */
  | { reason: 'task-not-found' }
  | { reason: 'task-not-todo'; lifecycle: string }
  /** The project has no remote, so the host has no repository to clone. */
  | { reason: 'no-remote' };

/** Why a brief run did not start. */
export type BriefRunRefusal =
  | RuntimeRefusal
  /** A brief run belongs to a project alone, and the start named a task. */
  | { reason: 'brief-names-task' }
  /** No project has that key. */
  | { reason: 'project-not-found' }
  /** An archived project never gets a brief (ADR 0015, ADR 0048). */
  | { reason: 'project-archived' }
  /** The project's brief switch is off. */
  | { reason: 'brief-off' };

/** How a run ended. `lost` means another host took its row over, so the runner could not close it. */
export type RunOutcome = {
  runId: string;
  state: RunClosingState | 'lost';
  /** The one line recorded on the row. */
  outcome: string;
  usage: RunUsage;
  usageSettled: boolean;
  /** The brief a brief run saved, and how many pieces it has; absent when it saved none. */
  brief?: SavedBrief;
};

/** A saved brief's id and its piece count, which the morning pass counts (MMR-872). */
export type SavedBrief = { id: string; pieces: number };

/**
 * A started run, which settles in `finished`, or a refusal. A clone that does
 * not sync is no refusal: the run was admitted, so `finished` reports it as a
 * failed run whose outcome names the sync's reason.
 */
export type StartRunResult =
  | { started: true; runId: string; finished: Promise<RunOutcome> }
  | ({ started: false } & RunRefusal);

/** A started brief run, which settles in `finished`, or a refusal. */
export type StartBriefRunResult =
  | { started: true; runId: string; finished: Promise<RunOutcome> }
  | ({ started: false } & BriefRunRefusal);

/** The day's budget as the console shows it. */
export type AgentBudgetStatus = {
  dailyTokens: number;
  runTokens: number;
  usedTokens: number;
  remainingTokens: number;
  /** The next midnight in `timezone`. */
  resetsAt: Date;
  timezone: string;
};

/** The run holding the one running slot, as the console shows it. */
export type RunningRun = {
  run: Run;
  /**
   * Its heartbeat is older than the stale window: its host most likely
   * crashed. The row stays running until the next boot or admission
   * interrupts it; reading status never does.
   */
  stale: boolean;
  /** This process holds the run in its registry, so a cancel here can reach it. */
  held: boolean;
  /** This process holds the run and its stream has ended: a cancel would change nothing. */
  ending: boolean;
  /** A cancel is recorded on the run, which this process holds. */
  stopping: boolean;
};

/**
 * What a cancel answers (ADR 0041's 2026-11-09 refinement), the first that
 * holds. Only `cancelling` records a cancel.
 */
export type CancelRunResult =
  /** This process holds the run and its stream has not ended; the cancel is recorded. */
  | { answer: 'cancelling' }
  /** This process holds the run and its stream has ended; the run closes as it would have. */
  | { answer: 'ending' }
  /** No row has that id. */
  | { answer: 'unknown' }
  /** The row is no longer running; `state` is the state it ended in. */
  | { answer: 'ended'; state: Exclude<Run['state'], 'running'> }
  /** The row runs under this process's runner id, which no longer holds it: its close write failed. */
  | { answer: 'closing' }
  /** The row's heartbeat is older than the stale window. */
  | { answer: 'stale' }
  /** The row's runner is another process, which nothing here reaches. */
  | { answer: 'another-host' };

/** What the console reads (MMR-633): the agent state, the day's budget, the model, and the running run. */
export type AgentStatus = {
  agent: AgentState;
  /** Null while agent runs are unconfigured. */
  budget: AgentBudgetStatus | null;
  /** The model a new run uses; null while agent runs are unconfigured. */
  model: string | null;
  /**
   * The Claude Code managed settings paths present on the host, which a start
   * refuses on; empty when there are none or agent runs are unconfigured.
   */
  managedPolicy: string[];
  running: RunningRun | null;
};

export type AgentRunner = {
  startRun: (input: StartRunInput) => Promise<StartRunResult>;
  /** Start one project's brief run: admitted, or why not. */
  startBriefRun: (input: StartBriefRunInput) => Promise<StartBriefRunResult>;
  status: () => Promise<AgentStatus>;
  /**
   * Whether a start would pass the runtime's own checks now: the runtime is
   * ready and no managed policy would override a run's options.
   */
  runtimeReady: () => Promise<boolean>;
  /** Cancel a run by its id: recorded only when this process holds it and its stream runs. */
  cancelRun: (runId: string) => Promise<CancelRunResult>;
};

export type AgentRunnerOptions = {
  settings: AgentSettings;
  connection: AgentConnection;
  runs: RunStore;
  engine: Engine;
  /** `MIMIR_GIT_CREDENTIALS_FILE` as read at boot; the sync checks it again. */
  gitCredentials: GitCredentialsSetting;
  /** The host process's instance id, which owns the rows it admits. */
  runnerId: string;
  query: RunQuery;
  syncClone: (options: CloneSyncOptions) => Promise<CloneSyncResult>;
  log?: (line: string) => void;
  managedPolicy?: () => Promise<string[]>;
  clock?: () => Date;
  newRunId?: () => string;
  timing?: RunnerTiming;
};

/**
 * Why the runner aborted a run. `cancel-grace`: a cancelled run's grace period
 * ran out; `time-limit`: a brief run passed its time limit.
 */
type AbortReason = 'ceiling' | 'lost' | 'cancel-grace' | 'time-limit';

/**
 * One run this process holds, from its admission until its last close attempt
 * settles (the registry of ADR 0041's 2026-11-09 refinement).
 */
type HeldRun = {
  /** A cancel is recorded. */
  cancelled: boolean;
  /**
   * Its stream has ended: its result arrived, it stopped without one, or the
   * runner has settled on how it closes. A cancel no longer changes anything.
   */
  ended: boolean;
  /** Called when a cancel is recorded once the query exists: starts the grace timer. */
  onCancel: (() => void) | undefined;
  /** The SDK query has been created, so the run may have used tokens. */
  queryStarted: boolean;
};

/**
 * What the outcome line of a run the operator cancelled from the console
 * starts with. The runner writes it; the console reads it to tell that run
 * from one a ceiling stopped, whose `cancelled:` line names the ceiling.
 */
export const CONSOLE_CANCEL_OUTCOME = 'cancelled: the operator stopped the run from the console';

/** The SDK's assistant errors that mean the API refused the token. */
const TOKEN_REJECTIONS = new Set(['authentication_failed', 'oauth_org_not_allowed']);

/** The longest outcome line of a brief run that failed, which lists the checks' failures. */
const BRIEF_FAILURE_LINE = 1_000;

/** One line: no line breaks, and short enough to read in a list. */
function oneLine(text: string, limit = 300): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

/** Remove a per-run directory and everything in it; a failure is logged, never thrown. */
async function removeDirectory(directory: string, log: (line: string) => void): Promise<void> {
  try {
    await rm(directory, { force: true, recursive: true });
  } catch {
    log(`⚠ host: could not remove the agent run directory ${directory}`);
  }
}

/**
 * The outcome line of a run that `detail` ended badly: a run with a recorded
 * cancel names the console first and keeps the detail, and any other failed.
 */
function endedBadly(input: { cancelled: boolean; detail: string }): string {
  return oneLine(
    input.cancelled ? `${CONSOLE_CANCEL_OUTCOME}; ${input.detail}` : `failed: ${input.detail}`,
  );
}

/** A duration for an outcome line: whole minutes from a minute up, whole seconds below. */
function durationText(ms: number): string {
  const [amount, unit] =
    ms >= 60_000 ? [Math.round(ms / 60_000), 'minute'] : [Math.round(ms / 1000), 'second'];
  return `${amount} ${unit}${amount === 1 ? '' : 's'}`;
}

/** A start that did not happen, and why. */
function refused(refusal: RunRefusal): StartRunResult {
  return { started: false, ...refusal };
}

/** The refusal for an agent state that is not ready. */
function stateRefusal(state: Exclude<AgentState, { state: 'ready' }>): RuntimeRefusal {
  if (state.state === 'misconfigured') {
    return { problem: state.problem, reason: 'misconfigured', setting: state.setting };
  }
  return { reason: state.state };
}

/**
 * What a run that ended with a result used: its turns, its readers, and its
 * settled tokens. Turns are the main loop's model requests the meter counted,
 * the unit `maxTurns` limits; the result's `num_turns` counts otherwise.
 * `spawns` is undefined for a run that cannot start readers.
 */
function resultSummary(input: {
  settled: RunUsage;
  estimate: number;
  ceiling: number;
  turns: number;
  spawns: number | undefined;
}): string {
  const total = usageTotal(input.settled);
  const facts = [`${input.turns} turn${input.turns === 1 ? '' : 's'}`];
  if (input.spawns !== undefined) {
    facts.push(`${input.spawns} reader${input.spawns === 1 ? '' : 's'}`);
  }
  facts.push(`settled ${total} tokens`);
  if (total > input.estimate) {
    facts.push(`${total - input.estimate} past its in-flight estimate`);
  }
  if (total > input.ceiling) {
    facts.push(`past its ${input.ceiling}-token ceiling`);
  }
  return facts.join('; ');
}

/** The outcome line for a run that ended with a result and a valid total. */
function describeResult(
  input: Parameters<typeof resultSummary>[0] & {
    result: SDKResultMessage;
    tokenRejected: boolean;
    /** A cancel was recorded before the stream ended. */
    cancelled: boolean;
    /** The time limit the run passed before its result arrived, when it did. */
    timedOutAfterMs: number | undefined;
  },
): string {
  const { result } = input;
  const summary = resultSummary(input);
  if (input.timedOutAfterMs !== undefined) {
    return endedBadly({
      cancelled: input.cancelled,
      detail: `the run did not finish within its time limit (${durationText(input.timedOutAfterMs)}) and was stopped (${summary})`,
    });
  }
  if (input.tokenRejected) {
    return endedBadly({
      cancelled: input.cancelled,
      detail: `the API refused the agent token; replace the file MIMIR_AGENT_TOKEN_FILE names (${summary})`,
    });
  }
  if (result.subtype === 'success' && !result.is_error) {
    return input.cancelled ? `${CONSOLE_CANCEL_OUTCOME} (${summary})` : `succeeded: ${summary}`;
  }
  const detail =
    result.subtype === 'success' ? `ended on an API error: ${result.result}` : result.subtype;
  return endedBadly({ cancelled: input.cancelled, detail: `${detail} (${summary})` });
}

/** How a run that ended with a result and a valid total closes. */
function resultState(input: {
  result: SDKResultMessage;
  tokenRejected: boolean;
  cancelled: boolean;
  /** A result that arrives after the time limit stopped the run does not count. */
  timedOut: boolean;
}): RunClosingState {
  if (input.cancelled) {
    return 'cancelled';
  }
  const { result } = input;
  return result.subtype === 'success' && !result.is_error && !input.tokenRejected && !input.timedOut
    ? 'succeeded'
    : 'failed';
}

/** What ended a run with no result, or none with a valid total, as an outcome detail. */
function unsettledDetail(input: {
  aborted: AbortReason | undefined;
  failure: unknown;
  hadResult: boolean;
  tokenRejected: boolean;
  ceiling: number;
  estimate: number;
  graceMs: number;
  /** The run's time limit; a groom run has none, so it never stops on one. */
  timeLimitMs: number;
}): string {
  if (input.aborted === 'cancel-grace') {
    return `it did not end within its ${Math.round(input.graceMs / 1000)}-second grace period and was aborted`;
  }
  if (input.aborted === 'time-limit') {
    return `the run did not finish within its time limit (${durationText(input.timeLimitMs)}) and was stopped`;
  }
  if (input.aborted === 'ceiling') {
    return `the run reached its ${input.ceiling}-token ceiling (estimated ${input.estimate} tokens) and was stopped`;
  }
  if (input.tokenRejected) {
    return 'the API refused the agent token; replace the file MIMIR_AGENT_TOKEN_FILE names';
  }
  if (input.hadResult) {
    return 'the run ended with no valid usage total';
  }
  const message = input.failure instanceof Error ? input.failure.message : 'the stream ended';
  return `the run ended without a result: ${message}`;
}

/** The outcome line for a run that ended with no result, or none with a valid total. */
function describeUnsettled(
  input: Parameters<typeof unsettledDetail>[0] & {
    /** A cancel was recorded before the stream ended. */
    cancelled: boolean;
  },
): { state: RunClosingState; outcome: string } {
  if (input.aborted === 'lost') {
    return { outcome: 'failed: the runner lost the run to another host', state: 'failed' };
  }
  const detail = unsettledDetail(input);
  if (!input.cancelled && input.aborted === 'ceiling') {
    return { outcome: `cancelled: ${detail}`, state: 'cancelled' };
  }
  return {
    outcome: endedBadly({ cancelled: input.cancelled, detail }),
    state: input.cancelled ? 'cancelled' : 'failed',
  };
}

/**
 * The close of a run cancelled before its query was created: it never reached
 * the SDK, so it used nothing and is charged nothing. `detail` keeps what else
 * ended it, such as a clone that did not sync.
 */
function cancelledBeforeQuery(detail?: string) {
  return {
    costEstimateUsd: null,
    outcome:
      detail === undefined
        ? `${CONSOLE_CANCEL_OUTCOME} before its query started`
        : endedBadly({ cancelled: true, detail }),
    state: 'cancelled' as const,
    usage: NO_USAGE,
    usageSettled: true,
  };
}

/** How the runner closes a run's row. */
type Closing = {
  state: RunClosingState;
  outcome: string;
  usage: RunUsage;
  usageSettled: boolean;
  costEstimateUsd: number | null;
  /** The brief the run saved, which the outcome carries; never written to the row. */
  brief?: SavedBrief;
};

/** What an admitted run does: groom a task from its clone, or write its project's brief. */
type RunPlan =
  | { kind: 'groom'; input: StartRunInput; remote: string }
  | { kind: 'brief'; project: { title: string; description: string | null } };

/** One admitted run and what it runs with. */
type AdmittedRun = {
  held: HeldRun;
  plan: RunPlan;
  /** The run's project key. */
  project: string;
  runId: string;
  settings: EnabledAgentSettings;
  token: string;
  tokenIdentity: string;
};

/** What a run's query and its settlement share. */
type StreamContext = {
  abort: (reason: AbortReason) => void;
  aborted: () => AbortReason | undefined;
  abortController: AbortController;
  close: (closing: Closing) => Promise<RunOutcome>;
  meter: UsageMeter;
  owned: (write: Promise<'held' | 'lost'>, what: string) => Promise<void>;
  run: AdmittedRun;
};

/** One kind's query: its SDK options and prompt, its time limit, and how a result settles. */
type RunQuerySetup = {
  options: Options;
  prompt: string;
  /** The run is stopped and fails once it has run this long; none for a groom run. */
  timeLimitMs: number | undefined;
  /** The close of a run that ended with a result and a valid total, given that result. */
  settle: (closing: Closing, result: SDKResultMessage) => Promise<Closing>;
};

/** Create the runner. `openHost` builds one per host process. */
export function createAgentRunner(options: AgentRunnerOptions): AgentRunner {
  const {
    connection,
    engine,
    runs,
    settings,
    log = (line: string) => console.error(line),
    managedPolicy = () => presentManagedPolicy(),
    clock = () => new Date(),
    newRunId = randomUUID,
    timing = RUNNER_TIMING,
  } = options;

  /**
   * The runs this process holds, by run id: process-local, so only the
   * process that owns a run can cancel it. An entry is added as soon as
   * admission returns the row and removed once the run's last close attempt
   * has settled.
   */
  const registry = new Map<string, HeldRun>();

  /** The task and its project's remote, or why the run cannot act on it. */
  const checkTask = async (input: StartRunInput): Promise<{ remote: string } | RunRefusal> => {
    let node: Awaited<ReturnType<Engine['getNode']>>;
    try {
      node = await engine.getNode({ facets: ['home'], id: input.task });
    } catch (error) {
      if (isEngineRefusal(error)) {
        return { reason: 'task-not-found' };
      }
      throw error;
    }
    if (node.type !== 'task' || node.home?.projectKey !== input.project) {
      return { reason: 'task-not-found' };
    }
    if (node.lifecycle !== 'todo') {
      return { lifecycle: String(node.lifecycle), reason: 'task-not-todo' };
    }
    const { remote } = await engine.getNode({ id: input.project });
    return usableRemote(remote) ? { remote } : { reason: 'no-remote' };
  };

  /**
   * Remove every per-run directory but `keep`. Called once a run is admitted:
   * the slot is then this run's, so no other directory belongs to a live run.
   */
  const sweepRunDirectories = async (dataDirectory: string, keep: string) => {
    const parent = dirname(runDirectoryFor(dataDirectory, keep));
    let entries: string[];
    try {
      entries = await readdir(parent);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry !== keep) {
        await removeDirectory(join(parent, entry), log);
      }
    }
  };

  /**
   * A brief run's project, or why it gets no brief. An archived project reads
   * as absent to `getNode`, so the archived list tells it from an unknown key.
   */
  const checkBriefProject = async (
    input: StartBriefRunInput,
  ): Promise<{ title: string; description: string | null } | BriefRunRefusal> => {
    if (input.task !== undefined && input.task !== null) {
      return { reason: 'brief-names-task' };
    }
    let node: Awaited<ReturnType<Engine['getNode']>>;
    try {
      node = await engine.getNode({ facets: ['description'], id: input.project });
    } catch (error) {
      if (!isEngineRefusal(error)) {
        throw error;
      }
      const archived = await engine.projects({ facets: [], status: 'archived' });
      return archived.some((project) => project.id === input.project)
        ? { reason: 'project-archived' }
        : { reason: 'project-not-found' };
    }
    if (node.type !== 'project') {
      return { reason: 'project-not-found' };
    }
    if (node.briefed !== true) {
      return { reason: 'brief-off' };
    }
    return { description: node.description ?? null, title: node.title };
  };

  /**
   * The checks every start makes before its own: the runtime is ready and no
   * managed policy would override the run's options.
   */
  const runtimeReady = async (): Promise<
    | { ready: true; settings: EnabledAgentSettings; token: string; tokenIdentity: string }
    | { ready: false; refusal: RuntimeRefusal }
  > => {
    const current = await currentAgent(settings, connection);
    if (current.state !== 'ready' || !settings.enabled) {
      return {
        ready: false,
        refusal: current.state === 'ready' ? { reason: 'unconfigured' } : stateRefusal(current),
      };
    }
    const paths = await managedPolicy();
    if (paths.length > 0) {
      return { ready: false, refusal: { paths, reason: 'managed-policy' } };
    }
    return {
      ready: true,
      settings,
      token: current.token,
      tokenIdentity: current.tokenIdentity,
    };
  };

  /**
   * Admit a run and hold it, or say why not. Admission recovers a stale
   * holder, checks the slot and the day's budget, and inserts the row in one
   * serialized write, so two starts can never both fit a budget only one fits.
   */
  const admit = async (input: {
    settings: EnabledAgentSettings;
    project: string;
    task: string | null;
    kind: Run['kind'];
    trigger: Run['trigger'];
    model: string;
  }): Promise<{ admitted: true; runId: string; held: HeldRun } | RuntimeRefusal> => {
    const { budget } = input.settings;
    const day = budgetDay(clock(), budget.timezone);
    const runId = newRunId();
    const admitted = await runs.admit({
      budget: { dailyTokens: budget.dailyTokens, since: day.startedAt.toISOString() },
      id: runId,
      kind: input.kind,
      model: input.model,
      project: input.project,
      reservedTokens: budget.runTokens,
      runner: options.runnerId,
      staleAfterMs: timing.staleAfterMs,
      task: input.task,
      trigger: input.trigger,
    });
    if (!admitted.admitted) {
      if (admitted.reason === 'budget') {
        return {
          dailyTokens: budget.dailyTokens,
          reason: 'budget',
          resetsAt: day.resetsAt,
          runTokens: budget.runTokens,
          timezone: budget.timezone,
          usedTokens: admitted.used,
        };
      }
      const { running } = admitted;
      return {
        reason: 'busy',
        running:
          running === null
            ? null
            : {
                id: running.id,
                kind: running.kind,
                project: running.project,
                startedAt: running.started_at,
                task: running.task,
              },
      };
    }
    // Held before any other await, so a cancel can reach the run from here on;
    // `execute` removes the entry once its last close attempt has settled.
    const held: HeldRun = {
      cancelled: false,
      ended: false,
      onCancel: undefined,
      queryStarted: false,
    };
    registry.set(runId, held);
    return { admitted: true, held, runId };
  };

  const startRun: AgentRunner['startRun'] = async (input) => {
    const ready = await runtimeReady();
    if (!ready.ready) {
      return refused(ready.refusal);
    }
    const target = await checkTask(input);
    if ('reason' in target) {
      return refused(target);
    }
    const admission = await admit({
      kind: input.kind,
      model: ready.settings.model,
      project: input.project,
      settings: ready.settings,
      task: input.task,
      trigger: input.trigger,
    });
    if ('reason' in admission) {
      return refused(admission);
    }
    const { held, runId } = admission;
    const finished = execute({
      held,
      plan: { input, kind: 'groom', remote: target.remote },
      project: input.project,
      runId,
      settings: ready.settings,
      token: ready.token,
      tokenIdentity: ready.tokenIdentity,
    });
    return { finished, runId, started: true };
  };

  const startBriefRun: AgentRunner['startBriefRun'] = async (input) => {
    const ready = await runtimeReady();
    if (!ready.ready) {
      return { started: false, ...ready.refusal };
    }
    const project = await checkBriefProject(input);
    if ('reason' in project) {
      return { started: false, ...project };
    }
    const admission = await admit({
      kind: 'brief',
      model: ready.settings.briefModel,
      project: input.project,
      settings: ready.settings,
      task: null,
      trigger: input.trigger,
    });
    if ('reason' in admission) {
      return { started: false, ...admission };
    }
    const { held, runId } = admission;
    const finished = execute({
      held,
      plan: { kind: 'brief', project },
      project: input.project,
      runId,
      settings: ready.settings,
      token: ready.token,
      tokenIdentity: ready.tokenIdentity,
    });
    return { finished, runId, started: true };
  };

  /** One admitted run, from its preparation to its closed row. Never rejects. */
  const execute = async (run: AdmittedRun): Promise<RunOutcome> => {
    const { held, runId } = run;
    const { budget, dataDirectory } = run.settings;
    const runDirectory = runDirectoryFor(dataDirectory, runId);
    const abortController = new AbortController();
    let aborted: AbortReason | undefined;
    const abort = (reason: AbortReason) => {
      aborted ??= reason;
      abortController.abort();
    };
    // An owner-checked write: a lost row aborts the run; a failed write is logged.
    const owned = async (write: Promise<'held' | 'lost'>, what: string) => {
      try {
        if ((await write) === 'lost') {
          abort('lost');
        }
      } catch {
        log(`⚠ host: agent run ${runId}: the ${what} write failed`);
      }
    };
    const close = async (closing: Closing): Promise<RunOutcome> => {
      // The runner has settled on how the run closes: a cancel from here on answers ending.
      held.ended = true;
      const { brief, ...row } = closing;
      const write = await runs.close(runId, options.runnerId, row);
      return {
        // A saved brief stays saved even when the row was lost after it.
        ...(brief === undefined ? {} : { brief }),
        outcome: closing.outcome,
        runId,
        state: write === 'held' ? closing.state : 'lost',
        usage: closing.usage,
        usageSettled: closing.usageSettled,
      };
    };
    /** How a run that never reached the SDK closes: it used nothing, so failed or cancelled at zero. */
    const beforeQuery = (detail: string): Closing =>
      held.cancelled
        ? cancelledBeforeQuery(detail)
        : {
            costEstimateUsd: null,
            outcome: endedBadly({ cancelled: false, detail }),
            state: 'failed',
            usage: NO_USAGE,
            usageSettled: true,
          };
    const closeBeforeQuery = (detail: string) => close(beforeQuery(detail));
    // Heartbeats start at admission: a slow clone must not let the row go stale.
    const heartbeat = setInterval(() => {
      void owned(runs.heartbeat(runId, options.runnerId), 'heartbeat');
    }, timing.heartbeatMs);
    const meter = createUsageMeter({
      ceiling: budget.runTokens,
      perTurnOutputAllowance: PER_TURN_OUTPUT_ALLOWANCE,
      spawnAllowance: SPAWN_ALLOWANCE,
    });
    const context: StreamContext = {
      abort,
      abortController,
      aborted: () => aborted,
      close,
      meter,
      owned,
      run,
    };
    try {
      // The slot is this run's now, so no other run directory belongs to a live run.
      await sweepRunDirectories(dataDirectory, runId);
      if (held.cancelled) {
        return await close(cancelledBeforeQuery());
      }
      const paths = runPaths(runDirectory);
      if (run.plan.kind === 'groom') {
        const sync = await options.syncClone({
          credentials: options.gitCredentials,
          dataDirectory,
          log,
          project: { key: run.project, remote: run.plan.remote },
        });
        if (!sync.ok) {
          return await closeBeforeQuery(`the clone did not sync (${sync.reason}): ${sync.message}`);
        }
        for (const directory of [paths.configDirectory, paths.home, paths.tmpDirectory]) {
          await mkdir(directory, { mode: 0o700, recursive: true });
        }
        return await stream(context, groomQuery(context, run.plan.input, sync.directory));
      }
      for (const directory of [
        paths.configDirectory,
        paths.home,
        paths.tmpDirectory,
        paths.workDirectory,
      ]) {
        await mkdir(directory, { mode: 0o700, recursive: true });
      }
      const brief = await briefPrompt(run.project, run.plan.project, run.settings);
      if ('failure' in brief) {
        return await closeBeforeQuery(brief.failure);
      }
      return await stream(context, briefQuery(context, brief, paths.workDirectory));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      log(`⚠ host: agent run ${runId} faulted: ${message}`);
      const detail = `the runner faulted: ${message}`;
      // A run that faulted before its query never reached the SDK, so it is charged nothing.
      const closing: Closing = !held.queryStarted
        ? beforeQuery(detail)
        : {
            costEstimateUsd: null,
            outcome: endedBadly({ cancelled: held.cancelled, detail }),
            state: held.cancelled ? ('cancelled' as const) : ('failed' as const),
            usage: meter.streamed(),
            usageSettled: false,
          };
      try {
        return await close(closing);
      } catch {
        // The row stays running until stale recovery interrupts it.
        log(`⚠ host: agent run ${runId}: the close write failed`);
        return { ...closing, runId };
      }
    } finally {
      clearInterval(heartbeat);
      // Every close attempt has settled: landed, lost, or thrown.
      registry.delete(runId);
      // Transcripts are not kept: the run's config, home, and temp go with it.
      await removeDirectory(runDirectory, log);
    }
  };

  /** A groom run's query: the clone's reads, the reader, and the grant's writes on its task. */
  const groomQuery = (
    context: StreamContext,
    input: StartRunInput,
    cloneRoot: string,
  ): RunQuerySetup => {
    const { abort, meter, run } = context;
    const cancelled = () => run.held.cancelled;
    const { budget, dataDirectory } = run.settings;
    const gate = createAgentGate({
      cancelled,
      // Not refunded when the CLI then rejects the spawn (past its concurrency
      // limit, say): the allowance stays charged, which only errs toward stopping early.
      chargeSpawn: () => meter.chargeSpawn(),
      cloneRoot,
      dataDirectory,
      grantToolNames,
      readerAgentName: READER_AGENT,
    });
    const grant = createRunGrant({
      cancelled,
      // The owner check is the heartbeat write: it matches id, runner, and running.
      checkRow: () => runs.heartbeat(run.runId, options.runnerId),
      engine,
      onLost: () => abort('lost'),
      project: input.project,
      task: input.task,
    });
    return {
      options: buildRunOptions({
        abortController: context.abortController,
        claudePath: run.settings.claudePath,
        cloneRoot,
        gate,
        grant,
        maxTurns: budget.maxTurns,
        model: run.settings.model,
        runDirectory: runDirectoryFor(dataDirectory, run.runId),
        systemPrompt: input.brief.systemPrompt,
        token: run.token,
      }),
      prompt: input.brief.prompt,
      settle: async (closing) => closing,
      timeLimitMs: undefined,
    };
  };

  /**
   * A brief run's prompt: the project's packed page, read now, inside the
   * brief's prompt. The page time is taken before the read, so any change
   * made while the page is read counts as newer than the brief.
   */
  const briefPrompt = async (
    project: string,
    node: { title: string; description: string | null },
    runSettings: EnabledAgentSettings,
  ): Promise<{ prompt: string; pageReadAt: Date } | { failure: string }> => {
    // The writer's day is the brief schedule's, as the morning pass's is.
    const { timezone } = runSettings.briefSchedule;
    const pageReadAt = clock();
    let markdown: string;
    try {
      ({ markdown } = await engine.packedPage({ project, timeZone: timezone }));
    } catch (error) {
      if (!isEngineRefusal(error)) {
        throw error;
      }
      return { failure: `the board could not be read: ${error.message}` };
    }
    return {
      pageReadAt,
      prompt: renderBriefPrompt({
        date: pageReadAt.toLocaleDateString('en-CA', { timeZone: timezone }),
        oneLine: projectOneLine({ description: node.description, name: node.title }),
        packedPage: markdown,
        project,
      }),
    };
  };

  /**
   * A brief run's query: the brief grant's reads, the answer as structured
   * output in the brief's schema, and a time limit. A run that ends well
   * saves its answer through the Engine, whose checks are the authority; a
   * brief they refuse is not saved, and the run fails with their reasons.
   */
  const briefQuery = (
    context: StreamContext,
    brief: { prompt: string; pageReadAt: Date },
    workDirectory: string,
  ): RunQuerySetup => {
    const { run } = context;
    const { project } = run;
    const model = run.settings.briefModel;
    const gate = createBriefGate({
      cancelled: () => run.held.cancelled,
      grantToolNames: briefGrantToolNames,
    });
    const settle: RunQuerySetup['settle'] = async (closing, result) => {
      if (closing.state !== 'succeeded') {
        return { ...closing, outcome: `${closing.outcome}; no brief was saved` };
      }
      const summary = closing.outcome.replace(/^succeeded: /, '');
      const failed = (detail: string): Closing => ({
        ...closing,
        // Longer than other lines: the checks report every failure, and each one says what to fix.
        outcome: oneLine(`failed: ${detail}; no brief was saved (${summary})`, BRIEF_FAILURE_LINE),
        state: 'failed',
      });
      // A run that succeeded ended on a success result, which carries the answer.
      const answer = result.subtype === 'success' ? result.structured_output : undefined;
      if (answer === undefined) {
        return failed('the writer returned no brief');
      }
      // Saved only while the run still holds its row, as every write through a grant is.
      const row = await runs.heartbeat(run.runId, options.runnerId).catch(() => 'unknown' as const);
      if (row !== 'held') {
        if (row === 'lost') {
          context.abort('lost');
        }
        return failed('the run could not confirm it still holds its row');
      }
      try {
        const saved = await engine.saveBrief({
          brief: answer,
          model,
          page_read_at: brief.pageReadAt,
          project,
        });
        const pieces = `${saved.pieces.length} piece${saved.pieces.length === 1 ? '' : 's'}`;
        return {
          ...closing,
          brief: { id: saved.id, pieces: saved.pieces.length },
          outcome: oneLine(`succeeded: saved ${saved.id} with ${pieces} (${summary})`),
        };
      } catch (error) {
        if (isEngineRefusal(error)) {
          return failed(`the brief was refused: ${error.message}`);
        }
        // A store fault: the run still closes on the SDK's settled usage and cost.
        const message = error instanceof Error ? error.message : 'unknown error';
        log(`⚠ host: agent run ${run.runId}: the brief could not be saved: ${message}`);
        return failed(`the brief could not be saved: ${message}`);
      }
    };
    return {
      options: buildBriefRunOptions({
        abortController: context.abortController,
        claudePath: run.settings.claudePath,
        gate,
        grant: createBriefGrant({ engine, project }),
        maxTurns: BRIEF_MAX_TURNS,
        model,
        outputSchema: briefOutputSchema(project),
        runDirectory: runDirectoryFor(run.settings.dataDirectory, run.runId),
        systemPrompt: BRIEF_SYSTEM_PROMPT,
        token: run.token,
        workDirectory,
      }),
      prompt: brief.prompt,
      settle,
      timeLimitMs: timing.briefTimeLimitMs,
    };
  };

  /** Run the SDK query and settle the run. */
  const stream = async (context: StreamContext, setup: RunQuerySetup): Promise<RunOutcome> => {
    const { abort, meter, owned, run } = context;
    const { held } = run;
    const { budget } = run.settings;

    let result: SDKResultMessage | undefined;
    let tokenRejected = false;
    let failure: unknown;
    let recordedAt = Number.NEGATIVE_INFINITY;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let limit: ReturnType<typeof setTimeout> | undefined;
    // The stream has ended: a cancel from here on changes nothing, and no grace abort fires.
    const streamEnded = () => {
      held.ended = true;
      held.onCancel = undefined;
      clearTimeout(grace);
      clearTimeout(limit);
    };
    // The last check before the query: no await stands between it and the query's creation.
    if (held.cancelled) {
      return context.close(cancelledBeforeQuery());
    }
    if (context.aborted() === undefined) {
      let query: ReturnType<RunQuery> | undefined;
      try {
        held.queryStarted = true;
        query = options.query({ options: setup.options, prompt: setup.prompt });
        if (setup.timeLimitMs !== undefined) {
          limit = setTimeout(() => {
            if (result === undefined) {
              abort('time-limit');
            }
          }, setup.timeLimitMs);
        }
        // Once the query exists, a cancel gives the run its grace period to end with a result.
        held.onCancel = () => {
          grace = setTimeout(() => {
            if (result === undefined) {
              abort('cancel-grace');
            }
          }, timing.cancelGraceMs);
        };
        for await (const message of query) {
          meter.observe(message);
          if (
            message.type === 'assistant' &&
            message.error !== undefined &&
            TOKEN_REJECTIONS.has(message.error)
          ) {
            tokenRejected = true;
            connection.reject(run.tokenIdentity);
          }
          if (message.type === 'result') {
            result = message;
            held.ended = true;
            // The result is the stream's last message: a stream that hangs after it
            // must not hold the slot, so the run settles on it now.
            break;
          }
          const now = clock().getTime();
          if (result === undefined && now - recordedAt >= timing.recordEveryMs) {
            recordedAt = now;
            // The row holds streamed usage only; the allowances are the in-flight estimate's.
            await owned(runs.recordUsage(run.runId, options.runnerId, meter.streamed()), 'usage');
          }
          if (result === undefined && meter.reachedCeiling()) {
            abort('ceiling');
          }
          if (context.aborted() !== undefined) {
            break;
          }
        }
      } catch (error) {
        failure = error;
      } finally {
        // Before the close, which may throw.
        streamEnded();
        // A close that throws must not discard a result that already arrived.
        try {
          query?.close?.();
        } catch (error) {
          const message = error instanceof Error ? error.message : 'unknown error';
          log(`⚠ host: agent run ${run.runId}: the query did not close: ${message}`);
        }
      }
    }
    streamEnded();

    const settled =
      result === undefined ? undefined : settledUsage(result.modelUsage, meter.streamed());
    if (result !== undefined && settled !== undefined) {
      // The stream can hand over a result it queued just before the time limit stopped the run.
      const timedOut = context.aborted() === 'time-limit';
      return context.close(
        await setup.settle(
          {
            costEstimateUsd: Number.isFinite(result.total_cost_usd) ? result.total_cost_usd : null,
            outcome: describeResult({
              cancelled: held.cancelled,
              ceiling: budget.runTokens,
              estimate: meter.total(),
              result,
              settled,
              // A brief run cannot start readers, so its line counts none.
              spawns: run.plan.kind === 'brief' ? undefined : meter.spawns(),
              timedOutAfterMs: timedOut ? setup.timeLimitMs : undefined,
              tokenRejected,
              turns: meter.turns(),
            }),
            state: resultState({ cancelled: held.cancelled, result, timedOut, tokenRejected }),
            usage: settled,
            usageSettled: true,
          },
          result,
        ),
      );
    }
    // No valid total: the row records the streamed usage and is charged the
    // larger of that and its reservation, which is the run's ceiling.
    const unsettled = describeUnsettled({
      aborted: context.aborted(),
      cancelled: held.cancelled,
      ceiling: budget.runTokens,
      estimate: meter.total(),
      failure,
      graceMs: timing.cancelGraceMs,
      hadResult: result !== undefined,
      timeLimitMs: setup.timeLimitMs ?? 0,
      tokenRejected,
    });
    const closing: Closing = {
      costEstimateUsd: null,
      outcome: unsettled.outcome,
      state: unsettled.state,
      usage: meter.streamed(),
      usageSettled: false,
    };
    return context.close(
      run.plan.kind === 'brief' && closing.state !== 'succeeded'
        ? { ...closing, outcome: `${closing.outcome}; no brief was saved` }
        : closing,
    );
  };

  const status: AgentRunner['status'] = async () => {
    const agent = await agentState(settings, connection);
    const holder = await runs.running();
    // Stale as recovery judges it: a heartbeat strictly before the cut-off, by
    // the database clock, so a host whose own clock is off agrees with recovery.
    const staleBefore =
      holder === undefined ? 0 : Date.parse(await runs.databaseNow()) - timing.staleAfterMs;
    const held = holder === undefined ? undefined : registry.get(holder.id);
    const running =
      holder === undefined
        ? null
        : {
            ending: held?.ended ?? false,
            held: held !== undefined,
            run: holder,
            stale: new Date(holder.heartbeat_at).getTime() < staleBefore,
            stopping: held?.cancelled ?? false,
          };
    if (!settings.enabled) {
      return { agent, budget: null, managedPolicy: [], model: null, running };
    }
    const { budget } = settings;
    const day = budgetDay(clock(), budget.timezone);
    const usedTokens = await runs.tokensUsedSince(day.startedAt.toISOString());
    return {
      agent,
      budget: {
        dailyTokens: budget.dailyTokens,
        remainingTokens: remainingTokens({ dailyTokens: budget.dailyTokens, usedTokens }),
        resetsAt: day.resetsAt,
        runTokens: budget.runTokens,
        timezone: budget.timezone,
        usedTokens,
      },
      managedPolicy: await managedPolicy(),
      model: settings.model,
      running,
    };
  };

  const cancelRun: AgentRunner['cancelRun'] = async (runId) => {
    // The registry first, with no await before it.
    const held = registry.get(runId);
    if (held !== undefined) {
      if (held.ended) {
        return { answer: 'ending' };
      }
      if (!held.cancelled) {
        held.cancelled = true;
        held.onCancel?.();
      }
      return { answer: 'cancelling' };
    }
    const row = await runs.get(runId);
    if (row === undefined) {
      return { answer: 'unknown' };
    }
    if (row.state !== 'running') {
      return { answer: 'ended', state: row.state };
    }
    if (row.runner === options.runnerId) {
      return { answer: 'closing' };
    }
    // Stale as recovery judges it: a heartbeat strictly before the cut-off, by
    // the database clock.
    if (
      new Date(row.heartbeat_at).getTime() <
      Date.parse(await runs.databaseNow()) - timing.staleAfterMs
    ) {
      return { answer: 'stale' };
    }
    return { answer: 'another-host' };
  };

  return {
    cancelRun,
    runtimeReady: async () => (await runtimeReady()).ready,
    startBriefRun,
    startRun,
    status,
  };
}
