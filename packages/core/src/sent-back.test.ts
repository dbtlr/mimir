import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { NodeView } from '@mimir/contract';

import { LocalEngine } from './engine';
import { nodeToWire } from './format';
import { createSqliteTestStore } from './store-sqlite/testing';

/**
 * `getNode` on a task put back to work (MMR-1177): it says whether the task was
 * returned or reopened, when, and why, for as long as the task stays in progress.
 */
describe('a task put back to work', () => {
  let h: Awaited<ReturnType<typeof createSqliteTestStore>>;
  let e: LocalEngine;
  let root: string;

  beforeAll(async () => {
    h = await createSqliteTestStore();
    e = new LocalEngine(h.store);
    await e.create({ key: 'RET', name: 'Returns', type: 'project' });
    root = (await e.create({ parent: 'RET', title: 'Plan', type: 'initiative' })).id;
  });
  afterAll(async () => {
    await h.close();
  });

  const started = async () => {
    const { id } = await e.create({ parent: root, title: 'Work', type: 'task' });
    await e.start({ id });
    return id;
  };
  const returned = async (reason?: string) => {
    const id = await started();
    await e.submit({ id });
    await e.return({ id, reason });
    return id;
  };
  const sentBack = async (id: string) => (await e.getNode({ id })).sentBack;

  test('a return from review says when and why, whatever facets the read names', async () => {
    const id = await returned('Cover the empty case');
    const { history } = await e.getNode({ facets: ['history'], id });
    const expected = {
      action: 'return' as const,
      at: history?.at(-1)?.at ?? new Date(0),
      reason: 'Cover the empty case',
    };
    expect(await sentBack(id)).toEqual(expected);
    expect((await e.getNode({ facets: [], id })).sentBack).toEqual(expected);
  });

  test('a return from staged, and a reopen from done or abandoned, each name their verb', async () => {
    const staged = await started();
    await e.submit({ id: staged });
    await e.stage({ id: staged });
    await e.return({ id: staged, reason: 'Fails on main' });
    expect(await sentBack(staged)).toMatchObject({ action: 'return', reason: 'Fails on main' });

    const done = await started();
    await e.done({ id: done });
    await e.reopen({ id: done, reason: 'Missed a case' });
    expect(await sentBack(done)).toMatchObject({ action: 'reopen', reason: 'Missed a case' });

    const abandoned = await started();
    await e.abandon({ id: abandoned });
    await e.reopen({ id: abandoned, reason: 'Wanted after all' });
    expect(await sentBack(abandoned)).toMatchObject({
      action: 'reopen',
      reason: 'Wanted after all',
    });
  });

  test('a missing or blank reason reads as null', async () => {
    expect(await sentBack(await returned())).toMatchObject({ action: 'return', reason: null });
    expect(await sentBack(await returned(' \n'))).toMatchObject({ reason: null });
  });

  test('notes, holds, and a new session leave it; the next submit takes it away', async () => {
    const id = await returned('First round');
    await e.annotate({ content: 'On it', id });
    await e.update({ id, session: 'next-session' });
    await e.block({ id, reason: 'Which zone?' });
    expect(await sentBack(id)).toMatchObject({ reason: 'First round' });
    await e.unblock({ id });
    expect(await sentBack(id)).toMatchObject({ reason: 'First round' });

    await e.submit({ id });
    expect(await e.getNode({ id })).not.toHaveProperty('sentBack');

    await e.return({ id, reason: 'Second round' });
    expect(await sentBack(id)).toMatchObject({ reason: 'Second round' });
  });

  test('a task only started, and a container, carry no key', async () => {
    expect(await e.getNode({ id: await started() })).not.toHaveProperty('sentBack');
    expect(await e.getNode({ id: root })).not.toHaveProperty('sentBack');
  });

  // An import keeps a history row's time as it stood, which a default read must survive.
  test('an imported time reads as its UTC instant, and as the last update when it is none', async () => {
    const id = await returned('Imported');
    const stamp = (at: string) =>
      h.db.updateTable('transition_log').set({ at }).where('node_id', '=', id).execute();

    await stamp('2026-12-27T09:00:00+01:00');
    expect((await sentBack(id))?.at).toEqual(new Date('2026-12-27T08:00:00.000Z'));

    await stamp('');
    const node = await e.getNode({ id });
    expect(node.sentBack?.at).toEqual(node.updatedAt);
  });

  test('JSON carries it as sent_back', () => {
    const view: NodeView = {
      createdAt: '2026-12-27T08:00:00.000Z',
      id: 'RET-9',
      parent: null,
      sentBack: { action: 'return', at: '2026-12-27T09:00:00.000Z', reason: null },
      status: 'in_progress',
      title: 'Work',
      type: 'task',
      updatedAt: '2026-12-27T09:00:00.000Z',
    };
    expect(nodeToWire(view).sent_back).toEqual({
      action: 'return',
      at: '2026-12-27T09:00:00.000Z',
      reason: null,
    });
  });
});
