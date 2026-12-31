import { afterEach, beforeEach, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import { sqliteInstance } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { approveGuidanceChange, checkTaskAsRead } from './testing/guidance';
import { addingRule } from './testing/guidance-board';

let fixture: Instance;
let engine: LocalEngine;
const project = 'AUR';
const id = 'AUR-3';
const phase = 'AUR-2';
const terms = 'Check the import and the report';
const edit = () => engine.update({ id, title: 'Read JSON' });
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

test('work on changed text keeps the original answer without granting permission', async () => {
  await approve([id], []);
  await edit();
  await engine.queue({ harness: 't3', id, session: 'one' });
  await stage(id);
  expect(await engine.done({ id })).toMatchObject({ agreement_changes: [id], lifecycle: 'done' });
  await engine.reopen({ id });
  await engine.done({ id });
  const view = await engine.agreement({ history: true, id });
  expect(view.status).toMatchObject({ authorized: false, state: 'outdated' });
  expect(view.history).toHaveLength(1);
  expect(view.agreement?.members[0]?.title).toBe('Read CSV');
});

test('a direct transition does not create an answer', async () => {
  await engine.start({ id });
  await engine.done({ id });
  expect((await engine.agreement({ id })).agreement).toBeNull();
});

test('guidance and agreement remain independent when both apply', async () => {
  await addRule();
  await checkTaskAsRead(engine, id);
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

test('late edits to a group and its terms remain visible alongside guidance changes', async () => {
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
  await stage(id);
  await stage(second);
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

test('a fresh standalone answer can reopen a landed member without rejoining its delivery', async () => {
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

test('a group can reach its milestone with changed terms without acquiring approval', async () => {
  const { id: delivery } = await engine.deliveryCreate({
    agreement: terms,
    phase,
    tasks: [id],
    title: 'Files',
  });
  await approve([id], [], delivery);
  await engine.deliveryStart({ id: delivery });
  await edit();
  await stage(id);
  await engine.deliveryUpdate({ agreement: 'Different checks', id: delivery });
  const result = await engine.deliverySubmit({ id: delivery });
  expect(result.lifecycle).toBe('milestone');
  const exported = await fixture.store.export();
  expect(exported.deliveries[0]?.history.at(-1)?.agreement_number).toBeUndefined();
  expect((await engine.agreement({ id: delivery })).group_current).toBe(false);
  expect((await engine.deliveryLand({ id: delivery })).agreement_changes).toContain('terms');
});
