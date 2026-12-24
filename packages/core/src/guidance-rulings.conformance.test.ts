import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import type { EngineInput, EngineOutput } from '@mimir/contract';

import { LocalEngine } from './engine';
import { createSqliteTestStore } from './store-sqlite/testing';
import type { SqliteTestStore } from './store-sqlite/testing';
import { errorOf } from './testing/conformance';
import { checkGuidanceChange, cleanCase } from './testing/guidance';
import { addingRule } from './testing/guidance-board';

/*
 * Checking a guidance change and ruling on it, as the Engine decides both, so
 * SQLite alone runs them. The state table is in `guidance/state.test.ts`, and
 * what a failure part way leaves is in `store-sql/guidance-sql.conformance.test.ts`.
 *
 * One board is seeded and copied per case: GDN-g1 to g3 in force, settled by
 * GDN-c1, and the open GDN-c2, which rewords g1, retires g2, and adds g4 in its
 * place. The session `author` drafted it.
 */

type Change = EngineOutput<'guidanceOpen'>;

const CHANGE = 'GDN-c2';
const author = 'author';

let image: Uint8Array;
let fixture: SqliteTestStore;
/** An agent over a paired device, whose caller each of its rows stores. */
let agent: LocalEngine;
let operator: LocalEngine;

const open = () => {
  agent = new LocalEngine(fixture.store.withCaller('device:laptop'));
  operator = new LocalEngine(fixture.store.withCaller('console'));
};
const read = () => agent.getGuidanceChange({ history: true, id: CHANGE });
const check = (findings: string[] = [], session = 'reader') =>
  checkGuidanceChange(fixture, CHANGE, { findings, session });
const start = (session = 'reader') => agent.guidanceStartCheck({ id: CHANGE, session });
const finish = (more: Partial<EngineInput<'guidanceFinishCheck'>> = {}) =>
  agent.guidanceFinishCheck({
    cases: [cleanCase],
    check: 1,
    findings: [],
    id: CHANGE,
    session: 'reader',
    ...more,
  });
const answering = (more: Partial<EngineInput<'guidanceAnswer'>> = {}) =>
  agent.guidanceAnswer({
    answer: 'left_open',
    check: 1,
    finding: 1,
    id: CHANGE,
    reason: 'It is what we mean',
    session: author,
    ...more,
  });
/** The author's next edit, which moves the revision. */
const edit = async (wording = 'Do it better.') => {
  const { drafts } = await agent.getGuidanceChange({ id: CHANGE });
  const held = drafts.find(({ rule }) => rule === 'GDN-g1');
  return agent.guidanceDraft({
    draft: { edit: held?.edit, rule: 'GDN-g1', wording },
    id: CHANGE,
    session: author,
  });
};
const approve = (shown: Pick<Change, 'settled_checks' | 'revision'>, note?: string) =>
  operator.guidanceApprove({
    id: CHANGE,
    note,
    revision: shown.revision,
    settled_checks: shown.settled_checks,
  });
const sendBack = (revision: number, reason = 'Say which parsers') =>
  operator.guidanceSendBack({ id: CHANGE, reason, revision });
const decline = (revision: number, reason = 'Too broad') =>
  operator.guidanceDecline({ id: CHANGE, reason, revision });

/** The refusal `run` gets, having written nothing. */
const refusal = async (run: () => Promise<unknown>) => {
  const { exported_at: _before, ...before } = await fixture.store.export();
  const { code, hint, message } = await errorOf(run());
  const { exported_at: _after, ...after } = await fixture.store.export();
  expect(after).toEqual(before);
  return { code, hint, message };
};

beforeAll(async () => {
  fixture = await createSqliteTestStore();
  open();
  await agent.create({ key: 'GDN', name: 'Guidance', type: 'project' });
  const opening = (drafts: EngineInput<'guidanceOpen'>['drafts']) =>
    agent.guidanceOpen({
      drafts,
      project: 'GDN',
      reason: 'The rules moved',
      session: author,
      title: 'Revise',
    });
  await opening(['one', 'two', 'three'].map((name) => addingRule(name)));
  const first = await checkGuidanceChange(fixture, 'GDN-c1');
  await operator.guidanceApprove({ id: 'GDN-c1', revision: first.revision, settled_checks: 1 });
  await opening([
    { action: 'reword', base_version: 1, rule: 'GDN-g1', wording: 'Do it well.' },
    { action: 'retire', base_version: 1, rule: 'GDN-g2' },
    addingRule('four', { replaces: 'GDN-g2' }),
  ]);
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

describe('starting a check', () => {
  test('copies the exact text, and its answer shows what the check will be held to', async () => {
    const started = await start();
    expect(started).toMatchObject({ revision: 1, settled_checks: 0, state: 'being_checked' });
    expect(started.checks).toMatchObject([
      {
        caller: 'device:laptop',
        cases: null,
        current: true,
        findings: [],
        finished_at: null,
        guidance_number: 1,
        number: 1,
        revision: 1,
        session: 'reader',
      },
    ]);
    expect(started.checks[0]).not.toHaveProperty('snapshot');
    await edit();
    const [checked] = (await read()).checks;
    expect(checked).toMatchObject({ current: false, revision: 1 });
    expect(checked?.snapshot).toEqual({
      drafts: [
        {
          action: 'reword',
          applies_to: 'Work on one',
          base_version: 1,
          replaces: null,
          rule: 'GDN-g1',
          title: 'Rule one',
          why: 'Because of one',
          wording: 'Do it well.',
        },
        {
          action: 'retire',
          applies_to: null,
          base_version: 1,
          replaces: null,
          rule: 'GDN-g2',
          title: null,
          why: null,
          wording: null,
        },
        {
          action: 'add',
          applies_to: 'Work on four',
          base_version: null,
          replaces: 'GDN-g2',
          rule: 'GDN-g4',
          title: 'Rule four',
          why: 'Because of four',
          wording: 'Do four.',
        },
      ],
      reason: 'The rules moved',
      title: 'Revise',
    });
  });

  const edits: [string, (session: string) => Promise<unknown>][] = [
    [
      'saved a draft',
      (session) =>
        agent.guidanceDraft({ draft: { edit: 1, rule: 'GDN-g1', why: 'x' }, id: CHANGE, session }),
    ],
    [
      'added a rule',
      (session) => agent.guidanceDraft({ draft: addingRule('five'), id: CHANGE, session }),
    ],
    ['took a rule out', (session) => agent.guidanceRemove({ id: CHANGE, rule: 'GDN-g1', session })],
    [
      "edited the change's reason",
      (session) => agent.guidanceEditChange({ id: CHANGE, reason: 'x', revision: 1, session }),
    ],
  ];
  test.each(edits)('is refused to a session that %s', async (_name, write) => {
    await write('helper');
    expect(await refusal(() => start('helper'))).toMatchObject({
      code: 'validation',
      hint: expect.stringContaining('fresh agent session'),
      message: `session helper edited ${CHANGE}, so it cannot check it`,
    });
    expect((await start('reader')).state).toBe('being_checked');
  });

  test('is refused to the console, and to a caller that names no session', async () => {
    for (const session of [undefined, 'reader']) {
      expect(
        await refusal(() => operator.guidanceStartCheck({ id: CHANGE, session })),
      ).toMatchObject({
        code: 'validation',
        hint: expect.stringContaining('fresh agent session'),
        message: 'the console names no session, so it cannot check a change',
      });
    }
    for (const session of [undefined, ' ']) {
      expect(await refusal(() => agent.guidanceStartCheck({ id: CHANGE, session }))).toMatchObject({
        code: 'validation',
        hint: 'pass session',
      });
    }
  });

  test('keeps where it runs when it is told, whole and never blank', async () => {
    const place = { harness: 't3', host: 'env-1' };
    const started = await agent.guidanceStartCheck({ ...place, id: CHANGE, session: 'reader' });
    expect(started.checks[0]).toMatchObject(place);
    expect((await finish()).checks[0]).toMatchObject(place);
    expect((await start('second')).checks[0]).toMatchObject({ harness: null, host: null });
    for (const field of ['harness', 'host']) {
      const blank = { [field]: ' ', id: CHANGE, session: 'third' };
      expect(await refusal(() => agent.guidanceStartCheck(blank))).toMatchObject({
        code: 'validation',
        message: `${field} cannot be blank`,
      });
    }
  });

  test('a draft the operator edited can be checked by any agent session', async () => {
    await operator.guidanceDraft({
      draft: { edit: 1, rule: 'GDN-g1', wording: 'Mine.' },
      id: CHANGE,
    });
    expect((await check()).state).toBe('awaiting_operator');
  });

  test('beside one that never finished gets the next number, and the crashed one counts for nothing', async () => {
    await start('crashed');
    const started = await start();
    expect(started.checks.map(({ number }) => number)).toEqual([2, 1]);
    expect(await finish({ check: 2 })).toMatchObject({
      settled_checks: 1,
      state: 'awaiting_operator',
    });
  });
});

describe('finishing a check', () => {
  test('records its cases and findings, and a finding without an answer holds the change back', async () => {
    await start();
    const cases = [cleanCase, { as_intended: false, case: 'A tab', reading: 'It is trimmed' }];
    const finished = await finish({ cases, findings: ['Tabs are trimmed', 'No example'] });
    expect(finished).toMatchObject({ settled_checks: 0, state: 'needs_check' });
    expect(finished.checks[0]).toMatchObject({
      cases,
      findings: [
        { answer: null, answered_at: null, number: 1, text: 'Tabs are trimmed' },
        { answer: null, answered_at: null, number: 2, text: 'No example' },
      ],
    });
    expect(finished.checks[0]?.finished_at).toBeInstanceOf(Date);
    expect(await agent.getGuidanceChange({ id: CHANGE })).toEqual(finished);
  });

  test('of text that has since moved on is recorded, and does not count', async () => {
    await start();
    await edit();
    const finished = await finish();
    expect(finished).toMatchObject({ settled_checks: 1, state: 'changed_since_check' });
    expect(finished.checks[0]?.current).toBe(false);
  });

  const refused: [string, Partial<EngineInput<'guidanceFinishCheck'>>, object][] = [
    [
      'another session',
      { session: 'other' },
      {
        code: 'validation',
        message: `${CHANGE} check 1 was started by device:laptop, session reader`,
      },
    ],
    ['no session', { session: undefined }, { code: 'validation', hint: 'pass session' }],
    ['no cases', { cases: [] }, { code: 'validation' }],
    ['a blank case', { cases: [{ ...cleanCase, case: ' ' }] }, { code: 'validation' }],
    ['a blank reading', { cases: [{ ...cleanCase, reading: '' }] }, { code: 'validation' }],
    ['a blank finding', { findings: ['Real', '\n'] }, { code: 'validation' }],
    [
      'a case not read as intended and no finding',
      { cases: [cleanCase, { ...cleanCase, as_intended: false }] },
      { code: 'validation', message: expect.stringContaining('case 2') },
    ],
    [
      'a check that does not exist',
      { check: 7 },
      { code: 'not_found', message: `${CHANGE} check 7 doesn't exist` },
    ],
  ];
  test.each(refused)('is refused for %s', async (_name, more, expected) => {
    await start();
    expect(await refusal(() => finish(more))).toMatchObject(expected);
  });

  test('through another caller that gives its session is refused, and its own findings still land', async () => {
    await start();
    const writer = new LocalEngine(fixture.store.withCaller('grant:writer'));
    const clean = { cases: [cleanCase], check: 1, findings: [], id: CHANGE, session: 'reader' };
    expect(await refusal(() => writer.guidanceFinishCheck(clean))).toMatchObject({
      code: 'validation',
      message: `${CHANGE} check 1 was started by device:laptop, session reader`,
    });
    const finished = await finish({ findings: ['This disables CI'] });
    expect(finished.checks[0]).toMatchObject({
      caller: 'device:laptop',
      findings: [{ text: 'This disables CI' }],
    });
  });

  test('twice is refused, with when it finished', async () => {
    await start();
    const [first] = (await finish()).checks;
    expect(await refusal(() => finish({ findings: ['One more'] }))).toMatchObject({
      code: 'conflict',
      message: `${CHANGE} check 1 finished at ${String(first?.finished_at?.toISOString())}`,
    });
  });
});

describe('answering a finding', () => {
  test('the last answer brings the change to the operator, and keeps who gave each', async () => {
    await check(['Vague', 'Too long']);
    expect((await answering()).state).toBe('needs_check');
    const answered = await operator.guidanceAnswer({
      answer: 'left_open',
      check: 1,
      finding: 2,
      id: CHANGE,
      reason: 'It has to be',
    });
    expect(answered.state).toBe('awaiting_operator');
    expect(answered.checks[0]?.findings).toMatchObject([
      {
        answer: 'left_open',
        answer_caller: 'device:laptop',
        answer_reason: 'It is what we mean',
        answer_session: author,
      },
      { answer: 'left_open', answer_caller: 'console', answer_session: null },
    ]);
  });

  test('as fixed is refused until an edit, and holds the change back until then', async () => {
    await check(['Vague']);
    const fixed = { answer: 'fixed', reason: undefined } as const;
    expect(await refusal(() => answering(fixed))).toMatchObject({
      code: 'validation',
      hint: expect.stringContaining('edit the draft first'),
    });
    await edit();
    // A clean check of the new text does not cover the earlier check's finding.
    expect((await check()).state).toBe('needs_check');
    expect(await answering(fixed)).toMatchObject({
      settled_checks: 2,
      state: 'awaiting_operator',
    });
  });

  const refused: [string, Partial<EngineInput<'guidanceAnswer'>>, object][] = [
    ['left open with no reason', { reason: undefined }, { code: 'validation' }],
    ['a blank reason', { reason: ' ' }, { code: 'validation' }],
    ['no session', { session: undefined }, { code: 'validation', hint: 'pass session' }],
    [
      'a finding that does not exist',
      { finding: 2 },
      { code: 'not_found', message: `finding 2 of ${CHANGE} check 1 doesn't exist` },
    ],
    ['a check that does not exist', { check: 2 }, { code: 'not_found' }],
  ];
  test.each(refused)('is refused for %s', async (_name, more, expected) => {
    await check(['Vague']);
    expect(await refusal(() => answering(more))).toMatchObject(expected);
  });

  test('twice is refused, with when it was answered', async () => {
    await check(['Vague']);
    const [answered] = (await answering()).checks;
    const at = answered?.findings[0]?.answered_at?.toISOString();
    expect(await refusal(() => answering({ reason: 'Else' }))).toMatchObject({
      code: 'conflict',
      message: `finding 1 of ${CHANGE} check 1 was answered at ${String(at)}`,
    });
  });
});

describe('approving', () => {
  test('puts a change of several rules in force as one, under one guidance number', async () => {
    const approved = await approve(await check(), 'Good');
    expect(approved).toMatchObject({
      approved_since: [],
      drafts: [{ state: 'closed' }, { state: 'closed' }, { state: 'closed' }],
      guidance_number: 2,
      lifecycle: 'approved',
      outcome_reason: 'Good',
      state: 'approved',
    });
    expect((await read()).history?.at(-1)).toMatchObject({
      at: approved.updated_at,
      caller: 'console',
      from_value: 'open',
      kind: 'lifecycle',
      reason: 'Good',
      to_value: 'approved',
    });
    const rule = (id: string) => agent.getGuidanceRule({ history: true, id });
    const [one, two, four] = [await rule('GDN-g1'), await rule('GDN-g2'), await rule('GDN-g4')];
    const settled = { change_id: CHANGE, settled_at: approved.updated_at };
    expect(one).toMatchObject({
      current_version: 2,
      held_by: null,
      state: 'in_force',
      version: { ...settled, version: 2, wording: 'Do it well.' },
      versions: [{ version: 2 }, { version: 1, wording: 'Do one.' }],
    });
    // A retired rule keeps its versions, and the rule that took over names it.
    expect(two).toMatchObject({ retired_at: approved.updated_at, state: 'retired' });
    expect(two.versions).toHaveLength(1);
    expect(four).toMatchObject({
      state: 'in_force',
      version: { ...settled, replaces: 'GDN-g2', version: 1 },
    });
    expect((await agent.guidanceRules({ project: 'GDN' })).rules.map(({ id }) => id)).toEqual([
      'GDN-g1',
      'GDN-g3',
      'GDN-g4',
    ]);
  });

  test('takes a change of one rule and one word, with no note', async () => {
    await agent.guidanceDecline({ id: CHANGE, reason: 'Start small', revision: 1 });
    const { id } = await agent.guidanceOpen({
      drafts: [{ action: 'reword', base_version: 1, rule: 'GDN-g3', wording: 'Do four.' }],
      project: 'GDN',
      reason: 'A typo',
      session: author,
      title: 'One word',
    });
    await checkGuidanceChange(fixture, id);
    const approved = await operator.guidanceApprove({ id, revision: 1, settled_checks: 1 });
    expect(approved).toMatchObject({ guidance_number: 2, outcome_reason: null });
    expect((await agent.getGuidanceRule({ id: 'GDN-g3' })).version).toMatchObject({
      version: 2,
      wording: 'Do four.',
    });
  });

  test('with more or fewer settled checks than were shown is refused, naming each settled since', async () => {
    const shown = await check();
    await check([], 'second');
    await start('third');
    expect(await refusal(() => approve(shown))).toEqual({
      code: 'conflict',
      hint: `read ${CHANGE} again before ruling on it`,
      message: `${CHANGE} has 2 settled checks, not 1: check 2 settled since`,
    });
    expect(await refusal(() => approve({ revision: 1, settled_checks: 3 }))).toMatchObject({
      code: 'conflict',
      message: `${CHANGE} has 2 settled checks, not 3`,
    });
    expect((await approve({ revision: 1, settled_checks: 2 })).state).toBe('approved');
  });

  test('is refused when a finding was answered since the change was shown', async () => {
    const shown = await check(['It breaks every parser']);
    await agent.guidanceAnswer({
      answer: 'left_open',
      check: 1,
      finding: 1,
      id: CHANGE,
      reason: 'Out of scope',
      session: author,
    });
    expect(await refusal(() => approve(shown))).toMatchObject({
      code: 'conflict',
      hint: `read ${CHANGE} again before ruling on it`,
    });
    const now = await agent.getGuidanceChange({ id: CHANGE });
    expect((await approve(now)).state).toBe('approved');
  });

  test('is refused for a blank note', async () => {
    const shown = await check();
    expect((await refusal(() => approve(shown, ' '))).code).toBe('validation');
  });

  test('of another change leaves a check standing, and the read lists what was approved since', async () => {
    await check();
    const { id } = await agent.guidanceOpen({
      drafts: [
        { action: 'reword', base_version: 1, rule: 'GDN-g3', title: 'Beside' },
        addingRule('six'),
      ],
      project: 'GDN',
      reason: 'r',
      session: author,
      title: 't',
    });
    await checkGuidanceChange(fixture, id);
    await operator.guidanceApprove({ id, revision: 1, settled_checks: 1 });
    const beside = await agent.getGuidanceChange({ id: CHANGE });
    expect(beside).toMatchObject({
      approved_since: [{ change: id, guidance_number: 2, rules: ['GDN-g3', 'GDN-g5'] }],
      state: 'awaiting_operator',
    });
    // A later check read the rules as they stand now.
    expect((await check([], 'later')).approved_since).toEqual([]);
    await sendBack(1);
    expect((await agent.getGuidanceChange({ id: CHANGE })).approved_since).toEqual([]);
    expect((await check([], 'last')).state).toBe('awaiting_operator');
    expect(await approve({ revision: 1, settled_checks: 3 })).toMatchObject({
      guidance_number: 3,
    });
  });
});

test('two approvals at the same moment each take a number, and a second of one change is refused', async () => {
  await check();
  const { id } = await agent.guidanceOpen({
    drafts: [{ action: 'reword', base_version: 1, rule: 'GDN-g3', title: 'Beside' }],
    project: 'GDN',
    reason: 'r',
    session: author,
    title: 't',
  });
  await checkGuidanceChange(fixture, id);
  const settled = await Promise.allSettled(
    [CHANGE, id, id].map((each) =>
      operator.guidanceApprove({ id: each, revision: 1, settled_checks: 1 }),
    ),
  );
  const numbers = settled.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value.guidance_number] : [],
  );
  expect(new Set(numbers)).toEqual(new Set([2, 3]));
  expect(settled.find((result) => result.status === 'rejected')?.reason).toMatchObject({
    code: 'conflict',
    message: `${id} is approved`,
  });
  const { guidance_history: log, projects } = await fixture.store.export();
  expect(projects[0]?.guidance_number).toBe(3);
  expect(log.filter(({ to_value }) => to_value === 'approved')).toHaveLength(3);
});

describe('sending back', () => {
  test('keeps the drafts and the change open, and every check it had stops counting', async () => {
    await check(['Vague']);
    await answering();
    await start('slow');
    const sent = await sendBack(1);
    expect(sent).toMatchObject({
      drafts: [{ state: 'held' }, { state: 'held' }, { state: 'held' }],
      lifecycle: 'open',
      revision: 1,
      sent_back: { at: sent.updated_at, check: 2, reason: 'Say which parsers' },
      state: 'needs_check',
    });
    expect(sent.checks.map(({ current }) => current)).toEqual([false, false]);
    expect((await read()).history?.at(-1)).toMatchObject({
      caller: 'console',
      from_value: null,
      kind: 'sent_back',
      reason: 'Say which parsers',
      to_value: '2',
    });
    // The check that was running when it was sent back read what the operator refused.
    expect((await finish({ check: 2, session: 'slow' })).state).toBe('needs_check');
    // A fresh check counts, of the same text or of an edit.
    expect((await check([], 'again')).state).toBe('awaiting_operator');
  });
});

describe('a ruling', () => {
  const rulings: [string, (revision: number) => Promise<unknown>][] = [
    ['an approval', (revision) => approve({ revision, settled_checks: 1 })],
    ['a send-back', (revision) => sendBack(revision)],
    ['a decline', (revision) => decline(revision)],
  ];

  test.each(rulings)('%s of text that changed is refused with what changed', async (_n, rule) => {
    const { revision } = await check();
    await edit();
    await agent.guidanceDraft({ draft: addingRule('five'), id: CHANGE, session: author });
    await agent.guidanceEditChange({ id: CHANGE, reason: 'Else', revision: 1, session: author });
    expect(await refusal(() => rule(revision))).toEqual({
      code: 'conflict',
      hint: `read ${CHANGE} again before ruling on it`,
      message: `${CHANGE} is at revision 4, not 1: GDN-g1 edited, GDN-g5 added, reason edited`,
    });
  });

  test.each(rulings.slice(0, 2))(
    '%s before the change awaits the operator says what it still needs',
    async (_name, rule) => {
      expect(await refusal(() => rule(1))).toEqual({
        code: 'conflict',
        hint: 'it still needs a finished check of its present text',
        message: `${CHANGE} needs a check`,
      });
      await start();
      expect((await refusal(() => rule(1))).message).toBe(`${CHANGE} is being checked`);
      await finish({ findings: ['Vague', 'Long'] });
      expect(await refusal(() => rule(1))).toEqual({
        code: 'conflict',
        hint: 'it still needs an answer to finding 1 of check 1, finding 2 of check 1',
        message: `${CHANGE} is checked, with findings to answer`,
      });
      await edit();
      expect(await refusal(() => rule(2))).toEqual({
        code: 'conflict',
        hint: 'it still needs a finished check of its present text, and an answer to finding 1 of check 1, finding 2 of check 1',
        message: `${CHANGE} changed after its check`,
      });
    },
  );

  test('is refused for the first thing that is wrong with it', async () => {
    await check(['Vague']);
    await edit();
    expect((await refusal(() => approve({ revision: 1, settled_checks: 9 }))).message).toContain(
      'is at revision 2',
    );
    expect((await refusal(() => approve({ revision: 2, settled_checks: 9 }))).message).toContain(
      'changed after its check',
    );
    await decline(2);
    expect((await refusal(() => approve({ revision: 1, settled_checks: 9 }))).message).toBe(
      `${CHANGE} is declined`,
    );
  });

  test('to decline takes any open state, and a reason', async () => {
    expect((await refusal(() => decline(1, ' '))).code).toBe('validation');
    expect((await refusal(() => sendBack(1, ''))).code).toBe('validation');
    expect(await decline(1)).toMatchObject({
      guidance_number: null,
      outcome_reason: 'Too broad',
      state: 'declined',
    });
  });
});

test('a change that awaits the operator cannot be withdrawn, and one sent back can', async () => {
  await check();
  const withdraw = () => agent.guidanceWithdraw({ id: CHANGE, reason: 'Never mind' });
  expect(await refusal(withdraw)).toEqual({
    code: 'conflict',
    hint: 'ask the operator to decline it or send it back',
    message: `${CHANGE} awaits the operator, so it cannot be withdrawn`,
  });
  await sendBack(1);
  expect((await withdraw()).state).toBe('withdrawn');
});

test('a closed change and an archived project refuse every check, answer, and ruling', async () => {
  await check(['Vague']);
  await start('slow');
  const writes = [
    () => start('late'),
    () => finish({ check: 2, session: 'slow' }),
    () => answering(),
    () => approve({ revision: 1, settled_checks: 1 }),
    () => sendBack(1),
    () => decline(1),
  ];
  await agent.archive({ id: 'GDN' });
  for (const write of writes) {
    expect((await refusal(write)).code).toBe('not_found');
  }
  await agent.unarchive({ id: 'GDN' });
  await agent.guidanceWithdraw({ id: CHANGE, reason: 'Never mind' });
  for (const write of writes) {
    expect(await refusal(write)).toEqual({
      code: 'conflict',
      hint: 'open a new change',
      message: `${CHANGE} is withdrawn`,
    });
  }
});

test('a check, an answer, and a send-back each stamp the change', async () => {
  let tick = Date.now();
  try {
    for (const write of [
      () => start(),
      () => finish({ findings: ['Vague'] }),
      () => answering(),
      () => sendBack(1),
    ]) {
      tick += 60_000;
      setSystemTime(new Date(tick));
      expect((await write()).updated_at.getTime()).toBe(tick);
    }
  } finally {
    setSystemTime();
  }
});

test('the list of changes gives each its state', async () => {
  await check();
  const rows = await agent.guidanceChanges({ lifecycle: 'all', project: 'GDN' });
  expect(rows.map(({ id, state }) => [id, state])).toEqual([
    ['GDN-c1', 'approved'],
    [CHANGE, 'awaiting_operator'],
  ]);
});
