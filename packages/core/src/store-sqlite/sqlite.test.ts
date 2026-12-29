import { Database } from 'bun:sqlite';
import type { Changes, Statement } from 'bun:sqlite';
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextMacrotask } from 'node:timers/promises';

import { sql } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import type { StoreDialect } from '../store-sql/dialect';
import { MIGRATIONS } from '../store-sql/migrations';
import { SCHEMA_VERSION } from '../store-sql/migrator';
import { createSqlStore } from '../store-sql/store';
import { errorOf } from '../testing/conformance';
import {
  approveGuidanceChange,
  checkGuidanceChange,
  checkTaskAsRead,
  readForCheck,
} from '../testing/guidance';
import { addingRule } from '../testing/guidance-board';
import { pairTestDevice } from '../testing/store';
import { createTokenStore } from '../tokens';
import { openExistingSqlite, openSqlite, SQLITE_FILE } from './client';
import { createSqliteStore, readSchemaVersion, sqliteDialect } from './dialect';
import { whileBusy } from './driver';
import { statements as initStatements } from './migrations/0001-init';
import { statements as groomingStatements } from './migrations/0002-grooming';
import { statements as blockOwnerStatements } from './migrations/0003-block-owner';
import { statements as seedParkedStatements } from './migrations/0004-seed-parked';
import { statements as projectPinnedStatements } from './migrations/0005-project-pinned';
import { statements as projectRemoteStatements } from './migrations/0006-project-remote';
import { statements as taskQueuedStatements } from './migrations/0007-task-queued';
import { statements as mainWorkerStatements } from './migrations/0008-main-worker';
import { statements as deviceTokensStatements } from './migrations/0009-device-tokens';
import { statements as pairingRequestsStatements } from './migrations/0010-pairing-requests';
import { statements as terminalHoldStatements } from './migrations/0011-terminal-hold';
import { statements as hostSecretsStatements } from './migrations/0012-host-secrets';
import { statements as runsStatements } from './migrations/0013-runs';

/**
 * The SQLite store's file-backed behavior: what opening
 * a database does, and how two processes writing one file behave. The seam
 * itself is proven by the conformance suites, which run this backend in
 * memory.
 */

/** The message an awaited rejection carries; a completion fails the case. */
async function refusal(action: Promise<unknown>): Promise<string> {
  try {
    await action;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the call to be refused, but it completed');
}

/** A nullable text value as a SQL literal, for seeding rows the way an older binary wrote them. */
function sqlLiteral(value: string | null): string {
  return value === null ? 'NULL' : `'${value}'`;
}

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mimir-sqlite-'));
  mkdirSync(join(dir, 'data'));
  path = join(dir, 'data', SQLITE_FILE);
});

afterEach(() => {
  rmSync(dir, { force: true, recursive: true });
});

test('opening a new file creates it, migrates it, and puts it in WAL mode', async () => {
  const handle = await openSqlite(path);
  try {
    expect(handle.upgrade).toEqual({
      applied: [
        '0001_init',
        '0002_grooming',
        '0003_block_owner',
        '0004_seed_parked',
        '0005_project_pinned',
        '0006_project_remote',
        '0007_task_queued',
        '0008_main_worker',
        '0009_device_tokens',
        '0010_pairing_requests',
        '0011_terminal_hold',
        '0012_host_secrets',
        '0013_runs',
        '0014_task_staged',
        '0015_delivery',
        '0016_delivery_membership',
        '0017_decision',
        '0018_checklist_item',
        '0019_delivery_finding',
        '0020_delivery_since_indexes',
        '0021_delivery_follow_up',
        '0022_decision_option_details',
        '0023_push_subscriptions',
        '0024_push_subscription_muted_kinds',
        '0025_brief_foundation',
        '0026_brief_store',
        '0027_brief_schedule',
        '0028_split_comma_tags',
        '0029_canonical_upstream',
        '0030_rankable_rank',
        '0031_delivery_block_owner',
        '0032_inbox_entry',
        '0033_inbox_kind_setting',
        '0034_push_muted_inbox_kinds',
        '0035_history_caller',
        '0036_access_grant',
        '0037_discarded_scratchpad',
        '0038_manage_grant',
        '0039_guidance',
        '0040_guidance_check',
        '0041_guidance_follow_up',
        '0042_task_check',
        '0043_agreement',
        '0044_workflow_settings',
        '0045_workflow_activation',
        '0046_agreement_member_only',
        '0047_workflow_progress',
        '0048_delivery_approval',
        '0049_delivery_closeout',
      ],
      from: 0,
      to: SCHEMA_VERSION,
    });
    expect(await readSchemaVersion(handle.db)).toBe(SCHEMA_VERSION);
    const mode = await sql<{ journal_mode: string }>`pragma journal_mode`.execute(handle.db);
    expect(mode.rows[0]?.journal_mode).toBe('wal');
    const keys = await sql<{ foreign_keys: number }>`pragma foreign_keys`.execute(handle.db);
    expect(keys.rows[0]?.foreign_keys).toBe(1);
  } finally {
    await handle.close();
  }
});

test('reopening a current store applies nothing and keeps its data', async () => {
  const first = await openSqlite(path);
  await createProject(createSqliteStore(first.db), {
    description: null,
    key: 'MMR',
    name: 'Mimir',
  });
  await first.close();

  const second = await openSqlite(path);
  try {
    expect(second.upgrade.applied).toEqual([]);
    const projects = await createSqliteStore(second.db).loadProjects();
    expect(projects.map((project) => project.key)).toEqual(['MMR']);
  } finally {
    await second.close();
  }
});

test('a store with a newer schema than this binary is refused, not downgraded', async () => {
  const handle = await openSqlite(path);
  await handle.db
    .insertInto('schema_version')
    .values({ applied_at: '2099-01-01T00:00:00.000Z', version: SCHEMA_VERSION + 1 })
    .execute();
  await handle.close();

  expect(await refusal(openSqlite(path))).toContain(
    `the SQLite store schema is version ${String(SCHEMA_VERSION + 1)}`,
  );
});

test('a file holding some other database is refused and left untouched', async () => {
  // The previous SQLite store kept its own tables in the data
  // directory; creating this store's schema around them would fail halfway, or
  // worse, succeed beside a stranger's data.
  const foreign = new Database(path);
  foreign.run('create table project (key text primary key)');
  foreign.close();

  expect(await refusal(openSqlite(path))).toContain('is not a Mimir store');

  const after = new Database(path, { readonly: true });
  try {
    const tables = after
      .query<{ name: string }, []>("select name from sqlite_schema where type = 'table'")
      .all();
    expect(tables.map((table) => table.name)).toEqual(['project']);
    const mode = after.query<{ journal_mode: string }, []>('pragma journal_mode').get();
    expect(mode?.journal_mode).toBe('delete');
  } finally {
    after.close();
  }
});

test('a Store facet called inside transact is refused instead of deadlocking', async () => {
  const handle = await openSqlite(path);
  try {
    const store = createSqliteStore(handle.db);
    // One connection: a facet that waited for it inside the transaction holding
    // it would wait forever.
    const nested = store.transact(() => store.loadProjects());
    expect(await refusal(nested)).toContain('inside an open transaction');
    // The refused transaction released the connection.
    expect(await store.loadProjects()).toEqual([]);
  } finally {
    await handle.close();
  }
});

test('a failure SQLite rolls back itself surfaces as itself, not as a failed rollback', async () => {
  const handle = await openSqlite(path);
  try {
    // Cap the file at its current size so the next sizable write is a full disk,
    // one of the faults after which SQLite has already rolled the transaction back.
    const pages = await sql<{ page_count: number }>`pragma page_count`.execute(handle.db);
    await sql
      .raw(`pragma max_page_count = ${String(pages.rows[0]?.page_count ?? 0)}`)
      .execute(handle.db);
    const store = createSqliteStore(handle.db);
    const message = await refusal(
      store.transact((writer) =>
        writer.insertProject({
          description: 'x'.repeat(1_000_000),
          key: 'MMR',
          name: 'Mimir',
          tags: [],
        }),
      ),
    );
    expect(message).toContain('full');
    expect(message).not.toContain('no transaction is active');
  } finally {
    await handle.close();
  }
});

test("a writer waits out another process's lock and writes once it is released", async () => {
  const handle = await openSqlite(path);
  // Another connection to the file stands in for another process: its lock is
  // the database's, not this driver's.
  const other = new Database(path);
  try {
    const store = createSqliteStore(handle.db);
    other.run('begin immediate');
    let settled = false;
    const write = (async () => {
      try {
        await store.transact((writer) =>
          writer.insertProject({ description: null, key: 'MMR', name: 'Mimir', tags: [] }),
        );
      } finally {
        settled = true;
      }
    })();
    // The release runs on the event loop, so the write waits for the lock
    // without holding the loop until it gives up.
    await Bun.sleep(50);
    expect(settled).toBe(false);
    other.run('commit');
    await write;
    expect((await store.loadProjects()).map((project) => project.key)).toEqual(['MMR']);
  } finally {
    other.close();
    await handle.close();
  }
});

test("an open store's only synchronous lock wait is SQLite's token busy timeout", async () => {
  // SQLite's busy timeout is the one wait that blocks the thread: every longer
  // wait for the write lock is the driver's asynchronous retry, which the next
  // test proves. A wall-clock gap check cannot tell the two apart under CPU
  // load, so the bound is read from the connection itself.
  const opened = await openSqlite(path);
  const existing = await openExistingSqlite(path);
  try {
    for (const handle of [opened, existing]) {
      const [row] = (await sql<{ timeout: number }>`pragma busy_timeout`.execute(handle.db)).rows;
      expect(row?.timeout).toBeLessThanOrEqual(10);
    }
  } finally {
    await existing.close();
    await opened.close();
  }
});

test('the busy retry waits only asynchronously: never a synchronous sleep, always a real timer wait', async () => {
  const syncSleep = spyOn(Bun, 'sleepSync').mockReturnValue(undefined);
  // Each wait settles on a later macrotask, so a retry that calls the sleep
  // without awaiting it reaches its next try before the wait has finished.
  let settledWaits = 0;
  const asyncSleep = spyOn(Bun, 'sleep').mockImplementation(async () => {
    await nextMacrotask();
    settledWaits += 1;
  });
  try {
    let tries = 0;
    const result = await whileBusy(60_000, () => {
      expect(settledWaits).toBe(tries);
      tries += 1;
      if (tries <= 8) {
        throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
      }
      return 'written';
    });
    expect(result).toBe('written');
    // Eight busy tries mean eight waits, each a positive timer wait: a zero
    // wait only yields, so it is the tell of a sleep done synchronously first.
    expect(asyncSleep.mock.calls).toHaveLength(8);
    for (const [pause] of asyncSleep.mock.calls) {
      expect(pause).toBeGreaterThan(0);
    }
    expect(syncSleep).not.toHaveBeenCalled();
  } finally {
    syncSleep.mockRestore();
    asyncSleep.mockRestore();
  }
});

test('a writer that never gets the lock fails with a conflict, not a raw SQLite error', async () => {
  const handle = await openSqlite(path, { writeWaitMs: 100 });
  const other = new Database(path);
  try {
    other.run('begin immediate');
    const message = await refusal(
      createSqliteStore(handle.db).transact((writer) =>
        writer.insertProject({ description: null, key: 'MMR', name: 'Mimir', tags: [] }),
      ),
    );
    expect(message).toContain('stayed locked by another process');
    other.run('rollback');
  } finally {
    other.close();
    await handle.close();
  }
});

/**
 * Another connection to the file, standing in for another opener. It never
 * waits for a lock, so taking one it cannot get fails at once instead of
 * blocking the test's only thread.
 */
function otherOpener(file: string): Database {
  const other = new Database(file);
  other.run('pragma busy_timeout = 0');
  return other;
}

/**
 * The two `bun:sqlite` methods an open runs its statements through, as it calls
 * them: with the SQL text alone. The tests below wrap them to set up another
 * opener's lock at one exact statement.
 */
type Statements = {
  run: (this: Database, query: string) => Changes;
  prepare: (this: Database, query: string) => Statement;
};
const statements: Statements = Database.prototype;

test("an opener's switch to WAL waits out another opener's write lock", async () => {
  // On a fresh file still in rollback mode, SQLite refuses the switch at once,
  // without its busy wait, while another opener holds the write lock.
  const other = otherOpener(path);
  const run = statements.run;
  let switches = 0;
  let release: Timer | undefined;
  const spy = spyOn(statements, 'run').mockImplementation(function runAfterOtherLocks(query) {
    if (this !== other && query === 'pragma journal_mode = wal') {
      switches += 1;
      if (switches === 1) {
        // The other opener takes the lock just as this one switches, and
        // gives it up only once the event loop runs again.
        other.run('begin immediate');
        release = setTimeout(() => other.run('commit'), 50);
      }
    }
    return run.call(this, query);
  });
  try {
    const handle = await openSqlite(path);
    try {
      const mode = await sql<{ journal_mode: string }>`pragma journal_mode`.execute(handle.db);
      expect(mode.rows[0]?.journal_mode).toBe('wal');
    } finally {
      await handle.close();
    }
    // The first switch met the held lock; a later one got through.
    expect(switches).toBeGreaterThan(1);
  } finally {
    spy.mockRestore();
    clearTimeout(release);
    if (other.inTransaction) {
      other.run('rollback');
    }
    other.close();
  }
});

test('an opener holds the write lock while it decides whether a file is foreign', async () => {
  // Apart, another opener could create the schema between the read of the
  // version and the read of the tables, and the fresh file would read as some
  // other program's database.
  const other = otherOpener(path);
  const prepare = statements.prepare;
  let span: 'before' | 'between the reads' | 'after' = 'before';
  const tries: ('locked out' | 'took the lock')[] = [];
  const spy = spyOn(statements, 'prepare').mockImplementation(function prepareAfterOther(query) {
    // Another opener tries to land its schema before every statement this one
    // prepares after the version probe, up to the read of the tables. A commit
    // and a new begin in that span leave a moment it can take.
    if (this !== other && span === 'between the reads' && !tries.includes('took the lock')) {
      tries.push(landSchema(other));
    }
    if (this !== other && span === 'before' && query.includes("name = 'schema_version'")) {
      span = 'between the reads';
    }
    if (this !== other && query.includes("name not like 'sqlite_%'")) {
      span = 'after';
    }
    return prepare.call(this, query);
  });
  try {
    const handle = await openSqlite(path);
    await handle.close();
    expect(tries).toContain('locked out');
    expect(tries).not.toContain('took the lock');
  } finally {
    spy.mockRestore();
    other.close();
  }
});

/**
 * Write a schema to the file as another opener would, if it can take the write
 * lock at once; whatever it cannot commit is rolled back.
 */
function landSchema(other: Database): 'locked out' | 'took the lock' {
  try {
    other.run('begin immediate');
  } catch {
    return 'locked out';
  }
  try {
    other.run('create table schema_version (version integer not null)');
    other.run('insert into schema_version (version) values (1)');
    other.run('commit');
  } catch {
    other.run('rollback');
  }
  return 'took the lock';
}

/** Open (and so create and migrate) the store at `path` in a separate process. */
const OPENER = `
  import { openSqlite } from '${new URL('client.ts', import.meta.url).pathname}';
  const handle = await openSqlite(process.argv[1]);
  await handle.close();
`;

test('processes racing to open one fresh file all open it', async () => {
  // A fresh install starts the daemon, MCP servers, and a CLI command at once.
  // One round is the race: three of the four openers lose it every time.
  const fresh = join(dir, 'data', 'race.sqlite');
  const openers = Array.from({ length: 4 }, () =>
    Bun.spawn(['bun', '-e', OPENER, fresh], { stderr: 'pipe', stdout: 'pipe' }),
  );
  const exits = await Promise.all(openers.map((opener) => opener.exited));
  for (const [index, code] of exits.entries()) {
    if (code !== 0) {
      throw new Error(await new Response(openers[index]?.stderr).text());
    }
  }
});

/** The worker script, addressed by path — it is spawned, never imported. */
const WORKER = new URL('testing-concurrency-worker.ts', import.meta.url).pathname;

/** How many tasks, and how many contended patches, EACH worker process lands. */
const TASKS = 10;
const PATCHES = 8;

/** Race two worker processes doing the same work, and fail with their stderr. */
async function race(args: readonly string[]): Promise<void> {
  const workers = ['a', 'b'].map((label) =>
    Bun.spawn(['bun', WORKER, ...args.map((arg) => (arg === '@label' ? label : arg))], {
      stderr: 'pipe',
      stdout: 'pipe',
    }),
  );
  const exits = await Promise.all(workers.map((worker) => worker.exited));
  for (const [index, code] of exits.entries()) {
    if (code !== 0) {
      throw new Error(await new Response(workers[index]?.stderr).text());
    }
  }
}

test('two processes writing one file lose no identity and no update', async () => {
  const handle = await openSqlite(path);
  try {
    const store = createSqliteStore(handle.db);
    await createProject(store, { description: null, key: 'MMR', name: 'Mimir' });
    const initiative = await createInitiative(store, {
      description: null,
      projectId: 'MMR',
      title: 'Local store',
    });
    const phase = await createPhase(store, { parentId: initiative.id, title: 'Phase A' });
    const shared = await createTask(store, { parentId: phase.id, title: 'contended' });
    const baseRank = shared.rank ?? 0;
    const seeded = 3; // the initiative, the phase, and the contended task

    await race([path, 'create', phase.id, '@label', String(TASKS)]);

    const expected = seeded + 2 * TASKS;
    const nodes = await handle.db
      .selectFrom('node')
      .select('seq')
      .where('project_key', '=', 'MMR')
      .orderBy('seq')
      .execute();
    // An exact contiguous range: every allocation was its own, none skipped.
    expect(nodes.map((row) => row.seq)).toEqual(
      Array.from({ length: expected }, (_, index) => index + 1),
    );

    await race([path, 'patch', shared.id, '@label', String(PATCHES)]);

    // Every annotation landed and every increment survived.
    const annotations = await handle.db
      .selectFrom('annotation')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('node_id', '=', shared.id)
      .executeTakeFirst();
    expect(annotations?.count).toBe(2 * PATCHES);
    const node = await handle.db
      .selectFrom('node')
      .select('rank')
      .where('id', '=', shared.id)
      .executeTakeFirst();
    expect(node?.rank).toBe(baseRank + 2 * PATCHES);
  } finally {
    await handle.close();
  }
});

test('an approved poll on two SQLite connections mints once and rotates atomically', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'mimir-token-race-'));
  const first = await openSqlite(join(directory, 'tokens.sqlite'));
  const second = await openSqlite(join(directory, 'tokens.sqlite'));
  try {
    const one = createTokenStore({ db: first.db, dialect: sqliteDialect });
    const two = createTokenStore({ db: second.db, dialect: sqliteDialect });
    const prior = await pairTestDevice(one, 'laptop');
    const request = await one.request('laptop');
    await one.approve(request.user_code);
    const results = await Promise.all([
      one.poll(request.poll_secret),
      two.poll(request.poll_secret),
    ]);
    const minted = results.flatMap((result) =>
      result.status === 'approved' ? [result.token] : [],
    );
    expect(minted).toHaveLength(1);
    expect(results.map((result) => result.status).toSorted()).toEqual(['approved', 'expired']);
    expect(await one.list()).toHaveLength(1);
    expect(await one.list({ all: true })).toHaveLength(2);
    expect(await two.verify(prior)).toBeNull();
    expect(await two.verify(minted[0] ?? '')).toBe('laptop');
  } finally {
    await first.close();
    await second.close();
    rmSync(directory, { force: true, recursive: true });
  }
});

test('an existing-only open refuses a missing file and creates nothing', async () => {
  const message = await refusal(openExistingSqlite(path));
  expect(message).toContain(`no store at ${path}`);
  expect(existsSync(path)).toBe(false);
});

test('an existing-only open refuses an older or newer schema without writing', async () => {
  for (const [label, adjust] of [
    [
      'older',
      (handle: Awaited<ReturnType<typeof openSqlite>>) =>
        handle.db.deleteFrom('schema_version').where('version', '=', SCHEMA_VERSION).execute(),
    ],
    [
      'newer',
      (handle: Awaited<ReturnType<typeof openSqlite>>) =>
        handle.db
          .insertInto('schema_version')
          .values({ applied_at: '2099-01-01T00:00:00.000Z', version: SCHEMA_VERSION + 1 })
          .execute(),
    ],
  ] as const) {
    rmSync(join(dir, 'data'), { force: true, recursive: true });
    mkdirSync(join(dir, 'data'));
    const handle = await openSqlite(path);
    await adjust(handle);
    await handle.close();
    const before = readFileSync(path);

    const message = await refusal(openExistingSqlite(path));
    expect(message, label).toContain('the SQLite store schema is version');
    expect(readFileSync(path).equals(before), label).toBe(true);
  }
});

test('an existing-only open names the store owner as the remedy for an older schema', async () => {
  const handle = await openSqlite(path);
  await handle.db.deleteFrom('schema_version').where('version', '=', SCHEMA_VERSION).execute();
  await handle.close();

  let hint: string | undefined;
  try {
    await openExistingSqlite(path);
  } catch (error) {
    hint = (error as { hint?: string }).hint;
  }
  expect(hint).toContain('migrates the store when it starts');
});

test('an existing-only open reads a current store and applies nothing', async () => {
  const first = await openSqlite(path);
  await createProject(createSqliteStore(first.db), {
    description: null,
    key: 'MMR',
    name: 'Mimir',
  });
  await first.close();

  const second = await openExistingSqlite(path);
  try {
    expect(second.upgrade).toEqual({ applied: [], from: SCHEMA_VERSION, to: SCHEMA_VERSION });
    const projects = await createSqliteStore(second.db).loadProjects();
    expect(projects.map((project) => project.key)).toEqual(['MMR']);
  } finally {
    await second.close();
  }
});

test('0028_split_comma_tags splits a comma tag into trimmed, non-empty, de-duplicated tags on every entity kind', async () => {
  const old = new Database(path, { create: true });
  for (const statement of [
    ...initStatements,
    ...groomingStatements,
    ...blockOwnerStatements,
    ...seedParkedStatements,
    ...projectPinnedStatements,
    ...projectRemoteStatements,
    ...taskQueuedStatements,
    ...mainWorkerStatements,
    ...deviceTokensStatements,
    ...pairingRequestsStatements,
    ...terminalHoldStatements,
    ...hostSecretsStatements,
    ...runsStatements,
  ]) {
    old.run(statement);
  }
  old.run(
    `INSERT INTO schema_version (version, applied_at) VALUES (1, 't'), (2, 't'), (3, 't'), (4, 't'), (5, 't'), (6, 't'), (7, 't'), (8, 't'), (9, 't'), (10, 't'), (11, 't'), (12, 't'), (13, 't')`,
  );
  old.run(
    `INSERT INTO tag (entity_type, entity_id, tag) VALUES
       ('node', 'MMR-1', 'a,b'), ('node', 'MMR-1', ' a '), ('node', 'MMR-2', 'x, ,y,,'), ('node', 'MMR-2', 'plain'),
       ('project', 'MMR', 'p,q'), ('artifact', 'MMR-a1', 'u,v,u'), ('node', 'MMR-3', 'keep')`,
  );
  old.close();

  const handle = await openSqlite(path);
  try {
    const rows = (
      await sql<{
        entity_type: string;
        entity_id: string;
        tag: string;
      }>`SELECT * FROM tag ORDER BY entity_type, entity_id, tag`.execute(handle.db)
    ).rows;
    expect(rows.map((r) => [r.entity_type, r.entity_id, r.tag])).toEqual([
      ['artifact', 'MMR-a1', 'u'],
      ['artifact', 'MMR-a1', 'v'],
      ['node', 'MMR-1', ' a '],
      ['node', 'MMR-1', 'a'],
      ['node', 'MMR-1', 'b'],
      ['node', 'MMR-2', 'plain'],
      ['node', 'MMR-2', 'x'],
      ['node', 'MMR-2', 'y'],
      ['node', 'MMR-3', 'keep'],
      ['project', 'MMR', 'p'],
      ['project', 'MMR', 'q'],
    ]);
  } finally {
    await handle.close();
  }
});

test('0029_canonical_upstream rewrites a padded seed upstream to its canonical id and leaves every other value', async () => {
  const old = new Database(path, { create: true });
  for (const statement of [
    ...initStatements,
    ...groomingStatements,
    ...blockOwnerStatements,
    ...seedParkedStatements,
    ...projectPinnedStatements,
    ...projectRemoteStatements,
    ...taskQueuedStatements,
    ...mainWorkerStatements,
    ...deviceTokensStatements,
    ...pairingRequestsStatements,
    ...terminalHoldStatements,
    ...hostSecretsStatements,
    ...runsStatements,
  ]) {
    old.run(statement);
  }
  old.run(
    `INSERT INTO schema_version (version, applied_at) VALUES (1, 't'), (2, 't'), (3, 't'), (4, 't'), (5, 't'), (6, 't'), (7, 't'), (8, 't'), (9, 't'), (10, 't'), (11, 't'), (12, 't'), (13, 't')`,
  );
  old.run(
    `INSERT INTO project (key, name, created_at, updated_at) VALUES ('MMR', 'Mimir', 't', 't')`,
  );
  const upstreams = [
    'XYZ-s01',
    'XYZ-s00',
    'ABCD-s007',
    'XYZ-s0',
    'XYZ-s10',
    'XYZ-01',
    'Xyz-s01',
    'ABCDE-s01',
    'XYZ-s01x',
    null,
  ];
  for (const [index, upstream] of upstreams.entries()) {
    const seq = index + 1;
    old.run(
      `INSERT INTO node (id, project_key, type, seq, title, lifecycle, hold, upstream, created_at, updated_at)
       VALUES ('MMR-${String(seq)}', 'MMR', 'task', ${String(seq)}, 't', 'todo', 'none', ${sqlLiteral(upstream)}, 't', 'u')`,
    );
  }
  old.close();

  const handle = await openSqlite(path);
  try {
    const rows = (
      await sql<{
        upstream: string | null;
        updated_at: string;
      }>`SELECT upstream, updated_at FROM node ORDER BY seq`.execute(handle.db)
    ).rows;
    expect(rows.map((r) => r.upstream)).toEqual([
      'XYZ-s1',
      'XYZ-s0',
      'ABCD-s7',
      'XYZ-s0',
      'XYZ-s10',
      'XYZ-01',
      'Xyz-s01',
      'ABCDE-s01',
      'XYZ-s01x',
      null,
    ]);
    expect(rows.every((r) => r.updated_at === 'u')).toBe(true);
  } finally {
    await handle.close();
  }
});

test('0030_rankable_rank clears the rank of every task outside the rankable set and keeps the rest', async () => {
  const old = new Database(path, { create: true });
  for (const migration of MIGRATIONS.filter((m) => m.version <= 29)) {
    for (const statement of sqliteDialect.migrations[migration.name]) {
      old.run(statement);
    }
    old.run(
      `INSERT INTO schema_version (version, applied_at) VALUES (${String(migration.version)}, 't')`,
    );
  }
  old.run(
    `INSERT INTO project (key, name, created_at, updated_at) VALUES ('MMR', 'Mimir', 't', 't')`,
  );
  // [seq, type, lifecycle, hold, rank]: the rows an older binary could leave.
  const seeded = [
    [1, 'task', 'todo', 'none', 10],
    [2, 'task', 'queued', 'none', 20],
    [3, 'task', 'in_progress', 'none', 30],
    [4, 'task', 'done', 'none', 40],
    [5, 'task', 'abandoned', 'none', 50],
    [6, 'task', 'under_review', 'none', 60],
    [7, 'task', 'staged', 'none', 70],
    [8, 'task', 'todo', 'blocked', 80],
    [9, 'task', 'todo', 'parked', 90],
    [10, 'task', 'in_progress', 'blocked', 100],
    [11, 'task', 'queued', 'parked', 110],
    [12, 'phase', 'todo', 'none', null],
    [13, 'task', 'todo', 'none', null],
  ] as const;
  for (const [seq, type, lifecycle, hold, rank] of seeded) {
    old.run(
      `INSERT INTO node (id, project_key, type, seq, title, lifecycle, hold, rank, created_at, updated_at)
       VALUES ('MMR-${String(seq)}', 'MMR', '${type}', ${String(seq)}, 't', '${lifecycle}', '${hold}', ${rank === null ? 'NULL' : String(rank)}, 't', 'u')`,
    );
  }
  old.close();

  const handle = await openSqlite(path);
  try {
    const rows = (
      await sql<{
        rank: number | null;
        updated_at: string;
      }>`SELECT rank, updated_at FROM node ORDER BY seq`.execute(handle.db)
    ).rows;
    expect(rows.map((r) => r.rank)).toEqual([
      10,
      20,
      30,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(rows.every((r) => r.updated_at === 'u')).toBe(true);
  } finally {
    await handle.close();
  }
});

test('0037_discarded_scratchpad keeps the stored pads, each one live', async () => {
  const old = new Database(path, { create: true });
  for (const migration of MIGRATIONS.filter((m) => m.version <= 36)) {
    for (const statement of sqliteDialect.migrations[migration.name]) {
      old.run(statement);
    }
    old.run(
      `INSERT INTO schema_version (version, applied_at) VALUES (${String(migration.version)}, 't')`,
    );
  }
  old.run(
    `INSERT INTO project (key, name, created_at, updated_at) VALUES ('MMR', 'Mimir', 't', 't')`,
  );
  old.run(
    `INSERT INTO scratchpad (id, project_key, title, anchors, journal, agenda, delivery, created_at, updated_at)
     VALUES ('123e4567-e89b-42d3-a456-426614174000', 'MMR', 'Kept', '[]', '[]', '[]', 'MMR-d1', 't', 'u')`,
  );
  old.close();

  const handle = await openSqlite(path);
  try {
    const rows = (await sql<Record<string, unknown>>`SELECT * FROM scratchpad`.execute(handle.db))
      .rows;
    expect(rows).toMatchObject([
      {
        delivery: 'MMR-d1',
        discard_reason: null,
        discarded_at: null,
        title: 'Kept',
        updated_at: 'u',
      },
    ]);
  } finally {
    await handle.close();
  }
});

test('0038_manage_grant keeps every stored grant as it was, and its name and token stay unique', async () => {
  const old = new Database(path, { create: true });
  for (const migration of MIGRATIONS.filter((m) => m.version <= 37)) {
    for (const statement of sqliteDialect.migrations[migration.name]) {
      old.run(statement);
    }
    old.run(
      `INSERT INTO schema_version (version, applied_at) VALUES (${String(migration.version)}, 't')`,
    );
  }
  old.run(
    `INSERT INTO access_grant (name, projects, access, token_hash, created_at, expires_at, last_used_at, revoked_at)
     VALUES ('builder', '["ENG","OPS"]', 'write', 'h1', 'c1', 'e1', 'l1', NULL),
            ('judge', '["ENG"]', 'read', 'h2', 'c2', NULL, NULL, 'r2')`,
  );
  const before = old.query('SELECT * FROM access_grant ORDER BY name').all();
  old.close();

  const handle = await openSqlite(path);
  try {
    const { rows } = await sql`SELECT * FROM access_grant ORDER BY name`.execute(handle.db);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(before);
    for (const [name, hash] of [
      ['builder', 'h3'],
      ['other', 'h1'],
    ] as const) {
      const again = sql`INSERT INTO access_grant (name, projects, access, token_hash, created_at)
        VALUES (${name}, '["ENG"]', 'read', ${hash}, 't')`.execute(handle.db);
      expect(again).rejects.toThrow(/UNIQUE constraint failed/);
    }
  } finally {
    await handle.close();
  }
});

test('0039_guidance adds its tables and counters to a populated store and changes no row, or adds nothing when it fails', async () => {
  const old = new Database(path, { create: true });
  for (const migration of MIGRATIONS.filter((m) => m.version <= 38)) {
    for (const statement of sqliteDialect.migrations[migration.name]) {
      old.run(statement);
    }
    old.run(
      `INSERT INTO schema_version (version, applied_at) VALUES (${String(migration.version)}, 't')`,
    );
  }
  old.run(
    "INSERT INTO project (key, name, created_at, updated_at) VALUES ('GDN', 'Board', 't', 't')",
  );
  old.run(
    `INSERT INTO node (id, project_key, type, seq, title, created_at, updated_at)
     VALUES ('GDN-1', 'GDN', 'initiative', 1, 'Plan', 't', 't')`,
  );
  const rows = () =>
    ['project', 'node'].map((table) => old.query<object, []>(`SELECT * FROM ${table}`).get() ?? {});
  const tables = () => old.query("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
  const [project = {}, node = {}] = rows();
  // The migration's last table is already there, so every statement before it must roll back.
  old.run('CREATE TABLE guidance_history (id integer)');
  const before = tables();
  expect(await refusal(openSqlite(path))).toContain('guidance_history already exists');
  expect(rows()).toEqual([project, node]);
  expect(tables()).toEqual(before);
  expect(old.query('SELECT max(version) AS v FROM schema_version').get()).toEqual({ v: 38 });
  old.run('DROP TABLE guidance_history');

  const handle = await openSqlite(path);
  try {
    expect(handle.upgrade.applied).toEqual([
      '0039_guidance',
      '0040_guidance_check',
      '0041_guidance_follow_up',
      '0042_task_check',
      '0043_agreement',
      '0044_workflow_settings',
      '0045_workflow_activation',
      '0046_agreement_member_only',
      '0047_workflow_progress',
      '0048_delivery_approval',
      '0049_delivery_closeout',
    ]);
    expect(rows()).toEqual([
      { ...project, guidance_number: 0, last_guidance_change_seq: 0, last_guidance_rule_seq: 0 },
      node,
    ]);
  } finally {
    await handle.close();
    old.close();
  }
});

/** Guidance and inbox rows as a store at version 39 holds them: an import could bring approved changes. */
const AT_39 = [
  `INSERT INTO project (key, name, created_at, updated_at) VALUES ('GDN', 'Board', 't', 't'), ('OTH', 'Other', 't', 't')`,
  `INSERT INTO guidance_rule (id, project_key, seq, kind, created_at, updated_at) VALUES ('GDN-g1', 'GDN', 1, 'principle', 't', 't')`,
  `INSERT INTO guidance_change (id, project_key, seq, title, reason, lifecycle, revision, outcome_reason, created_at, updated_at)
   VALUES ('GDN-c1', 'GDN', 1, 'x', 'x', 'approved', 1, NULL, 't', '2026-03-01T00:00:00.000Z'),
          ('GDN-c2', 'GDN', 2, 'x', 'x', 'approved', 1, NULL, 't', '2026-02-01T00:00:00.000Z'),
          ('GDN-c3', 'GDN', 3, 'x', 'x', 'approved', 1, NULL, 't', '2026-02-01T00:00:00.000Z'),
          ('GDN-c4', 'GDN', 4, 'x', 'x', 'declined', 1, 'no', 't', '2026-01-01T00:00:00.000Z'),
          ('OTH-c1', 'OTH', 1, 'x', 'x', 'approved', 1, NULL, 't', '2026-09-01T00:00:00.000Z')`,
  `INSERT INTO guidance_history (change_id, rule_id, kind, to_value, session, caller, at)
   VALUES ('GDN-c1', 'GDN-g1', 'member', 'added', 's', 'console', 't'), (NULL, 'GDN-g1', 'field', 'b', NULL, NULL, 't')`,
  `INSERT INTO inbox_entry (project_key, subject, kind, started_at, read_at, dismissed_at, ended_at)
   VALUES ('GDN', 'GDN-1', 'blocked', 't', 'r', 'd', 'e'), ('GDN', 'GDN-1', 'blocked', 't2', NULL, NULL, NULL),
          ('GDN', 'GDN-b1', 'brief', 't3', NULL, NULL, NULL)`,
];

test('0040_guidance_check numbers approvals and keeps every row and id of the tables it rebuilds', async () => {
  const old = new Database(path, { create: true });
  for (const migration of MIGRATIONS.filter((m) => m.version <= 39)) {
    for (const statement of sqliteDialect.migrations[migration.name]) {
      old.run(statement);
    }
    old.run(
      `INSERT INTO schema_version (version, applied_at) VALUES (${String(migration.version)}, 't')`,
    );
  }
  for (const statement of AT_39) {
    old.run(statement);
  }
  old.run("INSERT INTO inbox_kind_setting (kind, badge, push) VALUES ('brief', 1, NULL)");
  // An id used and then freed must stay used.
  old.run("DELETE FROM inbox_entry WHERE subject = 'GDN-b1'");
  const rows = () =>
    ['guidance_history', 'inbox_entry', 'inbox_kind_setting'].map((table) =>
      old.query(`SELECT * FROM ${table}`).all(),
    );
  const before = rows();
  const objects = () =>
    old
      .query("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((row) => String((row as { name: unknown }).name));
  const names = objects();

  const handle = await openSqlite(path);
  try {
    expect(handle.upgrade.applied).toEqual([
      '0040_guidance_check',
      '0041_guidance_follow_up',
      '0042_task_check',
      '0043_agreement',
      '0044_workflow_settings',
      '0045_workflow_activation',
      '0046_agreement_member_only',
      '0047_workflow_progress',
      '0048_delivery_approval',
      '0049_delivery_closeout',
    ]);
    expect(rows()).toEqual(before);
    expect(objects()).toEqual(
      [
        ...names,
        'guidance_check',
        'guidance_finding',
        'guidance_follow_up',
        'idx_guidance_change_number',
        'task_check',
        'task_check_rule',
        'agreement',
        'agreement_member',
        'idx_agreement_delivery',
        'workflow_activation',
        'workflow_revision',
        'pickup_reservation',
        'workflow_progress',
      ].toSorted(),
    );
    expect(old.query('SELECT id, guidance_number AS n FROM guidance_change').all()).toEqual([
      { id: 'GDN-c1', n: 3 },
      { id: 'GDN-c2', n: 1 },
      { id: 'GDN-c3', n: 2 },
      { id: 'GDN-c4', n: null },
      { id: 'OTH-c1', n: 1 },
    ]);
    expect(old.query('SELECT key, guidance_number AS n FROM project').all()).toEqual([
      { key: 'GDN', n: 3 },
      { key: 'OTH', n: 1 },
    ]);
    old.run(
      `INSERT INTO inbox_entry (project_key, subject, kind, started_at) VALUES ('GDN', 'GDN-c4', 'guidance_change', 't')`,
    );
    expect(old.query('SELECT max(id) AS id FROM inbox_entry').get()).toEqual({ id: 4 });
    old.run(
      `INSERT INTO guidance_history (change_id, kind, to_value, at) VALUES ('GDN-c4', 'sent_back', '1', 't')`,
    );
    old.run("INSERT INTO inbox_kind_setting (kind, push) VALUES ('guidance_change', 1)");
    expect(() =>
      old.run("UPDATE guidance_change SET guidance_number = 9 WHERE id = 'GDN-c4'"),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      old.run("UPDATE guidance_change SET guidance_number = 1 WHERE id = 'GDN-c1'"),
    ).toThrow(/UNIQUE constraint failed/);
  } finally {
    await handle.close();
    old.close();
  }
});

/** What a store at version 40 adds to {@link AT_39}: a check, and the records a change can link. */
const AT_40 = [
  `INSERT INTO guidance_check (change_id, number, revision, guidance_number, snapshot, session, started_at)
   VALUES ('GDN-c4', 1, 1, 0, '{}', 's', 't')`,
  `INSERT INTO node (id, project_key, type, seq, title, created_at, updated_at) VALUES ('GDN-1', 'GDN', 'task', 1, 'x', 't', 't')`,
  `INSERT INTO seed (id, project_key, seq, kind, title, lifecycle, created_at, updated_at) VALUES ('OTH-s1', 'OTH', 1, 'idea', 'x', 'new', 't', 't')`,
];

test('0041_guidance_follow_up keeps each check without a place it ran, and links one record a row, once', async () => {
  const old = new Database(path, { create: true });
  for (const migration of MIGRATIONS.filter((m) => m.version <= 40)) {
    for (const statement of sqliteDialect.migrations[migration.name]) {
      old.run(statement);
    }
    old.run(
      `INSERT INTO schema_version (version, applied_at) VALUES (${String(migration.version)}, 't')`,
    );
  }
  for (const statement of [...AT_39, ...AT_40]) {
    old.run(statement);
  }
  const checks = () => old.query<object, []>('SELECT * FROM guidance_check').all();
  const [before = {}] = checks();

  const handle = await openSqlite(path);
  try {
    expect(handle.upgrade.applied).toEqual([
      '0041_guidance_follow_up',
      '0042_task_check',
      '0043_agreement',
      '0044_workflow_settings',
      '0045_workflow_activation',
      '0046_agreement_member_only',
      '0047_workflow_progress',
      '0048_delivery_approval',
      '0049_delivery_closeout',
    ]);
    expect(checks()).toEqual([{ ...before, harness: null, host: null }]);
    old.run('PRAGMA foreign_keys = ON');
    const link = (values: string) => () =>
      old.run(`INSERT INTO guidance_follow_up (change_id, task, seed) VALUES ${values}`);
    link("('GDN-c4', 'GDN-1', NULL), ('GDN-c4', NULL, 'OTH-s1'), ('GDN-c1', 'GDN-1', NULL)")();
    expect(link("('GDN-c4', 'GDN-1', NULL)")).toThrow(/UNIQUE constraint failed/);
    expect(link("('GDN-c4', NULL, 'OTH-s1')")).toThrow(/UNIQUE constraint failed/);
    expect(link("('GDN-c1', 'GDN-1', 'OTH-s1')")).toThrow(/CHECK constraint failed/);
    expect(link("('GDN-c1', NULL, NULL)")).toThrow(/CHECK constraint failed/);
    expect(link("('GDN-c1', NULL, 'OTH-s9')")).toThrow(/FOREIGN KEY constraint failed/);
  } finally {
    await handle.close();
    old.close();
  }
});

/** Work as a store at version 46 holds it: two tasks in a delivery, and none of their progress. */
const AT_46 = [
  `INSERT INTO project (key, name, created_at, updated_at) VALUES ('PRG', 'Board', 't', 't')`,
  `INSERT INTO node (id, project_key, type, seq, title, created_at, updated_at) VALUES ('PRG-1', 'PRG', 'phase', 1, 'x', 't', 't')`,
  `INSERT INTO node (id, project_key, parent_id, type, seq, title, lifecycle, hold, grooming, created_at, updated_at)
   VALUES ('PRG-2', 'PRG', 'PRG-1', 'task', 2, 'x', 'todo', 'none', 'groomed', 't', 't')`,
  `INSERT INTO delivery (id, project_key, seq, phase, title, lifecycle, hold, created_at, updated_at)
   VALUES ('PRG-d1', 'PRG', 1, 'PRG-1', 'x', 'agreed', 'none', 't', 't')`,
];

/** The columns of one progress row, over the parts a case varies. */
const progressRow = (
  task: string,
  delivery: string,
  more = "1, 'r', 'review', 'judge', 'started', 0",
) =>
  `INSERT INTO workflow_progress (task, delivery, number, request_id, step, role, state, settings_revision, project, caller, at, request_digest, work_revision, next)
   VALUES (${task}, ${delivery}, ${more}, 'PRG', 'console', 't', 'd', 'w', 'n')`;

const REFUSED_PROGRESS = [
  [progressRow("'PRG-2'", 'NULL', "1, 'other', 'review', NULL, 'started', 0"), 'unique'],
  [progressRow("'PRG-2'", 'NULL', "2, 'r', 'review', NULL, 'started', 0"), 'unique'],
  [progressRow("'PRG-2'", "'PRG-d1'", "2, 's', 'review', NULL, 'started', 0"), 'check'],
  [progressRow('NULL', 'NULL'), 'check'],
  [progressRow("'PRG-2'", 'NULL', "2, 's', 'merge', NULL, 'started', 0"), 'check'],
  [progressRow("'PRG-2'", 'NULL', "2, 's', 'review', 'author', 'started', 0"), 'check'],
  [progressRow("'PRG-2'", 'NULL', "2, 's', 'review', NULL, 'done', 0"), 'check'],
  [progressRow("'PRG-2'", 'NULL', "2, 's', 'review', NULL, 'started', -1"), 'check'],
  [progressRow("'PRG-9'", 'NULL'), 'foreign key'],
  [progressRow('NULL', "'PRG-d9'"), 'foreign key'],
] as const;

test('0047_workflow_progress keeps the work, starts it with no progress, and takes one subject a row', async () => {
  const old = new Database(path, { create: true });
  for (const migration of MIGRATIONS.filter((m) => m.version <= 46)) {
    for (const statement of sqliteDialect.migrations[migration.name]) {
      old.run(statement);
    }
    old.run(
      `INSERT INTO schema_version (version, applied_at) VALUES (${String(migration.version)}, 't')`,
    );
  }
  for (const statement of AT_46) {
    old.run(statement);
  }
  const work = () =>
    ['project', 'node', 'delivery'].map((table) => old.query(`SELECT * FROM ${table}`).all());
  const before = work();

  const handle = await openSqlite(path);
  try {
    expect(handle.upgrade.applied).toEqual([
      '0047_workflow_progress',
      '0048_delivery_approval',
      '0049_delivery_closeout',
    ]);
    expect(work()).toEqual(before);
    expect(old.query('SELECT * FROM workflow_progress').all()).toEqual([]);
    old.run('PRAGMA foreign_keys = ON');
    old.run(progressRow("'PRG-2'", 'NULL'));
    old.run(progressRow('NULL', "'PRG-d1'"));
    for (const [statement, constraint] of REFUSED_PROGRESS) {
      expect(() => old.run(statement), statement).toThrow(
        `${constraint.toUpperCase()} constraint failed`,
      );
    }
  } finally {
    await handle.close();
    old.close();
  }
});

/** The dialect with each write held after its last statement and before its commit. */
function heldWrites() {
  const { promise: written, resolve: wrote } = Promise.withResolvers<void>();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  const dialect: StoreDialect = {
    ...sqliteDialect,
    write: (db, fn) =>
      sqliteDialect.write(db, async (tx) => {
        const value = await fn(tx);
        wrote();
        await released;
        return value;
      }),
  };
  return { dialect, release, written };
}

test('a reader beside an approval sees the whole old guidance until it commits, and then the whole new', async () => {
  const [writer, reader] = [await openSqlite(path), await openSqlite(path)];
  try {
    const store = createSqliteStore(writer.db);
    const e = new LocalEngine(store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await e.guidanceOpen({
      drafts: [addingRule('one'), addingRule('two')],
      project: 'GDN',
      reason: 'r',
      session: 's',
      title: 't',
    });
    await checkGuidanceChange({ store }, 'GDN-c1');
    const whole = async () => {
      const { exported_at: _at, ...document } = await createSqliteStore(reader.db).export();
      return document;
    };
    const before = await whole();
    // The approval has made its last write, and commits only once the reader has read.
    const { dialect: held, release, written } = heldWrites();
    const approval = { id: 'GDN-c1', revision: 1, settled_checks: 1 };
    const approved = new LocalEngine(createSqlStore(writer.db, held)).guidanceApprove(approval);
    await written;
    expect(await whole()).toEqual(before);
    release();
    await approved;
    const after = await whole();
    expect(after.projects).toMatchObject([{ guidance_number: 1 }]);
    expect(after.guidance_changes).toMatchObject([{ guidance_number: 1, lifecycle: 'approved' }]);
    expect(after.guidance_rules.map(({ versions }) => versions.length)).toEqual([1, 1]);
  } finally {
    await reader.close();
    await writer.close();
  }
});

test('a check that waited out an approval or an edit is refused, because its reader saw neither', async () => {
  const [other, checker] = [await openSqlite(path), await openSqlite(path)];
  try {
    const store = createSqliteStore(other.db);
    const e = new LocalEngine(store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await e.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
    await e.create({ parent: 'GDN-1', title: 'Phase', type: 'phase' });
    await e.create({ parent: 'GDN-2', title: 'Task', type: 'task' });
    const open = (name: string) =>
      e.guidanceOpen({
        drafts: [addingRule(name)],
        project: 'GDN',
        reason: 'r',
        session: 's',
        title: 't',
      });
    await open('one');
    await approveGuidanceChange({ store }, 'GDN-c1');
    await open('two');
    await checkGuidanceChange({ store }, 'GDN-c2');

    const reader = new LocalEngine(createSqliteStore(checker.db));
    /** Check the task as it read before `write`, which commits only once the check waits. */
    const raced = async (write: (engine: LocalEngine) => Promise<unknown>) => {
      const read = await readForCheck(reader, 'GDN-3');
      const { dialect, release, written } = heldWrites();
      const writing = write(new LocalEngine(createSqlStore(other.db, dialect)));
      await written;
      const checking = errorOf(reader.checkTask({ ...read, session: 'late' }));
      // Long enough for the check to have been refused, had it not waited.
      const waited = (await Promise.race([checking, Bun.sleep(30)])) === undefined;
      release();
      await writing;
      const { code, message } = await checking;
      return { code, message, waited };
    };
    expect(
      await raced((engine) =>
        engine.guidanceApprove({ id: 'GDN-c2', revision: 1, settled_checks: 1 }),
      ),
    ).toEqual({ code: 'conflict', message: expect.stringContaining('GDN-g2 new'), waited: true });
    expect(await raced((engine) => engine.update({ id: 'GDN-3', title: 'Renamed' }))).toEqual({
      code: 'conflict',
      message: expect.stringContaining('text is not what a read of GDN-3 gives now'),
      waited: true,
    });
    expect((await reader.taskGuidance({ id: 'GDN-3' })).checks).toBe(0);
  } finally {
    await checker.close();
    await other.close();
  }
});

const approval = (id: string) => ({ id, revision: 1, settled_checks: 1 });

test.each([
  ['start', 'todo', 'in_progress'],
  ['stage', 'under_review', 'staged'],
] as const)(
  'a %s beside an approval sees its rule, or finished before the rule was in force',
  async (verb, from, to) => {
    const [one, two] = [await openSqlite(path), await openSqlite(path)];
    try {
      const store = createSqliteStore(one.db);
      const e = new LocalEngine(store);
      await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
      await e.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
      await e.create({ parent: 'GDN-1', title: 'First', type: 'task' });
      await e.create({ parent: 'GDN-1', title: 'Second', type: 'task' });
      for (const id of verb === 'stage' ? ['GDN-2', 'GDN-3'] : []) {
        await e.start({ id });
        await e.submit({ id });
      }
      for (const name of ['one', 'two']) {
        const change = { drafts: [addingRule(name)], project: 'GDN', reason: 'r', title: name };
        const { id } = await e.guidanceOpen({ ...change, session: 's' });
        await checkGuidanceChange({ store }, id);
      }
      const beside = new LocalEngine(createSqliteStore(two.db));

      const moving = heldWrites();
      const moved = new LocalEngine(createSqlStore(one.db, moving.dialect))[verb]({ id: 'GDN-2' });
      await moving.written;
      const approved = beside.guidanceApprove(approval('GDN-c1'));
      moving.release();
      expect((await moved).lifecycle).toBe(to);
      await approved;
      expect((await e.getNode({ id: 'GDN-2' })).guidance?.state).toBe('never_checked');

      await checkTaskAsRead(e, 'GDN-3');
      const approving = heldWrites();
      const second = new LocalEngine(createSqlStore(one.db, approving.dialect)).guidanceApprove(
        approval('GDN-c2'),
      );
      await approving.written;
      const refused = errorOf(beside[verb]({ id: 'GDN-3' }));
      // Long enough for the verb to have gone through, had it not waited.
      expect(await Promise.race([refused, Bun.sleep(30)])).toBeUndefined();
      approving.release();
      await second;
      expect(await refused).toMatchObject({
        code: 'conflict',
        message: expect.stringContaining('GDN-g2 new'),
      });
      expect((await e.getNode({ id: 'GDN-3' })).lifecycle).toBe(from);
    } finally {
      await two.close();
      await one.close();
    }
  },
);
