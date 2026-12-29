import { z } from 'zod';

import { agreementStatusSchema } from './agreement';
import { BLOCK_OWNER_VALUES } from './enums';
import { taskRuleChangesSchema } from './task-check';

export const DELIVERY_LIFECYCLE_VALUES = [
  'agreed',
  'running',
  'milestone',
  'landed',
  'abandoned',
] as const;
export const DELIVERY_HOLD_VALUES = ['none', 'stopped', 'paused'] as const;
export const DELIVERY_HISTORY_KIND_VALUES = ['lifecycle', 'hold', 'member'] as const;
/** What a `member` history row records happened to its task. */
export const DELIVERY_MEMBER_EVENT_VALUES = ['joined', 'left', 'released', 'abandoned'] as const;
export type DeliveryLifecycle = (typeof DELIVERY_LIFECYCLE_VALUES)[number];
export type DeliveryHold = (typeof DELIVERY_HOLD_VALUES)[number];
/** The largest time cap or sequence a delivery stores: both columns are int32. */
export const DELIVERY_INT_MAX = 2_147_483_647;
/** A whole number of minutes or a sequence: positive, and within the stores' int32 columns. */
const positiveInt32 = z.number().int().positive().max(DELIVERY_INT_MAX);
export const deliveryFields = {
  agreement: z.string().nullable().optional(),
  branch: z.string().nullable().optional(),
  external_ref: z.string().nullable().optional(),
  harness: z.string().nullable().optional(),
  host: z.string().nullable().optional(),
  session: z.string().nullable().optional(),
  time_cap_minutes: positiveInt32.nullable().optional(),
};
export const deliveryHistorySchema = z.strictObject({
  at: z.string(),
  block_owner: z.enum(BLOCK_OWNER_VALUES).nullable(),
  caller: z.string().nullable(),
  from_value: z.string().nullable(),
  kind: z.enum(DELIVERY_HISTORY_KIND_VALUES),
  reason: z.string().nullable(),
  task: z.string().nullable(),
  to_value: z.string().nullable(),
});
export const deliveryRecordSchema = z.strictObject({
  agreement: z.string().nullable(),
  block_owner: z.enum(BLOCK_OWNER_VALUES).nullable(),
  branch: z.string().nullable(),
  created_at: z.string(),
  external_ref: z.string().nullable(),
  harness: z.string().nullable(),
  hold: z.enum(DELIVERY_HOLD_VALUES),
  hold_reason: z.string().nullable(),
  host: z.string().nullable(),
  id: z.string(),
  lifecycle: z.enum(DELIVERY_LIFECYCLE_VALUES),
  phase: z.string(),
  project_key: z.string(),
  seq: positiveInt32,
  session: z.string().nullable(),
  time_cap_minutes: positiveInt32.nullable(),
  title: z.string(),
  updated_at: z.string(),
});
export const deliveryViewSchema = deliveryRecordSchema.extend({
  elapsed_minutes: z.number().nonnegative().nullable(),
  history: z.array(deliveryHistorySchema),
  members: z.array(z.string()),
});
export const deliveryEngineSchema = deliveryViewSchema.extend({
  created_at: z.date(),
  history: z.array(deliveryHistorySchema.extend({ at: z.date() })),
  updated_at: z.date(),
});
export type EngineDelivery = z.output<typeof deliveryEngineSchema>;

/** The kinds of a delivery's finding entries: one table, one numbering. */
export const DELIVERY_FINDING_KIND_VALUES = ['limitation', 'declined'] as const;
const findingNumber = z.number().int().positive().max(DELIVERY_INT_MAX);
/** A known limitation as `get KEY-dN` carries it. */
export const deliveryLimitationSchema = z.strictObject({
  created_at: z.string(),
  number: findingNumber,
  text: z.string(),
});
/** A declined finding as `get KEY-dN` carries it. */
export const deliveryDeclinedSchema = z.strictObject({
  created_at: z.string(),
  finding: z.string(),
  number: findingNumber,
  reason: z.string(),
});
/** Where a delivery's run journal is: the live pad's UUID and the frozen journals' ids. */
export const deliveryJournalSchema = z.strictObject({
  artifacts: z.array(z.string()),
  scratchpad: z.string().nullable(),
});
/** One entry with its delivery: the row the transfer document carries. */
export const deliveryFindingRecordSchema = z.strictObject({
  created_at: z.string(),
  delivery: z.string(),
  kind: z.enum(DELIVERY_FINDING_KIND_VALUES),
  number: findingNumber,
  reason: z.string().nullable(),
  text: z.string(),
});
export type DeliveryFindingRecord = z.output<typeof deliveryFindingRecordSchema>;
export type DeliveryLimitation = z.output<typeof deliveryLimitationSchema>;
export type DeliveryDeclined = z.output<typeof deliveryDeclinedSchema>;
export type DeliveryJournal = z.output<typeof deliveryJournalSchema>;

export const deliveryFollowUpRecordSchema = z.strictObject({
  delivery: z.string(),
  linked_at: z.string(),
  seed: z.string().nullable(),
  task: z.string().nullable(),
  unlinked_at: z.string().nullable(),
});
export type DeliveryFollowUpRecord = z.output<typeof deliveryFollowUpRecordSchema>;
const followUpSchema = z.strictObject({
  id: z.string(),
  linked_at: z.string(),
  status: z.string(),
  title: z.string(),
});
/** A delivery as `get KEY-dN` reads it: the record, its lists, and where its journal is. */
export const deliveryDetailViewSchema = deliveryViewSchema.extend({
  agreement_status: agreementStatusSchema.optional(),
  declined: z.array(deliveryDeclinedSchema),
  follow_ups: z.array(followUpSchema),
  journal: deliveryJournalSchema,
  limitations: z.array(deliveryLimitationSchema),
  /** Each staged member that no check covers against the rules as they are, in member order. */
  rule_changes: z.array(taskRuleChangesSchema()),
});
export const deliveryDetailEngineSchema = deliveryEngineSchema.extend({
  agreement_status: agreementStatusSchema.optional(),
  declined: z.array(deliveryDeclinedSchema.extend({ created_at: z.date() })),
  follow_ups: z.array(followUpSchema.extend({ linked_at: z.date() })),
  journal: deliveryJournalSchema,
  limitations: z.array(deliveryLimitationSchema.extend({ created_at: z.date() })),
  rule_changes: z.array(taskRuleChangesSchema()),
});
/** A landed delivery, with each task it finished that no check covered. */
const deliveryLandedSchema = deliveryEngineSchema.extend({
  agreement_changes: z.array(z.string()).optional(),
  rule_changes: z.array(taskRuleChangesSchema()),
});
export type DeliveryDetailView = z.output<typeof deliveryDetailViewSchema>;
export type EngineDeliveryDetail = z.output<typeof deliveryDetailEngineSchema>;

export function decodeDelivery(view: DeliveryDetailView): EngineDeliveryDetail;
export function decodeDelivery(view: DeliveryView): EngineDelivery;
export function decodeDelivery(
  view: DeliveryView | DeliveryDetailView,
): EngineDelivery | EngineDeliveryDetail {
  const decoded = {
    ...view,
    created_at: new Date(view.created_at),
    history: view.history.map((entry) => ({ ...entry, at: new Date(entry.at) })),
    updated_at: new Date(view.updated_at),
  };
  if ('limitations' in view) {
    return {
      ...decoded,
      declined: view.declined.map((entry) => ({
        ...entry,
        created_at: new Date(entry.created_at),
      })),
      follow_ups: view.follow_ups.map((entry) => ({
        ...entry,
        linked_at: new Date(entry.linked_at),
      })),
      limitations: view.limitations.map((entry) => ({
        ...entry,
        created_at: new Date(entry.created_at),
      })),
    };
  }
  return decoded;
}
export function encodeDelivery(view: EngineDeliveryDetail): DeliveryDetailView;
export function encodeDelivery(view: EngineDelivery): DeliveryView;
export function encodeDelivery(
  view: EngineDelivery | EngineDeliveryDetail,
): DeliveryView | DeliveryDetailView {
  const encoded = {
    ...view,
    created_at: view.created_at.toISOString(),
    history: view.history.map((entry) => ({ ...entry, at: entry.at.toISOString() })),
    updated_at: view.updated_at.toISOString(),
  };
  if ('limitations' in view) {
    return {
      ...encoded,
      declined: view.declined.map((entry) => ({
        ...entry,
        created_at: entry.created_at.toISOString(),
      })),
      follow_ups: view.follow_ups.map((entry) => ({
        ...entry,
        linked_at: entry.linked_at.toISOString(),
      })),
      limitations: view.limitations.map((entry) => ({
        ...entry,
        created_at: entry.created_at.toISOString(),
      })),
    };
  }
  return encoded;
}
/** What a since-read event is: the log or row kind it reports. */
export const DELIVERY_EVENT_KIND_VALUES = [
  'lifecycle',
  'hold',
  'member',
  'limitation',
  'declined',
  'follow_up',
  'dependency',
  'assignment',
  'note',
  'item',
  'decided',
  'link',
  'delivery',
  'journal',
] as const;
export type DeliveryEventKind = (typeof DELIVERY_EVENT_KIND_VALUES)[number];
/** One thing that changed on a delivery after the caller's cursor. Every field is always present, null when its kind has none. */
export const deliveryEventSchema = z.strictObject({
  at: z.string(),
  from: z.string().nullable(),
  id: z.string(),
  kind: z.enum(DELIVERY_EVENT_KIND_VALUES),
  number: z.number().int().nullable(),
  reason: z.string().nullable(),
  record: z.string(),
  task: z.string().nullable(),
  text: z.string().nullable(),
  to: z.string().nullable(),
});
/** The since read as a transport carries it: the delivery as `get` reads it, the cursors, and the events. */
export const deliverySinceViewSchema = z.strictObject({
  as_of: z.string(),
  delivery: deliveryDetailViewSchema,
  events: z.array(deliveryEventSchema),
  since: z.string(),
});
/**
 * The since cursor: an instant whose UTC year is 0100 to 9999, the range of
 * Mimir's canonical instants (MIN_YEAR in core's time module). An instant outside it has no
 * four-digit spelling the caller could
 * pass back.
 */
export const sinceCursorSchema = z
  .date()
  .min(new Date('0100-01-01T00:00:00.000Z'))
  .max(new Date('9999-12-31T23:59:59.999Z'));
export const deliverySinceEngineSchema = z.strictObject({
  as_of: z.date(),
  delivery: deliveryDetailEngineSchema,
  events: z.array(deliveryEventSchema.extend({ at: z.date() })),
  since: z.date(),
});
export type DeliveryEvent = z.output<typeof deliveryEventSchema>;
export type DeliverySinceView = z.output<typeof deliverySinceViewSchema>;
export type EngineDeliverySince = z.output<typeof deliverySinceEngineSchema>;
/**
 * Whether a member's own abandon stands in for a delivery history row in the
 * delivery's Journal (MMR-822): the row is a member `abandoned` row, and the
 * Journal's member status changes hold a lifecycle change of that task to
 * `abandoned` at or after it, which carries the reason. Every copy of such a
 * row matches. The console's rows and the page read's count apply this one
 * rule, so the Journal tab's count is the rows it shows.
 */
export function abandonStandsIn(
  entry: { at: Date; kind: string; task: string | null; to_value: string | null },
  transitions: readonly { at: Date; kind: string; task: string; to: string | null }[],
): boolean {
  return (
    entry.kind === 'member' &&
    entry.to_value === 'abandoned' &&
    transitions.some(
      (row) =>
        row.task === entry.task &&
        row.kind === 'lifecycle' &&
        row.to === 'abandoned' &&
        row.at.getTime() >= entry.at.getTime(),
    )
  );
}

export function decodeDeliverySince(view: DeliverySinceView): EngineDeliverySince {
  return {
    as_of: new Date(view.as_of),
    delivery: decodeDelivery(view.delivery),
    events: view.events.map((event) => ({ ...event, at: new Date(event.at) })),
    since: new Date(view.since),
  };
}
/* eslint-disable sort-keys -- the wire order is the contract's reading order: the delivery, the cursors, then each event by id, time, record, kind, and its fields. */
export function encodeDeliverySince(view: EngineDeliverySince): DeliverySinceView {
  return {
    delivery: encodeDelivery(view.delivery),
    since: view.since.toISOString(),
    as_of: view.as_of.toISOString(),
    events: view.events.map((event) => ({
      id: event.id,
      at: event.at.toISOString(),
      record: event.record,
      kind: event.kind,
      task: event.task,
      number: event.number,
      from: event.from,
      to: event.to,
      reason: event.reason,
      text: event.text,
    })),
  };
}
/* eslint-enable sort-keys */
export type DeliveryRecord = z.output<typeof deliveryRecordSchema>;
export type DeliveryHistory = z.output<typeof deliveryHistorySchema>;
/** A history row a verb appends; the store stamps its caller. */
export type NewDeliveryHistory = Omit<DeliveryHistory, 'caller'>;
export type DeliveryView = z.output<typeof deliveryViewSchema>;
export function deliverySchemas<P extends z.ZodType<string>>(project: P) {
  return {
    deliveries: {
      input: z.strictObject({ project }),
      kind: 'query',
      output: z.array(deliveryEngineSchema),
    },
    deliveryAbandon: {
      input: z.strictObject({ id: z.string(), reason: z.string() }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliveryBlock: {
      input: z.strictObject({
        id: z.string(),
        on: z.enum(BLOCK_OWNER_VALUES).optional(),
        reason: z.string(),
      }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliveryCreate: {
      input: z.strictObject({
        ...deliveryFields,
        phase: z.string(),
        tasks: z.array(z.string()).optional(),
        title: z.string().min(1),
      }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliveryDecline: {
      input: z.strictObject({ finding: z.string(), id: z.string(), reason: z.string() }),
      kind: 'mutation',
      output: deliveryDetailEngineSchema,
    },
    deliveryLand: {
      input: z.strictObject({ id: z.string() }),
      kind: 'mutation',
      output: deliveryLandedSchema,
    },
    deliveryLimitation: {
      input: z.strictObject({ id: z.string(), text: z.string() }),
      kind: 'mutation',
      output: deliveryDetailEngineSchema,
    },
    deliveryPark: {
      input: z.strictObject({ id: z.string(), reason: z.string() }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliveryReturn: {
      input: z.strictObject({ id: z.string(), reason: z.string().optional() }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliverySince: {
      input: z.strictObject({ id: z.string(), since: sinceCursorSchema }),
      kind: 'query',
      output: deliverySinceEngineSchema,
    },
    deliveryStart: {
      input: z.strictObject({ id: z.string() }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliverySubmit: {
      input: z.strictObject({ id: z.string() }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliveryUnblock: {
      input: z.strictObject({ id: z.string() }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliveryUnpark: {
      input: z.strictObject({ id: z.string() }),
      kind: 'mutation',
      output: deliveryEngineSchema,
    },
    deliveryUpdate: {
      input: z.strictObject({
        ...deliveryFields,
        follow_ups: z.array(z.string()).optional(),
        id: z.string(),
        title: z.string().min(1).optional(),
        unfollow_ups: z.array(z.string()).optional(),
      }),
      kind: 'mutation',
      output: deliveryDetailEngineSchema,
    },
    getDelivery: {
      input: z.strictObject({ id: z.string() }),
      kind: 'query',
      output: deliveryDetailEngineSchema,
    },
  } as const;
}

/** Delivery claims shared by domain rules and transport descriptors. */
export const DELIVERY_OP_FACTS = {
  abandon: {
    axis: 'lifecycle',
    from: ['agreed', 'running', 'milestone'],
    method: 'deliveryAbandon',
    reason: 'required',
    to: 'abandoned',
  },
  block: {
    axis: 'hold',
    from: ['none'],
    method: 'deliveryBlock',
    reason: 'required',
    to: 'stopped',
  },
  land: {
    axis: 'lifecycle',
    from: ['milestone'],
    method: 'deliveryLand',
    reason: 'none',
    to: 'landed',
  },
  park: { axis: 'hold', from: ['none'], method: 'deliveryPark', reason: 'required', to: 'paused' },
  return: {
    axis: 'lifecycle',
    from: ['milestone'],
    method: 'deliveryReturn',
    reason: 'optional',
    to: 'running',
  },
  start: {
    axis: 'lifecycle',
    from: ['agreed'],
    method: 'deliveryStart',
    reason: 'none',
    to: 'running',
  },
  submit: {
    axis: 'lifecycle',
    from: ['running'],
    method: 'deliverySubmit',
    reason: 'none',
    to: 'milestone',
  },
  unblock: {
    axis: 'hold',
    from: ['stopped'],
    method: 'deliveryUnblock',
    reason: 'none',
    to: 'none',
  },
  unpark: { axis: 'hold', from: ['paused'], method: 'deliveryUnpark', reason: 'none', to: 'none' },
} as const;
export type DeliveryVerb = keyof typeof DELIVERY_OP_FACTS;

/** Whether a flat verb has delivery semantics. */
export function isDeliveryVerb(verb: string): verb is DeliveryVerb {
  return Object.hasOwn(DELIVERY_OP_FACTS, verb);
}
