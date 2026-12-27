import type { NodeView, SentBack } from '@mimir/contract';

import type { Store } from '../store';

/** What put a task back to work, by the lifecycle it came back from. A start comes from neither. */
const ACTION_FROM: Partial<Record<string, SentBack['action']>> = {
  abandoned: 'reopen',
  done: 'reopen',
  staged: 'return',
  under_review: 'return',
};

/**
 * Why a task in progress was put back to work (MMR-1177): its latest lifecycle
 * transition, when that is a return or a reopen. Undefined for every other task,
 * with no read of the history unless the task is in progress.
 */
export async function sentBackOf(
  store: Store,
  task: Pick<NodeView, 'id' | 'lifecycle' | 'updatedAt'>,
): Promise<SentBack | undefined> {
  if (task.lifecycle !== 'in_progress') {
    return undefined;
  }
  const { shownHistory } = await store.bodySections.readSections(task.id, { shownHistory: true });
  const latest = shownHistory?.findLast((entry) => entry.kind === 'lifecycle');
  const action = latest?.to === 'in_progress' ? ACTION_FROM[latest.from ?? ''] : undefined;
  if (latest === undefined || action === undefined) {
    return undefined;
  }
  // An import keeps a time as it stood, so one that is no instant falls back to the row's stamp.
  return {
    action,
    at: latest.at ?? task.updatedAt,
    reason: latest.reason?.trim() ? latest.reason : null,
  };
}
