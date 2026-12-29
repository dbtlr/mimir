import { afterAll, beforeAll, expect, test } from 'bun:test';

import { createProject, LocalEngine, updateProject } from '@mimir/core';
import {
  approveGuidanceChange,
  checkGuidanceChange,
  createTestStore,
  enableWorkflowForTest,
  errorOf,
  pairTestDevice,
  WINDOW_VERSION,
  workflowDraft,
} from '@mimir/core/testing';
import type { TestStore } from '@mimir/core/testing';

import { RemoteEngine } from './client';
import { createEngineHandler } from './server';

let fixture: TestStore;
let local: LocalEngine;
let remote: RemoteEngine;

beforeAll(async () => {
  fixture = await createTestStore();
  local = new LocalEngine(fixture.store);
  const token = await pairTestDevice(fixture.tokens, 'domain-writes');
  const handle = createEngineHandler(() => local, {
    verifyToken: fixture.tokens.verify,
    version: WINDOW_VERSION,
  });
  remote = new RemoteEngine({
    fetch: async (input, init) => {
      const response = await handle(new Request(input, init));
      return { json: () => response.json(), ok: response.ok };
    },
    headers: { authorization: `Bearer ${token}` },
    url: 'http://engine.test/trpc',
    version: WINDOW_VERSION,
  });
});

afterAll(async () => {
  await fixture.close();
});

test('brief writes cross the wire with Date instants, and records/changes/refusals match', async () => {
  await createProject(fixture.store, { key: 'BRF', name: 'Briefs' });
  await updateProject(fixture.store, 'BRF', { briefed: true });
  const task = await local.create({ parent: 'BRF', title: 'Plan', type: 'initiative' });
  const saved = await remote.saveBrief({
    brief: {
      pieces: [
        {
          action_prompt: null,
          action_statement: null,
          brief: 'The plan is open.',
          related_records: [task.id],
          theme: 'momentum',
          title: 'Plan',
        },
      ],
      project: 'BRF',
    },
    model: 'writer-1',
    page_read_at: new Date('2020-01-01T00:00:00.000Z'),
    project: 'BRF',
  });
  expect(saved.saved_at).toBeInstanceOf(Date);
  expect(await local.getBrief({ id: saved.id })).toEqual(saved);
  expect(await remote.console.briefRecords({ id: saved.id })).toEqual([
    { id: task.id, kind: 'initiative', state: 'found', title: 'Plan' },
  ]);
  const read = await remote.markBriefRead({ id: saved.id });
  expect(read.read_at).toBeInstanceOf(Date);
  expect(await remote.latestBrief({ project: 'BRF' })).toEqual(read);
  const refused = await errorOf(
    remote.saveBrief({
      brief: { pieces: [], project: 'OTH' },
      model: 'writer-1',
      page_read_at: new Date('2020-01-01T00:00:00.000Z'),
      project: 'BRF',
    }),
  );
  expect(refused.code).toBe('validation');
});

test('checklist item verbs cross the wire with Date instants and conflict refusals', async () => {
  await createProject(fixture.store, { key: 'CHK', name: 'Checklists' });
  const plan = await local.create({ parent: 'CHK', title: 'Plan', type: 'initiative' });
  const task = await local.create({ parent: plan.id, title: 'Build', type: 'task' });
  const added = await remote.itemAdd({ content: 'one', task: task.id });
  expect(added.items[0]?.created_at).toBeInstanceOf(Date);
  await remote.itemAdd({ content: 'two', task: task.id });
  const checked = await remote.itemCheck({ number: 1, task: task.id });
  expect(checked.items[0]?.settled_at).toBeInstanceOf(Date);
  const dropped = await remote.itemDrop({ number: 2, reason: 'no', task: task.id });
  expect(dropped.items.map((item) => item.state)).toEqual(['checked', 'dropped']);
  expect((await errorOf(remote.itemCheck({ number: 1, task: task.id }))).code).toBe('conflict');
});

test('decision mutations cross the wire with Date instants and read back identically', async () => {
  await createProject(fixture.store, { key: 'DEC', name: 'Decisions' });
  const d = await remote.decide({
    class: 'other',
    option_details: [null, 'Context'],
    options: ['Here', 'There'],
    project: 'DEC',
    question: 'Where?',
    recommended: 1,
  });
  expect(d.created_at).toBeInstanceOf(Date);
  expect(await local.getDecision({ id: d.id })).toEqual(d);
  const confirmed = await remote.confirm({ id: d.id, note: 'Accepted' });
  expect(confirmed.history[0]?.at).toBeInstanceOf(Date);
  const second = await local.decide({
    class: 'other',
    options: ['Here', 'There'],
    project: 'DEC',
    question: 'Where?',
    recommended: 1,
  });
  const init = await local.create({ parent: 'DEC', title: 'Plan', type: 'initiative' });
  const child = await local.create({ parent: init.id, title: 'Build', type: 'task' });
  await remote.decisionUpdate({ id: second.id, tasks: [child.id] });
  const overturned = await remote.overturn({ id: second.id, option: 2 });
  expect(await local.getDecision({ id: second.id })).toEqual(overturned);
});

/** A new rule, as a change drafts it. */
const newRule = (title: string) => ({
  action: 'add' as const,
  applies_to: 'Everything',
  kind: 'principle' as const,
  title,
  why: 'It matters',
  wording: 'Do it.',
});

test('guidance writes cross the wire with Date instants and read back identically', async () => {
  await createProject(fixture.store, { key: 'GDN', name: 'Guidance' });
  const session = 'wire';
  const opened = await remote.guidanceOpen({
    drafts: [newRule('One')],
    project: 'GDN',
    reason: 'Start',
    session,
    title: 'First rules',
  });
  expect(opened.created_at).toBeInstanceOf(Date);
  const { id } = opened;
  expect(await local.getGuidanceChange({ id })).toEqual(opened);
  const drafted = await remote.guidanceDraft({ draft: newRule('Two'), id, session });
  expect(drafted.drafts.map((draft) => draft.rule)).toEqual(['GDN-g1', 'GDN-g2']);
  const removed = await remote.guidanceRemove({ id, rule: 'GDN-g2', session });
  expect(removed.revision).toBe(3);
  const renamed = await remote.guidanceEditChange({ id, revision: 3, session, title: 'Rules' });
  expect(renamed.title).toBe('Rules');
  const edited = await remote.guidanceEditRule({ id: 'GDN-g1', tag: ['x'] });
  expect(await local.getGuidanceRule({ id: 'GDN-g1' })).toEqual(edited);
  const seed = await local.seedCreate({ kind: 'idea', project: 'GDN', title: 'Ask' });
  const linked = await remote.guidanceFollowUps({ follow_ups: [seed.id], id });
  expect(linked.follow_ups).toEqual([{ id: seed.id, status: 'new', title: 'Ask' }]);
  expect(await local.getGuidanceChange({ id })).toEqual(linked);
  const withdrawn = await remote.guidanceWithdraw({ id, reason: 'Later' });
  expect(await local.getGuidanceChange({ id })).toEqual(withdrawn);
  const again = await remote.guidanceOpen({
    drafts: [{ action: 'add', rule: 'GDN-g1' }],
    project: 'GDN',
    reason: 'Again',
    session,
    title: 'Second try',
  });
  const at = { check: 1, id: again.id };
  const started = await remote.guidanceStartCheck({
    harness: 't3',
    host: 'env-1',
    id: again.id,
    session: 'reader',
  });
  expect(started.checks[0]).toMatchObject({ harness: 't3', host: 'env-1' });
  expect(started.checks[0]?.started_at).toBeInstanceOf(Date);
  const finished = await remote.guidanceFinishCheck({
    ...at,
    cases: [{ as_intended: true, case: 'A tab', reading: 'Kept' }],
    findings: ['Vague'],
    session: 'reader',
  });
  expect(finished.checks[0]?.finished_at).toBeInstanceOf(Date);
  const answered = await remote.guidanceAnswer({
    ...at,
    answer: 'left_open',
    finding: 1,
    reason: 'So be it',
    session,
  });
  expect(answered.checks[0]?.findings[0]?.answered_at).toBeInstanceOf(Date);
  const sent = await remote.guidanceSendBack({ id: again.id, reason: 'Say which', revision: 1 });
  expect(sent.sent_back?.at).toBeInstanceOf(Date);
  expect(await local.getGuidanceChange({ id: again.id })).toEqual(sent);
  const declined = await remote.guidanceDecline({ id: again.id, reason: 'No', revision: 1 });
  expect(await local.getGuidanceChange({ id: again.id })).toEqual(declined);

  const last = await remote.guidanceOpen({
    drafts: [{ action: 'add', rule: 'GDN-g1' }],
    project: 'GDN',
    reason: 'Again',
    session,
    title: 'Third try',
  });
  await checkGuidanceChange(fixture, last.id);
  const ruling = { id: last.id, note: 'Good', revision: 1, settled_checks: 1 };
  const approved = await remote.guidanceApprove(ruling);
  expect(approved).toMatchObject({ guidance_number: 1, state: 'approved' });
  expect(await local.getGuidanceChange({ id: last.id })).toEqual(approved);
});

test('a task check and an exception cross the wire with Date instants and read back identically', async () => {
  await createProject(fixture.store, { key: 'TCK', name: 'Checks' });
  const plan = await remote.create({ parent: 'TCK', title: 'Plan', type: 'initiative' });
  const task = await remote.create({ parent: plan.id, title: 'Task', type: 'task' });
  const change = await remote.guidanceOpen({
    drafts: [newRule('One')],
    project: 'TCK',
    reason: 'Start',
    session: 'wire',
    title: 'Rules',
  });
  await approveGuidanceChange(fixture, change.id);
  const { guidance_number, state, text } = await remote.taskGuidance({ id: task.id });
  expect(state).toBe('never_checked');
  const read = { guidance_number, id: task.id, session: 'wire', text };
  const checked = await remote.checkTask({ ...read, relies_on: ['TCK-g1'] });
  expect(checked.check?.at).toBeInstanceOf(Date);
  expect(await local.taskGuidance({ id: task.id })).toEqual(checked);
  const excepted = await remote.exceptTask({ ...read, departs_from: ['TCK-g1'], reason: 'Later' });
  expect(excepted.exceptions[0]?.at).toBeInstanceOf(Date);
  expect(await local.taskGuidance({ id: task.id })).toEqual(excepted);
});

async function pairedClient(name: string) {
  const token = await pairTestDevice(fixture.tokens, name);
  return (engineFor: (device: string) => LocalEngine) => {
    const handle = createEngineHandler(engineFor, {
      verifyToken: fixture.tokens.verify,
      version: WINDOW_VERSION,
    });
    return new RemoteEngine({
      fetch: async (input, init) => {
        const response = await handle(new Request(input, init));
        return { json: () => response.json(), ok: response.ok };
      },
      headers: { authorization: `Bearer ${token}` },
      url: 'http://engine.test/trpc',
      version: WINDOW_VERSION,
    });
  };
}

test('a paired device reaches the console save at the wire, and the Engine refuses it', async () => {
  await createProject(fixture.store, { key: 'WRK', name: 'Workflow' });
  const as = await pairedClient('laptop');
  const device = as((name) => new LocalEngine(fixture.store.withCaller(`device:${name}`)));
  const { revision, version } = await device.workflow({ project: 'WRK' });
  const draft = { generation: 0, project: 'WRK', revision, settings: workflowDraft(), version };
  expect(await errorOf(device.console.saveWorkflow(draft))).toMatchObject({
    code: 'validation',
    message: 'workflow settings are changed only in the console',
  });
  expect((await local.workflow({ project: 'WRK' })).latest_revision).toBe(0);
  // The same procedure over the operator's Engine, so the refusal is the caller's alone.
  const operator = as(() => new LocalEngine(fixture.store.withCaller('console')));
  const saved = await operator.console.saveWorkflow(draft);
  expect(saved.saved_at).toBeInstanceOf(Date);
  expect(await device.workflow({ project: 'WRK' })).toEqual(saved);
  const choice = {
    enabled: true,
    generation: saved.generation,
    project: saved.project,
    revision: saved.revision,
    version: saved.version,
  };
  expect((await errorOf(device.console.setWorkflowEnabled(choice))).code).toBe('validation');
  const enabled = await operator.console.setWorkflowEnabled(choice);
  expect(enabled).toEqual({ ...saved, enabled: true, generation: 1 });
  expect(await device.workflow({ project: 'WRK' })).toEqual(enabled);
});

test('pickup returns the displayed version over the wire but only the operator may commit it', async () => {
  const project = 'PCK';
  await createProject(fixture.store, { key: project, name: 'Pickup' });
  const { id: parent } = await local.create({
    parent: project,
    title: 'Files',
    type: 'initiative',
  });
  const { id } = await local.create({ parent, title: 'Read CSV', type: 'task' });
  await local.annotate({ content: '**Agreement, 2026-11-28.** The user: "Agreed"', id });
  await enableWorkflowForTest(fixture.db, project);
  const as = await pairedClient('picker');
  const device = as((name) => new LocalEngine(fixture.store.withCaller(`device:${name}`)));
  const operator = as(() => new LocalEngine(fixture.store.withCaller('console')));
  const opened = await operator.console.pickup({ id });
  if (!opened) {
    throw new Error('pickup missing');
  }
  expect(opened.legacy?.at).toBeInstanceOf(Date);
  const input = { id, version: opened.version, ...opened.proposal, action: 'approve' as const };
  expect((await errorOf(device.console.answerPickup(input))).code).toBe('validation');
  const saved = await operator.console.answerPickup(input);
  expect(saved.agreement.agreement?.at).toBeInstanceOf(Date);
  expect((await device.agreement({ id })).agreement?.caller).toBe('console');
  const receipt = { label: 'Local', requestKey: 'original-attempt' };
  const thread = { environmentId: 'local', id, receipt, threadId: 'first', version: saved.version };
  expect((await errorOf(device.console.reservePickup(thread))).code).toBe('validation');
  expect(await operator.console.reservePickup(thread)).toEqual({ purpose: 'work' });
  const lookup = { id, requestKey: receipt.requestKey };
  expect((await errorOf(device.console.pickupReservation(lookup))).code).toBe('validation');
  expect(await operator.console.pickupReservation(lookup)).toEqual({
    label: 'Local',
    threadId: 'first',
  });
  expect((await device.agreement({ id })).status.authorized).toBe(true);
});

const never = (task: string) => [{ rules: [], state: 'never_checked' as const, task }];

test('what no check covered crosses the wire on a delivery, its landing, and a finished task', async () => {
  await createProject(fixture.store, { key: 'UNC', name: 'Uncovered' });
  const plan = await local.create({ parent: 'UNC', title: 'Plan', type: 'initiative' });
  const phase = await local.create({ parent: plan.id, title: 'Phase', type: 'phase' });
  const tasks: string[] = [];
  for (const title of ['Member', 'Alone']) {
    const { id } = await local.create({ parent: phase.id, title, type: 'task' });
    tasks.push(id);
  }
  const [member = '', alone = ''] = tasks;
  const { id } = await local.deliveryCreate({
    agreement: 'a',
    phase: phase.id,
    tasks: [member],
    title: 'Run',
  });
  await local.deliveryStart({ id });
  for (const task of tasks) {
    await local.start({ id: task });
    await local.submit({ id: task });
    await local.stage({ id: task });
  }
  await local.deliverySubmit({ id });
  const drafts = [newRule('One')];
  const change = { drafts, project: 'UNC', reason: 'Start', session: 'wire', title: 'Rules' };
  await approveGuidanceChange(fixture, (await local.guidanceOpen(change)).id);
  expect((await remote.getDelivery({ id })).rule_changes).toEqual(never(member));
  expect((await remote.deliveryLand({ id })).rule_changes).toEqual(never(member));
  expect((await remote.done({ id: alone })).rule_changes).toEqual(never(alone));
});

test('delivery lists, follow-ups, and since reads cross the wire with Date instants', async () => {
  await createProject(fixture.store, { key: 'LST', name: 'Lists' });
  const plan = await local.create({ parent: 'LST', title: 'Plan', type: 'initiative' });
  const phase = await local.create({ parent: plan.id, title: 'Phase', type: 'phase' });
  const task = await local.create({ parent: phase.id, title: 'Cleanup', type: 'task' });
  const delivery = await remote.deliveryCreate({ phase: phase.id, tasks: [], title: 'Attempt' });

  const limited = await remote.deliveryLimitation({ id: delivery.id, text: 'edge case' });
  expect(limited.limitations[0]?.created_at).toBeInstanceOf(Date);
  const declined = await remote.deliveryDecline({
    finding: 'a finding',
    id: delivery.id,
    reason: 'later',
  });
  expect(declined.declined.map((entry) => entry.number)).toEqual([2]);

  const linked = await remote.deliveryUpdate({ follow_ups: [task.id], id: delivery.id });
  expect(linked.follow_ups[0]?.linked_at).toBeInstanceOf(Date);
  const feed = await remote.deliverySince({
    id: delivery.id,
    since: new Date('2000-01-01T00:00:00.000Z'),
  });
  expect(feed.as_of).toBeInstanceOf(Date);
  expect(feed.events.map((event) => event.kind)).toContain('limitation');
  expect(feed.events.map((event) => event.kind)).toContain('follow_up');
  expect(
    (
      await errorOf(
        remote.deliverySince({ id: 'LST-d99', since: new Date('2000-01-01T00:00:00.000Z') }),
      )
    ).code,
  ).toBe('not_found');
});

test('seed and scratchpad writes cross the wire with Date instants and stale-guard refusals', async () => {
  await createProject(fixture.store, { key: 'SSD', name: 'Seeds and Scratch' });
  const seed = await remote.seedCreate({
    description: 'Wire seed',
    kind: 'idea',
    project: 'SSD',
    title: 'Remote seed',
  });
  expect(seed.createdAt).toBeInstanceOf(Date);
  expect(await local.getSeed({ id: seed.id })).toMatchObject({ id: seed.id, title: 'Remote seed' });
  const parked = await remote.seedPark({ id: seed.id, reason: 'later' });
  expect(parked.lifecycle).toBe('parked');

  const pad = await remote.scratchCreate({ project: 'SSD', title: 'Wire pad' });
  expect(pad.updatedAt).toBeInstanceOf(Date);
  const updated = await remote.scratchCheckpoint({
    content: 'Step 1',
    expectedUpdatedAt: pad.updatedAt,
    id: pad.id,
  });
  expect(updated.journal).toHaveLength(1);
  expect(
    (
      await errorOf(
        remote.scratchCheckpoint({
          content: 'Stale',
          expectedUpdatedAt: new Date('2000-01-01T00:00:00.000Z'),
          id: pad.id,
        }),
      )
    ).code,
  ).toBe('validation');
});

test('inbox reads over the wire as one mutation: the check writes entries, rows match the local read', async () => {
  await createProject(fixture.store, { key: 'INB', name: 'Inbox' });
  const plan = await local.create({ parent: 'INB', title: 'Plan', type: 'initiative' });
  const task = await local.create({ parent: plan.id, title: 'Needs a key', type: 'task' });
  await local.block({ id: task.id, on: 'you', reason: 'need a key' });
  const rows = await remote.inbox({ project: 'INB' });
  expect(rows).toMatchObject([{ kind: 'blocked', project: 'INB', subject: task.id }]);
  expect(await local.inbox({ project: 'INB' })).toEqual(rows);
  expect(await fixture.store.inbox.listOpen()).toHaveLength(1);
  expect((await errorOf(remote.inbox({ project: 'ZZZ' }))).code).toBe('not_found');
});

test('inboxRead and inboxDismiss cross the wire: the marked entry, null for a record with none, and refusals', async () => {
  await createProject(fixture.store, { key: 'MRK', name: 'Marks' });
  const plan = await local.create({ parent: 'MRK', title: 'Plan', type: 'initiative' });
  const task = await local.create({ parent: plan.id, title: 'Needs a key', type: 'task' });
  const quiet = await local.create({ parent: plan.id, title: 'Quiet', type: 'task' });
  await local.block({ id: task.id, on: 'you', reason: 'need a key' });
  const listed = await remote.console.inbox({});
  expect(listed.find((row) => row.subject === task.id)).toMatchObject({
    project_name: 'Marks',
    reason: 'need a key',
  });
  expect(await local.console.inbox({})).toEqual(listed);
  expect(await remote.inboxRead({ id: task.id })).toMatchObject({
    kind: 'blocked',
    read_at: expect.any(String),
    subject: task.id,
  });
  expect(await remote.inboxDismiss({ id: task.id })).toMatchObject({
    dismissed_at: expect.any(String),
    subject: task.id,
  });
  expect(await remote.inboxRead({ id: quiet.id })).toBeNull();
  expect((await errorOf(remote.inboxRead({ id: 'MRK' }))).code).toBe('validation');
  expect((await errorOf(remote.inboxDismiss({ id: 'MRK-99' }))).code).toBe('not_found');
});

test('a paired answer preserves the device and time across the wire', async () => {
  const paired = new LocalEngine(fixture.store.withCaller('device:agreement-reader'));
  const token = await pairTestDevice(fixture.tokens, 'agreement-reader');
  const handle = createEngineHandler(() => paired, {
    verifyToken: fixture.tokens.verify,
    version: WINDOW_VERSION,
  });
  const client = new RemoteEngine({
    fetch: async (input, init) => {
      const response = await handle(new Request(input, init));
      return { json: () => response.json(), ok: response.ok };
    },
    headers: { authorization: `Bearer ${token}` },
    url: 'http://engine.test/trpc',
    version: WINDOW_VERSION,
  });
  await createProject(fixture.store, { key: 'AGR', name: 'Agreements' });
  const phase = await local.create({ parent: 'AGR', title: 'Read', type: 'initiative' });
  const { id } = await local.create({ parent: phase.id, title: 'Read CSV', type: 'task' });
  const { version } = await client.agreement({ id });
  const answer = await client.recordAgreement({
    action: 'approve',
    members: [{ id, version }],
    method: 'squash',
    reply: 'Yes',
    target: 'main',
    terms: 'Test the import',
  });
  expect(answer.agreement?.at).toBeInstanceOf(Date);
  expect(answer.agreement?.caller).toBe('device:agreement-reader');
  expect(answer).toEqual(await local.agreement({ id }));
});

test('progress crosses the paired wire with the original recorder and timestamp', async () => {
  const project = 'HND';
  await createProject(fixture.store, { key: project, name: 'Handoff' });
  const { id: parent } = await local.create({
    parent: project,
    title: 'Files',
    type: 'initiative',
  });
  const { id } = await local.create({ parent, title: 'Read CSV', type: 'task' });
  await enableWorkflowForTest(fixture.db, project);
  const as = await pairedClient('builder');
  const device = as((name) => new LocalEngine(fixture.store.withCaller(`device:${name}`)));
  const { version } = await device.progress({ id });
  const saved = await device.recordProgress({
    attempt: 'thread-4',
    id,
    next: 'Read the CSV test',
    request_id: 'first',
    state: 'started',
    step: 'implement',
    version,
    work_revision: 'branch-2',
  });
  expect(saved.step?.caller).toBe('device:builder');
  expect(saved.step?.at).toBeInstanceOf(Date);
  expect((await device.progress({ history: true, id })).history).toEqual([saved.step!]);
});
