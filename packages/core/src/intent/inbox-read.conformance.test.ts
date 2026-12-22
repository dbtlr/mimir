import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import { blockTask, depend, groomTasks, updateNode } from '../mutations';
import { errorOf, sqliteOnly } from '../testing/conformance';
import type { Instance } from '../testing/conformance';
import { nodeIdOf, projectIdOf } from '../testing/store';

/**
 * The Engine's `inbox` read: a first read runs the check and opens the entries,
 * then lists them in kind order. One store per case, since every read writes.
 */

const BASE = Date.UTC(2026, 11, 20, 9, 0, 0);
const clock = (minute: number): void => {
  setSystemTime(new Date(BASE + minute * 60_000));
};

async function phaseOf(store: Instance['store'], key: string): Promise<string> {
  await createProject(store, { key, name: `${key} project` });
  const init = await createInitiative(store, {
    projectId: await projectIdOf(store, key),
    title: 'init',
  });
  const phase = await createPhase(store, {
    parentId: await nodeIdOf(store, `${key}-${String(init.seq)}`),
    title: 'phase',
  });
  return `${key}-${String(phase.seq)}`;
}

describe.each(sqliteOnly)('Engine inbox ($name)', (backend) => {
  let instance: Instance;
  let store: Instance['store'];
  let engine: LocalEngine;
  let aaa: string;
  let bbb: string;

  const task = async (phase: string, title: string): Promise<string> =>
    (await createTask(store, { parentId: await nodeIdOf(store, phase), title })).id;

  beforeEach(async () => {
    clock(0);
    instance = await backend.make();
    store = instance.store;
    engine = new LocalEngine(store);
    aaa = await phaseOf(store, 'AAA');
    bbb = await phaseOf(store, 'BBB');
  });
  afterEach(async () => {
    setSystemTime();
    await instance.close();
  });

  test('a first read opens the entries and lists them in kind order, awaiting needs-answers last, newest first', async () => {
    const holding = await task(aaa, 'urgent');
    await updateNode(store, holding, { priority: 'p0' });
    await blockTask(store, holding, 'need a key', 'you');
    const plain = await task(aaa, 'plain');
    await blockTask(store, plain, 'need a key', 'you');
    const stopped = await engine.deliveryCreate({ phase: aaa, tasks: [], title: 'stuck' });
    await engine.deliveryBlock({ id: stopped.id, reason: 'CI down' });
    const prereq = await task(bbb, 'prerequisite');
    const waiting = await task(bbb, 'waiting on it');
    await depend(store, waiting, [prereq]);
    const first = await task(bbb, 'first question');
    await groomTasks(store, [waiting, first], 'needs_answers', 'Which API?');
    expect(await store.inbox.listOpen()).toEqual([]);

    const rows = await engine.inbox({});

    expect(rows.map((r) => [r.kind, r.subject])).toEqual([
      ['blocked_holding', holding],
      ['blocked', plain],
      ['delivery_stopped', stopped.id],
      // Not awaiting first, then the awaiting task, though both began in the same check.
      ['needs_answers', first],
      ['needs_answers', waiting],
    ]);
    expect(rows.map((r) => r.awaiting)).toEqual([undefined, undefined, undefined, false, true]);
    expect(rows[0]).toMatchObject({
      clearing: 'persistent',
      project: 'AAA',
      read_at: null,
      title: 'urgent',
    });
    expect(rows[2]?.title).toBe('stuck');
    expect(await store.inbox.listOpen()).toHaveLength(5);

    // A later entry of the same kind sorts ahead of an older one.
    clock(5);
    const newer = await task(aaa, 'newer');
    await blockTask(store, newer, 'need a key', 'you');
    const again = await engine.inbox({});
    expect(again.filter((r) => r.kind === 'blocked').map((r) => r.subject)).toEqual([newer, plain]);
  });

  test('a title that holds a line break lists as one line', async () => {
    const id = await task(aaa, 'line one\nline two');
    await blockTask(store, id, 'need a key', 'you');
    const rows = await engine.inbox({});
    expect(rows.map((row) => [row.subject, row.title])).toEqual([[id, 'line one line two']]);
  });

  test('a dismissed entry and a read entry of a read-clearing kind are absent; a read persistent entry stays', async () => {
    const holding = await task(aaa, 'urgent');
    await updateNode(store, holding, { priority: 'p0' });
    await blockTask(store, holding, 'need a key', 'you');
    const plain = await task(aaa, 'plain');
    await blockTask(store, plain, 'need a key', 'you');
    const dismissed = await task(aaa, 'dismissed');
    await blockTask(store, dismissed, 'need a key', 'you');
    await engine.inbox({});
    clock(1);
    const idOf = async (subject: string): Promise<number> => {
      const entry = (await store.inbox.listOpen()).find((e) => e.subject === subject);
      return entry?.id ?? 0;
    };
    await store.inbox.mark(await idOf(holding), 'read_at', new Date().toISOString());
    await store.inbox.mark(await idOf(plain), 'read_at', new Date().toISOString());
    await store.inbox.mark(await idOf(dismissed), 'dismissed_at', new Date().toISOString());

    const rows = await engine.inbox({});

    expect(rows.map((r) => r.subject)).toEqual([holding]);
    expect(rows[0]?.read_at).toBe(new Date(BASE + 60_000).toISOString());
  });

  test('a project narrows the rows but the check reconciles every project; a bundle carries its decision ids', async () => {
    const plain = await task(aaa, 'plain');
    await blockTask(store, plain, 'need a key', 'you');
    const other = await task(bbb, 'other');
    await blockTask(store, other, 'need a key', 'you');
    const decision = await engine.decide({
      class: 'other',
      options: ['Yes', 'No'],
      project: 'BBB',
      question: 'Proceed?',
      recommended: 1,
    });

    const rows = await engine.inbox({ project: 'BBB' });

    expect(rows.map((r) => [r.kind, r.project])).toEqual([
      ['blocked', 'BBB'],
      ['decisions', 'BBB'],
    ]);
    // A bundle with no delivery is titled by its project, and lists the ids to read.
    expect(rows[1]).toMatchObject({ decisions: [decision.id], title: 'BBB project' });
    expect(await store.inbox.listOpen()).toHaveLength(3);
    expect((await errorOf(engine.inbox({ project: 'NOPE' }))).code).toBe('not_found');
  });

  test("a bundle whose last decision settles as it is read is left out, and its delivery's stop stays", async () => {
    const run = await engine.deliveryCreate({ phase: aaa, tasks: [], title: 'run' });
    const only = await engine.decide({
      class: 'other',
      delivery: run.id,
      options: ['Yes', 'No'],
      question: 'Proceed?',
      recommended: 1,
    });
    await engine.deliveryBlock({ id: run.id, reason: 'CI down' });
    await engine.inbox({});
    // The decision is settled after the read's check and before it loads the board.
    const settling = new LocalEngine({
      ...store,
      inbox: {
        ...store.inbox,
        transact: async (fn) => {
          const checked = await store.inbox.transact(fn);
          await engine.confirm({ id: only.id });
          return checked;
        },
      },
    });

    // The bundle's subject is its delivery's id, which names the stop: a row
    // listing no decision would send a mark to the stop instead.
    const rows = await settling.inbox({});
    expect(rows.map((r) => [r.kind, r.subject])).toEqual([['delivery_stopped', run.id]]);
  });

  test('an entry that took over from a lighter kind names it, even when the lighter entry was dismissed', async () => {
    const stuck = await task(aaa, 'stuck');
    const urgent = await task(aaa, 'urgent from the start');
    await updateNode(store, urgent, { priority: 'p0' });
    await blockTask(store, stuck, 'need a key', 'you');
    await blockTask(store, urgent, 'need a key', 'you');
    const before = await engine.inbox({});
    expect(before.map((r) => r.replaced_kind)).toEqual([undefined, undefined]);
    await engine.inboxDismiss({ id: stuck });

    clock(1);
    await updateNode(store, stuck, { priority: 'p1' });
    const after = await engine.inbox({});

    expect(after.map((r) => [r.subject, r.kind, r.replaced_kind])).toEqual([
      [stuck, 'blocked_holding', 'blocked'],
      [urgent, 'blocked_holding', undefined],
    ]);
    // A later check keeps the answer: it comes from the stored entries.
    clock(2);
    expect((await engine.inbox({}))[0]?.replaced_kind).toBe('blocked');
  });
});
