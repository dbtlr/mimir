import { beforeAll, describe, expect, test } from 'bun:test';

import type { ConsoleOutput } from '@mimir/contract';

import { createInitiative, createProject, createTask } from './create';
import { LocalEngine } from './engine';
import type { StoreExport } from './export';
import { completeTask, startTask, updateProject } from './mutations';
import type { Store } from './store';
import { bootPglite } from './store-postgres/testing';
import { backends, errorOf, sharedSeededStore, sqliteInstance } from './testing/conformance';
import { documentSource } from './transfer-source';

const earlyPage = '2026-02-28T08:00:00.000Z';
const firstPage = '2026-03-01T08:00:00.000Z';
const latestPage = '2026-03-03T08:00:00.000Z';

async function addProject(store: Store, key: string) {
  await createProject(store, { key, name: key });
  await updateProject(store, key, { briefed: true });
  return (await createInitiative(store, { projectId: key, title: 'Plan' })).id;
}

async function addChanges(store: Store, key: string, parentId: string, at: string) {
  const task = await createTask(store, { parentId, title: at });
  await startTask(store, task.id);
  await completeTask(store, task.id);
  await store.artifacts.create({
    content: 'Work moved',
    key,
    links: [],
    tags: ['session_summary'],
    title: at,
  });
  await new LocalEngine(store).seedCreate({ kind: 'idea', project: key, title: at });
}

async function saveBrief(store: Store, project: string, pageReadAt: string, savedAt: string) {
  await store.briefs.save({ model: 'writer', pageReadAt, pieces: [], project, savedAt });
}

let document: StoreExport;

beforeAll(bootPglite);
beforeAll(async () => {
  const { store, close } = await sqliteInstance();
  try {
    const board = await addProject(store, 'BRD');
    const other = await addProject(store, 'OTH');
    const shuffled = await addProject(store, 'OOO');
    const gap = await addProject(store, 'GAP');

    // The saves occur after their page times. Consecutive page times define each window.
    await saveBrief(store, 'BRD', earlyPage, '2026-02-28T08:05:00.000Z');
    await saveBrief(store, 'BRD', firstPage, '2026-03-01T08:05:00.000Z');
    await saveBrief(store, 'BRD', latestPage, '2026-03-03T08:05:00.000Z');
    // OOO-b2's page time is older than OOO-b1's, and OOO-b3's equals OOO-b2's.
    await saveBrief(store, 'OOO', latestPage, '2026-03-03T08:05:00.000Z');
    await saveBrief(store, 'OOO', firstPage, '2026-03-03T08:06:00.000Z');
    await saveBrief(store, 'OOO', firstPage, '2026-03-03T08:07:00.000Z');
    // GAP-b2 is dropped from the document below, so GAP-b3 follows GAP-b1.
    await saveBrief(store, 'GAP', earlyPage, '2026-02-28T08:05:00.000Z');
    await saveBrief(store, 'GAP', firstPage, '2026-03-01T08:05:00.000Z');
    await saveBrief(store, 'GAP', latestPage, '2026-03-03T08:05:00.000Z');

    await addChanges(store, 'BRD', board, earlyPage);
    await addChanges(store, 'BRD', board, firstPage);
    await addChanges(store, 'BRD', board, '2026-03-01T03:01:00.000-05:00');
    await addChanges(store, 'BRD', board, latestPage);
    await addChanges(store, 'BRD', board, '2026-03-03T08:01:00.000Z');
    await addChanges(store, 'OTH', other, latestPage);
    await addChanges(store, 'OOO', shuffled, firstPage);
    await addChanges(store, 'OOO', shuffled, '2026-03-02T08:00:00.000Z');
    await addChanges(store, 'GAP', gap, firstPage);
    await addChanges(store, 'GAP', gap, latestPage);
    await store.artifacts.create({
      content: 'Reference material',
      key: 'BRD',
      links: [],
      tags: [],
      title: latestPage,
    });
    await store.artifacts.create({
      content: 'Another session',
      key: 'BRD',
      links: [],
      tags: ['session_summary'],
      title: latestPage,
    });
    const engine = new LocalEngine(store);
    const settled = await engine.seedCreate({ kind: 'idea', project: 'BRD', title: latestPage });
    await engine.seedReject({ id: settled.id, reason: 'Already planned' });
    await engine.seedCreate({ kind: 'idea', project: 'BRD', title: latestPage });

    // Import controls the timestamps without depending on timing or a global clock override.
    const exported = await store.export();
    for (const node of exported.nodes) {
      if (node.completed_at !== null) {
        node.completed_at = node.title;
      }
    }
    for (const record of [...exported.artifacts, ...exported.seeds]) {
      record.created_at = record.title;
    }
    document = { ...exported, briefs: exported.briefs.filter(({ id }) => id !== 'GAP-b2') };
  } finally {
    await close();
  }
});

/** When each predecessor the tests name was saved, as the fixture saves it. */
const SAVED_AT: Record<string, string> = {
  'BRD-b1': '2026-02-28T08:05:00.000Z',
  'BRD-b2': '2026-03-01T08:05:00.000Z',
  'GAP-b1': '2026-02-28T08:05:00.000Z',
  'OOO-b1': '2026-03-03T08:05:00.000Z',
  'OOO-b2': '2026-03-03T08:06:00.000Z',
};

function changes(
  key: string,
  previousBriefId: string,
  atOrAfter: string,
  atOrBefore: string,
  counts: { seeds: number; sessions: number; tasks: number },
): ConsoleOutput<'briefChanges'> {
  const params = { key };
  const dates = { atOrAfter, atOrBefore };
  return {
    previousBriefId,
    previousSavedAt: new Date(SAVED_AT[previousBriefId] ?? ''),
    seeds: { count: counts.seeds, target: { params, search: dates, to: '/p/$key/seeds' } },
    sessions: {
      count: counts.sessions,
      target: { params, search: { ...dates, tag: 'session_summary' }, to: '/p/$key/artifacts' },
    },
    tasks: {
      count: counts.tasks,
      target: { params, search: { ...dates, status: 'done' }, to: '/p/$key/tasks' },
    },
  };
}

describe.each(backends)('brief changes ($name)', (backend) => {
  const fixture = sharedSeededStore(backend, async (store) => {
    await store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
  });
  const read = (id: string) => new LocalEngine(fixture.store).console.briefChanges({ id });

  test('counts from just after the previous page through this brief’s page on its project', async () => {
    expect(await read('BRD-b3')).toEqual(
      changes('BRD', 'BRD-b2', '2026-03-01T08:00:00.001Z', latestPage, {
        seeds: 4,
        sessions: 3,
        tasks: 2,
      }),
    );
  });

  test('an earlier brief keeps its own window', async () => {
    expect(await read('BRD-b2')).toEqual(
      changes('BRD', 'BRD-b1', '2026-02-28T08:00:00.001Z', firstPage, {
        seeds: 1,
        sessions: 1,
        tasks: 1,
      }),
    );
  });

  test('the predecessor is the next lower sequence, across a gap', async () => {
    expect(await read('GAP-b3')).toEqual(
      changes('GAP', 'GAP-b1', '2026-02-28T08:00:00.001Z', latestPage, {
        seeds: 2,
        sessions: 2,
        tasks: 2,
      }),
    );
  });

  test('equal or out-of-order page times give an empty window with zero counts', async () => {
    const none = { seeds: 0, sessions: 0, tasks: 0 };
    expect(await read('OOO-b2')).toEqual(
      changes('OOO', 'OOO-b1', '2026-03-03T08:00:00.001Z', firstPage, none),
    );
    expect(await read('OOO-b3')).toEqual(
      changes('OOO', 'OOO-b2', '2026-03-01T08:00:00.001Z', firstPage, none),
    );
  });

  test('a first brief has no counts, and an unknown brief refuses as reading it does', async () => {
    expect(await read('BRD-b1')).toBeNull();
    expect(await read('OOO-b1')).toBeNull();
    expect((await errorOf(read('BRD-b9'))).code).toBe('not_found');
    expect((await errorOf(read('GONE-b1'))).code).toBe('not_found');
    expect((await errorOf(read('BRD-1'))).code).toBe('validation');
  });
});
