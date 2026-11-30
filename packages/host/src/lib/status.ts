import type { EngineNode, StatusWord, TaskStatusWord } from '@mimir/contract';
import { TASK_STATUS_WORD_VALUES } from '@mimir/contract';

import { calendarDate } from './time';

/**
 * The status color system — one lookup, used identically everywhere a status
 * word shows (distribution bars, tree badges, record pages). Class strings are literal so Tailwind extracts them.
 */
export type StatusMeta = {
  /** Human label (the glossary's casing). */
  label: string;
  /** Dot/segment fill. */
  dot: string;
  /** The status color as `currentColor`, which feeds the dot's pulse glow; no word draws in it (MMR-718). */
  text: string;
  /** Text in the status *foreground* tone — the legible-on-ground text tier. */
  foreground: string;
  /** Card/control left-accent border — a literal `border-l-status-*` class so Tailwind extracts it. */
  border: string;
};

export const STATUS_META: Record<StatusWord, StatusMeta> = {
  abandoned: {
    border: 'border-l-status-abandoned',
    dot: 'bg-status-abandoned',
    foreground: 'text-status-abandoned-foreground',
    label: 'Abandoned',
    text: 'text-status-abandoned',
  },
  awaiting: {
    border: 'border-l-status-awaiting',
    dot: 'bg-status-awaiting',
    foreground: 'text-status-awaiting-foreground',
    label: 'Awaiting',
    text: 'text-status-awaiting',
  },
  blocked: {
    border: 'border-l-status-blocked',
    dot: 'bg-status-blocked',
    foreground: 'text-status-blocked-foreground',
    label: 'Blocked',
    text: 'text-status-blocked',
  },
  done: {
    border: 'border-l-status-done',
    dot: 'bg-status-done',
    foreground: 'text-status-done-foreground',
    label: 'Done',
    text: 'text-status-done',
  },
  in_progress: {
    border: 'border-l-status-in-progress',
    dot: 'bg-status-in-progress',
    foreground: 'text-status-in-progress-foreground',
    label: 'In progress',
    text: 'text-status-in-progress',
  },
  new: {
    border: 'border-l-status-new',
    dot: 'bg-status-new',
    foreground: 'text-status-new-foreground',
    label: 'New',
    text: 'text-status-new',
  },
  parked: {
    border: 'border-l-status-parked',
    dot: 'bg-status-parked',
    foreground: 'text-status-parked-foreground',
    label: 'Parked',
    text: 'text-status-parked',
  },
  queued: {
    border: 'border-l-status-queued',
    dot: 'bg-status-queued',
    foreground: 'text-status-queued-foreground',
    label: 'Queued',
    text: 'text-status-queued',
  },
  ready: {
    border: 'border-l-status-ready',
    dot: 'bg-status-ready',
    foreground: 'text-status-ready-foreground',
    label: 'Ready',
    text: 'text-status-ready',
  },
  staged: {
    border: 'border-l-status-staged',
    dot: 'bg-status-staged',
    foreground: 'text-status-staged-foreground',
    label: 'Staged',
    text: 'text-status-staged',
  },
  under_review: {
    border: 'border-l-status-under-review',
    dot: 'bg-status-under-review',
    foreground: 'text-status-under-review-foreground',
    label: 'Under review',
    text: 'text-status-under-review',
  },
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
