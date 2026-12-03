import { z } from 'zod';

/** The seven lenses a daily brief piece looks through (ADR 0048). */
export const BRIEF_THEMES = [
  'momentum',
  'next_direction',
  'opportunity',
  'seed_pattern',
  'forgotten',
  'outdated',
  'urgent',
] as const;

export type BriefTheme = (typeof BRIEF_THEMES)[number];

/**
 * One piece of a daily brief. The schema states shape only; the host's checks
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

/** A saved brief as the store returns it: the wire form, with ISO-8601 UTC instants. */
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
 * The daily brief's Engine methods (ADR 0048).
 *
 * - `getBrief` reads one brief by `KEY-bN`; an unknown id or an archived project is not found.
 * - `latestBrief` reads a project's highest-sequence brief, or null when it has none.
 * - `briefInbox` lists, for each active project, its latest brief when that brief has pieces
 *   and is unread, newest saved first.
 * - `markBriefRead` sets the read mark once; marking a read brief again changes nothing.
 * - `saveBrief` is the host's brief run's save. It runs the brief checks and refuses, inside
 *   the write, an archived project or one whose brief switch is off. A brief with no pieces
 *   is saved already read. Neither a save nor a read mark moves the project's last activity.
 */
export function briefSchemas<P extends z.ZodType<string>>(project: P) {
  return {
    briefInbox: {
      input: z.strictObject({}),
      kind: 'query',
      output: z.array(briefEngineSchema),
    },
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
    },
    saveBrief: {
      input: z.strictObject({
        model: z.string(),
        page_read_at: z.date(),
        pieces: z.array(briefPieceSchema),
        project,
      }),
      kind: 'mutation',
      output: briefEngineSchema,
    },
  } as const;
}
