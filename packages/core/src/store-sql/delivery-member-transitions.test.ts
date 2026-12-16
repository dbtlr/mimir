import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';

import { Kysely } from 'kysely';
import type { Kysely as KyselyInstance } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import type { Store } from '../store';
import { sqliteDialect } from '../store-sqlite/dialect';
import { createBunSqliteDialect } from '../store-sqlite/driver';
import { createSqliteTestStore, migratedSqliteImage } from '../store-sqlite/testing';
import type { StoreDialect } from './dialect';
import type { DB } from './schema';
import { createSqlStore } from './store';

afterEach(() => {
  setSystemTime();
});

/**
 * The member status-change read under touching windows, multi-statement
 * chunking, and the flat `(values ...)` predicate that avoids SQLite's
 * `SQLITE_MAX_EXPR_DEPTH` (1,000) limit (MMR-822).
 */

const backends: {
  name: string;
  dialect: StoreDialect;
  make: () => Promise<{ store: Store; db: KyselyInstance<DB>; close: () => Promise<void> }>;
}[] = [{ dialect: sqliteDialect, make: createSqliteTestStore, name: 'sqlite' }];

const BASE = Date.UTC(2026, 10, 16, 9, 0, 0);
const at = (second: number): string => new Date(BASE + second * 1000).toISOString();

/** A project, a phase, and a delivery over one member task. */
async function seeded(store: Store) {
  setSystemTime(new Date(BASE));
  const engine = new LocalEngine(store);
  await createProject(store, { key: 'DEL', name: 'Delivery' });
  const initiative = await createInitiative(store, { projectId: 'DEL', title: 'Plan' });
  const phase = await createPhase(store, { parentId: initiative.id, title: 'Phase' });
  const task = await createTask(store, { parentId: phase.id, title: 'Member' });
  const delivery = await engine.deliveryCreate({ phase: phase.id, tasks: [task.id], title: 'Run' });
  return { delivery, engine, task };
}

describe.each(backends)('member status changes at scale ($name)', (backend) => {
  test('a task that leaves and rejoins repeatedly in one instant reads its change once', async () => {
    const f = await backend.make();
    try {
      const { delivery, engine, task } = await seeded(f.store);
      const row = {
        delivery_id: delivery.id,
        from_value: null,
        kind: 'member' as const,
        reason: null,
      };
      await f.db
        .insertInto('delivery_history')
        .values(
          Array.from({ length: 5 }, () => [
            { ...row, at: at(10), task: task.id, to_value: 'left' },
            { ...row, at: at(10), task: task.id, to_value: 'joined' },
          ]).flat(),
        )
        .execute();
      setSystemTime(new Date(at(10)));
      await engine.park({ id: task.id });
      const journal = await engine.console.deliveryJournal({ id: delivery.id });
      expect(journal.transitions.map((change) => [change.task, change.to])).toEqual([
        [task.id, 'parked'],
      ]);
      const page = await engine.console.deliveryPage({ id: delivery.id });
      expect(page.journalSize.transitions).toBe(1);
    } finally {
      await f.close();
    }
  });

  test('a multi-member delivery reads and counts in a flat VALUES relation, in one statement or many', async () => {
    const queries: string[] = [];
    const database = Database.deserialize(await migratedSqliteImage(), { strict: true });
    database.run('pragma foreign_keys = on');
    const db = new Kysely<DB>({
      dialect: createBunSqliteDialect(database),
      log: (event) => {
        if (event.level === 'query') {
          queries.push(event.query.sql);
        }
      },
    });
    const baseStore = createSqlStore(db, backend.dialect);
    try {
      const { delivery, task } = await seeded(baseStore);
      const node = await db
        .selectFrom('node')
        .selectAll()
        .where('id', '=', task.id)
        .executeTakeFirstOrThrow();
      const extra = 9;
      const ids = Array.from({ length: extra }, (_, n) => `DEL-${String(node.seq + 1 + n)}`);
      await db
        .insertInto('node')
        .values(
          ids.map((id, n) => ({
            ...node,
            id,
            rank: (node.rank ?? 0) + n + 1,
            seq: node.seq + 1 + n,
          })),
        )
        .execute();
      await db
        .insertInto('delivery_history')
        .values(
          ids.map((id) => ({
            at: at(1),
            delivery_id: delivery.id,
            from_value: null,
            kind: 'member',
            reason: null,
            task: id,
            to_value: 'joined',
          })),
        )
        .execute();
      const hold = (id: string, second: number, from: string, to: string) => ({
        at: at(second),
        from_value: from,
        kind: 'hold' as const,
        node_id: id,
        reason: null,
        to_value: to,
      });
      await db
        .insertInto('transition_log')
        .values(
          [task.id, ...ids].flatMap((id, index) => [
            hold(id, 10 + (extra - index), 'none', 'parked'),
            hold(id, 30 + (extra - index), 'parked', 'none'),
          ]),
        )
        .execute();

      // One statement under the dialect ceiling, and four statements under a 3-window ceiling (4 params * 3 * 2 = 24).
      const chunked = createSqlStore(db, { ...backend.dialect, maxParameters: 24 });
      const orCounts: Record<'single' | 'chunked', number[]> = { chunked: [], single: [] };
      for (const [label, store] of [
        ['single', baseStore],
        ['chunked', chunked],
      ] as const) {
        queries.length = 0;
        const read = await store.deliveries.memberTransitions('DEL', delivery.seq);
        expect(read).toHaveLength(20);
        expect(new Set(read.map((change) => change.task)).size).toBe(10);
        expect(read.map((change) => change.at)).toEqual(read.map((change) => change.at).toSorted());
        // Guard SQLITE_MAX_EXPR_DEPTH (1,000) and SQLITE_MAX_COMPOUND_SELECT (500):
        // both `resolveWindows` (`from (values ...) as w`) and `inWindows`
        // (`exists (select 1 from (values ...))`) must stay flat `(values ...)`
        // relations whose `or` count stays constant rather than growing with
        // the number of windows.
        const windowQueries = queries.filter((text) => text.includes('transition_log as abandon'));
        expect(windowQueries.length).toBe(label === 'single' ? 1 : 4);
        for (const text of windowQueries) {
          expect(text).toContain('from (values ');
        }
        const transitionQueries = queries.filter((text) => text.includes('"transition_log"'));
        expect(transitionQueries.length).toBe(label === 'single' ? 1 : 4);
        for (const text of transitionQueries) {
          expect(text).toContain('exists (select 1 from (values ');
          orCounts[label].push((text.match(/\bor\b/gi) ?? []).length);
        }
        expect((await store.deliveries.pageRead('DEL', delivery.seq))?.size).toEqual({
          history: 10,
          transitions: 20,
        });
      }
      // A 10-window query must carry the same O(1) `or` count as a 3-window query.
      expect(orCounts.single[0]).toBe(orCounts.chunked[0]);
    } finally {
      await db.destroy();
      database.close();
    }
  });

  test('one abandon two overlapping spans both reach is read and counted once, in one statement or many', async () => {
    const f = await backend.make();
    try {
      const { delivery, task } = await seeded(f.store);
      const member = (second: number, to: 'joined' | 'abandoned') => ({
        at: at(second),
        delivery_id: delivery.id,
        from_value: null,
        kind: 'member' as const,
        reason: null,
        task: task.id,
        to_value: to,
      });
      // Imported: the first abandon's span runs on to the one abandon the task logged, at the end.
      await f.db
        .insertInto('delivery_history')
        .values([member(10, 'abandoned'), member(20, 'joined'), member(30, 'abandoned')])
        .execute();
      await f.db
        .insertInto('transition_log')
        .values({
          at: at(30),
          from_value: 'todo',
          kind: 'lifecycle',
          node_id: task.id,
          reason: 'not needed',
          to_value: 'abandoned',
        })
        .execute();
      // One window per statement.
      const split = createSqlStore(f.db, { ...backend.dialect, maxParameters: 8 });
      for (const store of [f.store, split]) {
        expect(await store.deliveries.memberTransitions('DEL', delivery.seq)).toHaveLength(1);
        // The abandon stands in for both abandoned rows: the Journal shows the two joins.
        expect((await store.deliveries.pageRead('DEL', delivery.seq))?.size).toEqual({
          history: 2,
          transitions: 1,
        });
      }
    } finally {
      await f.close();
    }
  });
});
