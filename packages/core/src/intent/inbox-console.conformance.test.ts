import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createInitiative, createPhase, createProject, createTask } from '../create';
import { LocalEngine } from '../engine';
import { blockTask, depend, groomTasks, updateNode, updateProject } from '../mutations';
import { errorOf, sqliteOnly } from '../testing/conformance';
import type { Instance } from '../testing/conformance';
import { nodeIdOf, projectIdOf } from '../testing/store';

/**
 * The Engine's `console.inbox` read: the facts it adds to each inbox row. The
 * rows, their order, and what is listed are `inbox`'s, proved in
 * inbox-read.conformance.test.ts.
 */

describe.each(sqliteOnly)('Engine console.inbox ($name)', (backend) => {
  let instance: Instance;
  let store: Instance['store'];
  let engine: LocalEngine;
  let initiative: string;
  let phase: string;

  const phaseOf = async (title: string): Promise<string> => {
    const made = await createPhase(store, {
      parentId: await nodeIdOf(store, initiative),
      title,
    });
    return `AAA-${String(made.seq)}`;
  };
  const task = async (title: string, parent = phase): Promise<string> =>
    (await createTask(store, { parentId: await nodeIdOf(store, parent), title })).id;
  const blocked = async (title: string): Promise<string> => {
    const id = await task(title);
    await blockTask(store, id, `${title} needs a key`, 'you');
    return id;
  };
  const rowOf = async (subject: string) =>
    (await engine.console.inbox({})).find((row) => row.subject === subject);

  beforeEach(async () => {
    instance = await backend.make();
    store = instance.store;
    engine = new LocalEngine(store);
    await createProject(store, { key: 'AAA', name: 'Alpha' });
    const made = await createInitiative(store, {
      projectId: await projectIdOf(store, 'AAA'),
      title: 'init',
    });
    initiative = `AAA-${String(made.seq)}`;
    phase = await phaseOf('phase');
  });
  afterEach(async () => {
    await instance.close();
  });

  test('rows are the inbox rows in its order, each naming its project', async () => {
    await blocked('one');
    await blocked('two');
    const rows = await engine.console.inbox({});
    expect(rows).toMatchObject(await engine.inbox({}));
    expect(rows.map((row) => row.project_name)).toEqual(['Alpha', 'Alpha']);
  });

  test('a blocked task carries its reason, and only a holding one the tasks it holds up', async () => {
    const plain = await blocked('plain');
    const holding = await blocked('holding');
    // A task, and a phase that stands for its unfinished tasks; one is reached both ways.
    const direct = await task('direct');
    await depend(store, direct, [holding]);
    const later = await phaseOf('later');
    const under = await task('under', later);
    const both = await task('both', later);
    const finished = await task('finished', later);
    await engine.abandon({ id: finished, reason: 'not needed' });
    await depend(store, later, [holding]);
    await depend(store, both, [holding]);

    expect(await rowOf(plain)).toMatchObject({ kind: 'blocked', reason: 'plain needs a key' });
    expect(await rowOf(plain)).not.toHaveProperty('held_up');
    const row = await rowOf(holding);
    expect(row).toMatchObject({ kind: 'blocked_holding', reason: 'holding needs a key' });
    expect(row?.held_up?.toSorted()).toEqual([direct, under, both].toSorted());
  });

  test('a task holds up the dependents of its ancestors, and none when only its priority holds work up', async () => {
    const early = await phaseOf('early');
    const inherited = await task('inherited', early);
    await blockTask(store, inherited, 'need a key', 'you');
    const after = await task('after the phase');
    await depend(store, after, [early]);
    const urgent = await blocked('urgent');
    await updateNode(store, urgent, { priority: 'p0' });

    expect((await rowOf(inherited))?.held_up).toEqual([after]);
    expect(await rowOf(urgent)).toMatchObject({ held_up: [], kind: 'blocked_holding' });
  });

  test('a stopped delivery carries its reason', async () => {
    const stopped = await engine.deliveryCreate({ phase, tasks: [], title: 'stuck' });
    await engine.deliveryBlock({ id: stopped.id, reason: 'CI down' });
    expect(await rowOf(stopped.id)).toMatchObject({ kind: 'delivery_stopped', reason: 'CI down' });
  });

  test('a decisions bundle carries its distinct live linked tasks', async () => {
    const shared = await task('shared');
    const other = await task('other');
    const dropped = await task('dropped');
    const decide = (tasks: string[]) =>
      engine.decide({
        class: 'other',
        options: ['Yes', 'No'],
        project: 'AAA',
        question: 'Proceed?',
        recommended: 1,
        tasks,
      });
    await decide([shared, dropped]);
    await decide([shared, other]);
    await engine.abandon({ id: dropped, reason: 'not needed' });

    const row = await rowOf('AAA');
    expect(row?.decisions).toHaveLength(2);
    expect(row?.tasks?.toSorted()).toEqual([shared, other].toSorted());
  });

  test('a bundle whose last decision settles as it is read still says it is a bundle', async () => {
    const run = await engine.deliveryCreate({ phase, tasks: [], title: 'run' });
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

    const row = (await settling.console.inbox({})).find((r) => r.kind === 'decisions');
    expect(row).toMatchObject({ decisions: [], subject: run.id });
    // Its delivery's id names the stop, so a mark that lists no decision is refused.
    expect(
      await errorOf(engine.inboxDismiss({ decisions: row?.decisions, id: run.id })),
    ).toMatchObject({ code: 'validation' });
  });

  test('a question carries its latest note and the prerequisites it waits on', async () => {
    const prerequisite = await task('prerequisite');
    const waiting = await task('waiting');
    const bare = await task('bare');
    await depend(store, waiting, [prerequisite]);
    await groomTasks(store, [waiting], 'needs_answers', 'An older question?');
    await engine.annotate({ content: 'Which API?', id: waiting });
    await groomTasks(store, [bare], 'needs_answers', 'Which host?');

    expect(await rowOf(waiting)).toMatchObject({
      awaiting_on: [prerequisite],
      question: 'Which API?',
    });
    expect(await rowOf(bare)).toMatchObject({ awaiting_on: [], question: 'Which host?' });
  });

  test('a brief carries how many pieces it has', async () => {
    await updateProject(store, 'AAA', { briefed: true });
    const piece = {
      action_prompt: null,
      action_statement: null,
      brief: 'The work moved.',
      related_records: [],
      theme: 'momentum' as const,
      title: 'Momentum',
    };
    const brief = await store.briefs.save({
      model: 'writer',
      pageReadAt: new Date().toISOString(),
      pieces: [piece, { ...piece, title: 'Again' }],
      project: 'AAA',
    });
    expect(await rowOf(brief.id)).toMatchObject({ kind: 'brief', pieces: 2 });
  });
});
