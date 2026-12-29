import { z } from 'zod';

import { agreementSchemas } from './agreement';
import { checklistSchemas } from './checklist';
import { briefSchemas } from './daily-brief';
import { decisionSchemas } from './decision';
import { deliverySchemas } from './delivery';
import { FACET_NAMES, LIST_FACET_NAMES } from './dto';
import type { ConsoleEngine } from './engine-console';
import { inboxSchemas } from './engine-inbox';
import { nodeWriteSchemas } from './engine-node-writes';
import { outlineSchemas } from './engine-outline';
import { seedScratchSchemas } from './engine-seed-scratch';
import { engineViews } from './engine-views';
import { PRIORITY_VALUES, SEED_STATUS_SELECTOR_VALUES, SIZE_VALUES } from './enums';
import { MimirError } from './errors';
import { guidanceSchemas } from './guidance';
import {
  DATE_OP_VALUES,
  PROJECT_STATUS_SELECTOR_VALUES,
  QUERY_OP_VALUES,
  STATUS_SELECTOR_VALUES,
  VERDICT_VALUES,
} from './query';
import { taskCheckSchemas } from './task-check';
import { workflowSchemas } from './workflow';
import { progressSchemas } from './workflow-progress';

export { engineViews, intentEncoders, intentViews } from './engine-views';
export type { UniformArgs } from './engine-node-writes';
export * from './engine-console';
export * from './engine-outline';
export type { ConsoleInboxRow, InboxRow, MarkedEntry } from './engine-inbox';

export type EngineNode = z.output<typeof engineViews.node>;
/** A node with its whole subtree nested under `children`, as `tree` returns it. */
export type EngineTree = z.output<typeof engineViews.tree>;
/** One cross-record search hit, as `search` and `console.search` return it. */
export type EngineSearchHit = z.output<typeof engineViews.searchSet>['items'][number];

/** The facets every node read accepts; `list` alone adds the list-only ones (MMR-849). */
const facets = z.array(z.enum(FACET_NAMES)).optional();
const listFacets = z.array(z.enum(LIST_FACET_NAMES)).optional();
const count = z.number().int().nonnegative().optional();
/** A bare project key, the grammar every rendered id starts with. */
export const PROJECT_KEY_PATTERN = /^[A-Z]{2,4}$/;
/** Board reads name one project; only `projects` spans boards, and no key means "all". */
const project = z.string().regex(PROJECT_KEY_PATTERN, 'project must be a project key, such as MMR');
const timeZone = z.string().optional();
const dates = z
  .array(z.strictObject({ field: z.string(), op: z.enum(DATE_OP_VALUES), value: z.string() }))
  .optional();

const nextInput = z.strictObject({
  facets,
  filters: z
    .array(
      z.strictObject({
        field: z.string(),
        op: z.enum(QUERY_OP_VALUES),
        value: z.string().nullable(),
      }),
    )
    .optional(),
  limit: count,
  priority: z.enum(PRIORITY_VALUES).optional(),
  project,
  q: z.string().optional(),
  size: z.enum(SIZE_VALUES).optional(),
  timeZone,
  verdicts: z
    .array(z.strictObject({ negate: z.boolean(), verdict: z.enum(VERDICT_VALUES) }))
    .optional(),
});
const statusSelector = z.enum(STATUS_SELECTOR_VALUES);

export const engineSchemas = {
  artifacts: {
    input: z.strictObject({
      dates,
      limit: count,
      offset: count,
      project,
      q: z.string().optional(),
      tag: z.string().optional(),
      timeZone,
    }),
    kind: 'query',
    output: engineViews.artifactSet,
  },
  getArtifact: {
    input: z.strictObject({ content: z.boolean().optional(), id: z.string() }),
    kind: 'query',
    output: engineViews.artifactDetail,
  },
  getNode: {
    input: z.strictObject({ facets, id: z.string() }),
    kind: 'query',
    output: engineViews.node,
  },
  getSeed: {
    input: z.strictObject({
      content: z.boolean().optional(),
      /** Pass false to return an empty history array without reading the log. */
      history: z.boolean().optional(),
      id: z.string(),
    }),
    kind: 'query',
    output: engineViews.seedDetail,
  },
  list: {
    input: nextInput.extend({
      facets: listFacets,
      offset: count,
      status: z.union([statusSelector, z.array(statusSelector)]).optional(),
      tag: z.string().optional(),
    }),
    kind: 'query',
    output: engineViews.nodeSet,
  },
  next: {
    input: nextInput.extend({ delivery: z.string().optional(), within: z.boolean().optional() }),
    kind: 'query',
    output: engineViews.nodeSet,
  },
  overview: {
    input: z.strictObject({ asOf: z.date().optional(), project }),
    kind: 'query',
    output: engineViews.overview,
  },
  packedPage: {
    input: z.strictObject({ project, timeZone: z.string() }),
    kind: 'query',
    output: engineViews.packedPage,
  },
  projects: {
    input: z.strictObject({ facets, status: z.enum(PROJECT_STATUS_SELECTOR_VALUES).optional() }),
    kind: 'query',
    output: engineViews.nodes,
  },
  projectsByRemote: {
    input: z.strictObject({ facets, remote: z.string() }),
    kind: 'query',
    output: engineViews.nodes,
  },
  scratchGet: {
    input: z.strictObject({ id: z.string() }),
    kind: 'query',
    output: engineViews.scratchpad,
  },
  scratchList: {
    input: z.strictObject({ project }),
    kind: 'query',
    output: engineViews.scratchpadRows,
  },
  search: {
    input: z.strictObject({ limit: z.number().int().optional(), project, query: z.string() }),
    kind: 'query',
    output: engineViews.searchSet,
  },
  seeds: {
    input: z.strictObject({
      dates,
      project,
      requester: z.string().optional(),
      sort: z.enum(['asc', 'desc']).optional(),
      status: z.enum(SEED_STATUS_SELECTOR_VALUES).optional(),
      timeZone,
    }),
    kind: 'query',
    output: engineViews.seeds,
  },
  status: {
    input: z.strictObject({ id: z.string() }),
    kind: 'query',
    output: engineViews.status,
  },
  tree: {
    input: z.strictObject({ facets, id: z.string() }),
    kind: 'query',
    output: engineViews.tree,
  },
  ...deliverySchemas(project),
  ...decisionSchemas(project),
  ...guidanceSchemas(project),
  ...taskCheckSchemas(),
  ...agreementSchemas,
  ...inboxSchemas(project),
  ...briefSchemas(project),
  ...checklistSchemas(),
  ...nodeWriteSchemas(project),
  ...outlineSchemas(),
  ...seedScratchSchemas(project),
  ...workflowSchemas(project),
  ...progressSchemas,
} as const;

type EngineSchemas = typeof engineSchemas;
export type EngineInput<K extends keyof EngineSchemas> = z.input<EngineSchemas[K]['input']>;
export type EngineOutput<K extends keyof EngineSchemas> = z.output<EngineSchemas[K]['output']>;

/** One method per operation, typed by its contract schemas. */
export type EngineMethods = {
  [K in keyof EngineSchemas]: (input: EngineInput<K>) => Promise<EngineOutput<K>>;
};

/** The flat operations plus the console's own namespace, which the CLI and MCP never register. */
export type Engine = EngineMethods & { console: ConsoleEngine };

/** The key every id starts with, as pattern source: two to four uppercase letters. */
export const ID_KEY_SOURCE = '[A-Z]{2,4}';

/**
 * The letter between the key and the sequence in each record kind's id; a
 * node's id has none. The grammar's one list of record kinds.
 */
export const RECORD_ID_LETTERS = {
  artifact: 'a',
  brief: 'b',
  decision: 'q',
  delivery: 'd',
  guidance_change: 'c',
  guidance_rule: 'g',
  seed: 's',
} as const;

/** An id spelled with a leading zero in its sequence: `KEY-01`, `KEY-s01`. */
const LEADING_ZERO_ID = new RegExp(
  `^(${ID_KEY_SOURCE})-([${Object.values(RECORD_ID_LETTERS).join('')}]?)0+(\\d+)$`,
);

/** The input fields that name a record, which the canonical-id refusal reads. */
const ID_FIELDS = new Set([
  'id',
  'ids',
  'on',
  'to',
  'ref',
  'parent',
  'upstream',
  'delivery',
  'task',
  'tasks',
  'untasks',
  'phase',
  'seed',
  'anchors',
  'link',
  'links',
  'follow_ups',
  'unfollow_ups',
  'rule',
  'replaces',
  'related',
  'relate',
  'unrelate',
  'sources',
  'source',
  'unsource',
  'relies_on',
  'departs_from',
]);

/** The input fields that hold a guidance draft, or a list of them, whose own fields name records. */
const DRAFT_FIELDS = ['draft', 'drafts'] as const;

/** Every id-valued field's text in an Engine input, a guidance draft's own included. */
export function idTokensOf(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const fields: Readonly<Record<string, unknown>> = { ...value };
  const own = Object.entries(fields)
    .filter(([field]) => ID_FIELDS.has(field))
    .flatMap(([, entry]): unknown[] => (Array.isArray(entry) ? entry : [entry]))
    .filter((token) => typeof token === 'string');
  const drafts = DRAFT_FIELDS.flatMap((field): unknown[] => {
    const entry = fields[field];
    return Array.isArray(entry) ? entry : [entry];
  });
  return [...own, ...drafts.flatMap(idTokensOf)];
}

/** The canonical spelling of `token` when it is an id with a leading-zero sequence, else `null`. */
export function canonicalIdOf(token: string): string | null {
  const match = LEADING_ZERO_ID.exec(token);
  if (match === null) {
    return null;
  }
  const [, key, letter, digits] = match;
  return `${key}-${letter}${digits}`;
}

/**
 * Refuse `token` when it is an id spelled with a leading zero (`MMR-b01` would
 * read as `MMR-b1`), naming the canonical form. `MMR-00` canonicalizes to
 * `MMR-0`; a lone `0` is already canonical. The one refusal every surface
 * gives, so a check that runs before the Engine reads the same.
 */
export function refuseNonCanonicalId(token: string): void {
  const canonical = canonicalIdOf(token);
  if (canonical !== null) {
    throw new MimirError('validation', `${token} is not a canonical id; use ${canonical}`);
  }
}

/** The query filter fields whose values are node or seed ids. */
const ID_FILTER_FIELDS = new Set(['id', 'parent', 'upstream']);

/** Refuse a padded id in any field that names a record, or in an id-valued query filter. */
function refuseNonCanonicalIds(value: unknown): void {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  for (const token of idTokensOf(value)) {
    refuseNonCanonicalId(token);
  }
  const filters: readonly unknown[] =
    'filters' in value && Array.isArray(value.filters) ? value.filters : [];
  for (const filter of filters) {
    if (
      typeof filter === 'object' &&
      filter !== null &&
      'field' in filter &&
      'value' in filter &&
      typeof filter.field === 'string' &&
      ID_FILTER_FIELDS.has(filter.field) &&
      typeof filter.value === 'string'
    ) {
      // An `in` value is comma-separated; no id holds a comma, so split every value.
      for (const token of filter.value.split(',')) {
        refuseNonCanonicalId(token.trim());
      }
    }
  }
}

/** Both implementations report malformed method input as the same domain error. */
export function parseEngineInput<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  refuseNonCanonicalIds(value);
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new MimirError('validation', z.prettifyError(result.error));
  }
  return result.data;
}
