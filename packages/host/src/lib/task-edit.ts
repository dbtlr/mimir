import type { EngineNode, Grooming, Priority, Size } from '@mimir/contract';

import type { UpdateNodeInput } from '../api/node-mutations';
import { visibleGrooming } from './grooming';
import {
  contentWrites,
  line,
  recordSaveReport,
  recordWriteError,
  settleWrites,
  summaryLengthError,
  tagWrites,
  textChanges,
} from './record-edit';
import type {
  ContentWrite,
  EditModel,
  GroomWrite,
  MoveWrite,
  TagWrite,
  WriteField,
} from './record-edit';

/*
 * The task edit sheet's model: what the sheet holds for a
 * task, and the writes one Save sends, on the shared model (record-edit.ts):
 * the content update, one tag or untag per changed tag, the move, and the
 * grooming change.
 */

/** The fields the content update carries, in the sheet's order. */
const CONTENT_FIELDS = [
  'title',
  'summary',
  'description',
  'size',
  'priority',
  'externalRef',
] as const;

type ContentField = (typeof CONTENT_FIELDS)[number];

/** What the sheet holds, as its controls hold it. */
export type TaskDraft = {
  version?: string;
  answer?: number | null;
  title: string;
  summary: string;
  description: string;
  size: Size | null;
  priority: Priority | null;
  /** Null when the sheet shows no Grooming: the task has started. */
  grooming: Grooming | null;
  /** The operator chose a grooming state in this opening; only a choice sends a groom write. */
  groomingPicked: boolean;
  /** The open questions a choice of Needs answers asks; saved as the grooming note. */
  questions: string;
  parent: string | null;
  tags: string[];
  externalRef: string;
};

/** The draft a task opens the sheet with: its saved values. */
export function taskDraft(node: EngineNode): TaskDraft {
  return {
    answer: node.agreement_status?.number ?? null,
    description: node.description ?? '',
    externalRef: node.externalRef ?? '',
    grooming: visibleGrooming(node) ?? null,
    groomingPicked: false,
    parent: node.parent,
    priority: node.priority ?? null,
    questions: '',
    size: node.size ?? null,
    summary: node.summary ?? '',
    tags: node.tags?.map((t) => t.tag) ?? [],
    title: node.title,
    version: node.agreement_version,
  };
}

/** One Engine write a task's Save sends. */
export type EditWrite =
  | ContentWrite<ContentField, UpdateNodeInput>
  | TagWrite
  | MoveWrite
  | GroomWrite;

/** A field of the sheet, as a write's error names the one it belongs to. */
export type EditField = WriteField<EditWrite>;

/** The content update's fields that changed from `before` to `after`, as it sends them. */
function contentChanges(before: TaskDraft, after: TaskDraft): UpdateNodeInput {
  const fields: UpdateNodeInput = textChanges(before, after);
  if (fields.title !== undefined || fields.description !== undefined) {
    fields.expectedVersion = before.version;
  }
  if (after.size !== before.size) {
    fields.size = after.size;
  }
  if (after.priority !== before.priority) {
    fields.priority = after.priority;
  }
  if (line(after.externalRef) !== line(before.externalRef)) {
    fields.externalRef = line(after.externalRef);
  }
  return fields;
}

/** Whether a Save sends this grooming: a choice that changed it, or one that asks again. */
function groomingSent(before: TaskDraft, after: TaskDraft): Grooming | null {
  if (after.grooming === null || !after.groomingPicked) {
    return null;
  }
  return after.grooming !== before.grooming || after.grooming === 'needs_answers'
    ? after.grooming
    : null;
}

/** Whether the sheet shows Open questions: the operator chose Needs answers in this opening. */
export function asksQuestions(draft: TaskDraft): boolean {
  return draft.grooming === 'needs_answers' && draft.groomingPicked;
}

/** The Summary's own error: longer than the Engine stores. */
export function summaryError(draft: TaskDraft): string | undefined {
  return summaryLengthError(draft.summary);
}

/**
 * Whether Save must wait: the title is empty, the summary is too long, or a
 * choice of Needs answers has no questions.
 */
export function saveWaits(draft: TaskDraft): boolean {
  return (
    draft.title.trim() === '' ||
    summaryError(draft) !== undefined ||
    (asksQuestions(draft) && draft.questions.trim() === '')
  );
}

/** The writes a Save sends to turn `before` into `after`: only what changed. */
export function editWrites(before: TaskDraft, after: TaskDraft): EditWrite[] {
  const fields = contentChanges(before, after);
  const content = contentWrites(fields, CONTENT_FIELDS);
  // Without a version the sheet can only check again. Leave separate edits for the next Save.
  if (!before.version && (fields.title !== undefined || fields.description !== undefined)) {
    return content;
  }
  const writes: EditWrite[] = [...content, ...tagWrites(before.tags, after.tags)];
  if (after.parent !== null && after.parent !== before.parent) {
    writes.push({ kind: 'move', to: after.parent });
  }
  const state = groomingSent(before, after);
  if (state === 'needs_answers') {
    writes.push({ kind: 'groom', note: after.questions.trim(), state });
  } else if (state !== null) {
    writes.push({ kind: 'groom', state });
  }
  return writes;
}

/** The snapshot once `saved` has landed: each saved write's values join it. */
export function settle(
  before: TaskDraft,
  after: TaskDraft,
  saved: readonly EditWrite[],
): TaskDraft {
  return settleWrites(before, after, saved);
}

/** How the footer note and a refusal name each content field. */
const FIELD_WORD: Record<ContentField, string> = {
  description: 'description',
  externalRef: 'external ref',
  priority: 'priority',
  size: 'size',
  summary: 'summary',
  title: 'title',
};

/** A failed write's error: the field it shows under, and what to do. */
export function writeError(
  write: EditWrite,
  error: unknown,
): { field: EditField; message: string } {
  return recordWriteError(write, error, FIELD_WORD);
}

/** The footer note after a Save that partly failed: what saved, then what didn't. */
export function saveReport(saved: readonly EditWrite[], failed: readonly EditWrite[]): string {
  return recordSaveReport(saved, failed, FIELD_WORD);
}

/** The task sheet's model, as the shared Save runs it. */
export const TASK_EDIT: EditModel<TaskDraft, EditWrite, EditField> = {
  // A saved grooming choice is the snapshot's now, so a later Save does not send it again.
  afterSave: (saved) =>
    saved.some((write) => write.kind === 'groom') ? { groomingPicked: false, questions: '' } : {},
  errorField: {
    description: 'description',
    externalRef: 'externalRef',
    grooming: 'grooming',
    groomingPicked: 'grooming',
    parent: 'parent',
    priority: 'priority',
    questions: 'grooming',
    size: 'size',
    summary: 'summary',
    tags: 'tags',
    title: 'title',
  },
  saveReport,
  settle,
  writeError,
  writes: editWrites,
};
