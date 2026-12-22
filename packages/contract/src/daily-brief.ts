import { z } from 'zod';

/** The seven lenses a daily brief piece looks through. */
export const BRIEF_THEMES = [
  'momentum',
  'next_direction',
  'opportunity',
  'seed_pattern',
  'forgotten',
  'outdated',
  'urgent',
] as const;

/** What a refused brief id points to: a brief is read with `get` and written by the daily brief run. */
export const BRIEF_HINT =
  "a brief is the operator's to read and dismiss; the daily brief run writes it";

export type BriefTheme = (typeof BRIEF_THEMES)[number];

/**
 * One piece of a daily brief. The schema states field types only; the host's checks
 * (lengths, pairing, citations, ids in prose) belong to the validator in core.
 * Both action fields are `null` when a piece only asks for attention.
 */
export const briefPieceSchema = z.strictObject({
  action_prompt: z.string().nullable(),
  action_statement: z.string().nullable(),
  brief: z.string(),
  related_records: z.array(z.string()),
  theme: z.enum(BRIEF_THEMES),
  title: z.string(),
});

export type BriefPiece = z.infer<typeof briefPieceSchema>;

/** What the brief writer returns: the project it wrote for and its pieces in order. */
export const dailyBriefSchema = z.strictObject({
  pieces: z.array(briefPieceSchema),
  project: z.string(),
});

export type DailyBrief = z.infer<typeof dailyBriefSchema>;

/** A saved brief in its serialized form (CLI JSON, the transfer document), with ISO-8601 UTC instants. */
export const briefRecordSchema = z.strictObject({
  id: z.string(),
  model: z.string(),
  page_read_at: z.string(),
  pieces: z.array(briefPieceSchema),
  project_key: z.string(),
  /** The read mark: when the console first showed the operator the pieces; null while unread. */
  read_at: z.string().nullable(),
  saved_at: z.string(),
  seq: z.number().int().positive().max(2147483647),
});

export type BriefView = z.infer<typeof briefRecordSchema>;

/** A saved brief as the Engine returns it, with its instants as dates. */
export const briefEngineSchema = briefRecordSchema.extend({
  page_read_at: z.date(),
  read_at: z.date().nullable(),
  saved_at: z.date(),
});

export type EngineBrief = z.output<typeof briefEngineSchema>;

export function decodeBrief(view: BriefView): EngineBrief {
  return {
    ...view,
    page_read_at: new Date(view.page_read_at),
    read_at: view.read_at === null ? null : new Date(view.read_at),
    saved_at: new Date(view.saved_at),
  };
}

export function encodeBrief(brief: EngineBrief): BriefView {
  return {
    ...brief,
    page_read_at: brief.page_read_at.toISOString(),
    read_at: brief.read_at === null ? null : brief.read_at.toISOString(),
    saved_at: brief.saved_at.toISOString(),
  };
}

/**
 * The daily brief's flat Engine methods. An unread brief is listed by the
 * inbox reads, `inbox` and `console.inbox`.
 *
 * - `getBrief` reads one brief by `KEY-bN`; an unknown id or an archived project is not found.
 * - `latestBrief` reads a project's highest-sequence brief, or null when it has none; an
 *   unknown or archived project is not found.
 * - `markBriefRead` sets the read mark once; marking a read brief again changes nothing.
 *   It writes only attention marks, so it is marked `writes: 'attention'`.
 *   It refuses as a conflict while the project is archived, read or not.
 * - `saveBrief` saves what the host's brief run returned. `project` is the run's project and
 *   `brief` the writer's return, whose own `project` must match it. Refusals, in order: an
 *   unknown project is not found; an archived project, then a switch that is off, is a
 *   conflict, both checked inside the write; then one validation refusal lists every failure:
 *   a blank `model`, a `page_read_at` that is not a canonical instant or is after the save, and
 *   each check the `brief` fails (its shape and theme included). A brief
 *   with no pieces is saved already read. Neither a save nor a read mark moves the
 *   project's last activity.
 */
export function briefSchemas<P extends z.ZodType<string>>(project: P) {
  return {
    getBrief: {
      input: z.strictObject({ id: z.string() }),
      kind: 'query',
      output: briefEngineSchema,
    },
    latestBrief: {
      input: z.strictObject({ project }),
      kind: 'query',
      output: briefEngineSchema.nullable(),
    },
    markBriefRead: {
      input: z.strictObject({ id: z.string() }),
      kind: 'mutation',
      output: briefEngineSchema,
      writes: 'attention',
    },
    saveBrief: {
      input: z.strictObject({
        // Unchecked here: the host's checks report a bad shape or theme in the one failure list.
        brief: z.unknown(),
        model: z.string(),
        page_read_at: z.date(),
        project,
      }),
      kind: 'mutation',
      output: briefEngineSchema,
    },
  } as const;
}
