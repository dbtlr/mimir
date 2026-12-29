import { afterEach, beforeEach, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import { errorOf, sqliteInstance, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { saveWorkflowAsRead } from './testing/workflow';
import { enableWorkflowForTest } from './testing/workflow-activation';
import { documentSource } from './transfer-source';

const project = 'AUR';
const id = 'AUR-3';
const phase = 'AUR-2';
const choice = {
  action: 'approve',
  merge_by: 'operator',
  method: 'squash',
  target: 'main',
} as const;
let f: Instance;
let engine: LocalEngine;
beforeEach(async () => {
  f = await sqliteInstance();
  engine = new LocalEngine(f.store.withCaller('console'));
  await engine.create({ key: project, name: 'Aurora', type: 'project' });
  await engine.create({ parent: project, title: 'Plan', type: 'initiative' });
  await engine.create({ parent: 'AUR-1', title: 'Import', type: 'phase' });
  await engine.create({
    description: 'Accept empty files',
    parent: phase,
    title: 'Read CSV',
    type: 'task',
  });
});
afterEach(() => f.close());
const on = () => enableWorkflowForTest(f.db, project);
const read = async (key = id) => {
  const pickup = await engine.console.pickup({ id: key });
  if (!pickup) {
    throw new Error('expected an enabled project');
  }
  return pickup;
};
const seen = async (key = id) => ({ id: key, version: (await read(key)).version });
const thread = { environmentId: 'system', threadId: 'thread' };
const approve = async () => engine.console.answerPickup({ ...choice, ...(await seen()) });
const board = async () => withoutStamp(await f.store.export());

test('approval for later and a go-ahead are distinct operator answers and neither starts work', async () => {
  expect(await engine.console.pickup({ id })).toBeNull();
  await on();
  await saveWorkflowAsRead(engine, project);
  const first = await read();
  expect(first.proposal.merge_by).toBe('agent');
  expect(first.agreement.status.merge_by).toBe('operator');
  const saved = await approve();
  expect(saved.approved).toBe(true);
  expect(saved.agreement.status).toMatchObject({ authorized: false, merge_by: 'operator' });
  expect(saved.agreement.agreement?.caller).toBe('console');
  const permit = await engine.console.answerPickup({ action: 'authorize', ...(await seen()) });
  expect(permit.agreement.status.authorized).toBe(true);
  expect((await engine.agreement({ history: true, id })).history?.map((a) => a.action)).toEqual([
    'authorize',
    'approve',
  ]);
  expect((await engine.getNode({ id })).lifecycle).toBe('todo');
});

test('changing the merge owner records the displayed choice and retains a current go-ahead', async () => {
  await on();
  await engine.console.answerPickup({ ...choice, ...(await seen()), action: 'approve_and_start' });
  const saved = await engine.console.answerPickup({
    ...choice,
    ...(await seen()),
    action: 'approve_and_start',
    merge_by: 'agent',
  });
  expect(saved.agreement.agreement?.reply).toBe('Save merge terms');
  expect(saved.agreement.status).toMatchObject({ authorized: true, merge_by: 'agent' });
});

test('legacy evidence never approves or delegates and is no longer offered after confirmation', async () => {
  const content =
    '**Agreement, 2026-12-26.** The user: "Yes"\n\n- Text: `4e7cf22709e3`\n- Merge disposition: agent merges when green';
  await engine.annotate({ content, id });
  await on();
  const before = await board();
  const first = await read();
  expect(first.legacy).toMatchObject({
    fingerprint: '4e7cf22709e3',
    matches: true,
    note: content,
    title: null,
  });
  expect(first.approved).toBe(false);
  expect(first.proposal.merge_by).toBe('operator');
  expect(await board()).toEqual(before);
  await engine.update({ id, title: 'Read JSON' });
  expect((await read()).legacy?.matches).toBe(false);
  await engine.console.answerPickup({
    ...choice,
    ...(await seen()),
    action: 'approve_and_start',
    merge_by: 'agent',
  });
  const now = await read();
  expect(now.legacy).toBeNull();
  expect(now.agreement.status).toMatchObject({ authorized: true, merge_by: 'agent' });
  expect((await engine.getNode({ id })).lifecycle).toBe('todo');
});

test('an old note with explicit task fields can show both versions', async () => {
  await on();
  await engine.annotate({
    content:
      '**Agreement, 2026-11-01.** The user: "Yes"\n\n- Title: Import TSV\n- Description: Keep headers',
    id,
  });
  expect((await read()).legacy).toMatchObject({
    description: 'Keep headers',
    matches: false,
    title: 'Import TSV',
  });
});

test('a legacy fingerprint of a missing description recognizes both historical spellings', async () => {
  await on();
  const task = await engine.create({ parent: phase, title: 'X', type: 'task' });
  for (const stamp of ['7922ca130582', '62d8fe9f6db6']) {
    await engine.annotate({ content: `Agreement\n- Text: ${stamp}`, id: task.id });
    const shown = await read(task.id);
    expect(shown.legacy).toMatchObject({ fingerprint: stamp, matches: true, title: null });
    expect(shown.approved).toBe(false);
    expect(shown.agreement.status.authorized).toBe(false);
  }
});

test('an intervening change of task, proposal or permission invalidates the displayed answer', async () => {
  await on();
  const first = await seen();
  await engine.update({ id, title: 'Read JSON' });
  expect((await errorOf(engine.console.answerPickup({ ...first, ...choice }))).code).toBe(
    'conflict',
  );
  const second = await seen();
  await saveWorkflowAsRead(engine, project);
  expect((await errorOf(engine.console.answerPickup({ ...second, ...choice }))).code).toBe(
    'conflict',
  );
  await approve();
  const third = await seen();
  const { version } = await engine.agreement({ id });
  await engine.recordAgreement({
    action: 'delegate',
    members: [{ id, version }],
    reply: 'You merge',
  });
  const before = await board();
  expect((await errorOf(engine.console.answerPickup({ ...third, action: 'authorize' }))).code).toBe(
    'conflict',
  );
  expect(await board()).toEqual(before);
});

test('only a console caller can use pickup writes', async () => {
  await on();
  const current = await seen();
  const device = new LocalEngine(f.store.withCaller('device:laptop'));
  const before = await board();
  expect((await errorOf(device.console.answerPickup({ ...choice, ...current }))).code).toBe(
    'validation',
  );
  expect((await errorOf(device.console.reservePickup({ ...current, ...thread }))).code).toBe(
    'validation',
  );
  expect(await board()).toEqual(before);
});

test('an unapproved launch only queues grooming', async () => {
  await on();
  const result = await engine.console.reservePickup({ ...(await seen()), ...thread });
  expect(result.purpose).toBe('groom');
  expect((await engine.agreement({ id })).agreement).toBeNull();
  expect(await engine.getNode({ id })).toMatchObject({
    harness: 't3',
    host: 'system',
    lifecycle: 'queued',
    session: 'thread',
  });
  expect((await errorOf(engine.start({ id }))).code).toBe('conflict');
});

test('a confirmed reservation grants permission once, after the recheck, without starting', async () => {
  await on();
  await approve();
  const displayed = await seen();
  expect((await errorOf(engine.start({ id }))).code).toBe('conflict');
  const result = await engine.console.reservePickup({ ...displayed, ...thread, branch: 'fix/csv' });
  expect(result.purpose).toBe('work');
  expect(await engine.getNode({ id })).toMatchObject({
    branch: 'fix/csv',
    lifecycle: 'queued',
    session: 'thread',
  });
  expect((await engine.agreement({ id })).status.authorized).toBe(true);
  expect((await engine.start({ id })).lifecycle).toBe('in_progress');
});

test('edits and competing reservations never grant permission or replace the owner', async () => {
  await on();
  await approve();
  const current = await seen();
  await engine.update({ id, title: 'Changed' });
  const reserve = () => engine.console.reservePickup({ ...current, ...thread });
  expect((await errorOf(reserve())).code).toBe('conflict');
  await engine.update({ id, title: 'Read CSV' });
  await engine.queue({ harness: 't3', id, session: 'other' });
  const before = await board();
  await errorOf(reserve());
  expect(await board()).toEqual(before);
  expect((await read()).agreement.status.authorized).toBe(false);
});

test('a failed permission write rolls the reservation and its history back', async () => {
  await on();
  await approve();
  const store = f.store.withCaller('console');
  const broken = new LocalEngine({
    ...store,
    transact: (fn) =>
      store.transact((w) =>
        fn({
          ...w,
          insertAgreement: async () => {
            throw new Error('write failed');
          },
        }),
      ),
  });
  const before = await board();
  const input = { ...thread, ...(await seen()) };
  expect(broken.console.reservePickup(input)).rejects.toThrow('write failed');
  expect(await board()).toEqual(before);
});

test.each(['console', 'T3'])(
  'permission from %s leaves a separate sibling answer intact',
  async (via) => {
    await on();
    const other = (await engine.create({ parent: phase, title: 'Help', type: 'task' })).id;
    const member = async (key: string) => ({
      id: key,
      version: (await engine.agreement({ id: key })).version,
    });
    const terms = { ...choice, reply: 'Yes', terms: 'Test the import' };
    await engine.recordAgreement({
      ...terms,
      members: [await member(other), await member(id)],
      merge_by: 'agent',
    });
    await engine.recordAgreement({ ...terms, members: [await member(other)], target: 'next' });
    const before = await engine.agreement({ history: true, id: other });
    expect((await read()).approved).toBe(true);
    if (via === 'T3') {
      await engine.console.reservePickup({ ...(await seen()), ...thread });
    } else {
      await engine.console.answerPickup({ action: 'authorize', ...(await seen()) });
    }
    expect(await engine.agreement({ history: true, id: other })).toEqual(before);
    expect(await engine.agreement({ id })).toMatchObject({
      group_current: false,
      status: { authorized: true, merge_by: 'operator' },
    });
    expect((await engine.start({ id })).lifecycle).toBe('in_progress');
  },
);

test('a later go-ahead names the member who may start, including after transfer', async () => {
  await on();
  const other = (await engine.create({ parent: phase, title: 'Help', type: 'task' })).id;
  const members = await Promise.all(
    [id, other].map(async (key) => ({
      id: key,
      version: (await engine.agreement({ id: key })).version,
    })),
  );
  await engine.recordAgreement({
    ...choice,
    members,
    merge_by: 'agent',
    reply: 'Approve for later',
    terms: 'One PR',
  });
  await engine.update({ id, title: 'Change the import' });
  await engine.console.answerPickup({ action: 'approve', ...(await seen()) });
  const granted = await engine.console.answerPickup({
    action: 'authorize',
    ...(await seen(other)),
  });
  expect(granted.agreement.agreement).toMatchObject({
    action: 'authorize',
    member_only: other,
    merge_by: 'operator',
  });
  expect(granted.agreement.group_current).toBe(false);
  expect((await read()).agreement.status).toMatchObject({ authorized: false, state: 'current' });
  expect((await errorOf(engine.start({ id }))).code).toBe('conflict');
  const copy = await sqliteInstance();
  try {
    await copy.store.import(documentSource(await f.store.export()), {
      dryRun: false,
      mode: 'fresh',
    });
    const restored = new LocalEngine(copy.store.withCaller('console'));
    expect(await restored.agreement({ id: other })).toEqual(granted.agreement);
    expect((await restored.agreement({ id })).status.authorized).toBe(false);
  } finally {
    await copy.close();
  }
  expect((await engine.start({ id: other })).lifecycle).toBe('in_progress');
});

test('a member answer grants no other permissions and holds the group merge for confirmation', async () => {
  await on();
  const other = (await engine.create({ parent: phase, title: 'Help', type: 'task' })).id;
  const terms = 'Ship these together';
  const { id: delivery } = await engine.deliveryCreate({
    agreement: terms,
    phase,
    tasks: [id, other],
    title: 'Import files',
  });
  const members = [];
  for (const key of [id, other]) {
    members.push({ id: key, version: (await engine.agreement({ id: key })).version });
  }
  await engine.recordAgreement({
    ...choice,
    delivery,
    members,
    merge_by: 'agent',
    reply: 'Yes',
    terms,
  });
  await engine.update({ id, title: 'New import' });
  const first = await read();
  expect(first.shared).toBe(true);
  expect(first.group_title).toBe('Import files');
  const refreshed = await engine.console.answerPickup({
    action: 'approve_and_start',
    ...(await seen()),
  });
  expect(refreshed.agreement.status).toMatchObject({ authorized: true, merge_by: 'operator' });
  expect((await read(other)).agreement.status).toMatchObject({
    authorized: false,
    state: 'current',
  });
  const group = await engine.agreement({ id: delivery });
  expect(group.group_current).toBe(false);
  expect(group.status.merge_by).toBe('operator');
  expect((await engine.start({ id })).lifecycle).toBe('in_progress');
});
