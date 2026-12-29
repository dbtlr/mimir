import { z } from 'zod';

const method = z.enum(['squash', 'rebase', 'merge', 'fast-forward']);
const mergeBy = z.enum(['operator', 'agent']);
const action = z.enum(['approve', 'authorize', 'delegate', 'revoke']);
const minutes = z.number().int().positive().max(2147483647);
const number = z.number().int().positive();
const task = z.strictObject({
  description: z.string().nullable(),
  id: z.string(),
  title: z.string(),
});

export const agreementStatusSchema = z.strictObject({
  authorized: z.boolean(),
  merge_by: mergeBy,
  number: number.nullable(),
  state: z.enum(['missing', 'current', 'outdated']),
});
export type AgreementStatus = z.output<typeof agreementStatusSchema>;

/** Every answer preserves the full terms and the ordered member versions it covers. */
function record<T extends z.ZodType>(at: T) {
  return z.strictObject({
    action,
    at,
    caller: z.string(),
    delivery: z.string().nullable(),
    /** A task-only answer carries forward the other members without approving the group. */
    member_only: z.string().optional(),
    members: z
      .array(
        task.extend({
          authorized: z.boolean(),
          /** Historical context only. A separate answer now governs this member. */
          superseded: z.literal(true).optional(),
        }),
      )
      .min(1),
    merge_by: mergeBy,
    method,
    number,
    project: z.string(),
    reply: z.string(),
    summary: z.string().nullable(),
    target: z.string(),
    terms: z.string(),
    time_cap_minutes: minutes.nullable(),
  });
}
export const agreementRecordSchema = record(z.iso.datetime());
export type AgreementRecord = z.output<typeof agreementRecordSchema>;

function view<T extends z.ZodType>(at: T) {
  const entry = record(at);
  return z.strictObject({
    agreement: entry.nullable(),
    changed: z.array(z.string()),
    group_current: z.boolean(),
    history: z.array(entry).optional(),
    id: z.string(),
    live: z
      .strictObject({
        id: z.string(),
        members: z.array(z.string()),
        terms: z.string().nullable(),
        time_cap_minutes: minutes.nullable(),
      })
      .optional(),
    members: z.array(
      task.extend({
        status: agreementStatusSchema,
        version: z.string(),
        waiting_on: z.array(z.string()),
      }),
    ),
    next: z.string(),
    status: agreementStatusSchema,
    version: z.string(),
  });
}
export const agreementEncoder = view(z.date().transform((value) => value.toISOString()));
export const agreementIntentView = view(z.iso.datetime().transform((value) => new Date(value)));
export type AgreementView = z.output<typeof agreementEncoder>;
const engineView = view(z.date());
export type EngineAgreement = z.output<typeof engineView>;

export const agreementSchemas = {
  agreement: {
    input: z.strictObject({ history: z.boolean().optional(), id: z.string() }),
    kind: 'query',
    output: engineView,
  },
  recordAgreement: {
    input: z.strictObject({
      action,
      authorize: z.array(z.string()).optional(),
      delivery: z.string().optional(),
      members: z.array(z.strictObject({ id: z.string(), version: z.string() })).min(1),
      merge_by: mergeBy.optional(),
      method: method.optional(),
      reply: z.string(),
      summary: z.string().optional(),
      target: z.string().optional(),
      terms: z.string().optional(),
      time_cap_minutes: minutes.optional(),
    }),
    kind: 'mutation',
    output: engineView,
  },
} as const;

/** Default terms when the console shows the task without additional terms from a chat. */
export const CONSOLE_TERMS = 'The task title and description shown in the console.';

/** One version of the task, its recorded agreement and the terms a new answer would use. */
const pickup = z.strictObject({
  agreement: engineView,
  approved: z.boolean(),
  group_title: z.string().nullable(),
  legacy: z
    .strictObject({
      at: z.date(),
      description: z.string().nullable(),
      fingerprint: z.string().nullable(),
      matches: z.boolean().nullable(),
      note: z.string(),
      title: z.string().nullable(),
    })
    .nullable(),
  proposal: z.strictObject({ merge_by: mergeBy, method, target: z.string() }),
  shared: z.boolean(),
  version: z.string(),
});
export type TaskPickup = z.output<typeof pickup>;

const taskVersion = { id: z.string(), version: z.string().min(1) };
export const pickupSchemas = {
  answerPickup: {
    input: z.strictObject({
      ...taskVersion,
      action: z.enum(['approve', 'approve_and_start', 'authorize']),
      merge_by: mergeBy.optional(),
      method: method.optional(),
      target: z.string().optional(),
    }),
    kind: 'mutation',
    output: pickup,
  },
  pickup: {
    input: z.strictObject({ id: z.string() }),
    kind: 'query',
    output: pickup.nullable(),
  },
  pickupReservation: {
    input: z.strictObject({ id: z.string(), requestKey: z.string().min(1) }),
    kind: 'query',
    output: z.strictObject({ label: z.string(), threadId: z.string() }).nullable(),
  },
  reservePickup: {
    input: z.strictObject({
      ...taskVersion,
      branch: z.string().optional(),
      environmentId: z.string().min(1),
      receipt: z.strictObject({ label: z.string(), requestKey: z.string().min(1) }).optional(),
      threadId: z.string().min(1),
    }),
    kind: 'mutation',
    output: z.strictObject({ purpose: z.enum(['groom', 'work']) }),
  },
} as const;
