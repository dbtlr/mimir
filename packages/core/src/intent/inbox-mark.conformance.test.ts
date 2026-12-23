import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import type { BriefPiece } from '@mimir/contract';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import { blockTask, unblockTask, updateProject } from '../mutations';
import type { Store } from '../store';
import { errorOf, sqliteOnly, withoutStamp } from '../testing/conformance';
import type { Instance } from '../testing/conformance';
import { nodeIdOf, projectIdOf } from '../testing/store';
import { checkInbox } from './inbox-check';

/**
 * The Engine's `inboxRead` and `inboxDismiss`: which entry an id names, that a
 * mark keeps its first value and never changes a record, and that a brief's
 * read mark and its entry's move together. One store per case, since every
 * call writes.
 */

const BASE = Date.UTC(2026, 11, 20, 9, 0, 0);
const at = (minute: number): string => new Date(BASE + minute * 60_000).toISOString();
const clock = (minute: number): void => {
  setSystemTime(new Date(BASE + minute * 60_000));
};

const piece: BriefPiece = {
  action_prompt: null,
  action_statement: null,
  brief: 'The work moved.',
  related_records: [],
  theme: 'momentum',
  title: 'Momentum',
};

describe.each(sqliteOnly)('Engine inboxRead and inboxDismiss ($name)', (backend) => {
  let instance: Instance;
  let store: Instance['store'];
  let engine: LocalEngine;
  let phase: string;

  const task = async (title: string): Promise<string> =>
    (await createTask(store, { parentId: await nodeIdOf(store, phase), title })).id;
  const blocked = async (title: string): Promise<string> => {
    const id = await task(title);
    await blockTask(store, id, 'need a key', 'you');
    return id;
  };
  const decision = (question: string, delivery?: string) =>
    engine.decide({
      class: 'other',
      delivery,
      options: ['Yes', 'No'],
      project: 'AAA',
      question,
      recommended: 1,
    });
  const saveBrief = (savedAt: string) =>
    store.briefs.save({
      model: 'writer',
      pageReadAt: at(-5),
      pieces: [piece],
      project: 'AAA',
      savedAt,
    });
  const openEntries = async (kind: string) =>
    (await store.inbox.listOpen()).filter((entry) => entry.kind === kind);

  beforeEach(async () => {
    clock(0);
    instance = await backend.make();
    store = instance.store;
    engine = new LocalEngine(store);
    await createProject(store, { key: 'AAA', name: 'Alpha' });
    await updateProject(store, 'AAA', { briefed: true });
    const init = await createInitiative(store, {
      projectId: await projectIdOf(store, 'AAA'),
      title: 'init',
    });
    const made = await createPhase(store, {
      parentId: await nodeIdOf(store, `AAA-${String(init.seq)}`),
      title: 'phase',
    });
    phase = `AAA-${String(made.seq)}`;
  });
  afterEach(async () => {
    setSystemTime();
    await instance.close();
  });

  test('a task, a delivery, a decision, and a brief each name their entry, and a mark leaves every record unchanged', async () => {
    const id = await blocked('a');
    const stopped = await engine.deliveryCreate({ phase, tasks: [], title: 'stuck' });
    await engine.deliveryBlock({ id: stopped.id, reason: 'CI down' });
    const asked = await decision('Proceed?');
    const brief = await saveBrief(at(-1));
    await engine.inbox({});
    const before = withoutStamp(await store.export());
    clock(1);

    const taskEntry = await engine.inboxRead({ id });
    const delivery = await engine.inboxRead({ id: stopped.id });
    const bundle = await engine.inboxRead({ id: asked.id });
    const dismissed = await engine.inboxDismiss({ id: brief.id });
    const dismissedTask = await engine.inboxDismiss({ id });

    expect(taskEntry).toMatchObject({ kind: 'blocked', read_at: at(1), subject: id });
    expect(delivery).toMatchObject({ kind: 'delivery_stopped', read_at: at(1) });
    expect(bundle).toMatchObject({ decisions: [asked.id], kind: 'decisions', subject: 'AAA' });
    expect(dismissed).toMatchObject({ dismissed_at: at(1), kind: 'brief', read_at: null });
    expect(dismissedTask).toMatchObject({ dismissed_at: at(1), read_at: at(1) });
    // No record's row, history, or updated_at moved; the brief is still unread.
    expect(withoutStamp(await store.export())).toEqual(before);
  });

  test('a mark keeps its first value, and dismiss is allowed on a persistent kind', async () => {
    const id = await blocked('a');
    clock(1);
    const first = await engine.inboxRead({ id });
    clock(2);
    const second = await engine.inboxRead({ id });
    expect(first?.read_at).toBe(at(1));
    expect(second).toEqual(first);
    const stopped = await engine.deliveryCreate({ phase, tasks: [], title: 'stuck' });
    await engine.deliveryBlock({ id: stopped.id, reason: 'CI down' });
    clock(3);
    expect((await engine.inboxDismiss({ id: stopped.id }))?.dismissed_at).toBe(at(3));
    clock(4);
    expect((await engine.inboxDismiss({ id: stopped.id }))?.dismissed_at).toBe(at(3));
  });

  test('a decision id marks the bundle it is in: its delivery, or its project', async () => {
    const run = await engine.deliveryCreate({ phase, tasks: [], title: 'run' });
    const inDelivery = await decision('In the delivery?', run.id);
    const first = await decision('One?');
    const second = await decision('Two?');
    clock(1);

    const delivered = await engine.inboxDismiss({ id: inDelivery.id });
    const bundled = await engine.inboxRead({ id: second.id });

    expect(delivered).toMatchObject({ decisions: [inDelivery.id], subject: run.id });
    expect(bundled).toMatchObject({
      decisions: [first.id, second.id],
      read_at: at(1),
      subject: 'AAA',
    });
    const [bundle] = await openEntries('decisions');
    expect(bundle).toMatchObject({ read_at: at(1), subject: 'AAA' });
    expect(await openEntries('decisions_milestone')).toEqual([]);
  });

  test('a mark whose decision list misses one the bundle holds writes nothing, so the bundle stays listed', async () => {
    const seen = await decision('Seen?');
    await engine.inbox({});
    const unseen = await decision('Recorded after the operator looked?');
    clock(1);

    const read = await engine.inboxRead({ decisions: [seen.id], id: seen.id });
    const dismissed = await engine.inboxDismiss({ decisions: [seen.id], id: seen.id });

    expect(read).toMatchObject({ decisions: [seen.id, unseen.id], read_at: null });
    expect(dismissed).toMatchObject({ dismissed_at: null, read_at: null });
    expect((await engine.inbox({})).map((row) => row.decisions)).toEqual([[seen.id, unseen.id]]);
  });

  test('a mark whose decision list covers the bundle clears it, though the list names more', async () => {
    const settled = await decision('Settled since shown?');
    const first = await decision('One?');
    const second = await decision('Two?');
    await engine.inbox({});
    await engine.confirm({ id: settled.id });
    clock(1);

    const entry = await engine.inboxRead({
      decisions: [settled.id, first.id, second.id],
      id: first.id,
    });

    expect(entry).toMatchObject({ decisions: [first.id, second.id], read_at: at(1) });
    expect(await engine.inbox({})).toEqual([]);
  });

  test('a decision list naming a record that is not a decision, or given for one that is not a bundle, is refused before anything is written', async () => {
    const id = await blocked('a');
    const asked = await decision('Proceed?');

    for (const input of [
      { decisions: [asked.id, id], id: asked.id },
      { decisions: [asked.id], id },
      // An empty list is a list too.
      { decisions: [], id },
    ]) {
      expect((await errorOf(engine.inboxRead(input))).code).toBe('validation');
      expect((await errorOf(engine.inboxDismiss(input))).code).toBe('validation');
    }
    expect(await store.inbox.listOpen()).toEqual([]);
  });

  test('a decision that moves to another delivery as its dismiss starts never marks the bundle it left', async () => {
    const run = await engine.deliveryCreate({ phase, tasks: [], title: 'run' });
    const moving = await decision('Moving?');
    const staying = await decision('Staying?');
    let moved = false;
    const overtaken: Store = {
      ...store,
      inbox: {
        ...store.inbox,
        // The first read of the check, after the call has read the decision it names.
        listOpen: async () => {
          if (!moved) {
            moved = true;
            await engine.decisionUpdate({ delivery: run.id, id: moving.id });
            // Later than the move, so the mark does not tie with the decision joining.
            clock(2);
          }
          return store.inbox.listOpen();
        },
      },
    };
    clock(1);

    const entry = await new LocalEngine(overtaken).inboxDismiss({ id: moving.id });

    expect(entry).toMatchObject({ decisions: [moving.id], dismissed_at: at(2), subject: run.id });
    expect((await engine.inbox({})).map((row) => row.decisions)).toEqual([[staying.id]]);
  });

  test('a decision settled between the check and the mark names no entry', async () => {
    const settled = await decision('Settled in between?');
    await decision('Still open?');
    let calls = 0;
    const overtaken: Store = {
      ...store,
      inbox: {
        ...store.inbox,
        transact: async (fn) => {
          calls += 1;
          // The check is the first transaction, the mark the second.
          if (calls === 2) {
            await engine.confirm({ id: settled.id });
          }
          return store.inbox.transact(fn);
        },
      },
    };
    clock(1);

    expect(await new LocalEngine(overtaken).inboxRead({ id: settled.id })).toBeNull();
    expect((await openEntries('decisions'))[0]?.read_at).toBeNull();
  });

  test('a settled decision names no entry, so the bundle of the others keeps its marks', async () => {
    const settled = await decision('Settled?');
    const pending = await decision('Still open?');
    await engine.confirm({ id: settled.id });
    clock(1);

    expect(await engine.inboxDismiss({ id: settled.id })).toBeNull();
    expect(await engine.inboxRead({ id: settled.id })).toBeNull();

    const [bundle] = await openEntries('decisions');
    expect(bundle).toMatchObject({ dismissed_at: null, read_at: null, subject: 'AAA' });
    expect((await engine.inbox({})).map((row) => row.decisions)).toEqual([[pending.id]]);
  });

  test('a record with no open entry returns null and writes nothing', async () => {
    const none = await task('plain');
    await blocked('listed');
    await engine.inbox({});
    const entries = await store.inbox.listOpen();
    const before = withoutStamp(await store.export());
    clock(1);

    expect(await engine.inboxRead({ id: none })).toBeNull();
    expect(await engine.inboxDismiss({ id: none })).toBeNull();
    expect(await engine.inboxRead({ id: phase })).toBeNull();

    expect(await store.inbox.listOpen()).toEqual(entries);
    expect(withoutStamp(await store.export())).toEqual(before);
  });

  test('a project, seed, or artifact id is refused as the wrong kind before anything is written; an unknown record is not found', async () => {
    await blocked('a');
    const wrong = ['AAA', 'AAA-s1', 'AAA-a1'];
    for (const id of wrong) {
      const refused = await errorOf(engine.inboxRead({ id }));
      expect(refused.code).toBe('validation');
      expect(refused.message).toContain(id);
      expect(refused.hint).toContain('task, delivery, decision, guidance change, or brief');
      expect((await errorOf(engine.inboxDismiss({ id }))).code).toBe('validation');
    }
    expect(await store.inbox.listOpen()).toEqual([]);
    for (const id of ['AAA-99', 'AAA-d9', 'AAA-b9', 'AAA-x9', 'nothing']) {
      expect((await errorOf(engine.inboxRead({ id }))).code).toBe('not_found');
    }
    expect((await errorOf(engine.inboxRead({ id: 'AAA-01' }))).code).toBe('validation');
  });

  test('a brief read through inboxRead sets the brief and its entry together', async () => {
    const brief = await saveBrief(at(-1));
    clock(1);

    const entry = await engine.inboxRead({ id: brief.id });

    expect(entry).toMatchObject({ kind: 'brief', read_at: at(1), subject: brief.id });
    expect((await store.briefs.load(brief.id))?.read_at).toBe(at(1));
    expect((await openEntries('brief'))[0]?.read_at).toBe(at(1));
  });

  test('a brief read through markBriefRead marks its entry too, and runs no check', async () => {
    const brief = await saveBrief(at(-1));
    await checkInbox(store);
    const later = await blocked('after the check');
    clock(1);

    await engine.markBriefRead({ id: brief.id });

    expect((await store.briefs.load(brief.id))?.read_at).toBe(at(1));
    expect((await openEntries('brief'))[0]?.read_at).toBe(at(1));
    // No check ran: the task blocked after it has no entry yet.
    expect((await store.inbox.listOpen()).some((e) => e.subject === later)).toBe(false);
  });

  test('a brief read that finds no entry still marks the brief, and a brief that is not the latest returns null', async () => {
    const older = await saveBrief(at(-2));
    await saveBrief(at(-1));
    clock(1);

    expect(await engine.inboxRead({ id: older.id })).toBeNull();

    expect((await store.briefs.load(older.id))?.read_at).toBe(at(1));
    expect((await openEntries('brief')).map((e) => e.subject)).toEqual(['AAA-b2']);
  });

  test('an entry that ends between the check and the mark returns null and marks nothing', async () => {
    const id = await blocked('a');
    let calls = 0;
    const overtaken: Store = {
      ...store,
      inbox: {
        ...store.inbox,
        transact: async (fn) => {
          calls += 1;
          // The check is the first transaction, the mark the second.
          if (calls === 2) {
            await unblockTask(store, id);
            await checkInbox(store);
          }
          return store.inbox.transact(fn);
        },
      },
    };
    clock(1);

    expect(await new LocalEngine(overtaken).inboxRead({ id })).toBeNull();
    expect(calls).toBe(2);
    expect(await store.inbox.listOpen()).toEqual([]);
  });
});
