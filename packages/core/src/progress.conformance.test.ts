import { afterEach, beforeEach, expect, test } from 'bun:test';

import { emptyWorkflowSettings } from '@mimir/contract';
import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from './engine';
import { errorOf, sqliteInstance } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { saveWorkflowAsRead } from './testing/workflow';
import { enableWorkflowForTest } from './testing/workflow-activation';

const project = 'AUR';
const id = 'AUR-3';
let fixture: Instance;
let author: LocalEngine;
let other: LocalEngine;

beforeEach(async () => {
  fixture = await sqliteInstance();
  author = new LocalEngine(fixture.store.withCaller('console'));
  other = new LocalEngine(fixture.store.withCaller('grant:remote'));
  await author.create({ key: project, name: 'Aurora', type: 'project' });
  await author.create({ parent: project, title: 'Plan', type: 'initiative' });
  await author.create({ parent: 'AUR-1', title: 'Import', type: 'phase' });
  await author.create({ parent: 'AUR-2', title: 'Read CSV', type: 'task' });
});
afterEach(() => fixture.close());

type Input = EngineInput<'recordProgress'>;
async function command(changes: Partial<Input> = {}): Promise<Input> {
  const { version } = await author.progress({ id: changes.id ?? id });
  return {
    attempt: 'run-1',
    id,
    next: 'Check imports',
    request_id: crypto.randomUUID(),
    state: 'started',
    step: 'implement',
    version,
    work_revision: 'sha-a',
    ...changes,
  };
}
const send = async (changes: Partial<Input> = {}) => other.recordProgress(await command(changes));

test('an acknowledged retry is harmless, a conflicting or stale write refuses, and progress grants no authority', async () => {
  const off = await command();
  expect((await errorOf(other.recordProgress(off))).code).toBe('conflict');
  await enableWorkflowForTest(fixture.db, project);
  const start = await command();
  const before = await author.agreement({ id });
  const begun = await other.recordProgress(start);
  expect(begun.step).toMatchObject({
    attempt: 'run-1',
    caller: 'grant:remote',
    number: 1,
    settings_revision: 0,
  });
  expect((await errorOf(other.recordProgress({ ...start, request_id: 'late' }))).code).toBe(
    'conflict',
  );
  expect((await errorOf(other.recordProgress({ ...start, next: 'Changed' }))).code).toBe(
    'conflict',
  );
  await send({ result: 'AUR-a1', state: 'completed' });
  const duplicate = await other.recordProgress(start);
  expect(duplicate.recorded).toBe(1);
  expect(duplicate.step?.state).toBe('completed');
  expect((await author.progress({ history: true, id })).history).toHaveLength(2);
  expect(await author.agreement({ id })).toEqual(before);
  expect((await author.getNode({ id })).lifecycle).toBe('todo');
  expect((await errorOf(other.start({ id }))).code).toBe('conflict');
});

test('a checkpoint advances the next action on the same attempt without starting another one', async () => {
  await enableWorkflowForTest(fixture.db, project);
  await send({ next: 'Write a failing test' });
  const next = 'Continue from failing test at commit sha-b';
  const update = await author.recordProgress(await command({ next }));
  expect(update.step).toMatchObject({
    attempt: 'run-1',
    next,
    state: 'started',
    work_revision: 'sha-a',
  });
  expect((await errorOf(send({ attempt: 'run-2', next }))).code).toBe('conflict');
  expect((await other.progress({ id })).step).toEqual(update.step);
});

test('a paused method that never started can be replaced, an underway method survives a handoff and a switch off', async () => {
  await enableWorkflowForTest(fixture.db, project);
  const settings = emptyWorkflowSettings();
  settings.steps.implement.skill = 'build-one';
  await saveWorkflowAsRead(author, project, settings);
  await send({ attempt: undefined, reason: 'Missing build-one', state: 'waiting' });
  settings.steps.implement = { instructions: 'Include fixtures', skill: 'build-two' };
  await saveWorkflowAsRead(author, project, settings);
  const started = await send();
  expect(started.step).toMatchObject({
    instructions: 'Include fixtures',
    settings_revision: 2,
    skill: 'build-two',
  });
  await saveWorkflowAsRead(author, project, emptyWorkflowSettings());
  await send({ reason: 'Runner disconnected', state: 'uncertain' });
  expect((await errorOf(send({ attempt: 'run-2' }))).code).toBe('conflict');
  await send({ reason: 'Runner confirmed stopped', state: 'interrupted' });
  const resumed = await send({ attempt: 'run-2' });
  expect(resumed.step).toMatchObject({ settings_revision: 2, skill: 'build-two' });
  await fixture.db.deleteFrom('workflow_activation').where('project_key', '=', project).execute();
  const finished = await author.recordProgress(
    await command({ attempt: 'run-2', result: 'commit sha-b', state: 'completed' }),
  );
  expect(finished.step).toMatchObject({ settings_revision: 2, skill: 'build-two' });
  expect((await errorOf(send({ step: 'review' }))).code).toBe('conflict');
});

test('the next Judge uses the new model, with the original findings and review method', async () => {
  await enableWorkflowForTest(fixture.db, project);
  const settings = emptyWorkflowSettings();
  settings.steps.review = { instructions: 'Try CSV', skill: 'check' };
  settings.fields.reviewer_model = 'exact';
  settings.fields.judge_model = 'missing';
  await saveWorkflowAsRead(author, project, settings);
  const review = { attempt: 'panel', step: 'review' } as const;
  const reviewer = {
    ...review,
    attempt: 'check-1',
    model: 'exact',
    provider: 'allowed',
    role: 'reviewer',
  } as const;
  const judge = { ...review, attempt: 'decision-1', role: 'judge' } as const;
  await send(review);
  expect((await errorOf(send({ ...reviewer, model: 'fallback' }))).code).toBe('conflict');
  await send(reviewer);
  await send({ ...reviewer, result: 'AUR-a2', state: 'completed' });
  await send({ ...judge, attempt: undefined, reason: 'No provider for missing', state: 'waiting' });
  settings.steps.review = { instructions: null, skill: 'check-new' };
  settings.fields.judge_model = 'available';
  await saveWorkflowAsRead(author, project, settings);
  const deciding = await send({ ...judge, model: 'available', provider: 'another' });
  expect(deciding.step).toMatchObject({
    instructions: 'Try CSV',
    settings_revision: 1,
    skill: 'check',
  });
  expect(deciding.reviewer).toMatchObject({
    model: 'exact',
    result: 'AUR-a2',
    settings_revision: 1,
  });
  expect(deciding.judge).toMatchObject({
    model: 'available',
    provider: 'another',
    settings_revision: 2,
  });
  settings.fields.judge_model = 'later';
  await saveWorkflowAsRead(author, project, settings);
  const decided = await send({ ...judge, result: 'AUR-a3', state: 'completed' });
  expect(decided.judge).toMatchObject({ model: 'available', settings_revision: 2 });
  await send({ ...review, result: 'AUR-a3', state: 'completed' });
  expect(
    (await author.progress({ history: true, id })).history?.filter(
      (entry) => entry.role === 'reviewer' && entry.state === 'started',
    ),
  ).toHaveLength(1);
});

test('an unresolved reviewer needs a result and a clean review skips the Judge', async () => {
  await enableWorkflowForTest(fixture.db, project);
  const review = { attempt: 'panel', step: 'review' } as const;
  const role = {
    ...review,
    attempt: 'r',
    model: 'chosen',
    provider: 'local',
    role: 'reviewer',
  } as const;
  await send(review);
  await send(role);
  expect((await errorOf(send({ ...role, state: 'completed' }))).code).toBe('validation');
  expect((await errorOf(send({ ...review, result: 'clean', state: 'completed' }))).code).toBe(
    'conflict',
  );
  await send({ ...role, result: 'clean', state: 'completed' });
  expect((await errorOf(send({ ...role, attempt: 'j', role: 'judge' }))).code).toBe('conflict');
  const finished = await send({ ...review, result: 'clean', state: 'completed' });
  expect(finished.judge).toBeNull();
});

test('shared delivery steps and independent members each have their own record', async () => {
  await enableWorkflowForTest(fixture.db, project);
  const sibling = (await author.create({ parent: 'AUR-2', title: 'Write CSV', type: 'task' })).id;
  const group = (
    await author.deliveryCreate({
      agreement: 'Test both',
      phase: 'AUR-2',
      tasks: [id, sibling],
      title: 'I/O',
    })
  ).id;
  await send({ id: group, step: 'pick_up' });
  await send({ id, step: 'implement' });
  expect((await author.progress({ id: sibling })).step).toBeNull();
  expect((await author.progress({ id: group })).step?.step).toBe('pick_up');
  expect((await author.progress({ id })).step?.step).toBe('implement');
  expect((await errorOf(author.progress({ id: 'AUR-2' }))).code).toBe('validation');
});

test('a recovered review and reviewer resume the same attempts under their original choices', async () => {
  await enableWorkflowForTest(fixture.db, project);
  const settings = emptyWorkflowSettings();
  settings.steps.review.skill = 'check-old';
  settings.fields.reviewer_model = 'chosen';
  await saveWorkflowAsRead(author, project, settings);
  const review = { attempt: 'group', step: 'review' } as const;
  const reviewer = { ...review, attempt: 'seat', role: 'reviewer' } as const;
  await send(review);
  await send({ ...reviewer, model: 'chosen', provider: 'pair' });
  await send({ ...reviewer, reason: 'Disconnected', state: 'uncertain' });
  await send({ ...review, reason: 'No status yet', state: 'uncertain' });
  await saveWorkflowAsRead(author, project, emptyWorkflowSettings());
  expect((await errorOf(send({ ...review, attempt: 'second' }))).code).toBe('conflict');
  await send({ ...review, next: 'Finish the recovered review' });
  expect(
    (
      await errorOf(
        send({ ...reviewer, attempt: 'replacement', model: 'chosen', provider: 'other' }),
      )
    ).code,
  ).toBe('conflict');
  const found = await send({ ...reviewer, next: 'Retrieve the original result' });
  expect(found.step).toMatchObject({ settings_revision: 1, skill: 'check-old' });
  expect(found.reviewer).toMatchObject({
    attempt: 'seat',
    model: 'chosen',
    provider: 'pair',
    settings_revision: 1,
  });
  await send({ ...reviewer, result: 'clean', state: 'completed' });
  expect((await send({ ...review, result: 'clean', state: 'completed' })).judge).toBeNull();
});

test.each([false, true])(
  'a late finding after clean review reaches only a Judge, during delivery: %s',
  async (delivering) => {
    await enableWorkflowForTest(fixture.db, project);
    const review = { attempt: 'group', step: 'review' } as const;
    const seat = { ...review, attempt: 'seat', role: 'reviewer' } as const;
    await send(review);
    await send({ ...seat, model: 'chosen', provider: 'one' });
    await send({ ...seat, result: 'clean', state: 'completed' });
    const clean = await send({ ...review, result: 'clean', state: 'completed' });
    const deliver = { attempt: 'ship', step: 'deliver' } as const;
    const before = delivering ? await send(deliver) : clean;
    const role = { ...review, attempt: 'judge-1', role: 'judge' } as const;
    const start = { ...role, model: 'second', provider: 'two' };
    expect((await errorOf(send(start))).code).toBe('conflict');
    const settings = emptyWorkflowSettings();
    settings.fields.judge_model = 'second';
    await saveWorkflowAsRead(author, project, settings);
    await send({ ...start, reason: 'PR comment 53' });
    const taken = await author.progress({ id });
    expect(taken.judge).toMatchObject({
      model: 'second',
      reason: 'PR comment 53',
      settings_revision: 1,
    });
    expect(taken.step).toEqual(before.step);
    expect(taken.reviewer).toEqual(clean.reviewer);
    expect(
      (
        await errorOf(
          send({
            ...deliver,
            state: delivering ? 'completed' : 'started',
            ...(delivering ? { result: 'sent' } : {}),
          }),
        )
      ).code,
    ).toBe('conflict');
    settings.fields.judge_model = 'new';
    await saveWorkflowAsRead(author, project, settings);
    const result = await author.recordProgress(
      await command({ ...role, result: 'AUR-a3', state: 'completed' }),
    );
    expect(result.judge).toMatchObject({ model: 'second', result: 'AUR-a3', settings_revision: 1 });
    expect(result.step).toEqual(before.step);
    expect(result.reviewer).toEqual(clean.reviewer);
    expect(
      (await errorOf(send({ ...start, attempt: 'judge-2', model: 'new', reason: 'PR comment 53' })))
        .code,
    ).toBe('conflict');
    const done = await send({
      ...deliver,
      state: delivering ? 'completed' : 'started',
      ...(delivering ? { result: 'sent' } : {}),
    });
    expect(done.step?.step).toBe('deliver');
  },
);

test('a late Judge keeps the evidence through pickup and checkpoints until it is replaced', async () => {
  await enableWorkflowForTest(fixture.db, project);
  const review = { step: 'review' } as const;
  const reviewer = { ...review, attempt: 'first', role: 'reviewer' } as const;
  await send(review);
  await send({ ...reviewer, model: 'one', provider: 'pair' });
  await send({ ...reviewer, result: 'clean', state: 'completed' });
  await send({ ...review, result: 'clean', state: 'completed' });
  const judge = { ...review, role: 'judge' } as const;
  await send({ ...judge, attempt: undefined, reason: 'PR comment 54', state: 'waiting' });
  const running = { ...judge, attempt: 'second', model: 'two', provider: 'pair' };
  await send(running);
  expect((await author.progress({ id })).judge?.reason).toBe('PR comment 54');
  await send({ ...running, next: 'Read the attachment' });
  expect((await author.progress({ id })).judge?.reason).toBe('PR comment 54');
  await send({ ...running, reason: 'PR comment 54 and attachment' });
  await send({ ...running, result: 'AUR-a4', state: 'completed' });
  expect((await author.progress({ id })).judge?.reason).toBe('PR comment 54 and attachment');
  expect((await errorOf(send({ ...running, attempt: 'third' }))).code).toBe('conflict');
  await send({ ...running, attempt: 'third', reason: 'PR comment 55' });
  expect((await author.progress({ id })).judge?.reason).toBe('PR comment 55');
});
