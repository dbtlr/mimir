import { z } from 'zod';

import { pickupSchemas } from './agreement';
import { checklistItemEngineSchema } from './checklist';
import { decisionViewSchema, decisionEngineSchema } from './decision';
import { deliveryDetailEngineSchema, deliveryEngineSchema } from './delivery';
import { consoleInboxRowSchema } from './engine-inbox';
import { engineViews, nodeRefSchema, nodeSchema } from './engine-views';
import { NODE_TYPE_VALUES } from './enums';
import { saveWorkflowSchema, setWorkflowEnabledSchema } from './workflow';

/** A work-page row tagged with the project it belongs to, as the review page lists them. */
const tagged = <S extends z.ZodRawShape>(shape: S) => z.object({ ...shape, project: z.string() });

/** The console's composite pages, built over one instant codec like the read views. */
function consoleViewSchemas<T extends z.ZodType>(instant: T) {
  const node = nodeSchema(instant);
  const stale = z.boolean();
  const project = z.object({ key: z.string(), name: z.string() });
  const reason = z.enum(['blocked', 'needs_answers']);
  const nowRow = z.object({
    latestNote: z.object({ content: z.string(), createdAt: instant }).nullable(),
    scratchpads: z.array(z.object({ id: z.string(), title: z.string() })),
    stale,
    startedAt: instant,
    submittedAt: instant.nullable(),
    task: node,
  });
  const taskNeedsYouRow = z.object({
    kind: z.literal('task'),
    question: z.string().nullable(),
    reason,
    stale,
    task: node,
  });
  const needsYouRow = z.discriminatedUnion('kind', [
    taskNeedsYouRow,
    z.object({
      decision: decisionViewSchema.omit({ history: true }).extend({
        created_at: instant,
        updated_at: instant,
      }),
      kind: z.literal('decision'),
      workBuiltOnIt: z.boolean(),
    }),
    z.object({
      delivery: z.object({
        hold_reason: z.string().nullable(),
        id: z.string(),
        lifecycle: deliveryEngineSchema.shape.lifecycle,
        phase: z.string(),
        project: z.string(),
        seq: z.number(),
        title: z.string(),
        updated_at: instant,
      }),
      kind: z.literal('delivery'),
    }),
    z.object({
      change: z.object({
        awaiting_since: instant,
        id: z.string(),
        project: z.string(),
        revision: z.number(),
        rules: z.array(z.string()),
        seq: z.number(),
        title: z.string(),
      }),
      kind: z.literal('guidance_change'),
    }),
  ]);
  const frontierRow = z.object({
    awaitingOn: z.array(z.string()),
    stale,
    task: node,
  });
  const shippedRow = z.object({
    abandonReason: z.string().nullable(),
    finishedAt: instant,
    stale,
    task: node,
  });
  return {
    review: z.object({
      needsYou: z.array(z.object({ project, rows: z.array(needsYouRow) })),
      needsYouFacts: z.object({
        bundles: z.array(
          z.object({
            atMilestone: z.boolean(),
            set: z.discriminatedUnion('kind', [
              z.object({ id: z.string(), kind: z.literal('delivery') }),
              z.object({ key: z.string(), kind: z.literal('project') }),
            ]),
            tasks: z.array(z.string()),
          }),
        ),
        deliveries: z.array(
          z.object({
            id: z.string(),
            phase: z.object({ id: z.string(), title: z.string().nullable() }),
            title: z.string(),
          }),
        ),
        tasks: z.array(
          z.object({
            awaitingOn: z.array(z.string()),
            heldUp: z.array(z.string()).nullable(),
            id: z.string(),
          }),
        ),
      }),
      now: z.array(tagged(nowRow.shape)),
      projects: z.array(
        project.extend({
          findings: z.number(),
          goingCold: z.number(),
          inFlight: z.number(),
          live: z.number(),
          needsYou: z.number(),
          runnable: z.number(),
          toGroom: z.number(),
          triage: z.number(),
          untriaged: z.number(),
          waitingOnOthers: z.number(),
        }),
      ),
      queue: z.array(
        z.object({
          id: z.string(),
          kind: z.enum(['delivery', 'decision', 'guidance_change', 'task']),
        }),
      ),
      shipped: z.array(tagged(shippedRow.shape)),
    }),
    work: z.object({
      frontier: z.object({
        nextToUnlock: z.array(
          z.object({ prerequisite: nodeRefSchema, tasks: z.array(frontierRow) }),
        ),
        runnable: z.array(frontierRow),
        toGroom: z.array(frontierRow),
        waitingOnOthers: z.array(
          z.object({ blockReason: z.string().nullable(), stale, task: node }),
        ),
      }),
      goingCold: z.array(node),
      needsYou: z.array(needsYouRow),
      now: z.array(nowRow),
      scope: z.object({
        id: z.string(),
        kind: z.enum(['project', 'initiative', 'phase']),
        title: z.string(),
      }),
      shipped: z.array(shippedRow),
    }),
  };
}

/** Console outputs: every instant is a `Date`. */
export const consoleEngineViews = consoleViewSchemas(z.date());

/** The string-valued core reports, decoded into console outputs by `LocalEngine`. */
export const consoleIntentViews = consoleViewSchemas(
  z.iso.datetime().transform((value) => new Date(value)),
);

const timeZone = z.string().optional();
const asOf = z.date().optional();
/** One strip count and the list it opens, bounded to the count's window. */
function briefChangeCount<P extends string, S extends z.ZodRawShape>(to: P, search: S) {
  return z.strictObject({
    count: z.number().int().nonnegative(),
    target: z.strictObject({
      params: z.strictObject({ key: z.string() }),
      search: z.strictObject({ atOrAfter: z.string(), atOrBefore: z.string() }).extend(search),
      to: z.literal(to),
    }),
  });
}

/**
 * The console's methods. Their scope is what the page
 * needs, not the one project key that governs the CLI and MCP reads: `review`
 * spans every active project, the work pages take a project key or a container
 * id, the overview takes a project key, `search` (the jump palette) spans
 * every project, ranking the optional `project` first, `openTasks` (the
 * dependency picker) finds the open tasks on any board whose id or title holds
 * the text, and `upstreamTasks` (a seed page's outcomes) finds the tasks on any
 * board that name a seed as their upstream, and `inbox` reads every listed
 * inbox entry, running the inbox check first as the flat `inbox` does. Keys are checked in
 * core, so the refusals match the Engine's other reads. The time zone is required there
 * for the pages that place a shipped window.
 */
export const consoleSchemas = {
  ...pickupSchemas,
  // The strip: what changed on a brief's project after its predecessor's page
  // time, through its own, and when that predecessor was saved, which names it. A first
  // brief has no strip (null); an unknown brief is not found.
  briefChanges: {
    input: z.strictObject({ id: z.string() }),
    kind: 'query',
    output: z
      .strictObject({
        previousBriefId: z.string(),
        previousSavedAt: z.date(),
        seeds: briefChangeCount('/p/$key/seeds', {}),
        sessions: briefChangeCount('/p/$key/artifacts', { tag: z.literal('session_summary') }),
        tasks: briefChangeCount('/p/$key/tasks', { status: z.literal('done') }),
      })
      .nullable(),
  },
  // The records a brief's pieces cite, once each in reading order: a record its
  // project holds now reads its kind and title; any other id, including one whose project
  // was archived, reads as missing. An unknown brief, or one on an archived project, is not found.
  briefRecords: {
    input: z.strictObject({ id: z.string() }),
    kind: 'query',
    output: z.array(
      z.discriminatedUnion('state', [
        z.strictObject({
          id: z.string(),
          kind: z.enum([...NODE_TYPE_VALUES, 'seed', 'artifact', 'delivery', 'decision']),
          state: z.literal('found'),
          title: z.string(),
        }),
        z.strictObject({ id: z.string(), state: z.literal('missing') }),
      ]),
    ),
  },
  // A delivery page's Journal tab: read only while the tab is open (MMR-816).
  deliveryJournal: {
    input: z.strictObject({ id: z.string() }),
    kind: 'query',
    output: z.object({
      // The run's decisions in every status, so a decided row stays once it is settled.
      decided: z.array(decisionEngineSchema),
      // The whole journal, oldest first, as the pad stores it.
      journal: engineViews.scratchpad.shape.journal,
      // The title of each task the run's history names, members or not.
      titles: z.array(z.object({ id: z.string(), title: z.string() })),
      // Each member's status changes (lifecycle and hold rows) while it was a member, oldest first.
      transitions: z.array(
        z.object({
          at: z.date(),
          from: z.string().nullable(),
          kind: z.enum(['lifecycle', 'hold']),
          reason: z.string().nullable(),
          task: z.string(),
          to: z.string().nullable(),
        }),
      ),
    }),
  },
  deliveryPage: {
    input: z.strictObject({ id: z.string() }),
    kind: 'query',
    output: z.object({
      decisions: z.array(decisionEngineSchema),
      delivery: deliveryDetailEngineSchema,
      followUps: z.array(
        z.object({
          id: z.string(),
          items: z.array(checklistItemEngineSchema),
          status: z.string(),
          title: z.string(),
        }),
      ),
      // The journal's newest five, newest first; the Journal tab reads the whole of it alone.
      journal: engineViews.scratchpad.shape.journal,
      // How many notes, decisions (in every status), history rows, and member status changes the Journal holds, for its tab's count.
      // `history` leaves out a member's `abandoned` row where the task's own abandon row, with its reason, stands in for it.
      journalSize: z.object({
        decisions: z.number().int().nonnegative(),
        history: z.number().int().nonnegative(),
        notes: z.number().int().nonnegative(),
        transitions: z.number().int().nonnegative(),
      }),
      members: z.array(engineViews.node),
      now: consoleEngineViews.work.shape.now,
      phase: engineViews.node,
    }),
  },
  // The console's inbox page and Home: the rows of `inbox` across every project, in
  // its order, each with its facts. A mutation, because it runs the inbox check.
  inbox: {
    input: z.strictObject({}),
    kind: 'mutation',
    output: z.array(consoleInboxRowSchema),
    writes: 'attention',
  },
  nodeWork: {
    input: z.strictObject({ asOf, id: z.string(), timeZone }),
    kind: 'query',
    output: consoleEngineViews.work,
  },
  openTasks: {
    input: z.strictObject({ q: z.string() }),
    kind: 'query',
    output: engineViews.nodeSet,
  },
  overview: {
    input: z.strictObject({ asOf, project: z.string() }),
    kind: 'query',
    output: engineViews.overview,
  },
  phaseDeliveries: {
    input: z.strictObject({ id: z.string() }),
    kind: 'query',
    output: z.array(
      z.object({ delivery: deliveryEngineSchema, members: z.array(engineViews.node) }),
    ),
  },
  projectWork: {
    input: z.strictObject({ asOf, project: z.string(), timeZone }),
    kind: 'query',
    output: consoleEngineViews.work,
  },
  review: {
    input: z.strictObject({ asOf, timeZone }),
    kind: 'query',
    output: consoleEngineViews.review,
  },
  // Save a project's workflow settings whole, as one new revision over the exact settings
  // the draft was opened from. The Engine refuses every caller but the console, because a paired device's
  // requests reach this namespace too.
  saveWorkflow: saveWorkflowSchema,
  search: {
    input: z.strictObject({
      limit: z.number().int().optional(),
      project: z.string().optional(),
      query: z.string(),
    }),
    kind: 'query',
    output: engineViews.searchSet,
  },
  setWorkflowEnabled: setWorkflowEnabledSchema,
  upstreamTasks: {
    input: z.strictObject({ seed: z.string() }),
    kind: 'query',
    output: engineViews.nodeSet,
  },
} as const;

type ConsoleSchemas = typeof consoleSchemas;
export type ConsoleInput<K extends keyof ConsoleSchemas> = z.input<ConsoleSchemas[K]['input']>;
export type ConsoleOutput<K extends keyof ConsoleSchemas> = z.output<ConsoleSchemas[K]['output']>;

/** The Engine's `console` namespace, typed by its contract schemas. */
export type ConsoleEngine = {
  [K in keyof ConsoleSchemas]: (input: ConsoleInput<K>) => Promise<ConsoleOutput<K>>;
};
