import { afterEach, beforeEach, expect, test } from 'bun:test';

import { LocalEngine } from './engine';
import type { StoreExport } from './export';
import { errorOf, refusalOf, sqliteInstance, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { approveGuidanceChange, checkTaskAsRead, readForCheck } from './testing/guidance';
import { addingRule } from './testing/guidance-board';
import { documentSource } from './transfer-source';
import { parseTransferDocument } from './transfer-validate';

/*
 * Task checks through export and import. The round trip on both databases is part of the
 * guidance board's in guidance-transfer.conformance.test.ts, and the refused documents are
 * a pure table in guidance/task-check-validate.test.ts. These cases are JavaScript's.
 */

const fresh = { dryRun: false, mode: 'fresh' } as const;
const resume = { dryRun: false, mode: 'resume' } as const;
const TASK = 'GDN-2';

let from: Instance;
let onto: Instance;
let engine: LocalEngine;

async function approve(on: Instance, name: string): Promise<void> {
  const e = new LocalEngine(on.store);
  const { id } = await e.guidanceOpen({
    drafts: [addingRule(name)],
    project: 'GDN',
    reason: 'r',
    session: 'author',
    title: 't',
  });
  await approveGuidanceChange(on, id);
}

beforeEach(async () => {
  from = await sqliteInstance();
  onto = await sqliteInstance();
  engine = new LocalEngine(from.store);
  await engine.create({ key: 'GDN', name: 'Guidance', type: 'project' });
  await engine.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
  await engine.create({ description: 'Body', parent: 'GDN-1', title: 'Task', type: 'task' });
  await approve(from, 'one');
});
afterEach(async () => {
  await from.close();
  await onto.close();
});

test('a board restored between a check and a change still catches the change', async () => {
  await checkTaskAsRead(engine, TASK, { relies_on: ['GDN-g1'], session: 's' });
  await approve(from, 'two');
  const backup = await from.store.export();
  await approve(from, 'lost');
  const read = await readForCheck(engine, TASK);

  await onto.store.import(documentSource(backup), fresh);
  const restored = new LocalEngine(onto.store);
  const names = async () =>
    (await restored.taskGuidance({ id: TASK })).changes.map(({ change, now, rule }) => [
      rule,
      change,
      now?.title,
    ]);
  expect(await names()).toEqual([['GDN-g2', 'new', 'Rule two']]);
  // What was read before the restore names a number this board has not reached.
  expect(await refusalOf(restored.checkTask({ ...read, session: 's' }))).toContain(
    'the guidance number is 2, not 3',
  );
  await approve(onto, 'three');
  expect(await names()).toEqual([
    ['GDN-g2', 'new', 'Rule two'],
    ['GDN-g3', 'new', 'Rule three'],
  ]);
});

test('a check read before a restore is refused once another approval brings its number back', async () => {
  const backup = await from.store.export();
  await approve(from, 'read');
  const read = await readForCheck(engine, TASK);

  await onto.store.import(documentSource(backup), fresh);
  await approve(onto, 'unread');
  const restored = new LocalEngine(onto.store);
  expect((await readForCheck(restored, TASK)).guidance_number).toBe(read.guidance_number);
  expect(await errorOf(restored.checkTask({ ...read, session: 's' }))).toMatchObject({
    code: 'conflict',
  });
  expect((await restored.taskGuidance({ id: TASK })).checks).toBe(0);
});

test('a check read before a restore is refused once its exception is granted again for another reason', async () => {
  const backup = await from.store.export();
  const grant = async (on: Instance, reason: string) => {
    const e = new LocalEngine(on.store.withCaller('console'));
    const read = await readForCheck(e, TASK);
    return e.exceptTask({ ...read, departs_from: ['GDN-g1'], reason });
  };
  await grant(from, 'Until GDN-9');
  const read = await readForCheck(engine, TASK);

  await onto.store.import(documentSource(backup), fresh);
  // The check number, the rule and its version are the ones that were read.
  expect((await grant(onto, 'For good')).exceptions).toMatchObject([
    { check: 1, rule: 'GDN-g1', version: 1 },
  ]);
  const restored = new LocalEngine(onto.store);
  for (const relies_on of [['GDN-g1'], undefined]) {
    expect(await errorOf(restored.checkTask({ ...read, relies_on, session: 's' }))).toMatchObject({
      code: 'conflict',
    });
  }
  expect((await restored.taskGuidance({ id: TASK })).exceptions).toMatchObject([
    { reason: 'For good' },
  ]);
});

test('a check is refused when a resumed import put a rule in force under the number it names', async () => {
  const read = await readForCheck(engine, TASK);
  const document = await from.store.export();
  const [rule] = document.guidance_rules;
  if (rule === undefined) {
    throw new Error('the board has one rule');
  }
  const beside = Object.assign(structuredClone(rule), { id: 'GDN-g2', seq: 2 });
  await from.store.import(documentSource({ ...document, guidance_rules: [rule, beside] }), resume);
  expect(await engine.taskGuidance({ id: TASK })).toMatchObject({
    guidance_number: read.guidance_number,
    rules_in_force: 2,
  });
  expect(await errorOf(engine.checkTask({ ...read, session: 's' }))).toMatchObject({
    code: 'conflict',
  });
});

test('a check of a task whose title a seed left blank is exported and imported', async () => {
  await engine.seedCreate({ kind: 'idea', project: 'GDN', title: 'Ask' });
  await engine.seedPromote({ id: 'GDN-s1', parent: 'GDN-1', title: '' });
  await checkTaskAsRead(engine, 'GDN-3');
  const document = await from.store.export();
  await onto.store.import(documentSource(document), fresh);
  expect(withoutStamp(await onto.store.export())).toEqual(withoutStamp(document));
});

test('a version 23 document imports with no checks, so its tasks were never checked', async () => {
  await checkTaskAsRead(engine, TASK);
  const { task_checks: checks, ...older } = await from.store.export();
  expect(checks).toHaveLength(1);
  // Whatever a document of that version holds under the name is not read.
  for (const document of [older, { ...older, task_checks: 'x' }]) {
    expect(parseTransferDocument({ ...document, schema_version: 23 }).task_checks).toEqual([]);
  }
  expect(() => parseTransferDocument(older)).toThrow('task_checks');
  await onto.store.import(documentSource({ ...older, schema_version: 23 }), fresh);
  expect(await new LocalEngine(onto.store).taskGuidance({ id: TASK })).toMatchObject({
    check: null,
    state: 'never_checked',
  });
});

test('a description stored with whitespace around it is exported and imported without an edit', async () => {
  await from.db
    .updateTable('node')
    .set({ description: '\n  Body\t\n' })
    .where('id', '=', TASK)
    .execute();
  const { check } = await checkTaskAsRead(engine, TASK);
  const document = await from.store.export();
  expect(document.task_checks[0]?.description).toBe('Body');
  await onto.store.import(documentSource(document), fresh);
  const restored = new LocalEngine(onto.store);
  expect(await restored.taskGuidance({ id: TASK })).toMatchObject({
    check,
    edited: false,
    state: 'current',
  });
  expect((await restored.getNode({ id: TASK })).guidance?.state).toBe('current');
});

test('a check whose description a document pads or leaves blank is stored as a read returns it', async () => {
  await engine.create({ parent: 'GDN-1', title: 'Bare', type: 'task' });
  await checkTaskAsRead(engine, TASK);
  await checkTaskAsRead(engine, 'GDN-3');
  const document = await from.store.export();
  const padded: StoreExport = {
    ...document,
    task_checks: document.task_checks.map((check) => ({
      ...check,
      description: check.task === TASK ? ' Body\n' : '  ',
    })),
  };
  await onto.store.import(documentSource(padded), fresh);
  const restored = new LocalEngine(onto.store);
  for (const { guidance, id } of (await restored.list({ project: 'GDN' })).items) {
    expect(guidance?.state).toBe('current');
    expect(await restored.taskGuidance({ id })).toMatchObject({ edited: false, state: 'current' });
  }
  expect(withoutStamp(await onto.store.export())).toEqual(withoutStamp(document));
  expect(await onto.store.import(documentSource(padded), resume)).toMatchObject({ created: 0 });
});

test('a resume takes checks and their rules in any order, and refuses others for a task', async () => {
  await approve(from, 'two');
  await checkTaskAsRead(engine, TASK, { relies_on: ['GDN-g1', 'GDN-g2'], session: 's' });
  await checkTaskAsRead(engine, TASK);
  const document = await from.store.export();
  const shuffled: StoreExport = {
    ...document,
    task_checks: document.task_checks
      .toReversed()
      .map((check) => Object.assign(structuredClone(check), { rules: check.rules.toReversed() })),
  };
  await onto.store.import(documentSource(shuffled), fresh);
  expect(withoutStamp(await onto.store.export())).toEqual(withoutStamp(document));
  expect(await onto.store.import(documentSource(shuffled), resume)).toMatchObject({ created: 0 });
  const [first] = document.task_checks;
  for (const task_checks of [
    first === undefined ? [] : [first],
    document.task_checks.map((check) => ({ ...check, session: 'else' })),
  ]) {
    expect(
      await refusalOf(onto.store.import(documentSource({ ...document, task_checks }), resume)),
    ).toContain(`${TASK} already exists and differs`);
  }
});
