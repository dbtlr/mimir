import { expect, test } from 'bun:test';

import { LocalEngine } from '@mimir/core';
import { createSqliteTestStore } from '@mimir/core/testing';

import { seedGuidanceConsole } from '../../e2e/guidance-board';
import type { EngineChange } from '../api/guidance-queries';
import { changeStanding } from '../lib/guidance-change';

// The browser suites and the screenshots trust each id to be the state it is filed under.
test('the guidance board holds a change in every state the console draws', async () => {
  const { store } = await createSqliteTestStore();
  const engine = new LocalEngine(store.withCaller('device:laptop'));
  const board = await seedGuidanceConsole({
    agent: engine,
    key: 'GDC',
    name: 'Rules',
    operator: engine,
  });
  const read = async (id: string): Promise<EngineChange> => engine.getGuidanceChange({ id });

  const standing = async (id: string) => changeStanding(await read(id));
  expect({
    approved: await standing(board.approved),
    awaitingAddAndRetire: await standing(board.awaitingAddAndRetire),
    awaitingTwoRewords: await standing(board.awaitingTwoRewords),
    beingChecked: await standing(board.beingChecked),
    changedSinceCheck: await standing(board.changedSinceCheck),
    declined: await standing(board.declined),
    gapsToAnswer: await standing(board.gapsToAnswer),
    needsCheck: await standing(board.needsCheck),
    sentBack: await standing(board.sentBack),
  }).toEqual({
    approved: 'approved',
    awaitingAddAndRetire: 'awaiting_operator',
    awaitingTwoRewords: 'awaiting_operator',
    beingChecked: 'being_checked',
    changedSinceCheck: 'changed_since_check',
    declined: 'declined',
    gapsToAnswer: 'gaps_to_answer',
    needsCheck: 'needs_check',
    sentBack: 'needs_check',
  });
  expect((await read(board.sentBack)).sent_back).not.toBeNull();
  expect((await read(board.awaitingAddAndRetire)).drafts.map((draft) => draft.action)).toEqual([
    'add',
    'retire',
  ]);
  expect((await engine.getGuidanceRule({ id: board.ruleWithHistory })).current_version).toBe(2);
  expect((await engine.getGuidanceRule({ id: board.retiredRule })).state).toBe('retired');
});
