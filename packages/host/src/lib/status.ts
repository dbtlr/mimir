import type { EngineNode, StatusWord, TaskStatusWord } from '@mimir/contract';
import { TASK_STATUS_WORD_VALUES } from '@mimir/contract';

import { calendarDate } from './time';

/**
 * Each status word's label (the glossary's casing). Its mark comes from the
 * one map of state marks (`state-marks.ts`).
 */
export type StatusMeta = {
  label: string;
};

export const STATUS_META: Record<StatusWord, StatusMeta> = {
  abandoned: { label: 'Abandoned' },
  awaiting: { label: 'Awaiting' },
  blocked: { label: 'Blocked' },
  done: { label: 'Done' },
  in_progress: { label: 'In progress' },
  new: { label: 'New' },
  parked: { label: 'Parked' },
  queued: { label: 'Queued' },
  ready: { label: 'Ready' },
  staged: { label: 'Staged' },
  under_review: { label: 'Under review' },
};

/** Whether a word from the store names a status, such as a delivery follow-up's or a history row's. */
export function isStatusWord(word: string | null | undefined): word is StatusWord {
  return word != null && Object.hasOwn(STATUS_META, word);
}

/** Canonical display order for distribution bars and legends. */
export const STATUS_ORDER: readonly StatusWord[] = [
  'in_progress',
  'under_review',
  'staged',
  'queued',
  'ready',
  'awaiting',
  'blocked',
  'parked',
  'new',
  'done',
  'abandoned',
];

/**
 * {@link STATUS_ORDER} narrowed to the task-reachable vocabulary — `new` is
 * container-only (a task never projects to it, and the status selector rejects
 * it), so task-only surfaces must offer this set, not the full one.
 */
export const TASK_STATUS_ORDER: readonly TaskStatusWord[] = STATUS_ORDER.filter(
  (w): w is TaskStatusWord => (TASK_STATUS_WORD_VALUES as readonly string[]).includes(w),
);

/** A task has settled once it is done or abandoned. */
export const isSettledTask = (node: Pick<EngineNode, 'status'>): boolean =>
  node.status === 'done' || node.status === 'abandoned';

/**
 * How a record stands, in words: its status, and when a task settled. Only
 * `done` stamps `completed_at`; an abandoned task settled when it last
 * changed. A container's status rolls up from its children, so its last
 * change says nothing about when it settled, and it gets the word alone.
 */
export function recordStanding(node: Standing): string {
  const word = STATUS_META[node.status].label;
  if (node.type !== 'task' || !isSettledTask(node)) {
    return word;
  }
  return `${word} ${calendarDate(node.completedAt ?? node.updatedAt)}`;
}

/** What a record's standing reads: its status and type, and the instants it settled by. */
type Standing = Pick<EngineNode, 'completedAt' | 'status' | 'type' | 'updatedAt'>;
