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
