import { afterEach, beforeEach, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import { errorOf, sqliteInstance, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { parseTransferDocument } from './transfer-validate';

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

test('the agreed set can be reserved later, but its delegation never follows a smaller set', async () => {
  const ids = [id, 'AUR-4', 'AUR-5'];
  for (const title of ['Count rows', 'Write help']) {
    await engine.create({ parent: 'AUR-2', title, type: 'task' });
  }
  const answer = await engine.recordAgreement({
    ...proposal,
    authorize: ids,
    members: await Promise.all(ids.map(read)),
    merge_by: 'agent',
    time_cap_minutes: 60,
  });
  const { id: delivery } = await engine.deliveryCreate({
    agreement: proposal.terms,
    phase: 'AUR-2',
    tasks: ids,
    time_cap_minutes: 60,
    title: 'Report',
  });
  expect((await engine.getDelivery({ id: delivery })).agreement_status).toEqual(answer.status);
  const { history } = await engine.agreement({ history: true, id: delivery });
  expect(history).toHaveLength(1);
  expect(history?.[0]).toEqual(answer.agreement ?? undefined);
  await engine.update({ delivery: null, id: 'AUR-5' });
  for (const key of [id, 'AUR-5', delivery]) {
    const view = await engine.agreement({ id: key });
    expect(view.group_current).toBe(false);
    expect(view.status.merge_by).toBe('operator');
  }
});

test('new members can see the live terms and the previous set without inheriting its answer', async () => {
  const ids = [id, 'AUR-4'];
  for (const title of ['Count rows', 'Write help']) {
    await engine.create({ parent: 'AUR-2', title, type: 'task' });
  }
  const { id: delivery } = await engine.deliveryCreate({
    agreement: proposal.terms,
    phase: 'AUR-2',
    tasks: ids,
    time_cap_minutes: 60,
    title: 'Report',
  });
  await engine.recordAgreement({
    ...proposal,
    authorize: ids,
    delivery,
    members: await Promise.all(ids.map(read)),
    merge_by: 'agent',
    time_cap_minutes: 60,
  });
  await engine.deliveryUpdate({ agreement: 'Also test help', id: delivery, time_cap_minutes: 90 });
  await engine.update({ delivery, id: 'AUR-5' });
  for (const key of [id, delivery, 'AUR-5']) {
    const view = await engine.agreement({ id: key });
    expect(view.live).toEqual({
      id: delivery,
      members: [...ids, 'AUR-5'],
      terms: 'Also test help',
      time_cap_minutes: 90,
    });
    expect(view.agreement?.terms).toBe(proposal.terms);
    expect(view.members[2]).toMatchObject({
      id: 'AUR-5',
      status: { authorized: false, state: 'missing' },
      title: 'Write help',
      version: expect.any(String),
    });
    expect(view.group_current).toBe(false);
    if (key === 'AUR-5') {
      expect(view.status.state).toBe('missing');
    }
  }
});

test('a member waits for a changed prerequisite inherited from its phase', async () => {
  const phase = await engine.create({ parent: 'AUR-1', title: 'Help', type: 'phase' });
  const task = await engine.create({ parent: phase.id, title: 'Explain', type: 'task' });
  await engine.depend({ id: phase.id, on: [id] });
  await engine.recordAgreement({
    ...proposal,
    authorize: [id, task.id],
    members: [await read(), await read(task.id)],
  });
  await engine.update({ id, title: 'Read JSON' });
  const view = await engine.agreement({ id: task.id });
  expect(view.members[1]?.waiting_on).toEqual([id]);
  expect(view.status.authorized).toBe(false);
});

test('a concurrent edit cannot attach approval to an earlier detail read', async () => {
  const { id: delivery } = await engine.deliveryCreate({
    agreement: proposal.terms,
    phase: 'AUR-2',
    tasks: [id],
    title: 'Report',
  });
  await engine.recordAgreement({ ...proposal, authorize: [id], delivery, members: [await read()] });
  await engine.update({ id, title: 'Other' });
  await engine.deliveryUpdate({ agreement: 'Other', id: delivery });
  const store = fixture.store;
  const racing = new LocalEngine({
    ...store,
    readAgreements: async (fn) => {
      await engine.update({ id, title: 'Read CSV' });
      await engine.deliveryUpdate({ agreement: proposal.terms, id: delivery });
      return store.readAgreements(fn);
    },
  });
  expect((await errorOf(racing.getNode({ id }))).code).toBe('conflict');
  await engine.deliveryUpdate({ agreement: 'Other', id: delivery });
  expect((await errorOf(racing.getDelivery({ id: delivery }))).code).toBe('conflict');
});

test('local work can start without publication and a later PR answer preserves that history', async () => {
  const local = await engine.recordAgreement({
    action: 'approve',
    authorize: [id],
    local: true,
    members: [await read()],
    reply: 'Build locally.',
    terms: 'Test empty input. No push.',
  });
  expect(local.status).toMatchObject({ authorized: true, merge_by: null, state: 'current' });
  expect(local.agreement).toMatchObject({ merge_by: null, method: null, target: null });
  expect((await engine.getNode({ id })).agreement_status).toEqual(local.status);
  await engine.start({ id });
  const members = [await read()];
  const pr = await engine.recordAgreement({
    action: 'approve',
    authorize: [id],
    members,
    reply: 'Open the PR for me.',
    target: 'main',
    terms: 'Test empty input. Leave the PR ready.',
  });
  expect(pr.agreement).toMatchObject({ merge_by: 'operator', method: null, target: 'main' });
  expect((await engine.getNode({ id })).lifecycle).toBe('in_progress');
  expect((await engine.agreement({ history: true, id })).history).toEqual([
    pr.agreement!,
    local.agreement!,
  ]);
});

test('only explicit delegation with a known method can extend a PR handback', async () => {
  const pr = await engine.recordAgreement({
    ...proposal,
    members: [await read()],
    method: undefined,
  });
  expect(pr.status).toMatchObject({ authorized: false, merge_by: 'operator' });
  const delegate = {
    action: 'delegate' as const,
    members: [await read()],
    reply: 'You may squash it.',
  };
  expect((await errorOf(engine.recordAgreement(delegate))).code).toBe('validation');
  const delegated = await engine.recordAgreement({ ...delegate, method: 'squash' });
  expect(delegated.agreement).toMatchObject({
    merge_by: 'agent',
    method: 'squash',
    target: 'main',
  });
  expect(delegated.status.authorized).toBe(false);
  const history = await engine.agreement({ history: true, id });
  expect(history.history).toEqual([delegated.agreement!, pr.agreement!]);
});

test('a local answer cannot be turned into a merge by changing permissions', async () => {
  const local = await engine.recordAgreement({
    action: 'approve',
    local: true,
    members: [await read()],
    reply: 'Yes.',
    terms: 'Attach the report.',
  });
  expect(local.status).toMatchObject({ authorized: false, merge_by: null });
  const members = [await read()];
  for (const action of ['delegate', 'revoke'] as const) {
    expect(
      (
        await errorOf(
          engine.recordAgreement({ action, members, reply: 'Change merge permission.' }),
        )
      ).code,
    ).toBe('validation');
  }
  const allowed = await engine.recordAgreement({
    action: 'authorize',
    authorize: [id],
    members,
    reply: 'Start.',
  });
  expect(allowed.status).toMatchObject({ authorized: true, merge_by: null });
  await engine.update({ id, title: 'Publish report' });
  expect((await engine.agreement({ id })).status).toMatchObject({
    authorized: false,
    merge_by: null,
    state: 'outdated',
  });
});

test('a partial approval cannot imply a local, group or delegated plan', async () => {
  const members = [await read()];
  for (const change of [
    { method: undefined, target: undefined },
    { target: undefined },
    { local: true as const },
    { merge_by: 'agent' as const, method: undefined },
    { method: undefined, time_cap_minutes: 15 },
  ]) {
    expect((await errorOf(engine.recordAgreement({ ...proposal, members, ...change }))).code).toBe(
      'validation',
    );
  }
  expect((await engine.agreement({ history: true, id })).history).toEqual([]);
});

test('a single-task approval without a merge plan cannot approve a delivery', async () => {
  const local = {
    action: 'approve' as const,
    authorize: [id],
    local: true as const,
    reply: 'Keep it local.',
    terms: proposal.terms,
  };
  await engine.recordAgreement({ ...local, members: [await read()] });
  const delivery = await engine.deliveryCreate({
    agreement: proposal.terms,
    phase: 'AUR-2',
    tasks: [id],
    title: 'Ship imports',
  });
  const view = await engine.agreement({ id: delivery.id });
  expect(view.group_current).toBe(false);
  expect(view.status.authorized).toBe(false);
  expect((await errorOf(engine.recordAgreement({ ...local, members: [await read()] }))).code).toBe(
    'validation',
  );
});

test('only the milestone reference requires a merge plan, not the project cutoff', async () => {
  await engine.recordAgreement({ ...proposal, authorize: [id], members: [await read()] });
  const { id: delivery } = await engine.deliveryCreate({
    agreement: proposal.terms,
    phase: 'AUR-2',
    tasks: [id],
    title: 'Report',
  });
  await engine.deliveryStart({ id: delivery });
  await engine.start({ id });
  await engine.submit({ id });
  await engine.stage({ id });
  await engine.deliverySubmit({ id: delivery });
  const other = await engine.create({ parent: 'AUR-2', title: 'Evidence', type: 'task' });
  await engine.recordAgreement({
    action: 'approve',
    local: true,
    members: [await read(other.id)],
    reply: 'Yes.',
    terms: 'Report only.',
  });
  await engine.deliveryLand({ id: delivery });
  const doc = await fixture.store.export();
  const history = doc.deliveries[0]!.history;
  expect(history.at(-1)?.agreement_through).toBe(2);
  expect(history.some((e) => e.agreement_number === 1)).toBe(true);
  expect(parseTransferDocument(doc).agreements).toEqual(doc.agreements);
  for (const plan of [{ method: null }, { merge_by: null, method: null, target: null }]) {
    const agreements = [{ ...doc.agreements[0], ...plan }, doc.agreements[1]];
    expect(() => parseTransferDocument({ ...doc, agreements })).toThrow('milestone approval');
  }
});

test('a guarded task edit preserves a newer draft and rejects the whole stale patch', async () => {
  const { version } = await read();
  const other = new LocalEngine(fixture.store.withCaller('device:desktop'));
  await other.update({ description: 'Reject empty files', id });
  const before = await fixture.store.export();
  const stale = engine.update({
    description: 'Skip empty files',
    expectedVersion: version,
    id,
    priority: 'p1',
    session: 'old-session',
  });
  expect(await errorOf(stale)).toMatchObject({
    code: 'conflict',
    message: expect.stringContaining(id),
  });
  expect(withoutStamp(await fixture.store.export())).toEqual(withoutStamp(before));

  const fresh = await read();
  await other.annotate({ content: 'Checked the file format', id });
  const edited = await engine.update({ description: null, expectedVersion: fresh.version, id });
  expect(edited.description).toBeNull();
});

test('a guarded title edit respects a later revocation even with unchanged text', async () => {
  const approved = await engine.recordAgreement({
    ...proposal,
    authorize: [id],
    members: [await read()],
    merge_by: 'agent',
  });
  const revoked = await engine.recordAgreement({
    action: 'revoke',
    members: [await read()],
    reply: 'Leave the PR to me',
  });
  const stale = engine.update({ expectedVersion: approved.version, id, title: 'Read TSV' });
  expect((await errorOf(stale)).code).toBe('conflict');
  expect(await engine.agreement({ id })).toMatchObject({
    status: revoked.status,
    version: revoked.version,
  });
});

test('a version applies only to task text and cannot guard an unrelated update', async () => {
  const { version: expectedVersion } = await read();
  const phase = engine.update({ expectedVersion, id: 'AUR-2', title: 'Rename' });
  expect((await errorOf(phase)).code).toBe('validation');
  const priority = engine.update({ expectedVersion, id, priority: 'p1' });
  expect((await errorOf(priority)).code).toBe('validation');
});

test('a task detail carries the guarded edit version for the text and answer it shows', async () => {
  const detail = () => engine.getNode({ facets: ['description'], id });
  const opened = await detail();
  expect(opened.agreement_version).toBe((await read()).version);
  await engine.recordAgreement({ ...proposal, members: [await read()] });
  const approved = await detail();
  expect(approved.agreement_version).toBe((await read()).version);
  expect(approved.agreement_version).not.toBe(opened.agreement_version);
  expect((await engine.getNode({ facets: [], id })).agreement_version).toBeUndefined();
  await engine.update({ description: null, expectedVersion: approved.agreement_version, id });
  expect((await detail()).agreement_version).toBe((await read()).version);
});
