import type { EngineNode } from '@mimir/contract';

import type { UpdateProjectInput } from '../api/shell-mutations';
import {
  contentWrites,
  line,
  recordSaveReport,
  recordWriteError,
  settleWrites,
  tagWrites,
  textChanges,
} from './record-edit';
import type { ContentWrite, EditModel, TagWrite, WriteField } from './record-edit';

/*
 * The project edit sheet's model (ADR 0019, MMR-794): what the sheet holds for
 * a project, and the writes one Save sends, on the shared model
 * (record-edit.ts): the content update, and one tag or untag per changed tag,
 * addressed by the project key. The sheet's Title is the project's name.
 */

/** The fields the content update carries, in the sheet's order. */
const CONTENT_FIELDS = ['title', 'description', 'remote'] as const;

type ContentField = (typeof CONTENT_FIELDS)[number];

/** A field of the sheet, as a write's error names the one it belongs to. */
export type ProjectField = WriteField<ContentField>;

/** What the sheet holds, as its controls hold it. */
export type ProjectDraft = {
  title: string;
  description: string;
  tags: string[];
  remote: string;
};

/** The draft a project opens the sheet with: its saved values. */
export function projectDraft(project: EngineNode): ProjectDraft {
  return {
    description: project.description ?? '',
    remote: project.remote ?? '',
    tags: project.tags?.map((t) => t.tag) ?? [],
    title: project.title,
  };
}

/** One Engine write a project's Save sends. */
export type ProjectWrite = ContentWrite<ContentField, UpdateProjectInput> | TagWrite;

/** The content update's fields that changed from `before` to `after`, as it sends them. */
function contentChanges(before: ProjectDraft, after: ProjectDraft): UpdateProjectInput {
  const fields: UpdateProjectInput = textChanges(before, after);
  if (line(after.remote) !== line(before.remote)) {
    fields.remote = line(after.remote);
  }
  return fields;
}

/** Whether Save must wait: the title is empty. */
export function projectSaveWaits(draft: ProjectDraft): boolean {
  return draft.title.trim() === '';
}

/** How the footer note and a refusal name each content field. */
const FIELD_WORD: Record<ContentField, string> = {
  description: 'description',
  remote: 'remote',
  title: 'title',
};

/** The project sheet's model, as the shared Save runs it. */
export const PROJECT_EDIT: EditModel<ProjectDraft, ProjectWrite, ProjectField> = {
  errorField: {
    description: 'description',
    remote: 'remote',
    tags: 'tags',
    title: 'title',
  },
  saveReport: (saved, failed) => recordSaveReport(saved, failed, FIELD_WORD),
  settle: settleWrites,
  writeError: (write, error) => recordWriteError(write, error, FIELD_WORD),
  writes: (before, after) => [
    ...contentWrites(contentChanges(before, after), CONTENT_FIELDS),
    ...tagWrites(before.tags, after.tags),
  ],
};
