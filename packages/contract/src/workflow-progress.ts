import { z } from 'zod';

import { WORKFLOW_STEP_VALUES } from './workflow';

/** The review roles that keep progress of their own within a step. */
export const WORKFLOW_PROGRESS_ROLE_VALUES = ['reviewer', 'judge'] as const;
/** `interrupted` is known to have stopped without a result. `uncertain` could not be established. */
export const WORKFLOW_PROGRESS_STATE_VALUES = [
  'waiting',
  'started',
  'interrupted',
  'uncertain',
  'completed',
] as const;

export type WorkflowProgressRole = (typeof WORKFLOW_PROGRESS_ROLE_VALUES)[number];
export type WorkflowProgressState = (typeof WORKFLOW_PROGRESS_STATE_VALUES)[number];

const counted = () => z.number().int().max(2_147_483_647);

/**
 * One entry in the progress of a task or a delivery. Entries are only ever added, so the
 * newest one for a step and role is where it stands. An entry grants nothing.
 */
export const workflowProgressRecordSchema = z.strictObject({
  /** The canonical instant it was recorded: UTC, in milliseconds. */
  at: z.iso.datetime({ precision: 3 }),
  /** The attempt this entry is about, as its harness names it. */
  attempt: z.string().nullable(),
  /** The client that recorded it. The host supplies it, never the client. */
  caller: z.string(),
  /** The task or the delivery it is about. */
  id: z.string(),
  /** The step's extra instructions, as they stood when it began. */
  instructions: z.string().nullable(),
  model: z.string().nullable(),
  /** What the next agent does. */
  next: z.string(),
  /** Counts up from 1 for each task or delivery. */
  number: counted().positive(),
  /** The key of the project that holds the task or delivery. */
  project: z.string(),
  provider: z.string().nullable(),
  reason: z.string().nullable(),
  /** What `request_id` asked for, so a retry can be told from another request under its name. */
  request_digest: z.string(),
  /** Names one write. A task or delivery takes each once. */
  request_id: z.string(),
  /** Where to read what the attempt found. */
  result: z.string().nullable(),
  role: z.enum(WORKFLOW_PROGRESS_ROLE_VALUES).nullable(),
  /** The revision of the workflow settings in use; 0 is the defaults. */
  settings_revision: counted().nonnegative(),
  /** The skill in use; null is the step's default method. */
  skill: z.string().nullable(),
  state: z.enum(WORKFLOW_PROGRESS_STATE_VALUES),
  step: z.enum(WORKFLOW_STEP_VALUES),
  /** The work it is about: a commit, or another reference. */
  work_revision: z.string(),
});
export type WorkflowProgressRecord = z.output<typeof workflowProgressRecordSchema>;

/** The current step and the two review roles it owns, plus the history when requested. */
function progressView<T extends z.ZodType>(at: T) {
  const entry = workflowProgressRecordSchema.extend({ at });
  return z.strictObject({
    enabled: z.boolean(),
    history: z.array(entry).optional(),
    id: z.string(),
    judge: entry.nullable(),
    latest_revision: z.number().int().nonnegative(),
    project: z.string(),
    /** Acknowledges the original entry even when the reply was lost and new work has begun. */
    recorded: counted().positive().optional(),
    reviewer: entry.nullable(),
    step: entry.nullable(),
    version: z.string(),
  });
}

export const progressEncoder = progressView(z.date().transform((value) => value.toISOString()));
export const progressIntentView = progressView(
  z.iso.datetime().transform((value) => new Date(value)),
);
export type WorkflowProgressView = z.output<typeof progressEncoder>;
const output = progressView(z.date());
export const progressSchemas = {
  progress: {
    input: z.strictObject({ history: z.boolean().optional(), id: z.string() }),
    kind: 'query',
    output,
  },
  recordProgress: {
    input: z.strictObject({
      attempt: z.string().optional(),
      id: z.string(),
      model: z.string().optional(),
      next: z.string(),
      provider: z.string().optional(),
      reason: z.string().optional(),
      request_id: z.string(),
      result: z.string().optional(),
      role: z.enum(WORKFLOW_PROGRESS_ROLE_VALUES).optional(),
      state: z.enum(WORKFLOW_PROGRESS_STATE_VALUES),
      step: z.enum(WORKFLOW_STEP_VALUES),
      version: z.string(),
      work_revision: z.string(),
    }),
    kind: 'mutation',
    output,
  },
} as const;
