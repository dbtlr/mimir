import { afterEach, expect, test } from 'bun:test';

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
import { createSqliteTestStore } from '@mimir/core/testing';

import { countBadge } from './badge-count';
import { resolveKindSettings } from './kind-settings';

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

test('the badge counts the uncleared entries of badge-on kinds', async () => {
  const handle = await createSqliteTestStore();
  close = handle.close;
  const { store } = handle;
  const engine = new LocalEngine(store);
  const kinds = createKindSettingStore({ db: handle.db, dialect: sqliteDialect });

  await createProject(store, { key: 'AAA', name: 'Alpha' });
  await updateProject(store, 'AAA', { briefed: true });
  const initiative = await createInitiative(store, { projectId: 'AAA', title: 'init' });
  const phase = await createPhase(store, { parentId: initiative.id, title: 'phase' });
  const task = (title: string) => createTask(store, { parentId: phase.id, title });
  const blocked = async (title: string) => {
    const made = await task(title);
    await blockTask(store, made.id, 'need a key', 'you');
    return made;
  };

  // Persistent kind: it holds other work, so reading it leaves it counted.
  const holding = await blocked('holding');
  await depend(store, (await task('waits')).id, [holding.id]);
  // Read-clearing kind: one unread, one read, one dismissed.
  await blocked('unread');
  const read = await blocked('read');
  const dismissed = await blocked('dismissed');
  // Badge off by default: a question and an unread brief.
  await groomTasks(store, [(await task('asks')).id], 'needs_answers', 'which database?');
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
    savedAt: new Date().toISOString(),
  });

  const rows = await engine.inbox({});
  const subjectOf = (title: string) => rows.find((row) => row.title === title)!.subject;
  expect(rows.map((row) => row.kind).toSorted()).toEqual([
    'blocked',
    'blocked',
    'blocked',
    'blocked_holding',
    'brief',
    'needs_answers',
  ]);
  await engine.inboxRead({ id: subjectOf(holding.title) });
  await engine.inboxRead({ id: subjectOf(read.title) });
  await engine.inboxDismiss({ id: subjectOf(dismissed.title) });

  const count = async () => countBadge(await engine.inbox({}), await resolveKindSettings(kinds));
  // The read persistent entry and the unread blocked one.
  expect(await count()).toBe(2);

  await kinds.set('needs_answers', 'badge', true);
  expect(await count()).toBe(3);
});
