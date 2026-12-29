import { afterEach, beforeEach, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import { errorOf, sqliteInstance } from './testing/conformance';
import type { Instance } from './testing/conformance';

let fixture: Instance;
let engine: LocalEngine;
const id = 'AUR-3';
beforeEach(async () => {
  fixture = await sqliteInstance();
  engine = new LocalEngine(fixture.store.withCaller('device:laptop'));
  await engine.create({ key: 'AUR', name: 'Aurora', type: 'project' });
  await engine.create({ parent: 'AUR', title: 'Imports', type: 'initiative' });
  await engine.create({ parent: 'AUR-1', title: 'Files', type: 'phase' });
  await engine.create({
    description: 'Allow empty files',
    parent: 'AUR-2',
    title: 'Read CSV',
    type: 'task',
  });
});
afterEach(() => fixture.close());

const read = async (task = id) => {
  const { version } = await engine.agreement({ id: task });
  return { id: task, version };
};
const proposal = {
  action: 'approve',
  method: 'squash',
  reply: 'Approved for later',
  target: 'main',
  terms: 'Test empty input',
} as const;

test('a paired handoff keeps the latest permission after undo, including revocation', async () => {
  const first = await engine.recordAgreement({ ...proposal, members: [await read()] });
  expect(first.status).toMatchObject({ authorized: false, merge_by: 'operator', state: 'current' });
  const next = new LocalEngine(fixture.store.withCaller('device:desktop'));
  await next.recordAgreement({
    action: 'authorize',
    authorize: [id],
    members: [await read()],
    reply: 'Start now',
  });
  await engine.recordAgreement({ action: 'delegate', members: [await read()], reply: 'You merge' });
  await next.recordAgreement({ action: 'revoke', members: [await read()], reply: 'I will merge' });
  await engine.update({ id, title: 'Read JSON' });
  expect((await engine.agreement({ id })).status.state).toBe('outdated');
  await engine.update({ id, title: 'Read CSV' });
  const restored = await engine.agreement({ history: true, id });
  expect(restored.status).toMatchObject({
    authorized: true,
    merge_by: 'operator',
    state: 'current',
  });
  expect(restored.history?.map((a) => a.caller)).toEqual([
    'device:desktop',
    'device:laptop',
    'device:desktop',
    'device:laptop',
  ]);
});

test('a stale answer cannot overwrite a later ruling, even when text is unchanged', async () => {
  const members = [await read()];
  await engine.recordAgreement({ ...proposal, members });
  expect((await engine.agreement({ id })).status.authorized).toBe(false);
  expect(
    (await errorOf(engine.recordAgreement({ ...proposal, authorize: [id], members }))).code,
  ).toBe('conflict');
  expect((await engine.agreement({ history: true, id })).history).toHaveLength(1);
});

test('a stale member refuses the complete group and keeps independent work approved', async () => {
  const ids = [id, 'AUR-4', 'AUR-5'];
  for (const title of ['Count rows', 'Write help']) {
    await engine.create({ parent: 'AUR-2', title, type: 'task' });
  }
  await engine.depend({ id: 'AUR-4', on: [id] });
  const members = await Promise.all(ids.map(read));
  const input = { ...proposal, authorize: ids, members, merge_by: 'agent' as const };
  await engine.update({ description: 'Empty input is invalid', id });
  expect((await errorOf(engine.recordAgreement(input))).code).toBe('conflict');
  expect((await engine.agreement({ id: 'AUR-5' })).status.state).toBe('missing');
  await engine.recordAgreement({ ...input, members: await Promise.all(ids.map(read)) });
  await engine.update({ id, title: 'Read JSON' });
  const other = await engine.agreement({ id: 'AUR-5' });
  expect(other.status).toMatchObject({ authorized: true, merge_by: 'operator', state: 'current' });
  expect(other.group_current).toBe(false);
  expect(other.members[1]?.waiting_on).toEqual([id]);
  expect(other.members[0]?.status.authorized).toBe(false);
  const smaller = await engine.recordAgreement({
    ...proposal,
    authorize: ids.slice(1),
    members: await Promise.all(ids.slice(1).map(read)),
  });
  expect(smaller.status.merge_by).toBe('operator');
});

test('a delivery reports changed terms and a removed member without losing the original answer', async () => {
  const second = await engine.create({ parent: 'AUR-2', title: 'Explain', type: 'task' });
  const ids = [second.id, id];
  const delivery = await engine.deliveryCreate({
    agreement: proposal.terms,
    phase: 'AUR-2',
    tasks: ids,
    time_cap_minutes: 60,
    title: 'Report',
  });
  const saved = await engine.recordAgreement({
    ...proposal,
    authorize: ids,
    delivery: delivery.id,
    members: await Promise.all(ids.map(read)),
    merge_by: 'agent',
    time_cap_minutes: 60,
  });
  expect(saved.members.map((m) => m.id)).toEqual(ids);
  expect((await engine.getDelivery({ id: delivery.id })).agreement_status).toEqual(saved.status);
  expect((await engine.getNode({ id })).agreement_status).toEqual(saved.status);
  await engine.deliveryUpdate({ id: delivery.id, time_cap_minutes: 30 });
  await engine.update({ delivery: null, id: second.id });
  const changed = await engine.agreement({ id: delivery.id });
  expect(changed.changed).toEqual(['membership', 'time limit']);
  expect(changed.status).toMatchObject({
    authorized: false,
    merge_by: 'operator',
    state: 'outdated',
  });
  expect(changed.agreement?.time_cap_minutes).toBe(60);
});

test('a merge revocation while the text is stale survives restoring the task', async () => {
  await engine.recordAgreement({ ...proposal, members: [await read()], merge_by: 'agent' });
  await engine.update({ id, title: 'Edited' });
  await engine.recordAgreement({
    action: 'revoke',
    members: [await read()],
    reply: 'I will merge',
  });
  await engine.update({ id, title: 'Read CSV' });
  expect((await engine.agreement({ id })).status).toMatchObject({
    merge_by: 'operator',
    state: 'current',
  });
});
