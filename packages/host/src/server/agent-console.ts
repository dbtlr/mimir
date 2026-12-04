import type { Engine } from '@mimir/contract';
import { chargedTokens } from '@mimir/core';
import type { Run, RunStore } from '@mimir/core';

import { isEngineRefusal } from '../api/errors';
import type {
  AgentActivity,
  AgentConsole,
  AgentRunView,
  BriefRefusal,
  BriefRunCard,
  BriefRunView,
  BriefStartResult,
  GroomCancelResult,
  GroomCard,
  GroomRefusal,
  GroomStartResult,
  OtherRunView,
  SlotHolderView,
} from './agent-console-states';
import { CONSOLE_CANCEL_OUTCOME } from './agent-runner';
import type {
  AgentRunner,
  AgentStatus,
  BriefRunRefusal,
  CancelRunResult,
  RunningRun,
  RunOutcome,
  RunRefusal,
  RuntimeRefusal,
  SlotHolder,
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
  /** The task's last ended run, for its card, and the project's latest brief run, for its Brief tab. */
  runs: Pick<RunStore, 'lastEnded' | 'latestBrief'>;
  /** Reads the project's remote and the running run's task title. */
  engine: Pick<Engine, 'getNode'>;
  log: (line: string) => void;
};

// Fails to compile when the runner gains a refusal reason the console does not read.
const coversEveryRefusal: Exclude<RunRefusal['reason'], GroomRefusal['reason']> extends never
  ? true
  : false = true;
void coversEveryRefusal;
const coversEveryBriefRefusal: Exclude<
  BriefRunRefusal['reason'],
  BriefRefusal['reason']
> extends never
  ? true
  : false = true;
void coversEveryBriefRefusal;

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

/**
 * The running run when it is of another kind than groom, as the groom views
 * name it; null when nothing runs or a groom run does.
 */
function otherRunView(running: RunningRun | null): OtherRunView | null {
  if (running === null || running.run.kind !== 'brief') {
    return null;
  }
  const { run, stale } = running;
  return {
    id: run.id,
    kind: 'brief',
    project: run.project,
    stale,
    startedAt: new Date(run.started_at),
  };
}

/** The run a busy refusal names, or null when it ended or is a groom run with no task. */
function slotHolderView(running: SlotHolder | null): SlotHolderView | null {
  if (running === null) {
    return null;
  }
  const startedAt = new Date(running.startedAt);
  if (running.kind === 'brief') {
    return { id: running.id, kind: 'brief', project: running.project, startedAt };
  }
  return running.task === null
    ? null
    : { id: running.id, kind: 'groom', startedAt, task: running.task };
}

/** A brief run row as the Brief tab shows it; `stale` comes from the runner's status. */
function briefRunView(run: Run, stale: boolean): BriefRunView {
  return {
    endedAt: run.ended_at === null ? null : new Date(run.ended_at),
    id: run.id,
    outcome: run.outcome,
    stale,
    startedAt: new Date(run.started_at),
    state: run.state,
    trigger: run.trigger,
  };
}

/** The run holding the slot as a busy refusal names it, from the runner's status. */
function holderOf(running: RunningRun): SlotHolder {
  const { run } = running;
  return {
    id: run.id,
    kind: run.kind,
    project: run.project,
    startedAt: run.started_at,
    task: run.task,
  };
}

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

/** A refusal every run kind shares, with its instants as `Date`s. */
function runtimeRefusal(
  refusal: RuntimeRefusal,
): Exclude<
  BriefRefusal,
  { reason: 'brief-names-task' | 'project-not-found' | 'project-archived' | 'brief-off' }
> {
  switch (refusal.reason) {
    case 'unconfigured':
    case 'disconnected': {
      return { reason: refusal.reason };
    }
    case 'misconfigured': {
      return { problem: refusal.problem, reason: 'misconfigured', setting: refusal.setting };
    }
    case 'managed-policy': {
      return { paths: refusal.paths, reason: 'managed-policy' };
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
      return { reason: 'busy', running: slotHolderView(refusal.running) };
    }
    default: {
      const _exhaustive: never = refusal;
      return _exhaustive;
    }
  }
}

/** The runner's refusal of a groom run with its instants as `Date`s, and without the `started` flag. */
function groomRefusal(refusal: RunRefusal): GroomRefusal {
  switch (refusal.reason) {
    case 'task-not-found':
    case 'no-remote': {
      return { reason: refusal.reason };
    }
    case 'task-not-todo': {
      return { lifecycle: refusal.lifecycle, reason: 'task-not-todo' };
    }
    default: {
      return runtimeRefusal(refusal);
    }
  }
}

/** The runner's refusal of a brief run with its instants as `Date`s, and without the `started` flag. */
function briefRefusal(refusal: BriefRunRefusal): BriefRefusal {
  switch (refusal.reason) {
    case 'brief-names-task':
    case 'project-not-found':
    case 'project-archived':
    case 'brief-off': {
      return { reason: refusal.reason };
    }
    default: {
      return runtimeRefusal(refusal);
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
  const logOutcome = async (record: string, finished: Promise<RunOutcome>) => {
    const { outcome, runId, state } = await finished;
    log(`host: agent run ${runId} on ${record} (${state}): ${outcome}`);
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
      otherRun: otherRunView(ready.running),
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

  const startBrief: AgentConsole['startBrief'] = async (target): Promise<BriefStartResult> => {
    const start = await agent.startBriefRun({
      kind: 'brief',
      project: target.project,
      trigger: 'console',
    });
    if (!start.started) {
      return { refusal: briefRefusal(start), state: 'refused' };
    }
    // Not awaited: the start answers now, and the run settles in the background.
    void logOutcome(target.project, start.finished);
    return { runId: start.runId, state: 'started' };
  };

  const briefRun: AgentConsole['briefRun'] = async (target): Promise<BriefRunCard> => {
    const status = await agent.status();
    const { agent: state } = status;
    if (state.state === 'unconfigured') {
      return { state: 'unconfigured' };
    }
    if (state.state === 'misconfigured' || state.state === 'disconnected') {
      return { reason: state.state, state: 'unavailable' };
    }
    if (status.managedPolicy.length > 0) {
      return { reason: 'managed-policy', state: 'unavailable' };
    }
    const ready = configured(status);
    if (ready === null) {
      return { state: 'unconfigured' };
    }
    const latest = await runs.latestBrief(target.project);
    const holder = status.running;
    const holdsSlot = holder !== null && latest !== undefined && holder.run.id === latest.id;
    return {
      budget: ready.budget,
      latest: latest === undefined ? null : briefRunView(latest, holdsSlot && holder.stale),
      otherRun:
        holder === null || holdsSlot || holder.stale ? null : slotHolderView(holderOf(holder)),
      state: 'ready',
    };
  };

  return { activity, briefRun, cancelGroom, card, startBrief, startGroom };
}
