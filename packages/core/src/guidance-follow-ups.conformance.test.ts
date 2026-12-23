import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from './engine';
import { createSqliteTestStore } from './store-sqlite/testing';
import type { SqliteTestStore } from './store-sqlite/testing';
import { errorOf } from './testing/conformance';
import { approveGuidanceChange, checkGuidanceChange } from './testing/guidance';
import { addingRule } from './testing/guidance-board';

/*
 * The work a guidance change calls for, as the Engine links it, so SQLite alone
 * runs these. What the tables refuse is in each store's migration test, and the
 * links of an export are in `guidance-transfer.conformance.test.ts`.
 *
 * One board is seeded and copied per case: the open GDN-c1, drafted by the
 * session `author`; the tasks GDN-3 and GDN-4, which waits on it; and the seeds
 * GDN-s1, OTH-s1 and OTH-s2.
 */

const CHANGE = 'GDN-c1';

let image: Uint8Array;
let fixture: SqliteTestStore;
let agent: LocalEngine;
let operator: LocalEngine;

const open = () => {
  agent = new LocalEngine(fixture.store.withCaller('device:laptop'));
  operator = new LocalEngine(fixture.store.withCaller('console'));
};
const edit = (more: Partial<EngineInput<'guidanceFollowUps'>>) =>
  agent.guidanceFollowUps({ id: CHANGE, ...more });
const read = () => agent.getGuidanceChange({ history: true, id: CHANGE });
const linked = async () => (await read()).follow_ups.map(({ id }) => id);

beforeAll(async () => {
  fixture = await createSqliteTestStore();
  open();
  for (const key of ['GDN', 'OTH']) {
    await agent.create({ key, name: key, type: 'project' });
    await agent.create({ parent: key, title: 'Plan', type: 'initiative' });
    await agent.create({ parent: `${key}-1`, title: 'Phase', type: 'phase' });
    await agent.create({ parent: `${key}-2`, title: 'Fix the parser', type: 'task' });
  }
  await agent.create({ parent: 'GDN-2', title: 'Then the docs', type: 'task' });
  await agent.depend({ id: 'GDN-4', on: ['GDN-3'] });
  await agent.attach({ content: 'Body', project: 'GDN', title: 'Report' });
  for (const project of ['GDN', 'OTH', 'OTH']) {
    await agent.seedCreate({ kind: 'idea', project, title: `Ask ${project}` });
  }
  await agent.guidanceOpen({
    drafts: [addingRule('one')],
    project: 'GDN',
    reason: 'The rules moved',
    session: 'author',
    title: 'Revise',
  });
  image = fixture.image();
});

beforeEach(async () => {
  await fixture.close();
  fixture = await createSqliteTestStore(image);
  open();
});

afterAll(async () => {
  await fixture.close();
});

test('links and unlinks land as one edit, listed tasks first, with what each record says now', async () => {
  const before = await read();
  await edit({ follow_ups: ['OTH-s2', 'GDN-3'] });
  const at = Date.now() + 60_000;
  setSystemTime(new Date(at));
  try {
    const answer = await edit({
      follow_ups: ['OTH-s1', 'GDN-s1', 'GDN-4'],
      unfollow_ups: ['OTH-s2'],
    });
    expect(answer.follow_ups).toEqual([
      { id: 'GDN-3', status: 'ready', title: 'Fix the parser' },
      { id: 'GDN-4', status: 'awaiting', title: 'Then the docs' },
      { id: 'GDN-s1', status: 'new', title: 'Ask GDN' },
      { id: 'OTH-s1', status: 'new', title: 'Ask OTH' },
    ]);
    const { history, removed_drafts: _, ...after } = await read();
    expect(answer).toEqual(after);
    // It counts as a write to the change, and as an edit of nothing a check read.
    expect(after).toMatchObject({
      revision: before.revision,
      sessions: ['author'],
      state: before.state,
      updated_at: new Date(at),
    });
    expect(history?.slice(before.history?.length)).toMatchObject([
      { from_value: '{"follow_ups":[]}', to_value: '{"follow_ups":["GDN-3","OTH-s2"]}' },
      {
        caller: 'device:laptop',
        change_id: CHANGE,
        from_value: '{"follow_ups":["GDN-3","OTH-s2"]}',
        kind: 'field',
        rule_id: null,
        session: null,
        to_value: '{"follow_ups":["GDN-3","GDN-4","GDN-s1","OTH-s1"]}',
      },
    ]);
  } finally {
    setSystemTime();
  }
});

describe('a link', () => {
  test('gates nothing: whoever links the work can check, and a ruling shown before it stands', async () => {
    await agent.guidanceFollowUps({ follow_ups: ['GDN-3'], id: CHANGE });
    const { revision, settled_checks } = await checkGuidanceChange(fixture, CHANGE);
    expect((await edit({ follow_ups: ['GDN-s1'] })).state).toBe('awaiting_operator');
    const approved = await operator.guidanceApprove({ id: CHANGE, revision, settled_checks });
    expect(approved.follow_ups.map(({ id }) => id)).toEqual(['GDN-3', 'GDN-s1']);
  });

  test('is not what a ruling on earlier text is told has changed', async () => {
    const { revision } = await checkGuidanceChange(fixture, CHANGE);
    await agent.guidanceDraft({
      draft: { edit: 1, rule: 'GDN-g1', wording: 'Do it better.' },
      id: CHANGE,
      session: 'author',
    });
    await edit({ follow_ups: ['GDN-3'] });
    await edit({ follow_ups: ['GDN-s1'] });
    const ruling = operator.guidanceDecline({ id: CHANGE, reason: 'No', revision });
    expect((await errorOf(ruling)).message).toBe(
      `${CHANGE} is at revision 2, not 1: GDN-g1 edited`,
    );
  });

  const closings: [string, () => Promise<unknown>][] = [
    ['approved', () => approveGuidanceChange(fixture, CHANGE)],
    ['declined', () => operator.guidanceDecline({ id: CHANGE, reason: 'No', revision: 1 })],
    ['withdrawn', () => agent.guidanceWithdraw({ id: CHANGE, reason: 'No' })],
  ];
  test.each(closings)(
    'is added to and removed from a change once it is %s',
    async (word, close) => {
      await edit({ follow_ups: ['GDN-3'] });
      await close();
      expect(await edit({ follow_ups: ['OTH-s1'], unfollow_ups: ['GDN-3'] })).toMatchObject({
        follow_ups: [{ id: 'OTH-s1' }],
        lifecycle: word,
      });
    },
  );

  test('to a seed whose project is archived is left out of a read, and comes back with it', async () => {
    await edit({ follow_ups: ['GDN-3', 'OTH-s1'] });
    await agent.archive({ id: 'OTH' });
    expect(await linked()).toEqual(['GDN-3']);
    expect(await errorOf(edit({ unfollow_ups: ['OTH-s1'] }))).toMatchObject({ code: 'not_found' });
    expect((await edit({ unfollow_ups: ['GDN-3'] })).follow_ups).toEqual([]);
    await agent.unarchive({ id: 'OTH' });
    expect(await linked()).toEqual(['OTH-s1']);
  });
});

const refused: [string, Partial<EngineInput<'guidanceFollowUps'>>, object][] = [
  [
    'a change that does not exist',
    { follow_ups: ['GDN-3'], id: 'GDN-c9' },
    { code: 'not_found', message: "GDN-c9 doesn't exist" },
  ],
  ['no id', {}, { code: 'validation', hint: 'pass follow_ups, unfollow_ups, or both' }],
  ['empty lists', { follow_ups: [], unfollow_ups: [] }, { code: 'validation' }],
  [
    'a record that does not exist',
    { follow_ups: ['GDN-s1', 'GDN-9'] },
    { code: 'not_found', message: "GDN-9 doesn't exist" },
  ],
  [
    'a phase',
    { follow_ups: ['GDN-2'] },
    { code: 'validation', message: 'GDN-2 is a phase, not a task' },
  ],
  [
    'an artifact',
    { follow_ups: ['GDN-a1'] },
    { code: 'validation', message: 'GDN-a1 is an artifact, not a task or seed' },
  ],
  [
    'a task in another project',
    { follow_ups: ['OTH-3'] },
    { code: 'validation', message: `OTH-3 is a task in another project than ${CHANGE}` },
  ],
  [
    'a link that stands',
    { follow_ups: ['GDN-4', 'GDN-3'] },
    { code: 'validation', message: `GDN-3 is already linked to ${CHANGE}` },
  ],
  [
    'an unlink of one that does not',
    { follow_ups: ['GDN-4'], unfollow_ups: ['GDN-s1'] },
    { code: 'validation', message: `GDN-s1 is not linked to ${CHANGE}` },
  ],
  [
    'an id named twice',
    { follow_ups: ['GDN-3'], unfollow_ups: ['GDN-3'] },
    { code: 'validation', message: 'the follow-up GDN-3 occurs more than once' },
  ],
];
test.each(refused)(
  'an edit with %s is refused, and writes nothing',
  async (_name, more, expected) => {
    await edit({ follow_ups: ['GDN-3'] });
    const before = await read();
    expect(await errorOf(edit(more))).toMatchObject(expected);
    expect(await read()).toEqual(before);
  },
);

test('an archived project refuses it', async () => {
  await agent.archive({ id: 'GDN' });
  expect(await errorOf(edit({ follow_ups: ['GDN-3'] }))).toMatchObject({ code: 'not_found' });
});
