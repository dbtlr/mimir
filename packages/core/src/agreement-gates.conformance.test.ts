import { afterEach, beforeEach, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import { errorOf, sqliteInstance, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { approveGuidanceChange, checkTaskAsRead } from './testing/guidance';
import { addingRule } from './testing/guidance-board';
import { enableWorkflowForTest } from './testing/workflow-activation';

let fixture: Instance;
let engine: LocalEngine;
const project = 'AUR';
const id = 'AUR-3';
const phase = 'AUR-2';
const terms = 'Check the import and the report';
const on = () => enableWorkflowForTest(fixture.db, project);
const edit = () => engine.update({ id, title: 'Read JSON' });
const undo = () => engine.update({ id, title: 'Read CSV' });
beforeEach(async () => {
  fixture = await sqliteInstance();
  engine = new LocalEngine(fixture.store.withCaller('device:laptop'));
  await engine.create({ key: project, name: 'Aurora', type: 'project' });
  await engine.create({ parent: project, title: 'File support', type: 'initiative' });
  await engine.create({ parent: 'AUR-1', title: 'Import', type: 'phase' });
  await engine.create({ parent: phase, title: 'Read CSV', type: 'task' });
});
afterEach(() => fixture.close());

async function approve(ids = [id], authorize = ids, delivery?: string) {
  const members = [];
  for (const key of ids) {
    const { version } = await engine.agreement({ id: key });
    members.push({ id: key, version });
  }
  return engine.recordAgreement({
    action: 'approve',
    authorize,
    delivery,
    members,
    method: 'squash',
    reply: 'Agreed',
    target: 'main',
    terms,
  });
}

async function refused(call: () => Promise<unknown>, ...mentions: string[]) {
  const before = withoutStamp(await fixture.store.export());
  const error = await errorOf(call());
  expect(error.code).toBe('conflict');
  expect(error.hint).toBeTruthy();
  for (const term of mentions) {
    expect(error.message).toContain(term);
  }
  expect(withoutStamp(await fixture.store.export())).toEqual(before);
}

async function addRule() {
  const change = await engine.guidanceOpen({
    drafts: [addingRule('check input')],
    project,
    reason: 'quality',
    session: 'one',
    title: 'Input',
  });
  await approveGuidanceChange(fixture, change.id);
}
const stage = async (key: string) => {
  await engine.start({ id: key });
  await engine.submit({ id: key });
  await engine.stage({ id: key });
};

test('queue reserves without approval, and a later permission follows the approved work', async () => {
  await on();
  await engine.queue({ harness: 't3', id, session: 'one' });
  await refused(() => engine.start({ id }), id, 'approval');
  await approve([id], []);
  await refused(() => engine.start({ id }), id, 'permission');
  const { version } = await engine.agreement({ id });
  await engine.recordAgreement({
    action: 'authorize',
    authorize: [id],
    members: [{ id, version }],
    reply: 'Begin',
  });
  await edit();
  await refused(() => engine.start({ id }), id, 'approval');
  await undo();
  const replacement = new LocalEngine(fixture.store.withCaller('device:other'));
  expect((await replacement.start({ id })).lifecycle).toBe('in_progress');
});

test('an edit holds review and staging without losing work, including after return', async () => {
  await on();
  await approve();
  await engine.start({ id });
  await edit();
  await refused(() => engine.submit({ id }), id);
  await approve([id], []);
  await engine.submit({ id });
  await undo();
  await refused(() => engine.stage({ id }), id);
  await engine.return({ id });
  await refused(() => engine.submit({ id }), id);
  await refused(() => engine.done({ id }), id);
  await approve([id], []);
  await engine.submit({ id });
  expect((await engine.stage({ id })).lifecycle).toBe('staged');
});

test.each(['todo', 'queued', 'in_progress'] as const)(
  'direct completion from %s needs a go-ahead',
  async (source) => {
    if (source === 'queued') {
      await engine.queue({ harness: 't3', id, session: 'one' });
    }
    if (source === 'in_progress') {
      await engine.start({ id });
    }
    await on();
    await refused(() => engine.done({ id }), id, 'approval');
    await approve([id], []);
    await refused(() => engine.done({ id }), id, 'permission');
    await approve();
    expect((await engine.done({ id })).lifecycle).toBe('done');
  },
);

test.each(['done', 'abandoned'] as const)(
  'reopening from %s requires approval and permission and honors undo',
  async (state) => {
    if (state === 'done') {
      await engine.done({ id });
    } else {
      await engine.abandon({ id, reason: 'Deferred' });
    }
    await on();
    await refused(() => engine.reopen({ id }), id);
    await approve([id], []);
    await refused(() => engine.reopen({ id }), id, 'permission');
    await approve();
    await edit();
    await refused(() => engine.reopen({ id }), id);
    await undo();
    expect((await engine.reopen({ id })).lifecycle).toBe('in_progress');
  },
);

test('guidance and agreement remain independent when both apply', async () => {
  await on();
  await addRule();
  await checkTaskAsRead(engine, id);
  await refused(() => engine.start({ id }), id, 'approval');
  await approve();
  await engine.start({ id });
  await engine.submit({ id });
  await engine.stage({ id });
  await edit();
  await addRule();
  const done = await engine.done({ id });
  expect(done.agreement_changes).toContain(id);
  expect(done.rule_changes?.[0]?.task).toBe(id);
  const row = (await engine.getNode({ facets: ['history'], id })).history?.find(
    (t) => t.to === 'done',
  );
  expect(row?.reason).toContain('agreement');
  expect(row?.reason).toContain('rules');
});

test('late changes after submission are recorded when the work is closed', async () => {
  await on();
  await approve();
  await engine.start({ id });
  await engine.submit({ id });
  await edit();
  expect(await engine.done({ id })).toMatchObject({ agreement_changes: [id], lifecycle: 'done' });
  const row = (await engine.getNode({ facets: ['history'], id })).history?.find(
    (t) => t.to === 'done',
  );
  expect(row?.reason).toContain(id);
});

test('group readiness needs the full approved staged set without holds or provisional answers', async () => {
  await on();
  const { id: second } = await engine.create({
    parent: phase,
    title: 'Write report',
    type: 'task',
  });
  const ids = [id, second];
  await approve(ids);
  const { id: delivery } = await engine.deliveryCreate({
    agreement: terms,
    phase,
    tasks: ids,
    title: 'Files',
  });
  await engine.deliveryStart({ id: delivery });
  const submit = () => engine.deliverySubmit({ id: delivery });
  const ask = (scope: string, kind: 'architecture' | 'product' | 'other') =>
    engine.decide({
      class: kind,
      delivery: scope,
      options: ['Yes', 'No'],
      project,
      question: 'Publish?',
      recommended: 1,
    });
  const other = await engine.deliveryCreate({ phase, tasks: [], title: 'Future' });
  await ask(other.id, 'other');
  const decisions = [];
  for (const kind of ['architecture', 'product', 'other'] as const) {
    decisions.push((await ask(delivery, kind)).id);
  }
  await stage(id);
  await refused(submit, second, ...decisions);
  await stage(second);
  await engine.block({ id, reason: 'Wait' });
  await refused(submit, id, ...decisions);
  await engine.unblock({ id });
  await refused(submit, ...decisions);
  for (const key of decisions.slice(0, 2)) {
    await engine.confirm({ id: key });
  }
  await engine.overturn({ id: decisions[2] ?? '', note: 'Changed', option: 2 });
  await edit();
  await refused(submit, id);
  await undo();
  await engine.deliveryUpdate({ agreement: 'New terms', id: delivery });
  await refused(submit, 'terms');
  await engine.deliveryUpdate({ agreement: terms, id: delivery });
  expect((await submit()).lifecycle).toBe('milestone');
  await edit();
  await engine.deliveryUpdate({ id: delivery, time_cap_minutes: 45 });
  await addRule();
  const landed = await engine.deliveryLand({ id: delivery });
  expect(landed.agreement_changes).toEqual([id, 'time limit']);
  expect(landed.rule_changes.map((m) => m.task)).toEqual(ids);
  expect(landed.history.at(-1)?.reason).toContain('time limit');
  expect(landed.history.at(-1)?.reason).toContain('rules');
  for (const key of ids) {
    expect((await engine.getNode({ id: key })).lifecycle).toBe('done');
  }
});

test('independent work can proceed but edits to shared terms hold even review', async () => {
  await on();
  const ids = [id];
  for (const title of ['Validate rows', 'Write help']) {
    ids.push((await engine.create({ parent: phase, title, type: 'task' })).id);
  }
  await engine.depend({ id: 'AUR-4', on: [id] });
  const { id: delivery } = await engine.deliveryCreate({
    agreement: terms,
    phase,
    tasks: ids,
    title: 'Files',
  });
  await approve(ids, ids, delivery);
  await engine.deliveryStart({ id: delivery });
  await edit();
  await refused(() => engine.start({ id: 'AUR-4' }), id);
  const help = { id: 'AUR-5' };
  await engine.start(help);
  await engine.deliveryUpdate({ agreement: 'Different checks', id: delivery });
  await refused(() => engine.submit(help), 'terms');
  await engine.deliveryUpdate({ agreement: terms, id: delivery });
  await engine.submit(help);
  expect((await engine.stage(help)).lifecycle).toBe('staged');
});

test('an enabled group cannot submit an empty, unapproved or reduced set', async () => {
  const { id: second } = await engine.create({
    parent: phase,
    title: 'Write report',
    type: 'task',
  });
  const { id: delivery } = await engine.deliveryCreate({
    agreement: terms,
    phase,
    tasks: [id, second],
    title: 'Files',
  });
  await engine.deliveryStart({ id: delivery });
  await on();
  const submit = () => engine.deliverySubmit({ id: delivery });
  await refused(submit, 'approval');
  await approve([id, second]);
  await engine.update({ delivery: null, id: second });
  await refused(submit, 'membership');
  await engine.update({ delivery: null, id });
  await refused(submit, 'member');
});

test('a fresh standalone answer can reopen a landed member without rejoining its delivery', async () => {
  await on();
  const { id: delivery } = await engine.deliveryCreate({
    agreement: terms,
    phase,
    tasks: [id],
    title: 'Files',
  });
  await approve([id], [id], delivery);
  const { version } = await engine.agreement({ id });
  await engine.recordAgreement({
    action: 'delegate',
    members: [{ id, version }],
    reply: 'Merge this delivery when green',
  });
  await engine.deliveryStart({ id: delivery });
  await stage(id);
  await engine.deliverySubmit({ id: delivery });
  await engine.deliveryLand({ id: delivery });
  const landed = await engine.getDelivery({ id: delivery });
  await refused(() => engine.reopen({ id }), id, 'membership');
  await approve([id], []);
  await refused(() => engine.reopen({ id }), id, 'permission');
  await approve();
  const answer = await engine.agreement({ id });
  expect(answer.status).toMatchObject({ authorized: true, merge_by: 'operator', state: 'current' });
  expect(answer.live).toBeUndefined();
  expect((await engine.getNode({ id })).delivery).toBe(delivery);
  expect(await engine.reopen({ id })).toMatchObject({ delivery: null, lifecycle: 'in_progress' });
  // Elapsed time is computed at each read, even after landing.
  expect(await engine.getDelivery({ id: delivery })).toEqual({
    ...landed,
    elapsed_minutes: expect.any(Number),
  });
});

test('disabled projects retain their ordinary transitions with stale agreements', async () => {
  await approve();
  await edit();
  await stage(id);
  expect(await engine.done({ id })).not.toHaveProperty('agreement_changes');
  await engine.reopen({ id });
  expect((await engine.done({ id })).lifecycle).toBe('done');
});
