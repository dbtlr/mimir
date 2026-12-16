import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import type { ListFacetName } from '@mimir/contract';

import { createInitiative, createPhase, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import type { Store } from './store';
import { createSqliteTestStore } from './store-sqlite/testing';
import { documentSource } from './transfer-source';

/**
 * A finished-status list orders by when each task finished (MMR-854): a done
 * task at `completed_at`, an abandoned one at its abandon. The order is cut in
 * memory, so one backend proves it; the SQL that picks each abandoned task's
 * latest lifecycle transition is proved in the abandonReason conformance file.
 */

const dayAt = (n: number) => new Date(`2099-03-0${String(n)}T10:00:00.000Z`);

/** The store with its `latestLifecycle` reads recorded. */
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

async function seedPhase(store: Store, key: string): Promise<string> {
  await createProject(store, { key, name: 'Finished order' });
  const root = await createInitiative(store, { projectId: key, title: 'Plan' });
  return (await createPhase(store, { parentId: root.id, title: 'Phase' })).id;
}

describe('finished list order', () => {
  let h: Awaited<ReturnType<typeof createSqliteTestStore>>;
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    h = await createSqliteTestStore();
    const e = new LocalEngine(h.store);
    const phase = await seedPhase(h.store, 'FIN');
    const task = async (title: string) => {
      ids[title] = (await createTask(h.store, { parentId: phase, title })).id;
      return ids[title];
    };
    try {
      // A done on day 1, B abandoned on day 2, C done on day 3.
      const a = await task('A');
      const b = await task('B');
      const c = await task('C');
      setSystemTime(dayAt(1));
      await e.start({ id: a });
      await e.done({ id: a });
      setSystemTime(dayAt(2));
      await e.abandon({ id: b, reason: 'Not needed' });
      setSystemTime(dayAt(3));
      await e.start({ id: c });
      await e.done({ id: c });
    } finally {
      setSystemTime();
    }
  });
  afterAll(async () => {
    await h.close();
  });

  test('a newer abandonment sorts among the done tasks, so a limit keeps it', async () => {
    const e = new LocalEngine(h.store);
    const all = await e.list({ project: 'FIN', status: 'terminal' });
    expect(all.items.map((n) => n.title)).toEqual(['C', 'B', 'A']);
    const page = await e.list({ limit: 2, project: 'FIN', status: 'terminal' });
    expect(page.items.map((n) => n.title)).toEqual(['C', 'B']);
    expect(page.total).toBe(3);
    const next = await e.list({ limit: 2, offset: 2, project: 'FIN', status: 'terminal' });
    expect(next.items.map((n) => n.title)).toEqual(['A']);
  });

  test('each finished row carries finishedAt: completion for done, the abandon for abandoned', async () => {
    const { items } = await new LocalEngine(h.store).list({ project: 'FIN', status: 'terminal' });
    expect(items.map((n) => n.finishedAt?.toISOString())).toEqual([
      dayAt(3).toISOString(),
      dayAt(2).toISOString(),
      dayAt(1).toISOString(),
    ]);
  });

  test('the abandoned rows are read in one batch, shared with the reason facet', async () => {
    const spied = recording(h.store);
    await new LocalEngine(spied.store).list({
      facets: ['abandonReason'],
      project: 'FIN',
      status: 'terminal',
    });
    expect(spied.asked).toEqual([[String(ids.B)]]);
  });

  test('a refused abandon-time read fails the list, with or without the reason facet', async () => {
    const refusing: Store = {
      ...h.store,
      transitions: {
        ...h.store.transitions,
        latestLifecycle: () => Promise.reject(new Error('lifecycle read refused')),
      },
    };
    const engine = new LocalEngine(refusing);
    const refusal = async (facets: ListFacetName[]) => {
      try {
        await engine.list({ facets, project: 'FIN', status: 'terminal' });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return 'the list resolved';
    };
    expect(await refusal([])).toBe('lifecycle read refused');
    expect(await refusal(['abandonReason'])).toBe('lifecycle read refused');
  });

  test('a live list reads no history', async () => {
    const spied = recording(h.store);
    await new LocalEngine(spied.store).list({ project: 'FIN', status: 'live' });
    expect(spied.asked).toEqual([]);
  });

  test('an abandoned row whose log ends in a reopen files at updated_at', async () => {
    const source = await createSqliteTestStore();
    const target = await createSqliteTestStore();
    try {
      const phase = await seedPhase(source.store, 'IMP');
      const task = await createTask(source.store, { parentId: phase, title: 'Reopened' });
      const engine = new LocalEngine(source.store);
      await engine.abandon({ id: task.id, reason: 'Earlier' });
      await engine.reopen({ id: task.id });
      const document = structuredClone(await source.store.export());
      const node = document.nodes.find((n) => n.id === task.id);
      if (node === undefined) {
        throw new Error('the export lost the task');
      }
      node.lifecycle = 'abandoned';
      node.updated_at = '2099-05-05T05:05:05.000Z';
      await target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      const { items } = await new LocalEngine(target.store).list({
        project: 'IMP',
        status: 'abandoned',
      });
      expect(items.map((n) => n.finishedAt?.toISOString())).toEqual(['2099-05-05T05:05:05.000Z']);
    } finally {
      await source.close();
      await target.close();
    }
  });
});
