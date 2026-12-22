import { z } from 'zod';

import { INBOX_KIND_VALUES } from './inbox';

/**
 * One row of the inbox the Engine serves: an open entry, with the title of its
 * record and every full id a later `read`, `dismiss`, or `get` needs.
 */
export const inboxRowSchema = z.object({
  /** `needs_answers` rows only: the task still awaits an unsettled prerequisite. */
  awaiting: z.boolean().optional(),
  clearing: z.enum(['persistent', 'read']),
  /** A decisions bundle's provisional decision ids, for `get`. */
  decisions: z.array(z.string()).optional(),
  /** The entry's own id. No method takes it: `inboxRead` and `inboxDismiss` take a record id. */
  id: z.number().int(),
  kind: z.enum(INBOX_KIND_VALUES),
  project: z.string(),
  read_at: z.string().nullable(),
  /**
   * Set when the check that began this entry ended the same record's lighter one: `blocked` on a
   * `blocked_holding` row, `decisions` on a `decisions_milestone` row. Absent for every other move,
   * such as one from `needs_answers`.
   */
  replaced_kind: z.enum(['blocked', 'decisions']).optional(),
  started_at: z.string(),
  /** The record's id (a bundle's delivery id, or its project key when it has no delivery). */
  subject: z.string(),
  /** One line: the task's or delivery's title, or the project's name. */
  title: z.string(),
});
export type InboxRow = z.output<typeof inboxRowSchema>;

/** An entry an operator just marked: a row, plus its dismissed mark (listed rows never have one). */
export const markedEntrySchema = inboxRowSchema.extend({ dismissed_at: z.string().nullable() });
export type MarkedEntry = z.output<typeof markedEntrySchema>;

/**
 * The Inbox methods. `inbox` is a mutation: it reconciles the entries with the
 * board, then reports them. Each method is marked `writes: 'attention'`: it writes
 * only inbox entries and their marks (and a brief's own read mark), never work
 * state, so a host does not count a call as a cause of change. Built over the
 * caller's bare project-key schema so this file never imports `engine.ts` (which
 * spreads it into the table).
 */
export function inboxSchemas<P extends z.ZodType<string>>(project: P) {
  // `read` and `dismiss` take one record id (a task, delivery, decision, or brief) and mark that
  // record's open entry, which they return, or null when it has none (and then write nothing).
  // `decisions` is the ids of the decisions the caller showed, taken only when `id` names a
  // decision. A bundle that holds a provisional decision outside the list is not marked: the call
  // writes no mark and returns the entry as it stands, so the mark it asked for (`read_at` or
  // `dismissed_at`) is null unless an earlier call had set it. Listed ids the bundle no longer holds
  // are fine. Without the list, a mark covers the bundle as it stands. The returned `decisions` are
  // the bundle's when the reply is built, just after the mark.
  const mark = {
    input: z.strictObject({ decisions: z.array(z.string()).optional(), id: z.string() }),
    kind: 'mutation',
    output: markedEntrySchema.nullable(),
    writes: 'attention',
  } as const;
  return {
    inbox: {
      input: z.strictObject({ project: project.optional() }),
      kind: 'mutation',
      output: z.array(inboxRowSchema),
      writes: 'attention',
    },
    inboxDismiss: mark,
    inboxRead: mark,
  } as const;
}
