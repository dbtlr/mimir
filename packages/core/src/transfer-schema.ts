import {
  agreementRecordSchema,
  briefRecordSchema,
  checklistRecordSchema,
  deliveryFindingRecordSchema,
  decisionViewSchema,
  decisionHistorySchema,
  AGENDA_ITEM_STATE_VALUES,
  BLOCK_OWNER_VALUES,
  GROOMING_VALUES,
  HOLD_VALUES,
  LIFECYCLE_VALUES,
  NODE_TYPE_VALUES,
  PRIORITY_VALUES,
  GUIDANCE_CHANGE_LIFECYCLE_VALUES,
  GUIDANCE_DRAFT_ACTION_VALUES,
  GUIDANCE_DRAFT_STATE_VALUES,
  GUIDANCE_FINDING_ANSWER_VALUES,
  GUIDANCE_HISTORY_KIND_VALUES,
  GUIDANCE_RULE_KIND_VALUES,
  SEED_KIND_VALUES,
  SEED_LIFECYCLE_VALUES,
  SIZE_VALUES,
  TASK_CHECK_OUTCOME_VALUES,
  TASK_CHECK_RELATION_VALUES,
  TRANSITION_KIND_VALUES,
  deliveryRecordSchema,
  deliveryHistorySchema,
  deliveryFollowUpRecordSchema,
  guidanceCaseSchema,
  guidanceSnapshotSchema,
  parseCaller,
  workflowProgressRecordSchema,
  workflowSettingsSchema,
} from '@mimir/contract';
import type { Hold } from '@mimir/contract';
import { z } from 'zod';

import { defaultBlockOwner } from './block-owner';
import type { StoreExport } from './export';
import { STORE_EXPORT_SCHEMA_VERSION } from './export';
import { holdsNoHold, RELEASED_HOLD } from './hold-release';
import { isRankable } from './rank';
import { isScratchpadId } from './scratchpads/store';

// Plain text, not the canonical-instant grammar: import copies stored facts as they
// stand, including a legacy empty timestamp a v0.20 export can carry. Refusing it
// would strand that export and re-stamping it would invent a time, so doctor's
// malformed-timestamp check reports it instead.
const text = z.string();
const nullableText = text.nullable();
const integer = z.int32();
const key = text.regex(/^[A-Z]{2,4}$/);
const handles = z.object({
  branch: text.optional(),
  harness: text.optional(),
  host: text.optional(),
  session: text.optional(),
  worker_harness: text.optional(),
  worker_session: text.optional(),
});
const requiredCaller = text
  .refine((value) => parseCaller(value) !== null, 'expected a caller')
  .nullable();
// Absent before version 19, on every history row.
const caller = requiredCaller.default(null);
const deliveryHistory = deliveryHistorySchema.extend({ caller });
const milestoneHistory = deliveryHistory.extend({
  agreement_number: integer.positive().optional(),
  agreement_through: integer.positive().optional(),
});
const history = z.object({
  at: text,
  caller,
  from: nullableText,
  handles: handles.optional(),
  kind: z.enum(['lifecycle', 'hold', 'dependency', 'move', 'archive']),
  reason: nullableText,
  to: nullableText,
});

/**
 * What an import releases on a terminal task (MMR-616): the whole hold when it
 * is `blocked` or `parked`, only a stray reason when it is `none`, and nothing
 * when it is missing, so the validator still refuses that.
 */
function terminalRelease(
  hold: Hold | null,
): typeof RELEASED_HOLD | { hold_reason: null } | undefined {
  if (hold === 'blocked' || hold === 'parked') {
    return RELEASED_HOLD;
  }
  return hold === 'none' ? { hold_reason: null } : undefined;
}

const positive = integer.positive();
const guidanceVersion = z.object({
  applies_to: text,
  change_id: text,
  replaces: nullableText,
  settled_at: text,
  title: text,
  version: positive,
  why: text,
  wording: text,
});
const guidanceDraft = z.object({
  action: z.enum(GUIDANCE_DRAFT_ACTION_VALUES),
  applies_to: nullableText,
  base_version: positive.nullable(),
  created_at: text,
  edit: positive,
  replaces: nullableText,
  rule: text,
  state: z.enum(GUIDANCE_DRAFT_STATE_VALUES),
  title: nullableText,
  updated_at: text,
  why: nullableText,
  wording: nullableText,
});

const guidanceCheck = z.object({
  caller: requiredCaller,
  cases: z.array(guidanceCaseSchema).nullable(),
  findings: z.array(
    z.object({
      answer: z.enum(GUIDANCE_FINDING_ANSWER_VALUES).nullable(),
      answer_caller: requiredCaller,
      answer_reason: nullableText,
      answer_session: nullableText,
      answered_at: nullableText,
      number: positive,
      text,
    }),
  ),
  finished_at: nullableText,
  guidance_number: integer.nonnegative(),
  harness: nullableText,
  host: nullableText,
  number: positive,
  revision: positive,
  session: text,
  snapshot: guidanceSnapshotSchema,
  started_at: text,
});
const guidanceChange = z.object({
  checks: z.array(guidanceCheck),
  created_at: text,
  drafts: z.array(guidanceDraft),
  follow_ups: z.array(text),
  guidance_number: positive.nullable(),
  id: text,
  lifecycle: z.enum(GUIDANCE_CHANGE_LIFECYCLE_VALUES),
  outcome_reason: nullableText,
  project_key: key,
  reason: text,
  revision: positive,
  seq: positive,
  title: text,
  updated_at: text,
});

const counters = z.object({
  artifact: integer,
  brief: integer.nonnegative().default(0),
  decision: integer.nonnegative().default(0),
  delivery: integer.nonnegative().default(0),
  guidance_change: integer.nonnegative(),
  guidance_rule: integer.nonnegative(),
  node: integer,
  seed: integer,
});
const project = z.object({
  archived_at: nullableText,
  // Absent before version 16 (MMR-863), and then off.
  briefed: z.boolean().default(false),
  counters,
  created_at: text,
  description: nullableText,
  guidance_number: integer.nonnegative(),
  key,
  name: text,
  // Absent in a document written before the field existed (MMR-493), and then unpinned.
  pinned: z.boolean().default(false),
  // Absent before version 5 (MMR-543), and then none.
  remote: nullableText.default(null),
  updated_at: text,
});

/** Shape and vocabulary at the import boundary, checked against the Store record type. */
export const transferSchema = z.object({
  agreements: z.array(agreementRecordSchema),
  annotations: z.array(z.object({ content: text, created_at: text, node_id: text })),
  artifacts: z.array(
    z.object({
      content: text,
      created_at: text,
      // Absent in a document written before run journals (MMR-691).
      delivery: nullableText.default(null),
      key,
      links: z.array(text),
      seq: integer.nonnegative(),
      source_scratch: nullableText,
      summary: nullableText,
      tags: z.array(text),
      title: text,
      updated_at: text,
    }),
  ),
  bodySections: z.array(
    z.object({
      description: nullableText.optional(),
      next: z.object({ present: z.boolean(), text: nullableText }),
      stem: text,
    }),
  ),
  // Absent before version 17 (MMR-864).
  briefs: z.array(briefRecordSchema).default([]),
  checklist_items: z.array(checklistRecordSchema).default([]),
  decisions: z
    .array(
      decisionViewSchema.extend({
        history: z.array(decisionHistorySchema.extend({ caller })),
        option_details: z.array(z.string().nullable()).nullable().default(null),
      }),
    )
    .default([]),
  deliveries: z
    .array(deliveryRecordSchema.extend({ history: z.array(milestoneHistory) }))
    .default([]),
  delivery_findings: z.array(deliveryFindingRecordSchema).default([]),
  delivery_follow_ups: z.array(deliveryFollowUpRecordSchema).default([]),
  edges: z.array(z.object({ depends_on_node_id: text, node_id: text })),
  exported_at: text,
  guidance_changes: z.array(guidanceChange),
  guidance_history: z.array(
    z.object({
      at: text,
      caller: requiredCaller,
      change_id: nullableText,
      from_value: nullableText,
      kind: z.enum(GUIDANCE_HISTORY_KIND_VALUES),
      reason: nullableText,
      rule_id: nullableText,
      session: nullableText,
      to_value: nullableText,
    }),
  ),
  guidance_relations: z.array(z.object({ related_id: text, rule_id: text })),
  guidance_rules: z.array(
    z.object({
      created_at: text,
      id: text,
      kind: z.enum(GUIDANCE_RULE_KIND_VALUES),
      project_key: key,
      retired_at: nullableText,
      seq: positive,
      sources: z.array(z.object({ artifact: nullableText, task: nullableText })),
      tags: z.array(text),
      updated_at: text,
      versions: z.array(guidanceVersion),
    }),
  ),
  nodes: z.array(
    z
      .object({
        // Absent in a document written before the field existed (MMR-438); the
        // transform below derives it.
        block_owner: z.enum(BLOCK_OWNER_VALUES).nullable().optional(),
        branch: nullableText,
        completed_at: nullableText,
        created_at: text,
        delivery: nullableText.optional(),
        description: nullableText,
        external_ref: nullableText,
        // Absent in a document written before the field existed; the
        // transform below defaults it.
        grooming: z.enum(GROOMING_VALUES).nullable().optional(),
        harness: nullableText,
        hold: z.enum(HOLD_VALUES).nullable(),
        hold_reason: nullableText,
        host: nullableText,
        id: text,
        lifecycle: z.enum(LIFECYCLE_VALUES).nullable(),
        open_ended: z.boolean().nullable(),
        parent_id: nullableText,
        priority: z.enum(PRIORITY_VALUES).nullable(),
        project_id: key,
        rank: integer.nullable(),
        seq: integer.nonnegative(),
        session: nullableText,
        size: z.enum(SIZE_VALUES).nullable(),
        summary: nullableText,
        target: nullableText,
        title: text,
        type: z.enum(NODE_TYPE_VALUES),
        updated_at: text,
        upstream: nullableText,
        worker_harness: nullableText.optional(),
        worker_session: nullableText.optional(),
      })
      // A document written before `grooming` existed imports with the default a
      // fresh node is born with: `not_groomed` for a task, none for a container.
      // A document written before `block_owner` existed (or one that left a
      // blocked task's owner null) takes the owner its `upstream` implies; the
      // owner is empty unless the hold is `blocked`, which the validator checks.
      // A terminal task imports unheld (MMR-616): a document an older binary
      // wrote can carry the `blocked` or `parked` hold its `done` or `abandon`
      // left behind, or a stray reason beside no hold, which migration 0011
      // also clears. A missing hold or a stray owner on an unheld task is not
      // residue: it still reaches the validator and is refused.
      .transform((node) => {
        const released = holdsNoHold(node.lifecycle) ? terminalRelease(node.hold) : undefined;
        // A task outside the rankable set imports unranked (MMR-700): an older
        // export can carry the rank it held before it left the set, and reorder
        // would otherwise move it. The hold read here is the one after release.
        const hold = released && 'hold' in released ? released.hold : node.hold;
        const unranked = node.type === 'task' && !isRankable(node.lifecycle, hold);
        return {
          ...node,
          block_owner:
            node.block_owner ?? (node.hold === 'blocked' ? defaultBlockOwner(node.upstream) : null),
          delivery: node.delivery ?? null,
          grooming: node.grooming ?? (node.type === 'task' ? ('not_groomed' as const) : null),
          worker_harness: node.worker_harness ?? null,
          worker_session: node.worker_session ?? null,
          ...released,
          ...(unranked ? { rank: null } : {}),
        };
      }),
  ),
  projects: z.array(project),
  // An older document parses into the current shape, with what it lacks
  // defaulted, so the version normalizes too.
  schema_version: z
    .union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
      z.literal(7),
      z.literal(8),
      z.literal(9),
      z.literal(10),
      z.literal(11),
      z.literal(12),
      z.literal(13),
      z.literal(14),
      z.literal(15),
      z.literal(16),
      z.literal(17),
      z.literal(18),
      z.literal(19),
      z.literal(20),
      z.literal(21),
      z.literal(22),
      z.literal(23),
      z.literal(24),
      z.literal(25),
      z.literal(26),
      z.literal(27),
      z.literal(STORE_EXPORT_SCHEMA_VERSION),
    ])
    .transform((): typeof STORE_EXPORT_SCHEMA_VERSION => STORE_EXPORT_SCHEMA_VERSION),
  scratchpads: z.array(
    z.object({
      agenda: z.array(
        z.object({
          content: text,
          number: integer,
          reason: nullableText,
          state: z.enum(AGENDA_ITEM_STATE_VALUES),
        }),
      ),
      anchors: z.array(text),
      createdAt: text,
      // Absent in a document written before run journals (MMR-691).
      delivery: nullableText.default(null),
      // Both absent before version 20 (MMR-1139).
      discardReason: nullableText.default(null),
      discardedAt: nullableText.default(null),
      freezingAt: nullableText,
      id: text.refine(isScratchpadId, 'expected a canonical scratchpad UUID'),
      journal: z.array(z.object({ at: text, content: text, number: integer })),
      project: key,
      title: text,
      updatedAt: text,
    }),
  ),
  seeds: z.array(
    z.object({
      created_at: text,
      description: nullableText,
      history: z.array(history),
      key,
      kind: z.enum(SEED_KIND_VALUES),
      lifecycle: z.enum(SEED_LIFECYCLE_VALUES),
      requester: nullableText,
      seq: integer.nonnegative(),
      spawned: z.array(text),
      title: text,
      updated_at: text,
    }),
  ),
  tags: z.array(z.object({ entity_id: text, entity_type: z.enum(['node', 'project']), tag: text })),
  task_checks: z.array(
    z.object({
      at: text,
      caller: requiredCaller,
      description: nullableText,
      guidance_number: integer,
      number: positive,
      outcome: z.enum(TASK_CHECK_OUTCOME_VALUES),
      reason: nullableText,
      rules: z.array(
        z.object({
          granted_in: positive.nullable(),
          relation: z.enum(TASK_CHECK_RELATION_VALUES),
          rule: text,
          version: positive,
        }),
      ),
      session: nullableText,
      task: text,
      title: text,
    }),
  ),
  transitions: z.array(
    z.object({
      at: text,
      caller,
      from_value: nullableText,
      handles: handles.optional(),
      kind: z.enum(TRANSITION_KIND_VALUES),
      node_id: nullableText.optional(),
      project_id: nullableText.optional(),
      reason: nullableText.optional(),
      to_value: nullableText,
    }),
  ),
  workflow_progress: z.array(workflowProgressRecordSchema),
  workflow_revisions: z.array(
    z.object({
      project_key: key,
      revision: positive,
      saved_at: text,
      settings: workflowSettingsSchema(),
    }),
  ),
}) satisfies z.ZodType<StoreExport>;

/** A hold history row carries the owner on both sides of a stop. */
export function recordsStop(row: {
  kind: string;
  from_value: string | null;
  to_value: string | null;
}): boolean {
  return row.kind === 'hold' && (row.from_value === 'stopped' || row.to_value === 'stopped');
}

// Keep the current format strict. Only older exports can omit these fields.
const legacyHistory = deliveryHistory.partial({ block_owner: true }).transform((row) => {
  const { block_owner = recordsStop(row) ? 'you' : null } = row;
  return { ...row, block_owner };
});
const legacyDelivery = deliveryRecordSchema
  .partial({ block_owner: true })
  .extend({ history: z.array(legacyHistory) })
  .transform((row) => {
    const { block_owner = row.hold === 'stopped' ? 'you' : null } = row;
    return { ...row, block_owner };
  });

/** What a key reads as in a version that did not have it, whatever the document holds there. */
const before = <T>(value: () => T) =>
  z
    .unknown()
    .optional()
    .transform((): T => value());

/** A project as a version without guidance numbers states it; `withGuidanceNumbers` counts them. */
const projectBeforeChecks = project.extend({ guidance_number: before(() => 0) });

/** A change as version 22 states it. */
const changeBeforeFollowUps = guidanceChange.extend({
  checks: z.array(
    guidanceCheck.extend({
      harness: before((): string | null => null),
      host: before((): string | null => null),
    }),
  ),
  follow_ups: before((): string[] => []),
});

/** Version 27, written before workflow progress (MMR-1212). */
export const transferSchemaBeforeProgress = transferSchema.extend({
  deliveries: z
    .array(deliveryRecordSchema.extend({ history: z.array(deliveryHistory) }))
    .default([]),
  workflow_progress: before((): StoreExport['workflow_progress'] => []),
}) satisfies z.ZodType<StoreExport>;

/** Version 26. Dropping a member-only marker would widen an approval, so reject it. */
export const transferSchemaBeforeMemberOnly = transferSchemaBeforeProgress.extend({
  agreements: z.array(agreementRecordSchema.omit({ member_only: true })),
}) satisfies z.ZodType<StoreExport>;

/** Version 25, written before workflow settings (MMR-1210). */
export const transferSchemaBeforeWorkflow = transferSchemaBeforeMemberOnly.extend({
  workflow_revisions: before((): StoreExport['workflow_revisions'] => []),
}) satisfies z.ZodType<StoreExport>;

/** Version 24, written before agreements (MMR-1208). */
export const transferSchemaBeforeAgreements = transferSchemaBeforeWorkflow.extend({
  agreements: before((): StoreExport['agreements'] => []),
}) satisfies z.ZodType<StoreExport>;

/** Version 23, written before the checks of a task (MMR-1108). */
export const transferSchemaBeforeTaskChecks = transferSchemaBeforeAgreements.extend({
  task_checks: before((): StoreExport['task_checks'] => []),
}) satisfies z.ZodType<StoreExport>;

/** Version 22, written before a change linked its work and a check said where it ran (MMR-1106). */
export const transferSchemaBeforeFollowUps = transferSchemaBeforeTaskChecks.extend({
  guidance_changes: z.array(changeBeforeFollowUps),
}) satisfies z.ZodType<StoreExport>;

/** Version 21, written before the checks of a guidance change (MMR-1104). */
export const transferSchemaBeforeChecks = transferSchemaBeforeFollowUps.extend({
  guidance_changes: z.array(
    changeBeforeFollowUps.extend({
      checks: before((): StoreExport['guidance_changes'][number]['checks'] => []),
      guidance_number: before((): number | null => null),
    }),
  ),
  projects: z.array(projectBeforeChecks),
}) satisfies z.ZodType<StoreExport>;

/** Versions 1 to 20, written before guidance (MMR-1103). */
export const transferSchemaBeforeGuidance = transferSchemaBeforeChecks.extend({
  guidance_changes: before((): StoreExport['guidance_changes'] => []),
  guidance_history: before((): StoreExport['guidance_history'] => []),
  guidance_relations: before((): StoreExport['guidance_relations'] => []),
  guidance_rules: before((): StoreExport['guidance_rules'] => []),
  projects: z.array(
    projectBeforeChecks.extend({
      counters: counters.extend({
        guidance_change: before(() => 0),
        guidance_rule: before(() => 0),
      }),
    }),
  ),
}) satisfies z.ZodType<StoreExport>;

/** Versions 1 to 17, written before a stopped delivery named who holds it. */
export const legacyTransferSchema = transferSchemaBeforeGuidance.extend({
  deliveries: z.array(legacyDelivery).default([]),
}) satisfies z.ZodType<StoreExport>;
