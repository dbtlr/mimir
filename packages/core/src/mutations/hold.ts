import type { BlockOwner, Hold } from '@mimir/contract';

import { defaultBlockOwner } from '../block-owner';
import { validation } from '../errors';
import { RELEASED_HOLD } from '../hold-release';
import type { Node } from '../model';
import { appendRank, isRankable } from '../rank';
import type { NodePatch, Store } from '../store';
import { logTransition, reloadNode, requireTask, stamp } from './common';
import { clearHandles } from './handles';

/**
 * Hold verbs. The hold overlay is orthogonal to lifecycle: a
 * task keeps its lifecycle position while held. Entering a hold (`park`/`block`)
 * leaves the rankable set → clears `rank`; releasing it (`unpark`/`unblock`)
 * re-enters → appends to the bottom (no remembered position; a re-entry is a
 * natural re-triage point) — but only if the underlying lifecycle is rankable.
 * A held `under_review` or `staged` task stays non-rankable on release (it's not actionable
 * until its review gate clears or its code reaches `main`), so it gets no rank back.
 *
 * A `blocked` hold also records its **owner**: who can clear
 * it. `block` sets it (stated, else derived from the task's `upstream`), and
 * every other hold write — `park`, `unpark`, `unblock`, and the terminal verbs
 * `done` and `abandon`, which release any hold (MMR-616) — writes it back to
 * NULL, so the column is non-null exactly while the hold is `blocked`. Changing an
 * owner is `unblock` then `block`; `block` still refuses an already-held task.
 *
 * Entering a hold also CLEARS the resume handles:
 * held work is not in flight, and a stale host/session pointer is worse than an
 * absent one. Releasing restores nothing — a resuming agent re-states them with
 * `update`, which is also how a takeover overwrites them.
 */

function assertHoldable(task: Node): void {
  if (task.lifecycle === 'queued') {
    throw validation('cannot hold a queued task', 'unqueue the task first');
  }
  if (task.lifecycle === 'done' || task.lifecycle === 'abandoned') {
    throw validation(`cannot hold a ${task.lifecycle} task`);
  }
}

async function enterHold(
  store: Store,
  id: string,
  to: Exclude<Hold, 'none'>,
  reason?: string,
  owner?: BlockOwner,
): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    assertHoldable(task);
    if (task.hold !== 'none') {
      throw validation(`task is already ${task.hold}`);
    }
    const patch: NodePatch = {
      block_owner: to === 'blocked' ? (owner ?? defaultBlockOwner(task.upstream)) : null,
      hold: to,
      hold_reason: reason ?? null,
      rank: null,
    };
    const handles = clearHandles(patch, task);
    await w.updateNode(id, patch);
    await logTransition(w, {
      from_value: 'none',
      handles,
      kind: 'hold',
      node_id: id,
      reason: reason ?? null,
      to_value: to,
    });
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

async function releaseHold(
  store: Store,
  id: string,
  from: Exclude<Hold, 'none'>,
  reason: string | null = null,
): Promise<Node> {
  return store.transact(async (w) => {
    const task = await requireTask(w, id);
    if (task.hold !== from) {
      const now = task.hold === 'none' ? '' : ` (is ${String(task.hold)})`;
      throw validation(`task is not ${from}${now}`);
    }
    // Re-enter the rankable set at the bottom — but only if the lifecycle is
    // rankable once un-held (todo/in_progress). A held `under_review` or `staged` task
    // stays non-rankable on release (not actionable until its review gate clears).
    const rank = isRankable(task.lifecycle, 'none') ? await appendRank(w, task.project_id) : null;
    await w.updateNode(id, { ...RELEASED_HOLD, rank });
    await logTransition(w, {
      from_value: from,
      kind: 'hold',
      node_id: id,
      reason,
      to_value: 'none',
    });
    await stamp(w, id);
    return reloadNode(w, id);
  });
}

export const parkTask = (store: Store, id: string, reason?: string): Promise<Node> =>
  enterHold(store, id, 'parked', reason);

export const unparkTask = (store: Store, id: string): Promise<Node> =>
  releaseHold(store, id, 'parked');

/** Block a task. `owner` states who can clear it; omitted, it is `others` when
 * the task has an `upstream` seed and `you` otherwise (evaluated now, in the same
 * transaction that enters the hold). */
export const blockTask = (
  store: Store,
  id: string,
  reason?: string,
  owner?: BlockOwner,
): Promise<Node> => enterHold(store, id, 'blocked', reason, owner);

/**
 * Clear a block. The reply answers it, or says what was done, and is the reason
 * on the transition that clears it; a blank one is no reply.
 */
export const unblockTask = (store: Store, id: string, reply?: string): Promise<Node> =>
  releaseHold(store, id, 'blocked', reply?.trim() || null);
