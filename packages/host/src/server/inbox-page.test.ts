import { afterEach, beforeEach, expect, test } from 'bun:test';

import { INBOX_KIND_VALUES } from '@mimir/contract';
import {
  blockTask,
  createInitiative,
  createKindSettingStore,
  createPhase,
  createProject,
  createTask,
  depend,
  groomTasks,
  LocalEngine,
  sqliteDialect,
  updateProject,
} from '@mimir/core';
import type { KindSettingStore } from '@mimir/core';
import { addingRule, checkGuidanceChange, createSqliteTestStore } from '@mimir/core/testing';

import { countBadge } from './badge-count';
import { readInboxPage } from './inbox-page';
import { resolveKindSettings } from './kind-settings';

let close: (() => Promise<void>) | undefined;
let engine: LocalEngine;
let kinds: KindSettingStore;

/** One entry of each inbox kind, over a real Engine. */
beforeEach(async () => {
  const handle = await createSqliteTestStore();
  close = handle.close;
  const { store } = handle;
  engine = new LocalEngine(store);
  kinds = createKindSettingStore({ db: handle.db, dialect: sqliteDialect });

  await createProject(store, { key: 'AAA', name: 'Alpha' });
  await updateProject(store, 'AAA', { briefed: true });
  const initiative = await createInitiative(store, { projectId: 'AAA', title: 'init' });
  const phase = await createPhase(store, { parentId: initiative.id, title: 'phase' });
  const task = async (title: string) => (await createTask(store, { parentId: phase.id, title })).id;
  const blocked = async (title: string) => {
    const id = await task(title);
    await blockTask(store, id, 'need a key', 'you');
    return id;
  };

  const holding = await blocked('holding');
  await depend(store, await task('waits'), [holding]);
  await blocked('plain');
  const stopped = await engine.deliveryCreate({ phase: phase.id, tasks: [], title: 'stuck' });
  await engine.deliveryBlock({ id: stopped.id, reason: 'CI down' });
  const run = await engine.deliveryCreate({
    agreement: 'Ship it.',
    phase: phase.id,
    tasks: [await task('member')],
    title: 'run',
  });
  await engine.deliveryStart({ id: run.id });
  await engine.deliverySubmit({ id: run.id });
  for (const delivery of [run.id, undefined]) {
    await engine.decide({
      class: 'other',
      delivery,
      options: ['Yes', 'No'],
      project: 'AAA',
      question: 'Proceed?',
      recommended: 1,
    });
  }
  await engine.guidanceOpen({
    drafts: [addingRule('one')],
    project: 'AAA',
    reason: 'r',
    session: 's',
    title: 'Rules',
  });
  await checkGuidanceChange(handle, 'AAA-c1');
  await groomTasks(store, [await task('asks')], 'needs_answers', '1. Which one?\n2. When?');
  await store.briefs.save({
    model: 'writer',
    pageReadAt: new Date().toISOString(),
    pieces: [
      {
        action_prompt: null,
        action_statement: null,
        brief: 'The work moved.',
        related_records: [],
        theme: 'momentum',
        title: 'Momentum',
      },
    ],
    project: 'AAA',
  });
});

afterEach(async () => {
  await close?.();
});

const badged = async () =>
  (await readInboxPage(engine, kinds)).filter((row) => row.badge).map((row) => row.kind);

test('the page lists one entry of each kind, with a question’s note and how many it asks', async () => {
  const rows = await readInboxPage(engine, kinds);

  expect(rows.map((row) => row.kind)).toEqual([...INBOX_KIND_VALUES]);
  const asked = rows.find((row) => row.kind === 'needs_answers');
  expect(asked).toMatchObject({
    awaiting_on: [],
    question: '1. Which one?\n2. When?',
    questions: 2,
  });
  expect(rows.filter((row) => row.questions !== undefined)).toHaveLength(1);
});

test('the badge-on entries number the same as the badge count a push carries, as the settings change', async () => {
  const pushed = async () => countBadge(await engine.inbox({}), await resolveKindSettings(kinds));
  expect((await badged()).length).toBe(await pushed());
  expect(await badged()).toContain('blocked');
  expect(await badged()).not.toContain('brief');

  await kinds.set('blocked', 'badge', false);
  await kinds.set('brief', 'badge', true);

  expect(await badged()).not.toContain('blocked');
  expect(await badged()).toContain('brief');
  expect((await badged()).length).toBe(await pushed());
});

test('a dismissed entry leaves the page, and its record is unchanged', async () => {
  const plain = (await readInboxPage(engine, kinds)).find((row) => row.kind === 'blocked')!;
  const before = await engine.getNode({ id: plain.subject });

  await engine.inboxDismiss({ id: plain.subject });

  const after = await readInboxPage(engine, kinds);
  expect(after.map((row) => row.subject)).not.toContain(plain.subject);
  expect(await engine.getNode({ id: plain.subject })).toEqual(before);
});
