// Shared test fixtures module, not a test body.
// oxlint-disable vitest/require-hook
import type { EngineNode } from '@mimir/contract';

import type {
  FrontierTask,
  NeedsYouTask,
  NowTask,
  ReviewReport,
  ShippedTask,
  WorkReport,
} from '../api/view-queries';
import { FIXTURE_AT, engineNode } from './engine-fixtures';

/*
 * Engine-shaped composite pages: the review report and the work report as the
 * console's Engine methods return them, with `Date` instants. The row builders
 * wrap a task the way the Engine's rows do (`{ task, ...row fields }`).
 */

/** A work page with every section empty; override the ones a case fills. */
export function engineWork(overrides: Partial<WorkReport> = {}): WorkReport {
  return {
    frontier: { nextToUnlock: [], runnable: [], toGroom: [], waitingOnOthers: [] },
    goingCold: [],
    needsYou: [],
    now: [],
    scope: { id: 'MMR', kind: 'project', title: 'Mimir' },
    shipped: [],
    ...overrides,
  };
}

/** Home's review report with nothing in it; override the parts a case fills. */
export function engineReview(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    needsYou: [],
    needsYouFacts: { bundles: [], deliveries: [], tasks: [] },
    now: [],
    projects: [],
    queue: [],
    shipped: [],
    ...overrides,
  };
}

type TaskFields = Partial<EngineNode> & Pick<EngineNode, 'status'>;

/** A task record as a work row carries it. */
export function workTask(overrides: TaskFields): EngineNode {
  return engineNode({
    deps: { awaitingOn: [], blocking: [], dependsOn: [] },
    hold: 'none',
    lifecycle: 'todo',
    parent: 'MMR-1',
    type: 'task',
    ...overrides,
  });
}

/** A task that needs the operator. */
export function needsYouRow(
  overrides: TaskFields,
  reason: NeedsYouTask['reason'],
  row: Partial<Omit<NeedsYouTask, 'task' | 'reason'>> = {},
): NeedsYouTask {
  return { kind: 'task', question: null, reason, stale: false, task: workTask(overrides), ...row };
}

/** A task in progress. */
export function nowRow(
  overrides: Partial<EngineNode> = {},
  row: Partial<Omit<NowTask, 'task'>> = {},
): NowTask {
  return {
    latestNote: null,
    scratchpads: [],
    stale: false,
    startedAt: FIXTURE_AT,
    submittedAt: overrides.status === 'under_review' ? FIXTURE_AT : null,
    task: workTask({ status: 'in_progress', ...overrides }),
    ...row,
  };
}

/** A task on the frontier. */
export function frontierRow(
  overrides: TaskFields,
  row: Partial<Omit<FrontierTask, 'task'>> = {},
): FrontierTask {
  return { awaitingOn: [], stale: false, task: workTask(overrides), ...row };
}

/** A task that finished inside the shipped window. */
export function shippedRow(
  overrides: Partial<EngineNode> & { id?: string },
  finishedAt: Date,
  row: Partial<Omit<ShippedTask, 'task' | 'finishedAt'>> = {},
): ShippedTask {
  return {
    abandonReason: null,
    finishedAt,
    stale: false,
    task: workTask({ status: 'done', ...overrides }),
    ...row,
  };
}

/** A work-page row tagged with its project, as the review report lists it. */
export function tagged<R extends { task: EngineNode }>(row: R): R & { project: string } {
  return { ...row, project: row.task.id.split('-')[0] ?? 'MMR' };
}

/**
 * A project's row in the review report. `triage` defaults to the sum of the
 * `untriaged`, `goingCold`, and `findings` counts given, as the Engine sets it.
 */
export function stripRow(
  ref: { key: string; name: string },
  counts: Partial<ReviewReport['projects'][number]> = {},
): ReviewReport['projects'][number] {
  const { findings = 0, goingCold = 0, untriaged = 0 } = counts;
  return {
    ...ref,
    findings,
    goingCold,
    inFlight: 0,
    live: 0,
    needsYou: 0,
    runnable: 0,
    toGroom: 0,
    triage: untriaged + goingCold + findings,
    untriaged,
    waitingOnOthers: 0,
    ...counts,
  };
}
