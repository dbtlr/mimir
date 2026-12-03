import type { Engine } from '@mimir/contract';
import { chargedTokens } from '@mimir/core';
import type { Run, RunStore } from '@mimir/core';

import { isEngineRefusal } from '../api/errors';
import type {
  AgentActivity,
  AgentConsole,
  AgentRunView,
  GroomCancelResult,
  GroomCard,
  GroomRefusal,
  GroomStartResult,
} from './agent-console-states';
import { CONSOLE_CANCEL_OUTCOME } from './agent-runner';
import type {
  AgentRunner,
  AgentStatus,
  CancelRunResult,
  RunningRun,
  RunOutcome,
  RunRefusal,
} from './agent-runner';
import { usageTotal } from './agent-usage';
import { usableRemote } from './clones';
import { groomableTarget, groomBrief } from './groom-brief';

/*
 * The console's agent surface (ADR 0041, MMR-633), beside the Engine like the
 * T3 adapter: the runner's status and refusals as the console's tagged
 * states. A start answers once the run is admitted; the run settles in the
 * background and its outcome goes to the host's log.
 */

export type AgentConsoleOptions = {
  agent: AgentRunner;
  /** The task's last ended run, for its card. */
  runs: Pick<RunStore, 'lastEnded'>;
  /** Reads the project's remote and the running run's task title. */
  engine: Pick<Engine, 'getNode'>;
  log: (line: string) => void;
};

// Fails to compile when the runner gains a refusal reason the console does not read.
const coversEveryRefusal: Exclude<RunRefusal['reason'], GroomRefusal['reason']> extends never
  ? true
  : false = true;
void coversEveryRefusal;

/**
 * What the outcome line of a run stopped from the console says after the
 * console's prefix, without the separator or the parentheses around a usage
 * summary; null when it says nothing more.
 */
function stopDetail(outcome: string): string | null {
  const rest = outcome
    .slice(CONSOLE_CANCEL_OUTCOME.length)
    .replace(/^[\s;]+/, '')
    .replace(/^\((.*)\)$/, '$1');
  return rest === '' ? null : rest;
}

/**
 * Whether a run is one the console's groom views show. A run of another kind
 * has no view yet, so those views treat it as not theirs to show.
 */
const isGroomRun = (run: Run): run is Run & { kind: 'groom'; task: string } =>
  run.kind === 'groom' && run.task !== null;

/** One groom run row as the console shows it; an ended run is never stopping or cancellable. */
function runView(
  run: Run & { kind: 'groom'; task: string },
  flags: { stale: boolean; stopping: boolean; cancellable: boolean },
): AgentRunView {
  const { cancellable, stale, stopping } = flags;
  const { task } = run;
  // A ceiling stop also ends `cancelled`; only the console's prefix tells them apart.
  const stoppedFromConsole =
    run.state === 'cancelled' && (run.outcome?.startsWith(CONSOLE_CANCEL_OUTCOME) ?? false);
  return {
    cancellable,
    chargedTokens: chargedTokens(run),
    endedAt: run.ended_at === null ? null : new Date(run.ended_at),
    heartbeatAt: new Date(run.heartbeat_at),
    id: run.id,
    kind: 'groom',
    model: run.model,
    outcome: run.outcome,
    project: run.project,
    reservedTokens: run.reserved_tokens,
    stale,
    startedAt: new Date(run.started_at),
    state: run.state,
    stopDetail: stoppedFromConsole && run.outcome !== null ? stopDetail(run.outcome) : null,
    stoppedFromConsole,
    stopping,
    task,
    usedTokens: usageTotal({
      cacheReadTokens: run.cache_read_tokens,
      cacheWriteTokens: run.cache_write_tokens,
      inputTokens: run.input_tokens,
      outputTokens: run.output_tokens,
    }),
  };
}

/**
 * The running run as the console shows it, with what this process's registry
 * knows of it; null when nothing runs or the running run is not a groom run.
 */
const runningView = (running: RunningRun | null) =>
  running === null || !isGroomRun(running.run)
    ? null
    : runView(running.run, {
        cancellable: running.held && !running.ending && !running.stopping && !running.stale,
        stale: running.stale,
        stopping: running.stopping,
      });

/** The runner's cancel answer as the console reads it. */
function groomCancel(answer: CancelRunResult): GroomCancelResult {
  switch (answer.answer) {
    case 'cancelling':
    case 'ending':
    case 'unknown':
    case 'closing':
    case 'stale':
    case 'another-host': {
      return { state: answer.answer };
    }
    case 'ended': {
      return { runState: answer.state, state: 'ended' };
    }
    default: {
      const _exhaustive: never = answer;
      return _exhaustive;
    }
  }
}

/** The runner's refusal with its instants as `Date`s, and without the `started` flag. */
function groomRefusal(refusal: RunRefusal): GroomRefusal {
  switch (refusal.reason) {
    case 'unconfigured':
    case 'disconnected':
    case 'task-not-found':
    case 'no-remote': {
      return { reason: refusal.reason };
    }
    case 'misconfigured': {
      return { problem: refusal.problem, reason: 'misconfigured', setting: refusal.setting };
    }
    case 'managed-policy': {
      return { paths: refusal.paths, reason: 'managed-policy' };
    }
    case 'task-not-todo': {
      return { lifecycle: refusal.lifecycle, reason: 'task-not-todo' };
    }
    case 'budget': {
      return {
        dailyTokens: refusal.dailyTokens,
        reason: 'budget',
        resetsAt: refusal.resetsAt,
        runTokens: refusal.runTokens,
        timezone: refusal.timezone,
        usedTokens: refusal.usedTokens,
      };
    }
    case 'busy': {
      // A holder with no task is not a groom run, so the console names no holder.
      const { running } = refusal;
      if (running === null || running.task === null) {
        return { reason: 'busy', running: null };
      }
      return {
        reason: 'busy',
        running: { id: running.id, startedAt: new Date(running.startedAt), task: running.task },
      };
    }
    default: {
      const _exhaustive: never = refusal;
      return _exhaustive;
    }
  }
}

/** The status, or null while agent runs are unconfigured, including a ready state with no budget. */
function configured(status: AgentStatus) {
  const { agent, budget, model } = status;
  return agent.state === 'ready' && budget !== null && model !== null
    ? { budget, model, running: status.running, tokenModifiedAt: agent.tokenModifiedAt }
    : null;
}

/** Create the console's agent surface. `openHost` builds one beside the runner. */
export function createAgentConsole(options: AgentConsoleOptions): AgentConsole {
  const { agent, engine, log, runs } = options;

  /** A node's field through `read`, or null when the Engine refuses the lookup. */
  const lookup = async <T>(
    id: string,
    read: (node: Awaited<ReturnType<Engine['getNode']>>) => T,
  ) => {
    try {
      return read(await engine.getNode({ facets: [], id }));
    } catch (error) {
      if (isEngineRefusal(error)) {
        return null;
      }
      throw error;
    }
  };

  const hasRemote = async (project: string) =>
    (await lookup(project, (node) => usableRemote(node.remote))) ?? false;

  /** Log the run's outcome line once it settles; `finished` never rejects. */
  const logOutcome = async (task: string, finished: Promise<RunOutcome>) => {
    const { outcome, runId, state } = await finished;
    log(`host: agent run ${runId} on ${task} (${state}): ${outcome}`);
  };

  const lastRun = async (target: { project: string; task: string }) => {
    const run = await runs.lastEnded(target.task);
    return run === undefined || run.project !== target.project || !isGroomRun(run)
      ? null
      : runView(run, { cancellable: false, stale: false, stopping: false });
  };

  const card: AgentConsole['card'] = async (target): Promise<GroomCard> => {
    const status = await agent.status();
    const { agent: state } = status;
    if (state.state === 'misconfigured') {
      return { problem: state.problem, setting: state.setting, state: 'misconfigured' };
    }
    if (state.state === 'disconnected') {
      return {
        reason: state.reason,
        state: 'disconnected',
        tokenModifiedAt: state.tokenModifiedAt,
      };
    }
    const ready = configured(status);
    if (ready === null) {
      return { state: 'unconfigured' };
    }
    // Shown before a click: a start would be refused on it.
    if (status.managedPolicy.length > 0) {
      return { paths: status.managedPolicy, state: 'managed-policy' };
    }
    return {
      budget: ready.budget,
      hasRemote: await hasRemote(target.project),
      lastRun: await lastRun(target),
      model: ready.model,
      running: runningView(ready.running),
      state: 'ready',
      tokenModifiedAt: ready.tokenModifiedAt,
    };
  };

  const activity: AgentConsole['activity'] = async (): Promise<AgentActivity> => {
    const ready = configured(await agent.status());
    const running = ready === null ? null : runningView(ready.running);
    if (running === null) {
      return { running: null };
    }
    return { running: { ...running, taskTitle: await lookup(running.task, (node) => node.title) } };
  };

  const startGroom: AgentConsole['startGroom'] = async (target): Promise<GroomStartResult> => {
    // The brief carries the ids, so ids that are not a task in its project never reach a run.
    if (!groomableTarget(target)) {
      return { refusal: { reason: 'task-not-found' }, state: 'refused' };
    }
    const start = await agent.startRun({
      brief: groomBrief(target),
      kind: 'groom',
      project: target.project,
      task: target.task,
      trigger: 'console',
    });
    if (!start.started) {
      return { refusal: groomRefusal(start), state: 'refused' };
    }
    // Not awaited: the start answers now, and the run settles in the background.
    void logOutcome(target.task, start.finished);
    return { runId: start.runId, state: 'started' };
  };

  const cancelGroom: AgentConsole['cancelGroom'] = async (target) =>
    groomCancel(await agent.cancelRun(target.runId));

  return { activity, cancelGroom, card, startGroom };
}
