import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { createDelivery, transitionDelivery } from '../deliveries/intent';
import { LocalEngine } from '../engine';
import type { InboxEntry } from '../inbox/store';
import {
  archiveProject,
  blockTask,
  groomTasks,
  parkTask,
  unarchiveProject,
  unblockTask,
  unparkTask,
  updateNode,
} from '../mutations';
import type { Store } from '../store';
import { sqliteOnly, withoutStamp } from '../testing/conformance';
import type { Instance } from '../testing/conformance';
import { nodeIdOf, projectIdOf } from '../testing/store';
import { documentSource } from '../transfer-source';
import { checkInbox } from './inbox-check';

/**
 * The inbox check and its episode rules, on a store per case (every case writes).
 * A check opens and ends entries by episode; it never reads or writes a record's
 * own row beyond deriving membership.
 */

const BASE = Date.UTC(2026, 11, 20, 9, 0, 0);
const at = (minute: number): string => new Date(BASE + minute * 60_000).toISOString();
const clock = (minute: number): void => {
  setSystemTime(new Date(BASE + minute * 60_000));
};

const provisional = (question: string) => ({
  class: 'other' as const,
  options: ['Yes', 'No'],
  project: 'TST',
  question,
  recommended: 1,
});

const entriesOf = async (store: Instance['store'], subject: string): Promise<InboxEntry[]> => {
  const open = await store.inbox.listOpen();
  return open.filter((e) => e.subject === subject);
};

// Opens the member's entry, marks it at minute 2, and returns it.
const openAndMark = async (
  store: Instance['store'],
  subject: string,
  mark: 'read_at' | 'dismissed_at',
): Promise<InboxEntry> => {
  clock(1);
  await checkInbox(store);
  const [entry] = await entriesOf(store, subject);
  await store.inbox.mark(entry?.id ?? 0, mark, at(2));
  return entry as InboxEntry;
};

// The next check ends the marked entry and opens an unread one; the ended entry keeps its mark.
const expectReopened = async (
  store: Instance['store'],
  subject: string,
  first: InboxEntry,
  mark: string,
): Promise<void> => {
  expect(await checkInbox(store)).toEqual({ ended: 1, opened: 1 });
  const [fresh] = await entriesOf(store, subject);
  expect(fresh).toMatchObject({ dismissed_at: null, read_at: null });
  expect(fresh?.id).toBeGreaterThan(first.id);
  const ended = await store.inbox.mark(first.id, 'read_at', at(30));
  expect(ended.ended_at).not.toBeNull();
  expect(ended.dismissed_at ?? ended.read_at).toBe(mark);
};

describe.each(sqliteOnly)('inbox check ($name)', (backend) => {
  let instance: Instance;
  let store: Instance['store'];
  let engine: LocalEngine;
  let phase: string;

  const task = async (title: string): Promise<string> =>
    (await createTask(store, { parentId: await nodeIdOf(store, phase), title })).id;

  // Runs `interleave` once, between the check deriving its members and its transaction.
  const overtaken = (interleave: () => Promise<void>): Store => {
    let pending: (() => Promise<void>) | undefined = interleave;
    return {
      ...store,
      inbox: {
        ...store.inbox,
        transact: async (fn) => {
          const run = pending;
          pending = undefined;
          await run?.();
          return store.inbox.transact(fn);
        },
      },
    };
  };

  beforeEach(async () => {
    clock(0);
    instance = await backend.make();
    store = instance.store;
    engine = new LocalEngine(store);
    await createProject(store, { key: 'TST', name: 'Test' });
    const init = await createInitiative(store, {
      projectId: await projectIdOf(store, 'TST'),
      title: 'init',
    });
    const made = await createPhase(store, {
      parentId: await nodeIdOf(store, `TST-${String(init.seq)}`),
      title: 'phase',
    });
    phase = `TST-${String(made.seq)}`;
  });
  afterEach(async () => {
    setSystemTime();
    await instance.close();
  });

  test('opens an unread entry for each member and ends it when the record leaves', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    clock(1);
    expect(await checkInbox(store)).toEqual({ ended: 0, opened: 1 });
    expect(await entriesOf(store, id)).toEqual([
      {
        dismissed_at: null,
        ended_at: null,
        id: 1,
        kind: 'blocked',
        project_key: 'TST',
        read_at: null,
        started_at: at(1),
        subject: id,
      },
    ]);
    await unblockTask(store, id);
    clock(2);
    expect(await checkInbox(store)).toEqual({ ended: 1, opened: 0 });
    expect(await entriesOf(store, id)).toEqual([]);
  });

  test('a check that finds nothing changed writes nothing', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    clock(1);
    await checkInbox(store);
    const before = await store.inbox.listOpen();
    clock(2);
    expect(await checkInbox(store)).toEqual({ ended: 0, opened: 0 });
    expect(await store.inbox.listOpen()).toEqual(before);
  });

  test('a record that leaves a kind and comes back gets a new unread entry; the ended one keeps its marks', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    clock(1);
    await checkInbox(store);
    const [first] = await entriesOf(store, id);
    await store.inbox.mark(first?.id ?? 0, 'read_at', at(2));
    await unblockTask(store, id);
    clock(3);
    await checkInbox(store);
    await blockTask(store, id, 'again', 'you');
    clock(4);
    await checkInbox(store);
    const [second] = await entriesOf(store, id);
    expect(second?.id).toBeGreaterThan(first?.id ?? 0);
    expect(second).toMatchObject({ dismissed_at: null, ended_at: null, read_at: null });
    // The first episode ended with its read mark: marking it again keeps that value.
    const ended = await store.inbox.mark(first?.id ?? 0, 'read_at', at(5));
    expect(ended).toMatchObject({ ended_at: at(3), read_at: at(2) });
  });

  describe('a record that leaves a kind and returns before the next check', () => {
    test('a blocked task dismissed, unblocked, and blocked again', async () => {
      const id = await task('a');
      await blockTask(store, id, 'need a key', 'you');
      const first = await openAndMark(store, id, 'dismissed_at');
      clock(3);
      await unblockTask(store, id);
      clock(4);
      await blockTask(store, id, 'again', 'you');
      clock(5);
      await expectReopened(store, id, first, at(2));
    });

    test('a needs_answers task read, groomed, and groomed to needs_answers again', async () => {
      const id = await task('a');
      await groomTasks(store, [id], 'needs_answers', 'which database?');
      const first = await openAndMark(store, id, 'read_at');
      clock(3);
      await groomTasks(store, [id], 'groomed');
      clock(4);
      await groomTasks(store, [id], 'needs_answers', 'which cache?');
      clock(5);
      await expectReopened(store, id, first, at(2));
    });

    test('a needs_answers task read, parked, and unparked', async () => {
      const id = await task('a');
      await groomTasks(store, [id], 'needs_answers', 'which database?');
      const first = await openAndMark(store, id, 'read_at');
      clock(3);
      await parkTask(store, id, 'later');
      clock(4);
      await unparkTask(store, id);
      clock(5);
      await expectReopened(store, id, first, at(2));
    });

    test('a delivery stopped, dismissed, unblocked, and stopped again', async () => {
      const d = await createDelivery(store, { phase, tasks: [await task('a')], title: 'live' });
      await transitionDelivery(store, 'block', { id: d.id, reason: 'x' });
      const first = await openAndMark(store, d.id, 'dismissed_at');
      clock(3);
      await transitionDelivery(store, 'unblock', { id: d.id, reason: 'x' });
      clock(4);
      await transitionDelivery(store, 'block', { id: d.id, reason: 'x' });
      clock(5);
      await expectReopened(store, d.id, first, at(2));
    });
  });

  test.each(['read_at', 'dismissed_at'] as const)(
    'a record that moves to another kind gets a new unread entry even when %s was set',
    async (mark) => {
      const id = await task('a');
      await blockTask(store, id, 'need a key', 'you');
      clock(1);
      await checkInbox(store);
      const [light] = await entriesOf(store, id);
      await store.inbox.mark(light?.id ?? 0, mark, at(2));
      await updateNode(store, id, { priority: 'p0' });
      clock(3);
      expect(await checkInbox(store)).toEqual({ ended: 1, opened: 1 });
      const entries = await entriesOf(store, id);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        dismissed_at: null,
        kind: 'blocked_holding',
        read_at: null,
        started_at: at(3),
      });
      // And back to the lighter kind: another new entry.
      await updateNode(store, id, { priority: 'p3' });
      clock(4);
      await checkInbox(store);
      expect((await entriesOf(store, id))[0]).toMatchObject({ kind: 'blocked', read_at: null });
    },
  );

  test('a read or dismissed entry keeps its mark across checks while its record stays in the kind', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    clock(1);
    await checkInbox(store);
    const [entry] = await entriesOf(store, id);
    await store.inbox.mark(entry?.id ?? 0, 'read_at', at(2));
    await store.inbox.mark(entry?.id ?? 0, 'dismissed_at', at(3));
    clock(4);
    await checkInbox(store);
    clock(5);
    await checkInbox(store);
    expect(await entriesOf(store, id)).toEqual([
      { ...entry, dismissed_at: at(3), read_at: at(2) } as InboxEntry,
    ]);
  });

  describe('a decisions bundle', () => {
    test('ends and reopens unread when a provisional decision joins after the mark', async () => {
      await engine.decide(provisional('First?'));
      clock(1);
      await checkInbox(store);
      const [read] = await entriesOf(store, 'TST');
      expect(read?.kind).toBe('decisions');
      await store.inbox.mark(read?.id ?? 0, 'read_at', at(2));
      clock(3);
      expect(await checkInbox(store)).toEqual({ ended: 0, opened: 0 });
      clock(4);
      await engine.decide(provisional('Second?'));
      clock(5);
      expect(await checkInbox(store)).toEqual({ ended: 1, opened: 1 });
      const [fresh] = await entriesOf(store, 'TST');
      expect(fresh).toMatchObject({ dismissed_at: null, read_at: null, started_at: at(5) });
      expect(fresh?.id).toBeGreaterThan(read?.id ?? 0);
    });

    test('reopens when a decision joins in the same millisecond as the mark', async () => {
      await engine.decide(provisional('First?'));
      clock(1);
      await checkInbox(store);
      const [read] = await entriesOf(store, 'TST');
      await store.inbox.mark(read?.id ?? 0, 'dismissed_at', at(2));
      clock(2);
      await engine.decide(provisional('Second?'));
      clock(3);
      expect(await checkInbox(store)).toEqual({ ended: 1, opened: 1 });
      expect(await entriesOf(store, 'TST')).toMatchObject([{ dismissed_at: null }]);
    });

    test('an unmarked bundle that grows keeps its one entry', async () => {
      await engine.decide(provisional('First?'));
      clock(1);
      await checkInbox(store);
      const [before] = await entriesOf(store, 'TST');
      clock(2);
      await engine.decide(provisional('Second?'));
      clock(3);
      expect(await checkInbox(store)).toEqual({ ended: 0, opened: 0 });
      expect(await entriesOf(store, 'TST')).toEqual([before as InboxEntry]);
    });

    test('an unmarked bundle that emptied before another decision joined gets a new entry', async () => {
      const first = await engine.decide(provisional('First?'));
      clock(1);
      await checkInbox(store);
      const [before] = await entriesOf(store, 'TST');
      clock(2);
      await engine.confirm({ id: first.id });
      await engine.decide(provisional('Second?'));
      clock(3);
      expect(await checkInbox(store)).toEqual({ ended: 1, opened: 1 });
      const [fresh] = await entriesOf(store, 'TST');
      expect(fresh?.id).toBeGreaterThan(before?.id ?? 0);
      clock(4);
      expect(await checkInbox(store)).toEqual({ ended: 0, opened: 0 });
    });

    test('ends and reopens unread when an older provisional decision moves in after the mark', async () => {
      const d = await createDelivery(store, { phase, tasks: [await task('a')], title: 'live' });
      await engine.decide({ ...provisional('In the delivery?'), delivery: d.id });
      const loose = await engine.decide(provisional('Loose?'));
      clock(1);
      await checkInbox(store);
      const [read] = await entriesOf(store, d.id);
      await store.inbox.mark(read?.id ?? 0, 'read_at', at(2));
      clock(3);
      await engine.decisionUpdate({ delivery: d.id, id: loose.id });
      clock(4);
      expect(await checkInbox(store)).toEqual({ ended: 2, opened: 1 });
      expect(await entriesOf(store, d.id)).toMatchObject([{ read_at: null, started_at: at(4) }]);
    });
  });

  describe('a check that another check overtook', () => {
    test('keeps the dismissal on the entry the other check opened', async () => {
      const id = await task('a');
      const slow = overtaken(async () => {
        await blockTask(store, id, 'need a key', 'you');
        clock(1);
        await checkInbox(store);
        const [entry] = await entriesOf(store, id);
        await store.inbox.mark(entry?.id ?? 0, 'dismissed_at', at(2));
        clock(3);
      });
      expect(await checkInbox(slow)).toEqual({ ended: 0, opened: 0 });
      expect(await entriesOf(store, id)).toMatchObject([{ dismissed_at: at(2), id: 1 }]);
    });

    test('opens no entry for a record the other check saw leave', async () => {
      const id = await task('a');
      await blockTask(store, id, 'need a key', 'you');
      await checkInbox(store);
      const slow = overtaken(async () => {
        await unblockTask(store, id);
        clock(1);
        await checkInbox(store);
      });
      expect(await checkInbox(slow)).toEqual({ ended: 0, opened: 0 });
      expect(await store.inbox.listOpen()).toEqual([]);
    });
  });

  test('archiving a project ends its entries; unarchiving opens new ones', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    clock(1);
    await checkInbox(store);
    await archiveProject(store, 'TST');
    clock(2);
    expect(await checkInbox(store)).toEqual({ ended: 1, opened: 0 });
    expect(await store.inbox.listOpen()).toEqual([]);
    await unarchiveProject(store, 'TST');
    clock(3);
    expect(await checkInbox(store)).toEqual({ ended: 0, opened: 1 });
  });

  test('a project archived and unarchived with no check in between gives its marked entries new unread ones', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    const first = await openAndMark(store, id, 'dismissed_at');
    clock(3);
    await archiveProject(store, 'TST');
    clock(4);
    await unarchiveProject(store, 'TST');
    clock(5);
    await expectReopened(store, id, first, at(2));
  });

  test('a mark keeps its first value', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    await checkInbox(store);
    const [entry] = await entriesOf(store, id);
    await store.inbox.mark(entry?.id ?? 0, 'read_at', at(1));
    const again = await store.inbox.mark(entry?.id ?? 0, 'read_at', at(2));
    expect(again.read_at).toBe(at(1));
    expect((await entriesOf(store, id))[0]?.read_at).toBe(at(1));
  });

  test('marking an entry leaves its record unchanged', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    await checkInbox(store);
    const [entry] = await entriesOf(store, id);
    const before = withoutStamp(await store.export());
    clock(1);
    await store.inbox.mark(entry?.id ?? 0, 'read_at', at(1));
    await store.inbox.mark(entry?.id ?? 0, 'dismissed_at', at(1));
    expect(withoutStamp(await store.export())).toEqual(before);
  });

  test('export carries no entries and import opens none', async () => {
    const id = await task('a');
    await blockTask(store, id, 'need a key', 'you');
    await checkInbox(store);
    expect(await store.inbox.listOpen()).toHaveLength(1);
    const document = await store.export();
    expect(Object.keys(document).filter((key) => key.includes('inbox'))).toEqual([]);
    const target = await backend.make();
    try {
      await target.store.import(documentSource(document), { dryRun: false, mode: 'fresh' });
      expect(await target.store.inbox.listOpen()).toEqual([]);
    } finally {
      await target.close();
    }
  });
});
