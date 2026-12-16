import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { Kysely, KyselyPlugin } from 'kysely';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import type { Store } from './store';
import type { DB } from './store-sql/schema';
import { createSqliteStore } from './store-sqlite/dialect';
import { createSqliteTestStore } from './store-sqlite/testing';
import { documentSource } from './transfer-source';

/**
 * The `abandonReason` list facet and the store read behind it (MMR-849): the
 * reason comes from each abandoned task's LATEST lifecycle transition, which
 * the database picks, so a task's earlier history never enters the process.
 * It runs on both backends because the pick is SQL (a per-node max over the
 * transition log).
 */

/** A fresh store of one backend, with its Kysely handle to build a counting store over. */
type Handle = { store: Store; db: Kysely<DB>; close: () => Promise<void> };

const backends: { name: string; make: () => Promise<Handle>; over: (db: Kysely<DB>) => Store }[] = [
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

/** The store with its `latestLifecycle` reads recorded, so a case can see what it was asked. */
function recording(store: Store): { store: Store; asked: string[][] } {
  const asked: string[][] = [];
  return {
    asked,
    store: {
      ...store,
      transitions: {
        ...store.transitions,
        latestLifecycle: (ids) => {
          asked.push([...ids]);
          return store.transitions.latestLifecycle(ids);
        },
      },
    },
  };
}

/** A project with one phase, under which the cases create their tasks. */
async function seedPhase(store: Store, key: string): Promise<string> {
  await createProject(store, { key, name: 'Abandons' });
  const root = await createInitiative(store, { projectId: key, title: 'Plan' });
  return (await createPhase(store, { parentId: root.id, title: 'Phase' })).id;
}

describe.each(backends)('list abandonReason facet ($name)', (backend) => {
  let h: Handle;
  let e: LocalEngine;
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    h = await backend.make();
    e = new LocalEngine(h.store);
    const phase = await seedPhase(h.store, 'ABN');
    const task = async (title: string) => {
      ids[title] = (await createTask(h.store, { parentId: phase, title })).id;
      return ids[title];
    };
    const done = await task('Done');
    await e.start({ id: done });
    await e.done({ id: done });
    await e.abandon({ id: await task('Reasoned'), reason: 'Superseded by the rewrite' });
    const twice = await task('Abandoned twice');
    await e.abandon({ id: twice, reason: 'First reason' });
    await e.reopen({ id: twice });
    await e.abandon({ id: twice, reason: 'Second reason' });
    const silenced = await task('Reasonless last');
    await e.abandon({ id: silenced, reason: 'An earlier reason' });
    await e.reopen({ id: silenced });
    await e.abandon({ id: silenced });
  });
  afterAll(async () => {
    await h.close();
  });

  const reasons = async (facets?: ['abandonReason']) =>
    Object.fromEntries(
      (await e.list({ facets, project: 'ABN', status: 'terminal' })).items.map((n) => [
        n.title,
        n.abandonReason,
      ]),
    );

  test('each abandoned task carries its latest abandon reason; a done task carries none', async () => {
    expect(await reasons(['abandonReason'])).toEqual({
      'Abandoned twice': 'Second reason',
      Done: undefined,
      Reasoned: 'Superseded by the rewrite',
      'Reasonless last': null,
    });
  });

  test('without the facet no row carries the field', async () => {
    expect(Object.values(await reasons())).toEqual([undefined, undefined, undefined, undefined]);
  });

  test('a windowed finished read asks once for every abandoned candidate, and carries its own rows', async () => {
    const spied = recording(h.store);
    const page = await new LocalEngine(spied.store).list({
      facets: ['abandonReason'],
      limit: 1,
      offset: 1,
      project: 'ABN',
      status: 'abandoned',
    });
    expect(page.items).toHaveLength(1);
    const [row] = page.items;
    // One batched read, before the window: the finished order needs every candidate's abandon time.
    expect(spied.asked).toHaveLength(1);
    expect(spied.asked[0]?.toSorted()).toEqual(
      [ids.Reasoned, ids['Abandoned twice'], ids['Reasonless last']].map(String).toSorted(),
    );
    const expected: Record<string, string | null> = {
      'Abandoned twice': 'Second reason',
      Reasoned: 'Superseded by the rewrite',
      'Reasonless last': null,
    };
    expect(row?.abandonReason).toBe(expected[row?.title ?? '']);
  });

  test('the store read returns one row per task however long its history', async () => {
    const counter = rowCounter();
    const counted = backend.over(h.db.withPlugin(counter.plugin));
    const asked = [ids.Reasoned, ids['Abandoned twice'], ids['Reasonless last']].map(String);
    const latest = await counted.transitions.latestLifecycle(asked);
    expect([...latest.keys()].toSorted()).toEqual(asked.toSorted());
    // Two of these tasks hold three lifecycle rows each; only each task's latest comes back.
    expect(counter.rows()).toBe(3);
    expect(latest.get(String(ids['Reasonless last']))).toMatchObject({
      reason: null,
      to: 'abandoned',
    });
  });

  test('an import whose log ends in a reopen gives no reason, not an earlier one', async () => {
    const source = await backend.make();
    const target = await backend.make();
    try {
      const phase = await seedPhase(source.store, 'IMP');
      const task = await createTask(source.store, { parentId: phase, title: 'Reopened' });
      const engine = new LocalEngine(source.store);
      await engine.abandon({ id: task.id, reason: 'An earlier reason' });
      await engine.reopen({ id: task.id, reason: 'Back on the board' });
      // The row says abandoned while its log's latest lifecycle entry is the
      // reopen: a shape an imported document can carry.
      const document = structuredClone(await source.store.export());
      const node = document.nodes.find((n) => n.id === task.id);
      if (node === undefined) {
        throw new Error('the export lost the task');
      }
      node.lifecycle = 'abandoned';
      await target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      const { items } = await new LocalEngine(target.store).list({
        facets: ['abandonReason'],
        project: 'IMP',
        status: 'abandoned',
      });
      expect(items.map((n) => [n.id, n.abandonReason])).toEqual([[task.id, null]]);
    } finally {
      await source.close();
      await target.close();
    }
  });
});
