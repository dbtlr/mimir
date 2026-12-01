import type { EngineNode } from '@mimir/contract';

import type { UpdateNodeInput } from '../api/node-mutations';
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
import type { ContentWrite, EditModel, MoveWrite, TagWrite, WriteField } from './record-edit';

/*
 * The container edit sheet's model (ADR 0019, MMR-793): what the sheet holds
 * for an initiative or phase, and the writes one Save sends, on the shared
 * model (record-edit.ts): the content update, one tag or untag per changed
 * tag, and a phase's move. A container has no size, priority, grooming, or
 * external ref; the Engine refuses them.
 */

/** The fields the content update carries, in the sheet's order. */
const CONTENT_FIELDS = ['title', 'summary', 'description', 'openEnded', 'target'] as const;

type ContentField = (typeof CONTENT_FIELDS)[number];

/** What the sheet holds, as its controls hold it. An initiative shows no Target or Parent. */
export type ContainerDraft = {
  title: string;
  summary: string;
  description: string;
  /** Completion: an open-ended container never rolls up to done. */
  openEnded: boolean;
  target: string;
  parent: string | null;
  tags: string[];
};

/** The draft a container opens the sheet with: its saved values. */
export function containerDraft(node: EngineNode): ContainerDraft {
  return {
    description: node.description ?? '',
    openEnded: node.open_ended === true,
    parent: node.parent,
    summary: node.summary ?? '',
    tags: node.tags?.map((t) => t.tag) ?? [],
    target: node.target ?? '',
    title: node.title,
  };
}

/** One Engine write a container's Save sends. */
export type ContainerWrite = ContentWrite<ContentField, UpdateNodeInput> | TagWrite | MoveWrite;

/** A field of the sheet, as a write's error names the one it belongs to. */
export type ContainerField = WriteField<ContainerWrite>;

/** The content update's fields that changed from `before` to `after`, as it sends them. */
function contentChanges(before: ContainerDraft, after: ContainerDraft): UpdateNodeInput {
  const fields: UpdateNodeInput = textChanges(before, after);
  if (after.openEnded !== before.openEnded) {
    fields.openEnded = after.openEnded;
  }
  if (line(after.target) !== line(before.target)) {
    fields.target = line(after.target);
  }
  return fields;
}

/** The Summary's own error: longer than the Engine stores. */
export function containerSummaryError(draft: ContainerDraft): string | undefined {
  return summaryLengthError(draft.summary);
}

/** Whether Save must wait: the title is empty or the summary is too long. */
export function containerSaveWaits(draft: ContainerDraft): boolean {
  return draft.title.trim() === '' || containerSummaryError(draft) !== undefined;
}

/** How the footer note and a refusal name each content field. */
const FIELD_WORD: Record<ContentField, string> = {
  description: 'description',
  openEnded: 'completion',
  summary: 'summary',
  target: 'target',
  title: 'title',
};

/** The container sheet's model, as the shared Save runs it. */
export const CONTAINER_EDIT: EditModel<ContainerDraft, ContainerWrite, ContainerField> = {
  errorField: {
    description: 'description',
    openEnded: 'openEnded',
    parent: 'parent',
    summary: 'summary',
    tags: 'tags',
    target: 'target',
    title: 'title',
  },
  saveReport: (saved, failed) => recordSaveReport(saved, failed, FIELD_WORD),
  settle: settleWrites,
  writeError: (write, error) => recordWriteError(write, error, FIELD_WORD),
  writes: (before, after) => [
    ...contentWrites(contentChanges(before, after), CONTENT_FIELDS),
    ...tagWrites(before.tags, after.tags),
    ...(after.parent !== null && after.parent !== before.parent
      ? [{ kind: 'move' as const, to: after.parent }]
      : []),
  ],
};
