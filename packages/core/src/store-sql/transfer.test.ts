import { Database } from 'bun:sqlite';
import { beforeAll, expect, test } from 'bun:test';

import { Kysely, sql } from 'kysely';
import type { LogEvent } from 'kysely';

import { createProject } from '../create';
import type { StoreExport } from '../export';
import { STORE_EXPORT_SCHEMA_VERSION } from '../export';
import type { Node } from '../model';
import { postgresDialect } from '../store-postgres/dialect';
import { createPgliteDialect } from '../store-postgres/pglite';
import { withSerializableRetry } from '../store-postgres/retry';
import { bootPglite, createMigratedPglite, createPgliteTestStore } from '../store-postgres/testing';
import { sqliteDialect, upgradeSchema } from '../store-sqlite/dialect';
import { createBunSqliteDialect } from '../store-sqlite/driver';
import { createSqliteTestStore } from '../store-sqlite/testing';
import { refusalOf, seedWorkingSet } from '../testing/conformance';
import { documentSource } from '../transfer-source';
import { exportArtifacts, insertExportedArtifacts } from './artifacts';
import { inLists, insertBatched, rowsPerStatement } from './batch';
import type { StoreDialect } from './dialect';
import type { DB } from './schema';
import { createSqlStore } from './store';

beforeAll(bootPglite);

/** SQL-store batching and representation tests. Shared import validation is covered
 * by core/transfer-validate.test.ts, and its store refusal by
 * core/store-conformance.transfer.test.ts on both backends. */

test('a chunk stays under the statement bind-parameter ceiling at every row width', () => {
  // PostgreSQL binds at most 65535 parameters per statement, and a row spends
  // one per column. The widest row the import writes is a node's (~26 columns).
  for (let columns = 1; columns <= 128; columns += 1) {
    expect(rowsPerStatement(columns, 65_535) * columns).toBeLessThanOrEqual(65_535);
    expect(rowsPerStatement(columns, 65_535)).toBeGreaterThanOrEqual(1);
  }
});

test('every Postgres import and export statement binds under the dialect ceiling', async () => {
  // The low-ceiling technique of the SQLite case below, on PGlite: a full-size
  // chunk at PostgreSQL's real 65535 would take thousands of nodes, so the
  // ceiling is set low and the statements are counted instead.
  const ceiling = 120;
  const bound: number[] = [];
  const db = new Kysely<DB>({
    dialect: createPgliteDialect(await createMigratedPglite()),
    log: (event) => {
      bound.push(event.query.parameters.length);
    },
  });
  try {
    const store = createSqlStore(db, { ...postgresDialect, maxParameters: ceiling });
    const count = 150;
    await store.import(documentSource(wideDocument(count)), { dryRun: false, mode: 'fresh' });
    const exported = await store.export();

    expect(exported.nodes).toHaveLength(count);
    expect(exported.nodes.at(0)?.id).toBe('WIDE-1');
    expect(exported.nodes.at(-1)?.id).toBe(`WIDE-${String(count)}`);
    expect(exported.nodes.at(-1)?.title).toBe(`Task ${String(count)}`);
    expect(exported.projects.at(0)?.counters.node).toBe(count);
    expect(Math.max(...bound)).toBeLessThanOrEqual(ceiling);
    // 150 node rows of 27 columns, and the export's IN list of 151 owner stems,
    // could never fit one statement under 120, so the cap held because the work
    // was split.
    expect(Math.max(...bound)).toBeGreaterThan(ceiling / 4);
  } finally {
    await db.destroy();
  }
});

test('every import and export statement binds under the dialect ceiling', async () => {
  // The ceiling under test is the DIALECT's, set low here, not the engine's:
  // SQLite's real limit is a build option (the system SQLite on macOS accepts
  // far more than 32766), so only a ceiling the test controls proves that the
  // inserts and the export's IN-list reads chunk under whatever it is.
  const ceiling = 500;
  const bound: number[] = [];
  const db = new Kysely<DB>({
    dialect: createBunSqliteDialect(new Database(':memory:')),
    log: (event) => {
      bound.push(event.query.parameters.length);
    },
  });
  try {
    await upgradeSchema(db);
    const store = createSqlStore(db, { ...sqliteDialect, maxParameters: ceiling });
    const count = 600;
    await store.import(documentSource(wideDocument(count)), { dryRun: false, mode: 'fresh' });
    const exported = await store.export();

    expect(exported.nodes).toHaveLength(count);
    expect(exported.nodes.at(-1)?.id).toBe(`WIDE-${String(count)}`);
    expect(Math.max(...bound)).toBeLessThanOrEqual(ceiling);
    // 600 node rows of 27 columns, and the export's IN list of 601 owner stems,
    // could never fit one statement under 500, so the cap held because the
    // work was split.
    expect(Math.max(...bound)).toBeGreaterThan(ceiling / 4);
  } finally {
    await db.destroy();
  }
});

test('an IN list stays under the ceiling at every per-value cost', () => {
  const values = Array.from({ length: 100_000 }, (_, index) => index);
  for (const perValue of [1, 2, 3]) {
    const lists = inLists(values, 32_766, perValue);
    expect(lists.flat()).toEqual(values);
    for (const list of lists) {
      expect(list.length * perValue).toBeLessThanOrEqual(32_766);
    }
  }
  expect(inLists([], 32_766)).toEqual([]);
});

test('a batched insert refuses rows of differing width', async () => {
  // The chunk size is computed from the FIRST row, so a batch built with a
  // conditional key would chunk against the wrong width and blow the ceiling on
  // a big import — a fault that never shows on a small one.
  let statements = 0;
  const insert = (): Promise<unknown> => {
    statements += 1;
    return Promise.resolve();
  };
  const ragged = insertBatched([{ a: 1, b: 2 }, { a: 1, b: 2 }, { a: 1 }], 65_535, insert);
  expect(await errorText(ragged)).toContain('row 2 has 1 columns');
  // Refused before a single statement ran.
  expect(statements).toBe(0);
});

const STAMP = '2026-09-01T00:00:00.000Z';

/** The message an awaited rejection carries, whatever its class. */
async function errorText(action: Promise<unknown>): Promise<string> {
  try {
    await action;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the call to be refused, but it completed');
}

/** One task node of project `MMR`, with whatever the case needs overridden. */
function task(seq: number, overrides: Partial<Node> = {}): Node {
  return {
    block_owner: null,
    branch: null,
    completed_at: null,
    created_at: STAMP,
    delivery: null,
    description: null,
    external_ref: null,
    grooming: 'not_groomed',
    harness: null,
    hold: 'none',
    hold_reason: null,
    host: null,
    id: `MMR-${String(seq)}`,
    lifecycle: 'todo',
    open_ended: null,
    parent_id: null,
    priority: null,
    project_id: 'MMR',
    rank: null,
    seq,
    session: null,
    size: null,
    summary: null,
    target: null,
    title: `Task ${String(seq)}`,
    type: 'task',
    updated_at: STAMP,
    upstream: null,
    worker_harness: null,
    worker_session: null,
    ...overrides,
  };
}

/** A whole document holding project `MMR` and whatever collections the case sets. */
function document(overrides: Partial<StoreExport> = {}): StoreExport {
  return {
    agreements: [],
    annotations: [],
    artifacts: [],
    bodySections: [],
    briefs: [],
    checklist_items: [],
    decisions: [],
    deliveries: [],
    delivery_findings: [],
    delivery_follow_ups: [],
    edges: [],
    exported_at: STAMP,
    guidance_changes: [],
    guidance_history: [],
    guidance_relations: [],
    guidance_rules: [],
    nodes: [],
    projects: [
      {
        archived_at: null,
        briefed: false,
        counters: {
          artifact: 0,
          brief: 0,
          decision: 0,
          delivery: 0,
          guidance_change: 0,
          guidance_rule: 0,
          node: 1,
          seed: 0,
        },
        created_at: STAMP,
        description: null,
        guidance_number: 0,
        key: 'MMR',
        name: 'Mimir',
        pinned: false,
        remote: null,
        updated_at: STAMP,
      },
    ],
    schema_version: STORE_EXPORT_SCHEMA_VERSION,
    scratchpads: [],
    seeds: [],
    tags: [],
    task_checks: [],
    transitions: [],
    workflow_progress: [],
    workflow_revisions: [],
    ...overrides,
  };
}

test("an import keeps a node's annotation order, timestamps notwithstanding", async () => {
  // Document order per node is the stored fact, the same reasoning
  // `canonicalTransitionOrder` spells out. A hand-edited or backfilled
  // `## Annotations` section need not be timestamp-monotonic, and a re-export
  // that sorted by `created_at` would reorder it on the way through — after
  // which the document refuses its own resume.
  const shuffled = document({
    annotations: [
      {
        content: 'written second, stamped later',
        created_at: '2026-09-03T00:00:00.000Z',
        node_id: 'MMR-1',
      },
      {
        content: 'written third, stamped earlier',
        created_at: '2026-09-02T00:00:00.000Z',
        node_id: 'MMR-1',
      },
    ],
    nodes: [task(1)],
  });
  const store_ = await createPgliteTestStore();
  try {
    await store_.store.import(documentSource(shuffled), { dryRun: false, mode: 'fresh' });
    const exported = await store_.store.export();
    expect(exported.annotations).toEqual(shuffled.annotations);

    const resumed = await store_.store.import(documentSource(shuffled), {
      dryRun: false,
      mode: 'resume',
    });
    expect(resumed).toEqual({ applied: true, created: 0, mode: 'resume', skipped: 2 });
  } finally {
    await store_.close();
  }
});

test('a transition that omits its reason resumes as a no-op', async () => {
  // `reason` is optional on the record, so a document may OMIT it — and the
  // target stores, and re-exports, an explicit null. A resume comparing the two
  // deeply reads absent and null as different records, which made a document
  // refuse the resume of its own import (MMR-380).
  const reasonless = document({
    nodes: [task(1)],
    transitions: [
      {
        at: STAMP,
        caller: null,
        from_value: 'todo',
        kind: 'lifecycle',
        node_id: 'MMR-1',
        to_value: 'active',
      },
    ],
  });
  const store_ = await createPgliteTestStore();
  try {
    const first = await store_.store.import(documentSource(reasonless), {
      dryRun: false,
      mode: 'fresh',
    });
    expect(first.applied).toBe(true);
    // The project and the node are both present and identical; the transition
    // rides the node's bundle, which is the comparison that used to refuse.
    const resumed = await store_.store.import(documentSource(reasonless), {
      dryRun: false,
      mode: 'resume',
    });
    expect(resumed).toEqual({ applied: true, created: 0, mode: 'resume', skipped: 2 });
    expect((await store_.store.export()).transitions.at(0)?.reason).toBeNull();
  } finally {
    await store_.close();
  }
});

test('an import refuses a replay of its transaction, which would read a spent stream', async () => {
  // The import reads its stream inside the write (MMR-953), so the Postgres
  // retry on a serialization failure has no document left to replay. Here the
  // first commit fails as a serialization failure would, through the real
  // retry loop, over SQLite so the case needs no Postgres.
  const db = new Kysely<DB>({ dialect: createBunSqliteDialect(new Database(':memory:')) });
  try {
    await upgradeSchema(db);
    let failed = false;
    const replaying: StoreDialect = {
      ...sqliteDialect,
      write: (handle, fn) =>
        withSerializableRetry(
          () =>
            handle.transaction().execute(async (tx) => {
              const result = await fn(tx);
              if (!failed) {
                failed = true;
                throw Object.assign(new Error('could not serialize access'), { code: '40001' });
              }
              return result;
            }),
          { baseMs: 0, capMs: 0 },
        ),
    };
    const store = createSqlStore(db, replaying);
    expect(
      await errorText(
        store.import(documentSource(document({ nodes: [task(1)] })), {
          dryRun: false,
          mode: 'fresh',
        }),
      ),
    ).toBe('the import conflicted with a concurrent write to the store and was rolled back');
    expect((await store.export()).projects).toEqual([]);
  } finally {
    await db.destroy();
  }
});

test('a resume reads a store holding a legacy remote the stored form refuses (MMR-612)', async () => {
  // Before MMR-612 a host could hold `@`, so a store may carry `b@c.com/x`,
  // which `normalizeStoredRemote` would now rewrite. A resume compares the
  // target's own remotes as stored, so a project the document does not carry
  // must not make the resume refuse or re-create anything.
  const db = new Kysely<DB>({ dialect: createBunSqliteDialect(new Database(':memory:')) });
  try {
    await upgradeSchema(db);
    const store = createSqlStore(db, sqliteDialect);
    await createProject(store, { description: null, key: 'AAA', name: 'First' });
    const exported = await store.export();

    await createProject(store, {
      description: null,
      key: 'ODD',
      name: 'Odd',
      remote: 'https://github.com/org/odd',
    });
    await db.updateTable('project').set({ remote: 'b@c.com/x' }).where('key', '=', 'ODD').execute();

    const resumed = await store.import(documentSource(exported), { dryRun: false, mode: 'resume' });
    expect(resumed.created).toBe(0);
  } finally {
    await db.destroy();
  }
});

// An older binary left a rank on a task outside the rankable set, while a document
// normalizes that rank to null, so a resume compared the
// task as differing and refused it. Migration 0030 clears the rank, so the same
// resume completes. The rank is planted in SQL because no verb can write it now.
test.each([
  {
    dialect: postgresDialect,
    make: async () => await createPgliteTestStore(),
  },
  {
    dialect: sqliteDialect,
    make: async () => await createSqliteTestStore(),
  },
] as const)(
  'a resume over a $dialect.label store holding a stale rank completes once migration 0030 has run (MMR-750)',
  async ({ dialect, make }) => {
    const target = await make();
    try {
      await seedWorkingSet(target.store);
      const exported = await target.store.export();
      const stale = exported.nodes.find((node) => node.lifecycle === 'under_review');
      if (stale === undefined) {
        throw new Error('the fixture has no task under review');
      }
      await target.db.updateTable('node').set({ rank: 4096 }).where('id', '=', stale.id).execute();

      const refusal = await refusalOf(
        target.store.import(documentSource(exported), { dryRun: false, mode: 'resume' }),
      );
      expect(refusal).toContain(stale.id);

      for (const statement of dialect.migrations['0030_rankable_rank']) {
        await sql.raw(statement).execute(target.db);
      }
      const resumed = await target.store.import(documentSource(exported), {
        dryRun: false,
        mode: 'resume',
      });
      expect(resumed.created).toBe(0);
      expect((await target.store.export()).nodes.find((n) => n.id === stale.id)?.rank).toBeNull();
    } finally {
      await target.close();
    }
  },
);

/** One project holding `count` root tasks — the smallest document that crosses
 * the node chunk boundary. */
function wideDocument(count: number): StoreExport {
  const nodes: Node[] = [];
  for (let seq = 1; seq <= count; seq += 1) {
    nodes.push({
      block_owner: null,
      branch: null,
      completed_at: null,
      created_at: STAMP,
      delivery: null,
      description: null,
      external_ref: null,
      grooming: 'not_groomed',
      harness: null,
      hold: 'none',
      hold_reason: null,
      host: null,
      id: `WIDE-${String(seq)}`,
      lifecycle: 'todo',
      open_ended: null,
      parent_id: null,
      priority: null,
      project_id: 'WIDE',
      rank: null,
      seq,
      session: null,
      size: null,
      summary: null,
      target: null,
      title: `Task ${String(seq)}`,
      type: 'task',
      updated_at: STAMP,
      upstream: null,
      worker_harness: null,
      worker_session: null,
    });
  }
  return {
    agreements: [],
    annotations: [],
    artifacts: [],
    bodySections: [],
    briefs: [],
    checklist_items: [],
    decisions: [],
    deliveries: [],
    delivery_findings: [],
    delivery_follow_ups: [],
    edges: [],
    exported_at: STAMP,
    guidance_changes: [],
    guidance_history: [],
    guidance_relations: [],
    guidance_rules: [],
    nodes,
    projects: [
      {
        archived_at: null,
        briefed: false,
        counters: {
          artifact: 0,
          brief: 0,
          decision: 0,
          delivery: 0,
          guidance_change: 0,
          guidance_rule: 0,
          node: count,
          seed: 0,
        },
        created_at: STAMP,
        description: null,
        guidance_number: 0,
        key: 'WIDE',
        name: 'Wide',
        pinned: false,
        remote: null,
        updated_at: STAMP,
      },
    ],
    schema_version: STORE_EXPORT_SCHEMA_VERSION,
    scratchpads: [],
    seeds: [],
    tags: [],
    task_checks: [],
    transitions: [],
    workflow_progress: [],
    workflow_revisions: [],
  };
}

// Artifacts are most of a board's bytes, so the export reads them a page at a
// time, each page bounded by rows and by content bytes (MMR-927). A page
// boundary must neither skip nor repeat an artifact, and the keyset must cross
// from one project to the next, on both backends' comparison rules. The rows
// are stored in the reverse of key order, so only the query's order sorts them.
// The bodies differ in size, and the large ones are two bytes a character, so
// the budget cuts pages only where the right rows' byte sizes put the cuts.
test('the artifact export reads in pages, in key-then-sequence order, on both backends', async () => {
  // The row count of each full-row read, one per page: its LIMIT, the last parameter.
  let pages: unknown[] = [];
  // How many times the content sizes are read.
  let measures = 0;
  const log = (event: LogEvent): void => {
    if (event.query.sql.startsWith('select * from "artifact"')) {
      pages.push(event.query.parameters.at(-1));
    }
    if (event.query.sql.includes(' as "bytes" from "artifact"')) {
      measures += 1;
    }
  };
  const sqlite = new Kysely<DB>({ dialect: createBunSqliteDialect(new Database(':memory:')), log });
  const pglite = new Kysely<DB>({
    dialect: createPgliteDialect(await createMigratedPglite()),
    log,
  });
  try {
    await upgradeSchema(sqlite);
    for (const [db, dialect] of [
      [sqlite, sqliteDialect],
      [pglite, postgresDialect],
    ] as const) {
      const store = createSqlStore(db, dialect);
      for (const key of ['AAA', 'BBB']) {
        await createProject(store, { description: null, key, name: key });
      }
      const artifacts = (
        [
          ['AAA', 1, 0],
          ['AAA', 2, 0],
          ['AAA', 3, 15],
          ['BBB', 1, 0],
          ['BBB', 2, 15],
        ] as const
      ).map(([key, seq, wide]) => ({
        // 10 bytes, or 40 bytes in 25 characters.
        content: `${key} body ${String(seq)}${'é'.repeat(wide)}`,
        created_at: '2026-01-01T00:00:00.000Z',
        delivery: null,
        key,
        links: [],
        seq,
        source_scratch: null,
        summary: null,
        tags: [`tag-${String(seq)}`],
        title: `${key} ${String(seq)}`,
        updated_at: '2026-01-01T00:00:00.000Z',
      }));
      await db
        .transaction()
        .execute((tx) => insertExportedArtifacts(tx, dialect, artifacts.toReversed()));

      const whole = await Array.fromAsync(exportArtifacts(db, dialect, 1000));
      expect(whole).toEqual(artifacts);
      expect(await Array.fromAsync(exportArtifacts(db, dialect, 2))).toEqual(whole);
      // 10 + 10 bytes fit 45 and 40 more do not; counted in characters, 10 + 10 + 25 would.
      pages = [];
      expect(await Array.fromAsync(exportArtifacts(db, dialect, 1000, 45))).toEqual(whole);
      expect(pages).toEqual([2, 1, 1, 1]);
      // A budget below one body still takes one artifact a page.
      pages = [];
      measures = 0;
      expect(await Array.fromAsync(exportArtifacts(db, dialect, 1000, 1))).toEqual(whole);
      expect(pages).toEqual([1, 1, 1, 1, 1]);
      expect(measures).toBe(1);
      // Each body is measured once, so 5 artifacts 2 a read take 3 size reads, not one a page.
      pages = [];
      measures = 0;
      expect(await Array.fromAsync(exportArtifacts(db, dialect, 2, 1))).toEqual(whole);
      expect(pages).toEqual([1, 1, 1, 1, 1]);
      expect(measures).toBe(3);
    }
    // Both engines walk the (project_key, seq) index here, which hides a missing
    // ORDER BY term; without it, Postgres sorts the reversed rows itself.
    for (const setting of ['enable_indexscan', 'enable_indexonlyscan', 'enable_bitmapscan']) {
      await sql`set ${sql.raw(setting)} = off`.execute(pglite);
    }
    expect(
      (await Array.fromAsync(exportArtifacts(pglite, postgresDialect, 2))).map(
        (artifact) => artifact.title,
      ),
    ).toEqual(['AAA 1', 'AAA 2', 'AAA 3', 'BBB 1', 'BBB 2']);
    // The size read must be ordered too, or the budget measures the wrong rows.
    pages = [];
    await Array.fromAsync(exportArtifacts(pglite, postgresDialect, 1000, 45));
    expect(pages).toEqual([2, 1, 1, 1]);
  } finally {
    await sqlite.destroy();
    await pglite.destroy();
  }
});

// SQLite's `length` of text counts characters and stops at the first NUL, so a
// NUL-led body would measure 0 and let the budget take too much (MMR-927).
test('the SQLite artifact export measures a NUL-led body by its bytes', async () => {
  const pages: unknown[] = [];
  const log = (event: LogEvent): void => {
    if (event.query.sql.startsWith('select * from "artifact"')) {
      pages.push(event.query.parameters.at(-1));
    }
  };
  const db = new Kysely<DB>({ dialect: createBunSqliteDialect(new Database(':memory:')), log });
  try {
    await upgradeSchema(db);
    const store = createSqlStore(db, sqliteDialect);
    await createProject(store, { description: null, key: 'AAA', name: 'AAA' });
    const artifacts = [`\0${'x'.repeat(39)}`, 'AAA body 2'].map((content, index) => ({
      content,
      created_at: '2026-01-01T00:00:00.000Z',
      delivery: null,
      key: 'AAA',
      links: [],
      seq: index + 1,
      source_scratch: null,
      summary: null,
      tags: [],
      title: `AAA ${String(index + 1)}`,
      updated_at: '2026-01-01T00:00:00.000Z',
    }));
    await db.transaction().execute((tx) => insertExportedArtifacts(tx, sqliteDialect, artifacts));
    // 40 bytes and 10 more do not fit 45; measured to the NUL, 0 + 10 would.
    expect(await Array.fromAsync(exportArtifacts(db, sqliteDialect, 1000, 45))).toEqual(artifacts);
    expect(pages).toEqual([1, 1]);
  } finally {
    await db.destroy();
  }
});

// A budget cut can leave one size unread, and the next measure then holds more
// than `pageRows` sizes; a page still takes at most `pageRows` of them (MMR-927).
test('an artifact page never takes more than its row cap, even with sizes left over', async () => {
  const pages: unknown[] = [];
  const db = new Kysely<DB>({
    dialect: createBunSqliteDialect(new Database(':memory:')),
    log: (event) => {
      if (event.query.sql.startsWith('select * from "artifact"')) {
        pages.push(event.query.parameters.at(-1));
      }
    },
  });
  try {
    await upgradeSchema(db);
    await createProject(createSqlStore(db, sqliteDialect), {
      description: null,
      key: 'CAP',
      name: 'CAP',
    });
    // 40 bytes, then three of 10.
    const artifacts = ['x'.repeat(40), 'y'.repeat(10), 'z'.repeat(10), 'w'.repeat(10)].map(
      (content, index) => ({
        content,
        created_at: '2026-01-01T00:00:00.000Z',
        delivery: null,
        key: 'CAP',
        links: [],
        seq: index + 1,
        source_scratch: null,
        summary: null,
        tags: [],
        title: `CAP ${String(index + 1)}`,
        updated_at: '2026-01-01T00:00:00.000Z',
      }),
    );
    await db.transaction().execute((tx) => insertExportedArtifacts(tx, sqliteDialect, artifacts));
    // 40 alone (50 > 45) leaves one 10 unread; the refill makes three 10s,
    // and the page takes only two of them though all three fit the budget.
    expect(await Array.fromAsync(exportArtifacts(db, sqliteDialect, 2, 45))).toEqual(artifacts);
    expect(pages).toEqual([1, 2, 1]);
  } finally {
    await db.destroy();
  }
});
