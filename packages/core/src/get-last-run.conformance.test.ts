import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { Kysely, KyselyPlugin } from 'kysely';

import { LocalEngine } from './engine';
import type { Store } from './store';
import { createPostgresStore } from './store-postgres/dialect';
import { bootPglite, createPgliteTestStore } from './store-postgres/testing';
import type { DB } from './store-sql/schema';
import { createSqliteStore } from './store-sqlite/dialect';
import { createSqliteTestStore } from './store-sqlite/testing';

/**
 * The `lastRun` facet (MMR-945): `done` and `abandon` clear a task's live run
 * handles (ADR 0026 Decision 3), so a finished task's last run is read back
 * from the transition that cleared them. The database picks that row, so it
 * runs on both backends.
 */

type Handle = { store: Store; db: Kysely<DB>; close: () => Promise<void> };

const backends: { name: string; make: () => Promise<Handle>; over: (db: Kysely<DB>) => Store }[] = [
  { make: createPgliteTestStore, name: 'postgres', over: createPostgresStore },
  { make: createSqliteTestStore, name: 'sqlite', over: createSqliteStore },
];

/** A plugin that counts the rows every query returns. */
function rowCounter(): { plugin: KyselyPlugin; rows: () => number } {
  let rows = 0;
  return {
    plugin: {
      transformQuery: (args) => args.node,
      transformResult: (args) => {
        rows += args.result.rows.length;
        return Promise.resolve(args.result);
      },
    },
    rows: () => rows,
  };
}

const RUN = {
  branch: 'fix/the-bug',
  harness: 't3',
  host: 'host-1',
  session: 'main-session',
  workerHarness: 'claude',
  workerSession: 'worker-session',
};
const RUN_HANDLES = {
  branch: 'fix/the-bug',
  harness: 't3',
  host: 'host-1',
  session: 'main-session',
  worker_harness: 'claude',
  worker_session: 'worker-session',
};

beforeAll(bootPglite);
describe.each(backends)('get lastRun facet ($name)', (backend) => {
  let h: Handle;
  let e: LocalEngine;
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    h = await backend.make();
    e = new LocalEngine(h.store);
    await e.create({ key: 'RUN', name: 'Runs', type: 'project' });
    const root = await e.create({ parent: 'RUN', title: 'Plan', type: 'initiative' });
    const task = async (title: string) => {
      ids[title] = (await e.create({ parent: root.id, title, type: 'task' })).id;
      return ids[title];
    };

    const done = await task('Done');
    await e.start({ id: done, ...RUN });
    await e.submit({ id: done });
    await e.done({ id: done });

    const abandoned = await task('Abandoned');
    await e.start({ id: abandoned, ...RUN });
    await e.abandon({ id: abandoned, reason: 'Superseded' });

    const parked = await task('Parked then abandoned');
    await e.start({ branch: 'parked-branch', id: parked, session: 'parked-session' });
    await e.park({ id: parked, reason: 'Later' });
    await e.abandon({ id: parked });

    const redone = await task('Done twice');
    await e.start({ branch: 'first', id: redone, session: 'first-session' });
    await e.done({ id: redone });
    await e.reopen({ id: redone, reason: 'Missed a case' });
    await e.update({ branch: 'second', id: redone, session: 'second-session' });
    await e.done({ id: redone });

    const cleared = await task('Branch cleared before done');
    await e.start({ branch: 'gone', id: cleared, session: 'kept-session' });
    await e.update({ branch: '', id: cleared });
    await e.done({ id: cleared });

    const clearedOneByOne = await task('Every handle cleared before done');
    await e.start({ branch: 'b1', id: clearedOneByOne, session: 's1' });
    await e.update({ id: clearedOneByOne, session: 's2' });
    await e.update({ id: clearedOneByOne, session: '' });
    await e.update({ branch: '', id: clearedOneByOne });
    await e.done({ id: clearedOneByOne });

    const notedAfter = await task('Session set after done');
    await e.start({ branch: 'real-branch', id: notedAfter, session: 'real-session' });
    await e.done({ id: notedAfter });
    await e.update({ id: notedAfter, session: 'later-note' });

    await e.done({ id: await task('Never claimed') });

    const review = await task('Under review');
    await e.start({ id: review, ...RUN });
    await e.submit({ id: review });
  });
  afterAll(async () => {
    await h.close();
  });

  const lastRun = async (title: string) =>
    (await e.getNode({ facets: ['lastRun'], id: String(ids[title]) })).lastRun;

  test('a done task carries the run handles its done cleared', async () => {
    expect(await lastRun('Done')).toEqual(RUN_HANDLES);
  });

  test('an abandoned task carries the run handles its abandon cleared', async () => {
    expect(await lastRun('Abandoned')).toEqual(RUN_HANDLES);
  });

  test('a task parked before its abandon carries what the park cleared', async () => {
    expect(await lastRun('Parked then abandoned')).toEqual({
      branch: 'parked-branch',
      session: 'parked-session',
    });
  });

  test('a task done twice carries its latest run', async () => {
    expect(await lastRun('Done twice')).toEqual({ branch: 'second', session: 'second-session' });
  });

  test('a handle cleared before done does not come back from the claim', async () => {
    expect(await lastRun('Branch cleared before done')).toEqual({ session: 'kept-session' });
  });

  test('an update that sets handles before done never counts as the run', async () => {
    expect(await lastRun('Every handle cleared before done')).toBeNull();
  });

  test('an update after done does not replace the run its done cleared', async () => {
    expect(await lastRun('Session set after done')).toEqual({
      branch: 'real-branch',
      session: 'real-session',
    });
  });

  test('a finished task that never ran carries null', async () => {
    expect(await lastRun('Never claimed')).toBeNull();
  });

  test('a live task carries no key; its run handles stay on the task', async () => {
    const node = await e.getNode({ facets: ['lastRun'], id: String(ids['Under review']) });
    expect('lastRun' in node).toBe(false);
    expect(node).toMatchObject(RUN);
  });

  test('without the facet no task carries the key', async () => {
    const node = await e.getNode({ id: String(ids.Done) });
    expect('lastRun' in node).toBe(false);
  });

  test('a list row carries the facet too', async () => {
    const { items } = await e.list({ facets: ['lastRun'], project: 'RUN', status: 'done' });
    expect(items.find((n) => n.id === ids.Done)?.lastRun).toEqual(RUN_HANDLES);
  });

  test('the store read returns one row per task however long its history', async () => {
    const asked = [ids['Done twice'], ids['Parked then abandoned']].map(String);
    const rowsFor = async (withLastRun: boolean) => {
      const counter = rowCounter();
      const counted = backend.over(h.db.withPlugin(counter.plugin));
      const sections = await counted.bodySections.readSectionsMany(asked, { lastRun: withLastRun });
      return { rows: counter.rows(), sections };
    };
    const baseline = await rowsFor(false);
    const read = await rowsFor(true);
    expect(read.sections.get(String(ids['Done twice']))?.lastRun).toEqual({
      branch: 'second',
      session: 'second-session',
    });
    // Both tasks logged several rows carrying handles; one per task comes back.
    expect(read.rows - baseline.rows).toBe(2);
  });
});
