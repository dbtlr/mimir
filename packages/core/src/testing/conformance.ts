import { afterAll, beforeAll, expect } from 'bun:test';

import type { BriefPiece, Scratchpad } from '@mimir/contract';
import type { Kysely } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { MimirError } from '../errors';
import type { StoreExport } from '../export';
import { canonicalSetOrder } from '../export';
import {
  annotate,
  archiveProject,
  attachArtifact,
  blockTask,
  depend,
  groomTasks,
  startTask,
  submitTask,
  tagEntities,
  updateNode,
  updateProject,
} from '../mutations';
import type { Store } from '../store';
import { createPgliteTestStore } from '../store-postgres/testing';
import type { DB } from '../store-sql/schema';
import { createSqliteTestStore } from '../store-sqlite/testing';

/**
 * The shared harness behind the `Store`-seam conformance suites — the backend table, the
 * fixture, and the seam-level observation
 * every conformance case reads through. It lives outside the test files so the
 * export/import oracle and the write-surface sweep run over ONE backend table:
 * a new backend joins both suites by adding a single row here.
 *
 * Written against the seam alone — no backend type appears below
 * {@link backends}.
 */

/** One fresh, empty store of a backend. */
export type Instance = {
  store: Store;
  /** The database behind the store, for a fixture that writes what no verb can. */
  db: Kysely<DB>;
  close: () => Promise<void>;
};

export type Backend = {
  name: string;
  make: () => Promise<Instance>;
};

/**
 * Run an action that must be refused, and yield its refusal text (summary plus
 * hint) for assertion. `expect(...).rejects` is not available here — bun's
 * `expect` is synchronous — and the refusals under test are `MimirError`s whose
 * identifying subject may sit in either half.
 */
export async function refusalOf(action: Promise<unknown>): Promise<string> {
  try {
    await action;
  } catch (error) {
    return error instanceof MimirError
      ? `${error.message} — ${error.hint ?? ''}`
      : `unexpected error: ${String(error)}`;
  }
  throw new Error('expected the call to be refused, but it completed');
}

/** The `MimirError` an action must reject with — for code plus message assertions. */
export async function errorOf(action: Promise<unknown>): Promise<MimirError> {
  try {
    await action;
  } catch (error) {
    if (error instanceof MimirError) {
      return error;
    }
    throw new Error(`expected a MimirError, got: ${String(error)}`, { cause: error });
  }
  throw new Error('expected the call to be refused, but it completed');
}

/**
 * The Postgres arm, on PGlite — real PostgreSQL in this process, so the arm
 * never skips.
 */
export async function postgresInstance(): Promise<Instance> {
  const test_ = await createPgliteTestStore();
  return { close: () => test_.close(), db: test_.db, store: test_.store };
}

/** The SQLite arm, in memory — like Postgres, it runs in this process. */
export async function sqliteInstance(): Promise<Instance> {
  const test_ = await createSqliteTestStore();
  return { close: () => test_.close(), db: test_.db, store: test_.store };
}

/** The backend table every dual-backend conformance suite loops over. One row per backend. */
export const backends: Backend[] = [
  { make: postgresInstance, name: 'postgres' },
  { make: sqliteInstance, name: 'sqlite' },
];

/** SQLite-only backend table for store suites whose rules do not depend on SQL dialect. */
export const sqliteOnly: Backend[] = [{ make: sqliteInstance, name: 'sqlite' }];

/** A seeded store the cases of one scope share, and the document it exported once seeded. */
export type SharedStore = {
  readonly store: Store;
  /** Deep-frozen: a case that edits the document edits a `structuredClone` of it. */
  readonly document: StoreExport;
};

/**
 * One store of `backend`, seeded once and shared by the cases of the calling
 * scope (MMR-642). Only a case that never writes the store may read it; a case
 * that writes opens its own.
 *
 * It registers its own hooks in the calling scope: `beforeAll` opens and seeds
 * the store and exports it, and `afterAll` fails the scope when the store's
 * export has changed since, so a case that writes it is caught instead of
 * leaking its write into the cases after it. A Postgres file still runs
 * `beforeAll(bootPglite)` first, which this `beforeAll` then follows.
 */
export function sharedSeededStore(
  backend: Backend,
  seed: (store: Store) => Promise<void>,
): SharedStore {
  let instance: Instance | undefined;
  let document: StoreExport | undefined;
  beforeAll(async () => {
    instance = await backend.make();
    await seed(instance.store);
    document = deepFreeze(await instance.store.export());
  });
  afterAll(async () => {
    try {
      if (instance !== undefined && document !== undefined) {
        const after = withoutStamp(await instance.store.export());
        expect(after, `a case wrote the shared ${backend.name} store`).toEqual(
          withoutStamp(document),
        );
      }
    } finally {
      await instance?.close();
    }
  });
  const seeded = (): { store: Store; document: StoreExport } => {
    if (instance === undefined || document === undefined) {
      throw new Error('the shared store is seeded in beforeAll: read it inside a test');
    }
    return { document, store: instance.store };
  };
  return {
    get document() {
      return seeded().document;
    },
    get store() {
      return seeded().store;
    },
  };
}

/** `value` with every object and array inside it frozen, so a write to it throws. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) {
      deepFreeze(inner);
    }
  }
  return value;
}

// ── Fixture ────────────────────────────────────────────────────────────────

export const PAD_ID = '123e4567-e89b-42d3-a456-426614174000';

/**
 * A working set that touches every exported collection: two projects (one
 * archived), a container hierarchy, a dependency edge, tags on a node / a
 * project / an artifact, an annotation, an artifact with content and a link, a
 * seed with a description and a spawned link, a scratchpad, a `## Next`
 * narrative on both a project and a container, and several transitions —
 * including one carrying resume handles.
 *
 * The tag sets carry a CAPITALIZED member on purpose (MMR-380): a locale
 * comparator and a database collation both rank `Draft` beside `draft`, while
 * code-unit order ranks it before every lowercase tag, so a backend that sorted
 * its own way emits a different document for these same facts, which is what
 * the cross-backend conformance case catches.
 *
 * Built through the ordinary verbs on purpose: the import must reproduce what
 * the NORMAL write path produces, so the oracle's source has to be grown that
 * way rather than hand-assembled.
 */
export async function seedWorkingSet(store: Store): Promise<void> {
  await createProject(store, {
    description: 'the work-state tool',
    key: 'MMR',
    name: 'Mimir',
    remote: 'git@github.com:dbtlr/mimir.git',
    tags: ['core'],
  });
  await createProject(store, { description: null, key: 'OPS', name: 'Operations' });

  const initiative = await createInitiative(store, {
    description: 'the bridge',
    projectId: 'MMR',
    title: 'Shared store',
  });
  const phase = await createPhase(store, {
    parentId: initiative.id,
    target: '2026-12-01',
    title: 'Phase A',
  });
  const prereq = await createTask(store, {
    description: 'export first',
    groomed: true,
    parentId: phase.id,
    priority: 'p1',
    summary: 'the export',
    title: 'Export',
  });
  const dependent = await createTask(store, {
    parentId: phase.id,
    size: 'medium',
    title: 'Import',
  });

  // Grooming states ride the existing tasks, so the fixture keeps
  // its shape: `prereq` is born `groomed`, `dependent` is set `needs_answers`.
  await groomTasks(store, [dependent.id], 'needs_answers', 'which backend owns the retry?');

  // The block owner rides `dependent` too: blocked with the
  // owner stated as `others`, which differs from the `you` its lack of an
  // upstream would default to, so a round trip that re-derived it would show.
  await blockTask(store, dependent.id, 'waiting on the vendor', 'others');

  await depend(store, dependent.id, [prereq.id]);
  await tagEntities(
    store,
    [{ entityId: prereq.id, entityType: 'node' }],
    ['api', 'urgent', 'Handoff'],
  );
  await annotate(store, prereq.id, 'a note with a ## heading line');

  // Two transitions, the first carrying resume handles.
  await startTask(store, prereq.id, { branch: 'feat/export', host: 'workbench' });
  await submitTask(store, prereq.id);

  await updateNode(store, initiative.id, { next: 'land the export, then the import' });
  await updateProject(store, 'MMR', { briefed: true, next: 'ship the bridge', pinned: true });

  // A PRESENT but EMPTY `## Next` — the section stored with no prose in it. The verbs cannot author it (blank text is refused and `null` clears), so it
  // goes through the writer directly, co-writing the stamp the write path
  // requires. Presence is a stored fact of its own: an export carrying only the
  // prose would drop the heading, and the round trip would be visible (MMR-378).
  await store.transact(async (w) => {
    await w.setNextSection('node', phase.id, { text: '' });
    await w.updateNode(phase.id, { updated_at: '2026-09-02T12:00:00.000Z' });
  });

  await attachArtifact(store, {
    content: '# spec\n\nthe transfer document',
    linkNodeIds: [prereq.id],
    projectId: 'MMR',
    summary: 'the transfer document',
    // Authored out of order on purpose: an artifact's tags are a set, and the
    // export must emit one order whichever backend stored them (MMR-380).
    tags: ['spec', 'Draft', 'api'],
    title: 'Transfer spec',
  });

  // A body ending in a blank line — the edge a naive import sheds one newline
  // from per hop, because a write that appends a trailing newline only when one is
  // absent, paired with a read that strips exactly one, drifts.
  await store.artifacts.create({
    content: '# notes\n\n## Agenda\n\n',
    key: 'MMR',
    links: [],
    tags: [],
    title: 'Trailing newline',
  });

  const seed = await store.seeds.create({
    description: 'someone should look at the cutover',
    key: 'MMR',
    kind: 'idea',
    requester: 'OPS',
    title: 'Cutover',
  });
  await store.seeds.germinate(seed.key, seed.seq, dependent.id);

  await store.scratchpads.create(scratchpad(prereq.id));

  // Archived last: an archived project refuses further writes, and its archive
  // transition is the project-keyed `## History` row the export must carry.
  // An archived project keeps its brief switch (MMR-863).
  await updateProject(store, 'OPS', { briefed: true });

  // Briefs: MMR holds an unread brief with pieces (one with
  // an action pair, one without), a read empty one, and a read one; OPS holds one
  // unread brief. Saved before OPS is archived, which refuses further writes.
  const briefPiece: BriefPiece = {
    action_prompt: null,
    action_statement: null,
    brief: 'The export landed.',
    related_records: ['MMR-1'],
    theme: 'momentum',
    title: 'Export moved',
  };
  const briefAt = { model: 'writer-1', pageReadAt: '2026-09-03T08:00:00.000Z' };
  await store.briefs.save({
    ...briefAt,
    pieces: [briefPiece],
    project: 'MMR',
    savedAt: '2026-09-03T08:05:00.000Z',
  });
  await store.briefs.markRead('MMR-b1', '2026-09-03T09:00:00.000Z');
  await store.briefs.save({
    ...briefAt,
    pieces: [
      briefPiece,
      {
        ...briefPiece,
        action_prompt: 'Start it.',
        action_statement: 'Start the import',
        theme: 'next_direction',
      },
    ],
    project: 'MMR',
    savedAt: '2026-09-04T08:05:00.000Z',
  });
  await store.briefs.save({
    ...briefAt,
    pieces: [],
    project: 'MMR',
    savedAt: '2026-09-05T08:05:00.000Z',
  });
  await store.briefs.save({
    ...briefAt,
    pieces: [briefPiece],
    project: 'OPS',
    savedAt: '2026-09-04T08:00:00.000Z',
  });
  await archiveProject(store, 'OPS');
}

/** The fixture scratchpad, anchored to a node the caller names. */
export function scratchpad(anchor: string, overrides: Partial<Scratchpad> = {}): Scratchpad {
  return {
    agenda: [{ content: 'settle the document shape', number: 1, reason: null, state: 'open' }],
    anchors: [anchor],
    createdAt: '2026-09-01T12:00:00.000Z',
    delivery: null,
    discardReason: null,
    discardedAt: null,
    freezingAt: null,
    id: PAD_ID,
    journal: [{ at: '2026-09-01T12:00:00.000Z', content: 'started', number: 1 }],
    project: 'MMR',
    title: 'Bridge notes',
    updatedAt: '2026-09-01T12:00:00.000Z',
    ...overrides,
  };
}

// ── Seam-level observation ─────────────────────────────────────────────────

/**
 * Everything the seam can read back, in a shape two stores can be compared on.
 * Collections are sorted and Maps flattened so a backend's own ordering is not
 * mistaken for a difference in the facts.
 */
export async function observe(store: Store): Promise<unknown> {
  const workingSet = await store.loadWorkingSet();
  const projects = [...workingSet.projects].toSorted((a, b) => a.key.localeCompare(b.key));
  const nodes = [...workingSet.nodes].toSorted((a, b) => a.id.localeCompare(b.id));
  const stems = [...projects.map((p) => p.key), ...nodes.map((n) => n.id)];
  const artifacts = [];
  for (const project of projects) {
    for (const record of await store.artifacts.listForProject(project.key)) {
      const loaded = await store.artifacts.load(record.key, record.seq, { content: true });
      // Tags and links are sets: each database reads them under its
      // own collation, and the export emits them in `canonicalSetOrder`, so an
      // imported store holds them ordered where the grown one did not. Normalized here through that same one comparator.
      artifacts.push(
        loaded === undefined
          ? loaded
          : {
              ...loaded,
              links: canonicalSetOrder(loaded.links),
              tags: canonicalSetOrder(loaded.tags),
            },
      );
    }
  }
  const transitions = await store.transitions.list();
  const seeds = [];
  for (const record of (await store.seeds.listAll()).toSorted((a, b) => a.seq - b.seq)) {
    seeds.push({
      history: await store.seeds.loadHistory(record.key, record.seq),
      record: await store.seeds.load(record.key, record.seq, { content: true }),
    });
  }
  const sections = await store.bodySections.readSectionsMany(stems, {
    annotations: true,
    description: true,
    history: true,
    next: true,
  });
  return {
    artifacts,
    bodySections: [...sections].toSorted(([a], [b]) => a.localeCompare(b)),
    edges: [...workingSet.edges].toSorted((a, b) => a.node_id.localeCompare(b.node_id)),
    nodeTags: [...workingSet.nodeTags].toSorted(([a], [b]) => a.localeCompare(b)),
    nodes,
    projectTags: [...workingSet.projectTags].toSorted(([a], [b]) => a.localeCompare(b)),
    projects,
    projectsRead: [...(await store.loadProjects())].toSorted((a, b) => a.key.localeCompare(b.key)),
    scratchpads: await store.scratchpads.list(),
    seeds,
    transitions: {
      ...transitions,
      items: comparableFeedOrder(transitions.items),
      nextCursor: comparableCursor(transitions.nextCursor),
    },
  };
}

/**
 * The feed's items with same-instant ties put in one order.
 *
 * The feed orders by `(at, position)`, and the position is the backend's own —
 * the one an import reassigns, in the transfer document's per-entity order
 * (`canonicalTransitionOrder`), as {@link comparableCursor} explains. Two
 * entities' transitions written in the same millisecond can therefore swap
 * across an import, and a fast backend writes many in one millisecond. The
 * sort is stable, so one entity's own transitions keep their order.
 */
function comparableFeedOrder<T extends { at: string; node: string }>(items: readonly T[]): T[] {
  return items.toSorted((a, b) => compareText(a.at, b.at) || compareText(a.node, b.node));
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/**
 * A feed cursor with its trailing position segment masked.
 *
 * The cursor is opaque and composite, and its LAST segment is the backend's own
 * position — a row id — which an
 * import legitimately reassigns: the same facts under a different internal
 * number. Every segment before it is derived from the facts, so dropping the
 * cursor whole would stop asserting that the fact-derived prefix round-trips.
 */
function comparableCursor(cursor: string | undefined): string | undefined {
  return cursor?.replace(/\|\d+$/, '|<position>');
}

/** Everything but the stamp — the part of an export that must be reproducible. */
export function withoutStamp(document: StoreExport): Omit<StoreExport, 'exported_at'> {
  const { exported_at: _stamp, ...rest } = document;
  return rest;
}
