import type { EngineNode } from '@mimir/contract';

import type { T3WakeThread } from '../server/t3-states';

/*
 * The T3 thread that waits on a task's block (docs/glossary.md, Wake). The
 * host wakes it once the block clears, and the console reads the same rule to
 * say beforehand whether anyone will be told.
 */

type Handles = { harness?: string | null; host?: string | null; session?: string | null };

/** What the rule reads of a task: its live handles and its history, oldest first. */
export type BlockedTask = Handles & {
  history?: Pick<NonNullable<EngineNode['history']>[number], 'handles' | 'kind' | 'to'>[];
};

/** The thread handles name, null when they name no T3 thread. */
function threadOf({ harness, host, session }: Handles): T3WakeThread | null {
  return harness === 't3' && host?.trim() && session?.trim() ? { host, session } : null;
}

/**
 * The thread of the task's live handles, or with none set, of the block that
 * cleared them. That block counts only while nothing after it moved the
 * handles or the task's progress, so an agent that lost the task is never
 * told; a later block that cleared nothing does not end the search.
 */
export function blockedThread(task: BlockedTask): T3WakeThread | null {
  if (task.harness || task.session) {
    return threadOf(task);
  }
  for (const { handles, kind, to } of (task.history ?? []).toReversed()) {
    if (kind === 'hold' && to === 'blocked') {
      if (handles !== undefined) {
        return threadOf(handles);
      }
    } else if (kind === 'lifecycle' || kind === 'assignment' || to === 'parked') {
      return null;
    }
  }
  return null;
}
