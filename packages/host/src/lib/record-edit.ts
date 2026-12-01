import type { Grooming } from '@mimir/contract';

import { isEngineRefusal } from '../api/errors';
import { proseEdit } from './prose';
import { capitalized } from './sentence-case';

/*
 * The edit sheets' shared model (ADR 0019, MMR-731, MMR-793, MMR-794): the
 * writes one Save sends and what is said when some fail. A task, container,
 * or project sheet holds a draft and the snapshot taken when it opened; its
 * Save sends only what changed, as separate Engine writes: one content update
 * for its own fields (a project's remote goes in an update of its own, so a
 * refused remote holds back nothing else), one tag or untag per changed tag, a
 * move, and a task's grooming change. Each record type sends a subset of these
 * kinds. What saved
 * joins the snapshot (`settleWrites`), so a Save after a partial failure sends
 * only what failed.
 */

/** The content update: the fields it carries, and which of the draft's fields they came from. */
export type ContentWrite<Field extends string, Fields = unknown> = {
  kind: 'content';
  fields: Fields;
  touched: readonly [Field, ...Field[]];
};

/** One added or removed tag, so one that fails is reported and resent alone. */
export type TagWrite = { kind: 'tag'; name: string } | { kind: 'untag'; name: string };

export type MoveWrite = { kind: 'move'; to: string };

export type GroomWrite = { kind: 'groom'; state: Grooming; note?: string };

/** Any write an edit sheet sends; each record type's writes are a subset. */
export type RecordWrite<Field extends string> =
  | ContentWrite<Field>
  | TagWrite
  | MoveWrite
  | GroomWrite;

/**
 * The field a write's error shows under: a content write's own fields, or the
 * field of its kind. Over a record type's writes, only the fields it edits.
 */
export type WriteField<Write> =
  Write extends ContentWrite<infer Field>
    ? Field
    : Write extends TagWrite
      ? 'tags'
      : Write extends MoveWrite
        ? 'parent'
        : Write extends GroomWrite
          ? 'grooming'
          : never;

/** What the drafts share: their tags, which every record type edits. */
export type RecordDraft = { tags: string[] };

/**
 * The writes a draft's snapshot takes: a move only into a draft that holds a
 * parent, and a grooming change only into one that holds grooming.
 */
type SettledWrite<Draft> =
  | ContentWrite<keyof Draft & string>
  | TagWrite
  | (Draft extends { parent: string | null } ? MoveWrite : never)
  | (Draft extends { grooming: Grooming | null } ? GroomWrite : never);

/** One-line text as the Engine stores it: trimmed, and empty as null. */
export function line(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}

/** The text every record's sheet edits; a project has no summary. */
type TextDraft = { title: string; summary?: string; description: string };

/**
 * The title, summary, and description changes from `before` to `after`, as
 * the content update sends them: trimmed, an emptied summary as null, and the
 * description through `proseEdit`.
 */
export function textChanges(
  before: TextDraft,
  after: TextDraft,
): { title?: string; summary?: string | null; description?: string | null } {
  const fields: { title?: string; summary?: string | null; description?: string | null } = {};
  const title = after.title.trim();
  if (title !== before.title.trim()) {
    fields.title = title;
  }
  if (after.summary !== undefined && line(after.summary) !== line(before.summary ?? '')) {
    fields.summary = line(after.summary);
  }
  if (after.description !== before.description) {
    const description = proseEdit(after.description, before.description);
    if (description !== undefined) {
      fields.description = description;
    }
  }
  return fields;
}

/** The longest summary the Engine stores; it refuses a longer one. */
const SUMMARY_MAX = 256;

/** A summary's own error: longer than the Engine stores, counted as it stores it (each run of line breaks one space, trimmed). */
export function summaryLengthError(summary: string): string | undefined {
  return summary.replaceAll(/[\r\n]+/g, ' ').trim().length > SUMMARY_MAX
    ? `Summary must be ${String(SUMMARY_MAX)} characters or fewer`
    : undefined;
}

/** The content update for `fields`, its touched fields in the sheet's `order`, or none when nothing changed. */
export function contentWrites<Field extends string, Fields extends object>(
  fields: Fields,
  order: readonly Field[],
): ContentWrite<Field, Fields>[] {
  const [first, ...rest] = order.filter((field) => field in fields);
  return first === undefined ? [] : [{ fields, kind: 'content', touched: [first, ...rest] }];
}

/** The tag writes from `before` to `after`: adds the new, removes the dropped, never re-tags a kept one. */
export function tagWrites(before: readonly string[], after: readonly string[]): TagWrite[] {
  const kept = new Set(before);
  const next = new Set(after);
  return [
    ...after.filter((name) => !kept.has(name)).map((name) => ({ kind: 'tag' as const, name })),
    ...before.filter((name) => !next.has(name)).map((name) => ({ kind: 'untag' as const, name })),
  ];
}

/** The snapshot once `saved` has landed: each saved write's values join it. */
export function settleWrites<Draft extends RecordDraft>(
  before: Draft,
  after: Draft,
  saved: readonly SettledWrite<Draft>[],
): Draft {
  const next: Draft = { ...before, tags: [...before.tags] };
  // A move and a grooming change each set a field only the drafts that take them hold.
  let moved: { parent: string } | undefined;
  let groomed: { grooming: Grooming } | undefined;
  for (const write of saved) {
    switch (write.kind) {
      case 'content': {
        for (const field of write.touched) {
          next[field] = after[field];
        }
        break;
      }
      case 'tag': {
        next.tags = [...next.tags, write.name];
        break;
      }
      case 'untag': {
        next.tags = next.tags.filter((name) => name !== write.name);
        break;
      }
      case 'move': {
        moved = { parent: write.to };
        break;
      }
      case 'groom': {
        groomed = { grooming: write.state };
        break;
      }
      default: {
        const exhaustive: never = write;
        return exhaustive;
      }
    }
  }
  return { ...next, ...moved, ...groomed };
}

/** A refusal's reason, without its closing stop, to sit inside a sentence. */
function reasonOf(error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error)).trim();
  return message === '' ? 'the write failed' : message.replace(/\.$/, '');
}

/** The first touched field a refusal's reason names (`external_ref` reads as "external ref"). */
function namedField<Field extends string>(
  touched: readonly Field[],
  reason: string,
  words: Record<Field, string>,
): Field | undefined {
  const said = reason.toLowerCase().replaceAll('_', ' ');
  return touched.find((field) => new RegExp(`\\b${words[field]}\\b`).test(said));
}

/**
 * A failed write's error: the field it shows under, and what to do. An Engine
 * refusal says why it refused, so only a write that never landed (the host
 * unreachable) asks for another Save. `words` names each content field as a
 * refusal would.
 */
export function recordWriteError<Field extends string, Write extends RecordWrite<Field>>(
  write: Write,
  error: unknown,
  words: Record<Field, string>,
): { field: WriteField<Write>; message: string };
export function recordWriteError(
  write: RecordWrite<string>,
  error: unknown,
  words: Record<string, string>,
): { field: string; message: string } {
  const reason = reasonOf(error);
  const again = (act: string) => (isEngineRefusal(error) ? '' : ` Save again to ${act}.`);
  switch (write.kind) {
    case 'content': {
      return {
        field: namedField(write.touched, reason, words) ?? write.touched[0],
        message: `Not saved: ${reason}.${again('save it')}`,
      };
    }
    case 'tag':
    case 'untag': {
      return { field: 'tags', message: `Tags not changed: ${reason}.${again('change them')}` };
    }
    case 'move': {
      return { field: 'parent', message: `Not moved: ${reason}.${again('move it')}` };
    }
    case 'groom': {
      return { field: 'grooming', message: `Grooming not set: ${reason}.${again('set it')}` };
    }
    default: {
      const exhaustive: never = write;
      return exhaustive;
    }
  }
}

/** How the footer note names each write: as saved, then as not saved. */
function writeWords<Field extends string>(
  write: RecordWrite<Field>,
  words: Record<Field, string>,
): { saved: string[]; failed: string[] } {
  switch (write.kind) {
    case 'content': {
      const named = write.touched.map((field) => words[field]);
      return { failed: named.map((word) => `the ${word}`), saved: named };
    }
    case 'tag':
    case 'untag': {
      return { failed: ['the tag changes'], saved: ['tags'] };
    }
    case 'move': {
      return { failed: ['the move'], saved: ['the move'] };
    }
    case 'groom': {
      return { failed: ['the grooming change'], saved: ['grooming'] };
    }
    default: {
      const exhaustive: never = write;
      return exhaustive;
    }
  }
}

/** "a", "a and b", "a, b, and c", each word once. */
function andList(words: readonly string[]): string {
  const distinct = [...new Set(words)];
  if (distinct.length <= 2) {
    return distinct.join(' and ');
  }
  return `${distinct.slice(0, -1).join(', ')}, and ${distinct.at(-1) ?? ''}`;
}

/** The footer note after a Save that partly failed: what saved, then what didn't. */
export function recordSaveReport<Field extends string>(
  saved: readonly RecordWrite<Field>[],
  failed: readonly RecordWrite<Field>[],
  words: Record<Field, string>,
): string {
  if (saved.length === 0) {
    return 'Nothing saved.';
  }
  const savedWords = andList(saved.flatMap((write) => writeWords(write, words).saved));
  const failedWords = andList(failed.flatMap((write) => writeWords(write, words).failed));
  return `${capitalized(savedWords)} saved. ${capitalized(failedWords)} didn't.`;
}

/**
 * One record type's edit model, which the shared Save (useRecordEdit) runs:
 * the writes a Save sends, the snapshot once some land, a failed write's error
 * and the footer note, and the field each draft value's error shows under.
 */
export type EditModel<Draft, Write, Field extends string> = {
  writes: (before: Draft, after: Draft) => Write[];
  settle: (before: Draft, after: Draft, saved: readonly Write[]) => Draft;
  writeError: (write: Write, error: unknown) => { field: Field; message: string };
  saveReport: (saved: readonly Write[], failed: readonly Write[]) => string;
  /** The field that shows each draft value's error, so a changed value clears it. */
  errorField: Record<keyof Draft, Field>;
  /** The draft values a Save that partly failed resets, given what saved. */
  afterSave?: (saved: readonly Write[]) => Partial<Draft>;
};
