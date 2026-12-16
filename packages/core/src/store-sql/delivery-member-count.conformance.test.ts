import { beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import type { Kysely } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import type { Store } from '../store';
import { postgresDialect } from '../store-postgres/dialect';
import { bootPglite, createPgliteTestStore } from '../store-postgres/testing';
import { sqliteDialect } from '../store-sqlite/dialect';
import { createSqliteTestStore } from '../store-sqlite/testing';
import { readMemberTransitions } from './delivery-member-transitions';
import type { StoreDialect } from './dialect';
import type { DB } from './schema';
import { createSqlStore } from './store';

beforeAll(bootPglite);

/**
 * The member status-change count over windows that need several statements
 * (MMR-1057), on both backends. A statement budget of two windows forces the
 * split: the windows each task's abandon run merges cover several statements,
 * and the split count must equal the one-statement count.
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

/** Two windows' bind parameters per statement: (4 per window) x 2 x the safety margin of 2. */
const TWO_WINDOWS = 16;
/** One window's bind parameters per statement. */
const ONE_WINDOW = 8;
const TASKS = 3;
const PLAIN_WINDOWS = 6;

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
