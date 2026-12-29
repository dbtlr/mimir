import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { Kysely, sql } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import type { Store } from '../store';
import { postgresDialect } from '../store-postgres/dialect';
import { createPgliteDialect } from '../store-postgres/pglite';
import { bootPglite, createEmptyPglite, createPgliteTestStore } from '../store-postgres/testing';
import { sqliteDialect } from '../store-sqlite/dialect';
import { createBunSqliteDialect } from '../store-sqlite/driver';
import { createSqliteTestStore } from '../store-sqlite/testing';
import { approveGuidanceChange, checkTaskAsRead } from '../testing/guidance';
import { addingRule } from '../testing/guidance-board';
import { readMemberTransitions } from './delivery-member-transitions';
import type { StoreDialect } from './dialect';
import { MIGRATIONS } from './migrations';
import { upgradeSchema } from './migrator';
import type { DB } from './schema';
import { createSqlStore } from './store';

beforeAll(bootPglite);

/**
 * Dual-dialect SQL conformance for deliveries:
 * - backfill of owners for existing stops and their history,
 * - `dialect.instant()` SQL projection boundaries (offsets, invalid days/years, sub-ms precision),
 * - out-of-order imported abandon windows (MMR-1056),
 * - multi-statement member status-change counts (MMR-1057), and
 * - single-snapshot `deliveryPage` isolation (MMR-844).
 *
 * Consolidated in one file so PGlite boots once for all delivery SQL checks.
 */

type Backend = {
  name: string;
  dialect: StoreDialect;
  make: () => Promise<{ store: Store; db: Kysely<DB>; close: () => Promise<void> }>;
};

const backends: Backend[] = [
  { dialect: postgresDialect, make: createPgliteTestStore, name: 'postgres' },
  { dialect: sqliteDialect, make: createSqliteTestStore, name: 'sqlite' },
];

const BASE = Date.UTC(2026, 10, 16, 9, 0, 0);
const at = (second: number): string => new Date(BASE + second * 1000).toISOString();
const step = (second: number): void => {
  setSystemTime(new Date(BASE + second * 1000));
};

/** Two windows' bind parameters per statement: (4 per window) x 2 x the safety margin of 2. */
const TWO_WINDOWS = 16;
/** One window's bind parameters per statement. */
const ONE_WINDOW = 8;
const TASKS = 3;
const PLAIN_WINDOWS = 6;

describe.each(backends)('dialect.instant SQL projection ($name)', (backend) => {
  let shared: { store: Store; db: Kysely<DB>; close: () => Promise<void> };

  beforeAll(async () => {
    shared = await backend.make();
  });

  afterAll(async () => {
    await shared.close();
  });

  test('projects valid offsets up to ±14:00 at full precision and rejects invalid instants', async () => {
    const cases: [string, string | null][] = [
      ['2026-11-16T23:00:20.000+14:00', '2026-11-16T09:00:20.000000000'],
      ['2026-11-15T19:00:20.000-14:00', '2026-11-16T09:00:20.000000000'],
      ['2026-11-16T23:01:30.000+14:01', null],
      ['2026-11-15T18:01:40.000-14:59', null],
      ['2026-11-16T14:00:10.000+05:00', '2026-11-16T09:00:10.000000000'],
      ['2026-11-16T04:00:20.000-05:00', '2026-11-16T09:00:20.000000000'],
      ['2026-11-16T09:00:00.0006Z', '2026-11-16T09:00:00.000600000'],
      ['2026-11-16T09:00:00.001Z', '2026-11-16T09:00:00.001000000'],
      ['2026-11-31T00:00:00.000Z', null],
      ['+010000-01-01T00:00:00.001Z', null],
      ['unknown', null],
      ['not a time', null],
    ];
    for (const [input, expected] of cases) {
      const result = await sql<{ projected: string | null }>`
        select ${backend.dialect.instant(sql<string>`${input}`)} as projected
      `.execute(shared.db);
      expect(result.rows[0]?.projected ?? null, `input=${input}`).toBe(expected);
    }
  });
});

describe.each(backends)('imported member history out of order ($name)', (backend) => {
  test('a window an abandon ended is not swallowed by a plain window that outlasts it', async () => {
    const f = await backend.make();
    try {
      setSystemTime(new Date(BASE));
      const engine = new LocalEngine(f.store);
      await createProject(f.store, { key: 'DEL', name: 'Delivery' });
      const initiative = await createInitiative(f.store, { projectId: 'DEL', title: 'Plan' });
      const phase = await createPhase(f.store, { parentId: initiative.id, title: 'Phase' });
      const task = await createTask(f.store, { parentId: phase.id, title: 'Member' });
      const delivery = await engine.deliveryCreate({ phase: phase.id, title: 'Run' });
      const member = (second: number, to: string) => ({
        at: at(second),
        delivery_id: delivery.id,
        from_value: null,
        kind: 'member' as const,
        reason: null,
        task: task.id,
        to_value: to,
      });
      // Log order join(0), leave(30), join(10), abandon(20): windows [0,30] and [10,20→abandon].
      await f.db
        .insertInto('delivery_history')
        .values([
          member(0, 'joined'),
          member(30, 'left'),
          member(10, 'joined'),
          member(20, 'abandoned'),
        ])
        .execute();
      await f.db
        .insertInto('transition_log')
        .values({
          at: at(40),
          from_value: 'todo',
          kind: 'lifecycle',
          node_id: task.id,
          reason: 'actual abandon',
          to_value: 'abandoned',
        })
        .execute();
      const read = await f.store.deliveries.memberTransitions('DEL', delivery.seq);
      expect(read.map((change) => [change.to, change.reason])).toEqual([
        ['abandoned', 'actual abandon'],
      ]);
      const page = await f.store.deliveries.pageRead('DEL', delivery.seq);
      const history = page?.delivery.history ?? [];
      const size = page?.size;
      expect(size?.transitions).toBe(read.length);
      // The abandon stands in for the history's abandoned row, so the Journal shows one fewer.
      expect(size?.history).toBe(history.length - 1);
    } finally {
      setSystemTime();
      await f.close();
    }
  });
});

describe.each(backends)('member status changes across statements ($name)', (backend) => {
  test('abandon-ended windows that overlap later windows count each row once', async () => {
    const f = await backend.make();
    try {
      setSystemTime(new Date(BASE));
      const engine = new LocalEngine(f.store);
      await createProject(f.store, { key: 'DEL', name: 'Delivery' });
      const initiative = await createInitiative(f.store, { projectId: 'DEL', title: 'Plan' });
      const phase = await createPhase(f.store, { parentId: initiative.id, title: 'Phase' });
      const delivery = await engine.deliveryCreate({ phase: phase.id, title: 'Run' });
      const history = [];
      const log = [];
      for (let n = 0; n < TASKS; n += 1) {
        const task = await createTask(f.store, {
          parentId: phase.id,
          title: `Member ${String(n)}`,
        });
        const member = (second: number, to: string) => ({
          at: at(second),
          delivery_id: delivery.id,
          from_value: null,
          kind: 'member' as const,
          reason: null,
          task: task.id,
          to_value: to,
        });
        // An abandon-ended window [0, 1] that runs on to the abandon at 300, then plain windows inside that run.
        history.push(member(0, 'joined'), member(1, 'abandoned'));
        for (let w = 0; w < PLAIN_WINDOWS; w += 1) {
          history.push(member(50 + w * 40, 'joined'), member(60 + w * 40, 'left'));
        }
        const row = (second: string, to: string, kind: 'hold' | 'lifecycle') => ({
          at: second,
          from_value: 'todo',
          kind,
          node_id: task.id,
          reason: null,
          to_value: to,
        });
        for (let second = 5; second < 400; second += 25) {
          log.push(row(at(second), 'parked', 'hold'));
        }
        // An imported row 09:00:55Z in another zone, inside the first plain window and the abandon run.
        log.push(row('2026-11-16T04:00:55-05:00', 'parked', 'hold'));
        log.push(row(at(300), 'abandoned', 'lifecycle'));
      }
      await f.db.insertInto('delivery_history').values(history).execute();
      await f.db.insertInto('transition_log').values(log).execute();

      const narrow: StoreDialect = { ...backend.dialect, maxParameters: TWO_WINDOWS };
      const read = await readMemberTransitions(f.db, narrow, delivery.id);
      const sizeOf = async (dialect: StoreDialect) =>
        (await createSqlStore(f.db, dialect).deliveries.pageRead('DEL', delivery.seq))?.size;
      const size = await sizeOf(narrow);
      expect(size?.transitions).toBe(read.length);
      // Per task the run [0, 300] holds 12 holds (5, 30, ..., 280), the imported one, and the
      // abandon; the plain windows lie inside it, and the holds past 300 fall in no window.
      expect(size?.transitions).toBe((await sizeOf(backend.dialect))?.transitions);
      expect(read.length).toBe(TASKS * 14);
    } finally {
      setSystemTime();
      await f.close();
    }
  });

  // Imported history in log order joined(30), left(40), joined(10): the open window from 10
  // starts before [30, 40] and holds it, so a hold at 35 is one row, not one per statement.
  test('an open window holds a later window of its task, so a split read returns a row once', async () => {
    const f = await backend.make();
    try {
      setSystemTime(new Date(BASE));
      const engine = new LocalEngine(f.store);
      await createProject(f.store, { key: 'DEL', name: 'Delivery' });
      const initiative = await createInitiative(f.store, { projectId: 'DEL', title: 'Plan' });
      const phase = await createPhase(f.store, { parentId: initiative.id, title: 'Phase' });
      const delivery = await engine.deliveryCreate({ phase: phase.id, title: 'Run' });
      const task = await createTask(f.store, { parentId: phase.id, title: 'Member' });
      const member = (second: number, to: string) => ({
        at: at(second),
        delivery_id: delivery.id,
        from_value: null,
        kind: 'member' as const,
        reason: null,
        task: task.id,
        to_value: to,
      });
      await f.db
        .insertInto('delivery_history')
        .values([member(30, 'joined'), member(40, 'left'), member(10, 'joined')])
        .execute();
      await f.db
        .insertInto('transition_log')
        .values(
          [5, 15, 35, 45].map((second) => ({
            at: at(second),
            from_value: 'none',
            kind: 'hold' as const,
            node_id: task.id,
            reason: `r${String(second)}`,
            to_value: 'parked',
          })),
        )
        .execute();

      const narrow: StoreDialect = { ...backend.dialect, maxParameters: ONE_WINDOW };
      const read = await readMemberTransitions(f.db, narrow, delivery.id);
      expect(read.map((row) => row.reason)).toEqual(['r15', 'r35', 'r45']);
      const size = await createSqlStore(f.db, narrow).deliveries.pageRead('DEL', delivery.seq);
      expect(size?.size.transitions).toBe(3);
    } finally {
      setSystemTime();
      await f.close();
    }
  });
});

// One snapshot: a member leaving while the page reads must not split its parts (MMR-844).
describe.each(backends)('delivery console page snapshot ($name)', (backend) => {
  test('a member who leaves mid-read is listed with no leave in the history, or unlisted beside its leave', async () => {
    step(0);
    const f = await backend.make();
    try {
      const engine = new LocalEngine(f.store);
      await createProject(f.store, { key: 'DEL', name: 'Delivery' });
      const initiative = await createInitiative(f.store, { projectId: 'DEL', title: 'Plan' });
      const phase = await createPhase(f.store, { parentId: initiative.id, title: 'Phase' });
      const task = await createTask(f.store, { parentId: phase.id, title: 'Member' });
      const delivery = await engine.deliveryCreate({
        phase: phase.id,
        tasks: [task.id],
        title: 'Run',
      });
      const { promise: resumed, resolve } = Promise.withResolvers<void>();
      const { promise: paused, resolve: pause } = Promise.withResolvers<void>();
      // Every read of the delivery pauses once it has read, until the leave has committed.
      const afterRead =
        <A extends unknown[], R>(read: (...args: A) => Promise<R>) =>
        async (...args: A) => {
          const result = await read(...args);
          pause();
          await resumed;
          return result;
        };
      const { deliveries } = f.store;
      const slow = {
        ...f.store,
        deliveries: {
          ...deliveries,
          load: afterRead(deliveries.load),
          pageRead: afterRead(deliveries.pageRead),
        },
      };
      step(10);
      const reading = new LocalEngine(slow).console.deliveryPage({ id: delivery.id });
      await paused;
      step(20);
      await engine.update({ delivery: null, id: task.id });
      resolve();
      const page = await reading;
      const left = page.delivery.history.some(
        (row) => row.kind === 'member' && row.to_value === 'left',
      );
      expect(page.members.some((row) => row.id === task.id)).toBe(!left);
    } finally {
      setSystemTime();
      await f.close();
    }
  });
});

test.each(backends)(
  'the read and the land of a delivery name what no check covers, in member order ($name)',
  async ({ make }) => {
    const f = await make();
    try {
      const e = new LocalEngine(f.store);
      await e.create({ key: 'DEL', name: 'Deliveries', type: 'project' });
      await e.create({ parent: 'DEL', title: 'Plan', type: 'initiative' });
      await e.create({ parent: 'DEL-1', title: 'Phase', type: 'phase' });
      // Ten members, so that an order by id as text would show.
      const tasks = Array.from({ length: 10 }, (_, index) => `DEL-${String(index + 3)}`);
      await e.create({ parent: 'DEL-2', title: 'Member', type: 'task' });
      const member = await f.db
        .selectFrom('node')
        .selectAll()
        .where('id', '=', 'DEL-3')
        .executeTakeFirstOrThrow();
      // The rest are copies, last to first, so that rows read in the order they were stored would show too.
      const copies = tasks
        .slice(1)
        .toReversed()
        .map((id) =>
          Object.assign(structuredClone(member), { id, seq: Number(id.slice('DEL-'.length)) }),
        );
      await f.db.insertInto('node').values(copies).execute();
      const { id } = await e.deliveryCreate({ agreement: 'a', phase: 'DEL-2', title: 'Run' });
      await e.deliveryStart({ id });
      const approve = async (name: string) => {
        const rule = { drafts: [addingRule(name)], project: 'DEL', reason: 'r', title: name };
        const change = await e.guidanceOpen({ ...rule, session: 's' });
        await approveGuidanceChange(f, change.id);
      };
      await f.db
        .updateTable('node')
        .set({ lifecycle: 'staged' })
        .where('type', '=', 'task')
        .execute();
      await approve('one');
      await checkTaskAsRead(e, 'DEL-3');
      await approve('two');
      await checkTaskAsRead(e, 'DEL-4');
      await e.deliverySubmit({ id });
      const read = (await e.getDelivery({ id })).rule_changes;
      expect(read.map(({ task }) => task)).toEqual(tasks.filter((task) => task !== 'DEL-4'));
      expect(read[0]).toEqual({
        rules: [{ change: 'new', rule: 'DEL-g2' }],
        state: 'outdated',
        task: 'DEL-3',
      });
      expect((await e.deliveryLand({ id })).rule_changes).toEqual(read);
    } finally {
      await f.close();
    }
  },
);

test.each(backends)(
  '0031 assigns existing stops and their history to you ($name)',
  async ({ dialect }) => {
    const db = new Kysely<DB>({
      dialect:
        dialect === sqliteDialect
          ? createBunSqliteDialect(new Database(':memory:'))
          : createPgliteDialect(await createEmptyPglite()),
    });
    try {
      for (const migration of MIGRATIONS.filter((m) => m.version <= 30)) {
        for (const statement of dialect.migrations[migration.name]) {
          await sql.raw(statement).execute(db);
        }
        await db
          .insertInto('schema_version')
          .values({ applied_at: at(0), version: migration.version })
          .execute();
      }
      await sql`INSERT INTO project (key, name, created_at, updated_at) VALUES ('MMR','Mimir','t','t')`.execute(
        db,
      );
      await sql`INSERT INTO node (id,project_key,type,seq,title,created_at,updated_at)
      VALUES ('MMR-1','MMR','phase',1,'Phase','t','t')`.execute(db);
      await sql`INSERT INTO delivery (id,project_key,seq,phase,title,hold,hold_reason,created_at,updated_at)
      VALUES ('MMR-d1','MMR',1,'MMR-1','First','stopped','Approval','t','u'),
             ('MMR-d2','MMR',2,'MMR-1','Second','paused','Later','t','u')`.execute(db);
      await sql`INSERT INTO delivery_history (delivery_id,kind,from_value,to_value,at)
      VALUES ('MMR-d1','hold','none','stopped','a'), ('MMR-d1','hold','stopped','none','b'),
             ('MMR-d1','hold','none','stopped','c'), ('MMR-d2','hold','none','paused','d')`.execute(
        db,
      );
      await upgradeSchema(db, dialect);
      const rows = await db
        .selectFrom('delivery')
        .select(['block_owner', 'updated_at'])
        .orderBy('seq')
        .execute();
      expect(rows).toEqual([
        { block_owner: 'you', updated_at: 'u' },
        { block_owner: null, updated_at: 'u' },
      ]);
      const history = await db
        .selectFrom('delivery_history')
        .select(['at', 'block_owner'])
        .orderBy('id')
        .execute();
      expect(history.map((r) => [r.at, r.block_owner])).toEqual([
        ['a', 'you'],
        ['b', 'you'],
        ['c', 'you'],
        ['d', null],
      ]);
      expect(
        await sql`UPDATE delivery SET block_owner='invalid'`.execute(db).catch(() => 'refused'),
      ).toBe('refused');
    } finally {
      await db.destroy();
    }
  },
);
