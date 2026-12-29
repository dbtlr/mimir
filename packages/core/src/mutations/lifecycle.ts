import type { TaskRuleChanges } from '@mimir/contract';

import { closeoutAgreement, closeoutReason, requireAgreement } from '../agreements/gates';
import type { AgreementReport } from '../agreements/gates';
import { leaveOnAbandon, refuseMember, refuseMemberDone } from '../deliveries/membership';
import { conflict, validation } from '../errors';
import { checkNeeded } from '../guidance/refusals';
import { uncovered, uncoveredReason } from '../guidance/rule-changes';
import { guidanceHold } from '../guidance/task-standing';
import type { CheckedVerb } from '../guidance/task-standing';
import { RELEASED_HOLD } from '../hold-release';
import type { Node } from '../model';
import { appendRank, isRankable } from '../rank';
import type { NodePatch, Store, StoreWriter } from '../store';
import { now } from '../time';
import { logTransition, reloadNode, requireTask, stamp } from './common';
import {
  applyHandlePatch,
  clearHandles,
  clearToTodo,
  handlesOf,
  validateAssignment,
} from './handles';
import type { HandleFields, MainHandleFields } from './handles';

/**
 * Lifecycle verbs run their guard, patch, handle echo, and timestamp in one
 * transaction. Queue reserves a todo task for a run; start claims todo work or
 * preserves the main conversation while attaching an optional whole-task worker. Both preserve rank.
 * Unqueue clears the reservation handles and preserves rank. Terminal verbs
 * clear handles and rank; submit/stage/return retain handles through human review.
 * Terminal verbs also release any hold (MMR-616): a terminal task has no hold,
 * so a finished task never reads as blocked or parked and a reopen never
 * revives a stale one. The release logs its own hold row just before the
 * lifecycle row, as every hold change does.
 */

/** Log the release of a held task's hold, ahead of the terminal move that forces it. */
async function logTerminalRelease(w: StoreWriter, task: Node): Promise<void> {
  if (task.hold === 'none' || task.hold === null) {
    return;
  }
  await logTransition(w, {
    from_value: task.hold,
    kind: 'hold',
    node_id: task.id,
    to_value: 'none',
  });
}

/**
 * Refuse a verb that needs a check of the task it moves (docs/schema/task-checks.md). It
 * reads the rules in the verb's transaction, so an approval lands wholly before or after.
 */
async function requireCheck(w: StoreWriter, verb: CheckedVerb, task: Node): Promise<void> {
  const { id, project_id } = task;
  const standing = (await w.loadTaskStandings(project_id, [id])).get(id);
  const hold = standing === undefined ? null : guidanceHold(verb, standing);
  if (hold !== null) {
    throw checkNeeded(id, verb, hold);
  }
}

/** What no check covers on accepted tasks of one project, in the transaction that finishes them. */
export const uncoveredIn = async (
  w: StoreWriter,
  project: string,
  tasks: readonly Node[],
): Promise<TaskRuleChanges[]> =>
  uncovered(
    await w.loadTaskStandings(
      project,
      tasks.map(({ id }) => id),
    ),
  );

/** The exact task state a caller used to decide whether ambient main identity could be filled. */
export type StartExpectation = Pick<Node, 'lifecycle' | 'harness' | 'session'>;

/**
 * Begin work, preserving main identity. A queued task keeps its host and branch
 * (the reservation may name where the run already lives) unless the started task
 * has a worker once the start's handles are applied and normalized; a worker is
 * a distinct agent with unknown context, so it resets them. A host or branch the
 * start supplies replaces the stored one either way.
 */
export async function startTask(
  store: Store,
  id: string,
  handles: HandleFields = {},
  expectation?: StartExpectation,
): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (
      expectation !== undefined &&
      (task.lifecycle !== expectation.lifecycle ||
        task.harness !== expectation.harness ||
        task.session !== expectation.session)
    ) {
      throw conflict(
        'task ownership changed before start',
        'read the task again before deciding its main assignment',
      );
    }
    if (task.lifecycle !== 'todo' && task.lifecycle !== 'queued') {
      throw validation(`only a todo or queued task can be started (is ${String(task.lifecycle)})`);
    }
    const patch: NodePatch = { lifecycle: 'in_progress' };
    applyHandlePatch(patch, handles);
    for (const key of ['harness', 'session'] as const) {
      if (task[key] !== null && patch[key] !== undefined && patch[key] !== task[key]) {
        throw validation(
          `start preserves the main ${key}`,
          'use workerHarness/workerSession (--worker-harness/--worker-session) for a whole-task worker, or update for explicit main takeover',
        );
      }
    }
    validateAssignment(patch, task);
    if (task.lifecycle === 'queued' && { ...task, ...patch }.worker_session !== null) {
      patch.branch ??= null;
      patch.host ??= null;
    }
    await requireCheck(w, 'start', task);
    await requireAgreement(w, task, 'start');
    await w.updateNode(id, patch);
    await logTransition(w, {
      from_value: task.lifecycle,
      handles: handlesOf(await reloadNode(w, id)),
      kind: 'lifecycle',
      node_id: id,
      to_value: 'in_progress',
    });
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

/** Reserve a todo task for its main conversation or workflow. */
export async function queueTask(
  store: Store,
  id: string,
  handles: MainHandleFields = {},
): Promise<Node> {
  return store.transact((w) => queueTaskInTransaction(w, id, handles));
}

export async function queueTaskInTransaction(
  w: StoreWriter,
  id: string,
  handles: MainHandleFields,
) {
  const task = await requireTask(w, id);
  await refuseMember(w, task);
  if (task.lifecycle !== 'todo') {
    throw validation(`only a todo task can be queued (is ${String(task.lifecycle)})`);
  }
  if (task.hold !== 'none') {
    throw validation(`cannot queue a ${String(task.hold)} task`);
  }
  const patch: NodePatch = { lifecycle: 'queued' };
  clearHandles(patch, task);
  applyHandlePatch(patch, handles);
  if (typeof patch.session !== 'string' || patch.session.trim() === '') {
    throw validation('queue requires a nonblank session');
  }
  await w.updateNode(id, patch);
  await logTransition(w, {
    from_value: 'todo',
    handles: handlesOf(await reloadNode(w, id)),
    kind: 'lifecycle',
    node_id: id,
    to_value: 'queued',
  });
  await stamp(w, id);
  return reloadNode(w, id);
}

/** Cancel a reservation, retaining its rank and recording the cleared run handles. */
export async function unqueueTask(store: Store, id: string, reason?: string): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (task.lifecycle !== 'queued') {
      throw validation(`only a queued task can be unqueued (is ${String(task.lifecycle)})`);
    }
    if (reason === undefined || reason.trim() === '') {
      throw validation('unqueue requires a nonblank reason');
    }
    await clearToTodo(w, task, reason);
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

export async function submitTask(store: Store, id: string): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (task.lifecycle !== 'in_progress') {
      throw validation(
        `only an in_progress task can be submitted for review (is ${String(task.lifecycle)})`,
      );
    }
    await requireAgreement(w, task, 'submit');
    await w.updateNode(id, { lifecycle: 'under_review', rank: null });
    await logTransition(w, {
      from_value: 'in_progress',
      kind: 'lifecycle',
      node_id: id,
      to_value: 'under_review',
    });
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

/**
 * Mark a reviewed task's code accepted on its branch but not yet on `main`
 * (MMR-675). Only `under_review` can be staged; like submit it clears rank,
 * keeps every owner handle, and applies no hold check.
 */
export async function stageTask(store: Store, id: string): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (task.lifecycle !== 'under_review') {
      const unsubmitted = ['todo', 'queued', 'in_progress'].includes(String(task.lifecycle));
      throw validation(
        `only an under_review task can be staged (is ${String(task.lifecycle)})`,
        unsubmitted ? 'submit the task for review first' : undefined,
      );
    }
    await requireCheck(w, 'stage', task);
    await requireAgreement(w, task, 'stage');
    await w.updateNode(id, { lifecycle: 'staged', rank: null });
    await logTransition(w, {
      from_value: 'under_review',
      kind: 'lifecycle',
      node_id: id,
      to_value: 'staged',
    });
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

export async function returnTask(store: Store, id: string, reason?: string): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (task.lifecycle !== 'under_review' && task.lifecycle !== 'staged') {
      throw validation(
        `only an under_review or staged task can be returned (is ${String(task.lifecycle)})`,
      );
    }
    // Re-enter the rankable set at the bottom (a return is a natural re-triage
    // point), unless a hold keeps the task out of it: the release
    // that lifts the hold appends the rank then.
    const rank = isRankable('in_progress', task.hold) ? await appendRank(w, task.project_id) : null;
    await w.updateNode(id, { lifecycle: 'in_progress', rank });
    await logTransition(w, {
      from_value: task.lifecycle,
      kind: 'lifecycle',
      node_id: id,
      reason: reason ?? null,
      to_value: 'in_progress',
    });
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

/** A finished task; one that was staged says what no check of it covered. */
export type CompletedTask = Node & AgreementReport & { rule_changes?: TaskRuleChanges[] };

/**
 * Finish a task. One that was never staged needs a check, because nothing else accepted it.
 * A staged one is accepted already, so a rule that changed since is recorded and not refused.
 */
export async function completeTask(store: Store, id: string): Promise<CompletedTask> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (task.lifecycle === 'done' || task.lifecycle === 'abandoned') {
      throw validation(`task is already ${task.lifecycle}`);
    }
    await refuseMemberDone(w, task);
    if (task.lifecycle !== 'staged') {
      await requireCheck(w, 'done', task);
    }
    if (task.lifecycle !== 'under_review' && task.lifecycle !== 'staged') {
      await requireAgreement(w, task, 'done');
      return completeTaskInTransaction(w, task);
    }
    const report = await closeoutAgreement(w, task.project_id, task.id);
    const rules =
      task.lifecycle === 'staged' ? await uncoveredIn(w, task.project_id, [task]) : undefined;
    const reason = closeoutReason(uncoveredReason(rules ?? []), report);
    const done = await completeTaskInTransaction(w, task, reason);
    return { ...done, ...report, ...(rules && { rule_changes: rules }) };
  });
}

/** Complete a task already checked by done or by the atomic delivery land. */
export async function completeTaskInTransaction(
  w: StoreWriter,
  task: Node,
  reason: string | null = null,
): Promise<Node> {
  const id = task.id;
  const patch: NodePatch = {
    ...RELEASED_HOLD,
    completed_at: now(),
    lifecycle: 'done',
    rank: null,
  };
  const handles = clearHandles(patch, task);
  await w.updateNode(id, patch);
  await logTerminalRelease(w, task);
  await logTransition(w, {
    from_value: task.lifecycle,
    handles,
    kind: 'lifecycle',
    node_id: id,
    reason,
    to_value: 'done',
  });
  await stamp(w, id);
  return reloadNode(w, id);
}

export async function abandonTask(store: Store, id: string, reason?: string): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (task.lifecycle === 'done' || task.lifecycle === 'abandoned') {
      throw validation(`task is already ${task.lifecycle}`);
    }
    await leaveOnAbandon(w, task);
    const patch: NodePatch = { ...RELEASED_HOLD, lifecycle: 'abandoned', rank: null };
    const handles = clearHandles(patch, task);
    await w.updateNode(id, patch);
    await logTerminalRelease(w, task);
    await logTransition(w, {
      from_value: task.lifecycle,
      handles,
      kind: 'lifecycle',
      node_id: id,
      reason: reason ?? null,
      to_value: 'abandoned',
    });
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

/**
 * Reopen a terminal task (MMR-104) — the deliberate correction path. `done` or
 * `abandoned` → `in_progress`, re-entering the rankable set at the bottom (a
 * reopen is a natural re-triage point, like `return`) and clearing
 * `completed_at`. The reason rides the transition-log row. Append-only: the
 * original done/abandon transition is preserved, so the full trail survives.
 * `done` stays a trusted terminal — prevention of premature-done is the
 * `submit`/`under_review` gate, not a casual reopen.
 */
export async function reopenTask(store: Store, id: string, reason?: string): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (task.lifecycle !== 'done' && task.lifecycle !== 'abandoned') {
      throw validation(
        `only a done or abandoned task can be reopened (is ${String(task.lifecycle)})`,
      );
    }
    // An abandoned task may never have been started, so its reopen is held like a start.
    if (task.lifecycle === 'abandoned') {
      await requireCheck(w, 'reopen', task);
    }
    await requireAgreement(w, task, 'reopen');
    // re-enter the rankable set at the bottom (a reopen is a natural re-triage point)
    const rank = await appendRank(w, task.project_id);
    // A terminal row reads unheld, but a process that started before migration
    // 0011 ran can still have stored a hold on it; writing the released fields
    // keeps that residue from reviving here (MMR-616).
    // A reopened task is no longer the landing its reference recorded, so the
    // reference clears; rejoining goes through the join rules. A
    // landed delivery takes no write, so no member row is logged.
    await w.updateNode(id, {
      ...RELEASED_HOLD,
      completed_at: null,
      delivery: null,
      lifecycle: 'in_progress',
      rank,
    });
    await logTransition(w, {
      from_value: task.lifecycle,
      kind: 'lifecycle',
      node_id: id,
      reason: reason ?? null,
      to_value: 'in_progress',
    });
    await stamp(w, id);
    return reloadNode(w, id);
  });
}
