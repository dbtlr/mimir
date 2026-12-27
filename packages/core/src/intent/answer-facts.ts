import type { ReviewReport, WorkNeedsYouRow } from '@mimir/contract';

import { isNodeSettled, walkInheritedDependents, walkWaitingDependents } from '../derive';
import type { DerivationSet } from '../derive';
import type { Node } from '../model';
import { taskKindOf } from './inbox';
import { buildAwaitingOn } from './view';

/*
 * What the operator's answer to a needs-you task does: the tasks it releases
 * and what a question's task still waits on. The inbox and the review read both
 * take these facts from here, so they cannot differ.
 */

/**
 * The distinct unfinished tasks that wait on this one, by its own edges or an
 * ancestor's. A waiting phase or initiative stands for the unfinished tasks
 * under it.
 */
export function heldUpBy(set: DerivationSet, node: Node): string[] {
  const held = new Set<string>();
  const hold = (dependent: Node): void => {
    if (dependent.type !== 'task') {
      (set.childrenByParent.get(dependent.id) ?? []).forEach(hold);
    } else if (!isNodeSettled(set, dependent)) {
      held.add(dependent.id);
    }
  };
  for (const dependent of walkWaitingDependents(set, node)) {
    hold(dependent);
  }
  for (const { dependent } of walkInheritedDependents(set, node)) {
    hold(dependent);
  }
  return [...held];
}

/** The unsettled prerequisites, own and inherited, a question's task still waits on. */
export const stillAwaits = (set: DerivationSet, id: string): string[] =>
  buildAwaitingOn(set, id).map((ref) => ref.id);

/** Each needs-you task's facts, in the order of its rows. */
export function taskFactsOf(
  set: DerivationSet,
  rows: readonly WorkNeedsYouRow[],
): ReviewReport['needsYouFacts']['tasks'] {
  return rows.flatMap((row): ReviewReport['needsYouFacts']['tasks'] => {
    if (row.kind !== 'task') {
      return [];
    }
    const { id } = row.task;
    if (row.reason === 'needs_answers') {
      return [{ awaitingOn: stillAwaits(set, id), heldUp: null, id }];
    }
    const node = set.nodeById.get(id);
    const heavy = node !== undefined && taskKindOf(set, node, row.reason) === 'blocked_holding';
    return [{ awaitingOn: [], heldUp: heavy ? heldUpBy(set, node) : null, id }];
  });
}
