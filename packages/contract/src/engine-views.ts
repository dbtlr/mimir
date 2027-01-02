import { z } from 'zod';

import { agreementStatusSchema } from './agreement';
import { checklistItemSchema } from './checklist';
import {
  AGENDA_ITEM_STATE_VALUES,
  BLOCK_OWNER_VALUES,
  GROOMING_VALUES,
  HOLD_VALUES,
  LIFECYCLE_VALUES,
  NODE_TYPE_VALUES,
  PRIORITY_VALUES,
  SEED_KIND_VALUES,
  SEED_LIFECYCLE_VALUES,
  SENT_BACK_ACTION_VALUES,
  SIZE_VALUES,
  STATUS_WORD_VALUES,
  TRANSITION_KIND_VALUES,
} from './enums';
import { taskRuleChangesSchema, taskStandingSchema } from './task-check';

export const nodeRefSchema = z.object({
  id: z.string(),
  status: z.enum(STATUS_WORD_VALUES).optional(),
  title: z.string().optional(),
});
const distributionSchema = z.partialRecord(z.enum(STATUS_WORD_VALUES), z.number());
const viewTypeSchema = z.enum([...NODE_TYPE_VALUES, 'project']);
const warningSchema = z.object({
  code: z.literal('no_match_value'),
  expected: z.array(z.string()),
  field: z.string(),
  message: z.string(),
  value: z.string(),
});

function setSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    returned: z.number(),
    startsAt: z.number(),
    total: z.number(),
    warnings: z.array(warningSchema).optional(),
  });
}

function historyEntryFields<T extends z.ZodType>(instant: T) {
  return {
    at: instant,
    caller: z.string().nullable(),
    from: z.string().nullable(),
    reason: z.string().nullable(),
    to: z.string().nullable(),
  };
}

/**
 * A set of run handles, a key only for a handle that is set (`ExecutionHandles`).
 * A fresh schema per use, so the schema snapshot inlines each one as before.
 */
function handlesSchema() {
  return z.object({
    branch: z.string().optional(),
    harness: z.string().optional(),
    host: z.string().optional(),
    session: z.string().optional(),
    worker_harness: z.string().optional(),
    worker_session: z.string().optional(),
  });
}

/** One projection shape, with timestamps decoded only at the Engine boundary. */
export function nodeSchema<T extends z.ZodType>(instant: T) {
  const { at, caller, from, reason, to } = historyEntryFields(instant);
  return z.object({
    abandonReason: z.string().nullable().optional(),
    agreement_status: agreementStatusSchema.optional(),
    agreement_version: z.string().optional(),
    annotations: z.array(z.object({ content: z.string(), createdAt: instant })).optional(),
    archivedAt: instant.nullable().optional(),
    artifactCount: z.number().optional(),
    artifacts: z
      .array(
        z.object({
          createdAt: instant,
          id: z.string(),
          summary: z.string().optional(),
          tags: z.array(z.string()),
          title: z.string(),
        }),
      )
      .optional(),
    blockOwner: z.enum(BLOCK_OWNER_VALUES).nullable().optional(),
    branch: z.string().nullable().optional(),
    briefed: z.boolean().optional(),
    children: z.array(nodeRefSchema).optional(),
    completedAt: instant.nullable().optional(),
    createdAt: instant,
    decisions: z
      .array(
        z.object({ id: z.string(), lifecycle: z.enum(['provisional', 'confirmed', 'overturned']) }),
      )
      .optional(),
    delivery: z.string().nullable().optional(),
    deps: z
      .object({
        awaitingOn: z.array(nodeRefSchema.extend({ via: z.string().optional() })),
        blocking: z.array(nodeRefSchema.extend({ via: z.string().optional() })),
        dependsOn: z.array(nodeRefSchema),
      })
      .optional(),
    description: z.string().nullable().optional(),
    distribution: distributionSchema.optional(),
    externalRef: z.string().nullable().optional(),
    finishedAt: instant.optional(),
    grooming: z.enum(GROOMING_VALUES).optional(),
    guidance: taskStandingSchema().optional(),
    harness: z.string().nullable().optional(),
    history: z
      .array(
        z.object({
          at,
          caller,
          from,
          handles: handlesSchema().optional(),
          kind: z.enum(TRANSITION_KIND_VALUES),
          reason,
          to,
        }),
      )
      .optional(),
    hold: z.enum(HOLD_VALUES).optional(),
    holdReason: z.string().nullable().optional(),
    home: z
      .object({
        parentId: z.string().nullable(),
        parentOpenEnded: z.boolean().nullable(),
        parentTitle: z.string().nullable(),
        projectKey: z.string(),
      })
      .optional(),
    host: z.string().nullable().optional(),
    id: z.string(),
    ignoredWaits: z.array(z.string()).optional(),
    items: z
      .array(checklistItemSchema.extend({ created_at: instant, settled_at: instant.nullable() }))
      .optional(),
    lastActivityAt: instant.optional(),
    lastRun: handlesSchema().nullable().optional(),
    leafCounts: distributionSchema.optional(),
    lede: z.string().nullable().optional(),
    lifecycle: z.enum(LIFECYCLE_VALUES).optional(),
    next: z.string().optional(),
    open_ended: z.boolean().nullable().optional(),
    parent: z.string().nullable(),
    pinned: z.boolean().optional(),
    priority: z.enum(PRIORITY_VALUES).nullable().optional(),
    remote: z.string().nullable().optional(),
    seedCounts: z.object({ open: z.number(), total: z.number() }).optional(),
    sentBack: z
      .object({
        action: z.enum(SENT_BACK_ACTION_VALUES),
        at: instant,
        reason: z.string().nullable(),
      })
      .optional(),
    session: z.string().nullable().optional(),
    size: z.enum(SIZE_VALUES).nullable().optional(),
    status: z.enum(STATUS_WORD_VALUES),
    summary: z.string().nullable().optional(),
    tags: z.array(z.object({ createdAt: instant, tag: z.string() })).optional(),
    target: z.string().nullable().optional(),
    title: z.string(),
    type: viewTypeSchema,
    updatedAt: instant,
    upstream: z.string().nullable().optional(),
    verdicts: z
      .object({ blocking: z.boolean(), orphaned: z.boolean(), stale: z.boolean() })
      .optional(),
    workerHarness: z.string().nullable().optional(),
    workerSession: z.string().nullable().optional(),
  });
}

/** The seed projection used by lists and write echoes. */
export function seedSchema<T extends z.ZodType>(instant: T) {
  return z.object({
    createdAt: instant,
    description: z.string().nullable().optional(),
    id: z.string(),
    kind: z.enum(SEED_KIND_VALUES),
    lede: z.string().nullable().optional(),
    lifecycle: z.enum(SEED_LIFECYCLE_VALUES),
    project: z.string(),
    readyToResolve: z.boolean(),
    requester: z.string().nullable(),
    spawned: z.array(z.string()),
    title: z.string(),
    updatedAt: instant,
  });
}

/** Every read projection built over one instant codec, so both directions share a shape. */
function viewSchemas<T extends z.ZodType>(instant: T) {
  const node = nodeSchema(instant);
  // `children` carries full nested records instead of light refs.
  const tree = node.omit({ children: true }).extend({
    get children(): z.ZodArray<typeof tree> {
      return z.array(tree);
    },
  });
  const scratchpadRow = z.object({
    delivery: z.string().nullable(),
    id: z.string(),
    linkedWork: z.array(z.string()),
    openAgenda: z.number(),
    project: z.string(),
    state: z.enum(['active', 'freezing']),
    title: z.string(),
    updatedAt: instant,
  });
  const seed = seedSchema(instant);
  const seedDetail = seed.extend({ history: z.array(z.object(historyEntryFields(instant))) });
  const section = z.object({ count: z.number(), tasks: z.array(node) });
  const attention = z.object({ stale: z.boolean(), task: node });
  return {
    /** An archived project's record plus the out-of-project tasks the archive freed. */
    archive: node.extend({ released: z.array(z.string()) }),
    artifactDetail: z.object({
      content: z.string().optional(),
      createdAt: instant,
      delivery: z.string().nullable(),
      id: z.string(),
      links: z.array(z.string()),
      project: z.string(),
      summary: z.string().optional(),
      tags: z.array(z.string()),
      title: z.string(),
    }),
    artifactSet: setSchema(
      z.object({
        createdAt: instant,
        delivery: z.string().nullable(),
        id: z.string(),
        links: z.array(z.string()),
        project: z.string(),
        summary: z.string().optional(),
        tags: z.array(z.string()),
        title: z.string(),
      }),
    ),
    /** A finished task; one that was staged says what no check of it covered. */
    done: node.extend({
      agreement_changes: z.array(z.string()).optional(),
      rule_changes: z.array(taskRuleChangesSchema()).optional(),
    }),
    node,
    nodeSet: setSchema(node),
    nodes: z.array(node),
    overview: z.object({
      awaiting: z.object({
        count: z.number(),
        tasks: z.array(z.object({ awaitingOn: z.array(z.string()), task: node })),
      }),
      direction: z.object({
        containers: z.array(z.object({ id: z.string(), next: z.string(), title: z.string() })),
        count: z.number(),
        project: z.string().nullable(),
      }),
      hygiene: z.object({
        blocked: z.number(),
        listings: z.object({
          blocked: z.array(attention),
          stale: z.array(attention),
          untriaged: z.array(
            z.object({ id: z.string(), lede: z.string().nullable(), title: z.string() }),
          ),
        }),
        parkedSeeds: z.number(),
        stale: z.number(),
        untriaged: z.number(),
      }),
      inFlight: section,
      next: section,
      project: z.object({
        distribution: distributionSchema,
        id: z.string(),
        status: z.enum(STATUS_WORD_VALUES),
      }),
      provisionalDecisions: z.number(),
      scratchpads: z.object({ count: z.number(), scratchpads: z.array(scratchpadRow) }),
      sessions: z.object({
        entries: z.array(
          z.object({
            artifact: z
              .object({ id: z.string(), summary: z.string().optional(), title: z.string() })
              .optional(),
            from: instant,
            id: z.string().nullable(),
            tasks: z.array(nodeRefSchema),
            to: instant,
            transitions: z.number(),
          }),
        ),
        shown: z.number(),
      }),
    }),
    /** One project's board packed into one Markdown page. */
    packedPage: z.strictObject({
      bytes: z.number().int().nonnegative(),
      markdown: z.string(),
      project: z.string(),
      shortened: z.boolean(),
    }),
    scratchpad: z.object({
      agenda: z.array(
        z.object({
          content: z.string(),
          number: z.number(),
          reason: z.string().nullable(),
          state: z.enum(AGENDA_ITEM_STATE_VALUES),
        }),
      ),
      anchors: z.array(z.string()),
      createdAt: instant,
      delivery: z.string().nullable(),
      discardReason: z.string().nullable(),
      discardedAt: instant.nullable(),
      freezingAt: instant.nullable(),
      id: z.string(),
      journal: z.array(z.object({ at: instant, content: z.string(), number: z.number() })),
      project: z.string(),
      title: z.string(),
      updatedAt: instant,
    }),
    scratchpadDiscard: z.object({ id: z.string(), result: z.literal('discarded') }),
    scratchpadRows: z.array(scratchpadRow),
    searchSet: setSchema(
      z.object({
        finished: z.boolean(),
        id: z.string(),
        kind: z.enum([...NODE_TYPE_VALUES, 'project', 'seed', 'artifact']),
        lifecycle: z.enum([...LIFECYCLE_VALUES, ...SEED_LIFECYCLE_VALUES]).nullable(),
        link: z
          .enum([
            'parent',
            'child',
            'depends_on',
            'blocks',
            'artifact',
            'upstream',
            'spawned',
            'downstream',
            'attached',
          ])
          .optional(),
        match: z.enum(['id', 'title', 'description', 'link']),
        project: z.string(),
        snippet: z.string().optional(),
        title: z.string(),
        updatedAt: instant,
      }),
    ),
    seed,
    seedDetail,
    seedPromotion: z.object({ created: z.string().optional(), seed, spawnedId: z.string() }),
    seeds: z.array(seed),
    status: z.object({
      distribution: distributionSchema,
      id: z.string(),
      status: z.enum(STATUS_WORD_VALUES),
      type: viewTypeSchema,
    }),
    tree,
    triageReport: z.object({
      board: z.string(),
      dryRun: z.boolean(),
      failures: z.array(z.object({ message: z.string(), task: z.string() })),
      parked: z.number(),
      readyToResolve: z.array(seed),
      untriaged: z.array(seed),
      upstreamResolutions: z.array(
        z.object({
          alreadyRecorded: z.boolean(),
          annotated: z.boolean(),
          blocked: z.boolean(),
          lifecycle: z.enum(SEED_LIFECYCLE_VALUES),
          reason: z.string().nullable(),
          task: z.string(),
          upstream: z.string(),
        }),
      ),
    }),
  };
}

/** Engine outputs: every instant is a `Date`. */
export const engineViews = viewSchemas(z.date());

/** The string-valued core projections, decoded into Engine outputs by `LocalEngine`. */
export const intentViews = viewSchemas(z.iso.datetime().transform((value) => new Date(value)));

/** Engine outputs encoded back into the string-valued projections a transport renders. */
export const intentEncoders = viewSchemas(z.date().transform((value) => value.toISOString()));
