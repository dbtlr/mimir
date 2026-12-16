import { beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import type { Kysely } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import type { Store } from '../store';
import { bootPglite, createPgliteTestStore } from '../store-postgres/testing';
import { createSqliteTestStore } from '../store-sqlite/testing';
import type { DB } from './schema';

beforeAll(bootPglite);

/**
 * A member's abandon in imported history that is out of order (MMR-1056), on
 * both backends: the rows go in through the store's own SQL handle, in the log
 * order a document import would leave them.
 */

const backends: {
  name: string;
  make: () => Promise<{ store: Store; db: Kysely<DB>; close: () => Promise<void> }>;
}[] = [
  { make: createPgliteTestStore, name: 'postgres' },
  { make: createSqliteTestStore, name: 'sqlite' },
];

const BASE = Date.UTC(2026, 10, 16, 9, 0, 0);
const at = (second: number): string => new Date(BASE + second * 1000).toISOString();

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
