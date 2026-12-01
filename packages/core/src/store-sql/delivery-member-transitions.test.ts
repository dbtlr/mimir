import { afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import type { Kysely } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import type { Store } from '../store';
import { postgresDialect } from '../store-postgres/dialect';
import { bootPglite, createPgliteTestStore } from '../store-postgres/testing';
import { sqliteDialect } from '../store-sqlite/dialect';
import { createSqliteTestStore } from '../store-sqlite/testing';
import type { StoreDialect } from './dialect';
import type { DB } from './schema';
import { createSqlStore } from './store';

beforeAll(bootPglite);

afterEach(() => {
  setSystemTime();
});

/**
 * The member status-change read at the sizes a delivery's history can reach
 * (MMR-822). The rows go in through the store's own SQL handle, in a few
 * statements, where thousands of verbs would take seconds.
 */

const backends: {
  name: string;
  dialect: StoreDialect;
  make: () => Promise<{ store: Store; db: Kysely<DB>; close: () => Promise<void> }>;
}[] = [
  { dialect: postgresDialect, make: createPgliteTestStore, name: 'postgres' },
  { dialect: sqliteDialect, make: createSqliteTestStore, name: 'sqlite' },
];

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
  // SQLite caps an expression's depth at 1000; a clause per window once crossed it.
  test('a task that leaves and rejoins a thousand times in one instant reads its change once', async () => {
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
          Array.from({ length: 1000 }, () => [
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

  test('a delivery of a thousand and one members reads and counts each member’s changes, in one statement or many', async () => {
    const f = await backend.make();
    try {
      const { delivery, task } = await seeded(f.store);
      const node = await f.db
        .selectFrom('node')
        .selectAll()
        .where('id', '=', task.id)
        .executeTakeFirstOrThrow();
      const ids = Array.from({ length: 1000 }, (_, n) => `DEL-${String(node.seq + 1 + n)}`);
      await f.db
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
      await f.db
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
      await f.db
        .insertInto('transition_log')
        .values(
          [task.id, ...ids].flatMap((id) => [
            hold(id, 10, 'none', 'parked'),
            hold(id, 20, 'parked', 'none'),
          ]),
        )
        .execute();
      // The same rows through a ceiling that splits them across five statements.
      const chunked = createSqlStore(f.db, { ...backend.dialect, maxParameters: 2000 });
      for (const store of [f.store, chunked]) {
        const read = await store.deliveries.memberTransitions('DEL', delivery.seq);
        expect(read).toHaveLength(2002);
        expect(new Set(read.map((change) => change.task)).size).toBe(1001);
        expect(read.map((change) => change.at)).toEqual(read.map((change) => change.at).toSorted());
        expect((await store.deliveries.journalSize('DEL', delivery.seq)).size).toEqual({
          history: 1001,
          transitions: 2002,
        });
      }
    } finally {
      await f.close();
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
        expect((await store.deliveries.journalSize('DEL', delivery.seq)).size).toEqual({
          history: 2,
          transitions: 1,
        });
      }
    } finally {
      await f.close();
    }
  });
});
