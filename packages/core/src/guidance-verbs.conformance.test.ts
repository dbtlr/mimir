import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';

import type { Caller, EngineInput, EngineOutput } from '@mimir/contract';

import { LocalEngine } from './engine';
import { createSqliteTestStore } from './store-sqlite/testing';
import type { SqliteTestStore } from './store-sqlite/testing';
import { errorOf } from './testing/conformance';
import { approveGuidanceChange } from './testing/guidance';

/*
 * The guidance rules JavaScript decides, so SQLite alone runs them. What each
 * database decides (the one held draft, list order and filters) is in
 * `store-sql/guidance-sql.conformance.test.ts`.
 *
 * One board is seeded and copied per case. GDN holds g1 to g3 in force and g4
 * retired, all settled by GDN-c1 and GDN-c2; g5 proposed and free, from the
 * withdrawn GDN-c3; and g6 drafted by the open GDN-c4.
 */

type Change = EngineOutput<'guidanceOpen'>;
type DraftInput = EngineInput<'guidanceDraft'>['draft'];

const session = 'agent-1';
const text = (name: string) => ({
  applies_to: `Work on ${name}`,
  title: `Rule ${name}`,
  why: `Because of ${name}`,
  wording: `Do ${name}.`,
});
const adding = (name: string, more: Partial<DraftInput> = {}): DraftInput => ({
  action: 'add',
  kind: 'principle',
  ...text(name),
  ...more,
});

let image: Uint8Array;
let fixture: SqliteTestStore;
let e: LocalEngine;

const opening = (drafts: DraftInput[], more: Partial<EngineInput<'guidanceOpen'>> = {}) =>
  e.guidanceOpen({
    drafts,
    project: 'GDN',
    reason: 'The rules moved',
    session,
    title: 'Revise',
    ...more,
  });
const draft = (id: string, input: DraftInput, by = session) =>
  e.guidanceDraft({ draft: input, id, session: by });
const remove = (id: string, rule: string) => e.guidanceRemove({ id, rule, session });
const read = (id: string) => e.getGuidanceChange({ history: true, id });
const rule = (id: string) => e.getGuidanceRule({ draft: true, history: true, id });
const draftOf = (change: Change, id: string) => change.drafts.find((row) => row.rule === id);
/** Every guidance row as stored, to show that a refusal or an empty save wrote nothing. */
const stored = async () => {
  const tables = [
    'rule',
    'version',
    'change',
    'draft',
    'tag',
    'relation',
    'source',
    'history',
    'check',
    'finding',
  ];
  return Promise.all(
    tables.map((table) =>
      fixture.db
        .selectFrom(`guidance_${table}` as 'guidance_rule')
        .selectAll()
        .execute(),
    ),
  );
};
/** The refusal `run` gets, having written nothing. */
const refusal = async (run: () => Promise<unknown>) => {
  const before = await stored();
  const { code, hint, message } = await errorOf(run());
  expect(await stored()).toEqual(before);
  return { code, hint, message };
};

beforeAll(async () => {
  fixture = await createSqliteTestStore();
  e = new LocalEngine(fixture.store);
  await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
  await e.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
  await e.create({ parent: 'GDN-1', title: 'Phase', type: 'phase' });
  await e.create({ parent: 'GDN-2', title: 'Task', type: 'task' });
  await e.create({ parent: 'GDN-2', title: 'Later task', type: 'task' });
  await e.attach({ content: 'Body', links: ['GDN-3'], title: 'Spec' });
  await e.create({ key: 'OTH', name: 'Other', type: 'project' });
  await e.create({ parent: 'OTH', title: 'Plan', type: 'initiative' });
  await opening([adding('one')], { project: 'OTH' });
  await opening([adding('one'), adding('two'), adding('three'), adding('four')]);
  await approveGuidanceChange(fixture, 'GDN-c1');
  await opening([{ action: 'retire', base_version: 1, rule: 'GDN-g4' }]);
  await approveGuidanceChange(fixture, 'GDN-c2');
  await opening([adding('five')]);
  await e.guidanceWithdraw({ id: 'GDN-c3', reason: 'Too early' });
  await opening([adding('six')]);
  image = fixture.image();
});

beforeEach(async () => {
  await fixture.close();
  fixture = await createSqliteTestStore(image);
  e = new LocalEngine(fixture.store);
});

afterAll(async () => {
  await fixture.close();
});

describe('opening a change', () => {
  test('files the change and every draft, and gives each new rule its number', async () => {
    const change = await opening([
      adding('seven', { kind: 'branding', related: ['GDN-g2', 'GDN-g1'], tags: [' b ', 'a', 'b'] }),
      { action: 'reword', base_version: 1, rule: 'GDN-g1', title: 'New title' },
      { action: 'retire', base_version: 1, rule: 'GDN-g2' },
    ]);
    expect(change).toMatchObject({
      id: 'GDN-c5',
      lifecycle: 'open',
      outcome_reason: null,
      project_key: 'GDN',
      reason: 'The rules moved',
      revision: 1,
      seq: 5,
      sessions: [session],
      title: 'Revise',
    });
    expect(change.created_at).toBeInstanceOf(Date);
    expect(change.drafts).toMatchObject([
      {
        action: 'add',
        base_version: null,
        edit: 1,
        rule: 'GDN-g7',
        state: 'held',
        ...text('seven'),
      },
      { action: 'reword', base_version: 1, rule: 'GDN-g1', ...text('one'), title: 'New title' },
      { action: 'retire', base_version: 1, rule: 'GDN-g2', title: null, why: null, wording: null },
    ]);
    // What the write answered is what a read answers.
    expect(await e.getGuidanceChange({ id: change.id })).toEqual(change);
    expect(await rule('GDN-g7')).toMatchObject({
      current_version: null,
      held_by: 'GDN-c5',
      kind: 'branding',
      related: ['GDN-g1', 'GDN-g2'],
      state: 'proposed',
      tags: ['a', 'b'],
      version: null,
    });
    expect((await rule('GDN-g1')).version).toMatchObject({ ...text('one'), version: 1 });
  });

  test('files nothing when one draft is refused', async () => {
    expect(
      await refusal(() => opening([adding('seven'), { action: 'reword', rule: 'GDN-g99' }])),
    ).toMatchObject({ code: 'not_found', message: "GDN-g99 doesn't exist" });
    expect((await opening([adding('seven')])).drafts[0]?.rule).toBe('GDN-g7');
  });

  test.each([
    ['a blank title', { title: ' ' }],
    ['a title of two lines', { title: 'One\nTwo' }],
    ['a blank reason', { reason: '\n' }],
    ['no drafts', { drafts: [] }],
  ])('is refused for %s', async (_name, more) => {
    expect((await refusal(() => opening([adding('seven')], more as object))).code).toBe(
      'validation',
    );
  });

  test('is refused in an archived or unknown project', async () => {
    await e.archive({ id: 'GDN' });
    expect((await refusal(() => opening([adding('seven')]))).code).toBe('conflict');
    expect((await refusal(() => opening([adding('x')], { project: 'ZZZ' }))).code).toBe(
      'not_found',
    );
    expect((await refusal(() => e.guidanceWithdraw({ id: 'GDN-c4', reason: 'x' }))).code).toBe(
      'not_found',
    );
  });

  test('is refused once a project has used every id', async () => {
    for (const column of ['last_guidance_change_seq', 'last_guidance_rule_seq'] as const) {
      await fixture.db
        .updateTable('project')
        .set({ [column]: 2 ** 31 - 1 })
        .execute();
      expect(await refusal(() => opening([adding('seven')]))).toMatchObject({
        code: 'validation',
        message: expect.stringContaining('id it can hold'),
      });
      await fixture.db
        .updateTable('project')
        .set({ [column]: 50 })
        .execute();
    }
  });
});

describe('a draft', () => {
  const refused: [string, DraftInput, string, string?][] = [
    ['a new rule with no kind', adding('x', { kind: undefined }), 'validation'],
    ['a new rule with no wording', adding('x', { wording: undefined }), 'validation'],
    ['a new rule with a blank why', adding('x', { why: ' ' }), 'validation'],
    ['a new rule with a title of two lines', adding('x', { title: 'a\r\nb' }), 'validation'],
    ['a new rule with an edit', adding('x', { edit: 1 }), 'validation'],
    ['a new rule related to an unknown one', adding('x', { related: ['GDN-g99'] }), 'not_found'],
    ['a new rule related to a foreign one', adding('x', { related: ['OTH-g1'] }), 'validation'],
    ['a new rule related to a task', adding('x', { related: ['GDN-3'] }), 'validation'],
    ['a new rule from a phase', adding('x', { sources: ['GDN-2'] }), 'validation'],
    ['a new rule from a foreign task', adding('x', { sources: ['OTH-1'] }), 'validation'],
    ['a new rule from an unknown artifact', adding('x', { sources: ['GDN-a9'] }), 'not_found'],
    ['no action and no rule', { title: 'x' }, 'validation'],
    ['a reword that names no rule', { action: 'reword', title: 'x' }, 'validation'],
    ['a rule with no action', { rule: 'GDN-g1', title: 'x' }, 'validation'],
    ['an add of a rule in force', { action: 'add', rule: 'GDN-g1' }, 'validation'],
    ['a foreign rule', { action: 'reword', rule: 'OTH-g1' }, 'validation'],
    ['a task as the rule', { action: 'reword', rule: 'GDN-3' }, 'validation'],
    ['an edit over no draft', { action: 'reword', edit: 1, rule: 'GDN-g1' }, 'validation'],
    ['a new rule with a version', adding('x', { base_version: 1 }), 'validation', 'leave out'],
    [
      'a proposed rule with a version',
      { action: 'add', base_version: 1, rule: 'GDN-g5' },
      'validation',
      'leave out',
    ],
    [
      'a save over a draft with a version',
      { base_version: 1, edit: 1, rule: 'GDN-g6', title: 'x' },
      'validation',
      'leave out',
    ],
    [
      'a retirement with text',
      { action: 'retire', base_version: 1, rule: 'GDN-g1', title: 'x' },
      'validation',
    ],
    [
      'a new rule whose wording nests too deep after an indented fence',
      adding('x', { wording: `    \`\`\`\n${'> '.repeat(33)}deep` }),
      'validation',
      'line 2',
    ],
    [
      'a new rule whose wording nests too deep',
      adding('x', { wording: `${'> '.repeat(33)}deep` }),
      'validation',
      'line 1',
    ],
    [
      'a retirement with replaces',
      { action: 'retire', base_version: 1, replaces: null, rule: 'GDN-g1' },
      'validation',
    ],
    [
      'a reword with a kind',
      { action: 'reword', base_version: 1, kind: 'product', rule: 'GDN-g1' },
      'validation',
    ],
    [
      'a rule that replaces itself',
      { action: 'reword', base_version: 1, replaces: 'GDN-g1', rule: 'GDN-g1' },
      'validation',
    ],
    [
      'replaces that names an unknown rule',
      { action: 'reword', base_version: 1, replaces: 'GDN-g99', rule: 'GDN-g1' },
      'not_found',
    ],
    [
      'replaces that names a foreign rule',
      { action: 'reword', base_version: 1, replaces: 'OTH-g1', rule: 'GDN-g1' },
      'validation',
    ],
    [
      'replaces that names a proposed rule',
      { action: 'reword', base_version: 1, replaces: 'GDN-g5', rule: 'GDN-g1' },
      'validation',
    ],
    [
      'a retired rule reworded',
      { action: 'reword', rule: 'GDN-g4' },
      'validation',
      'add a rule that replaces it',
    ],
    [
      'a retired rule retired',
      { action: 'retire', rule: 'GDN-g4' },
      'validation',
      'add a rule that replaces it',
    ],
    ['a proposed rule reworded', { action: 'reword', rule: 'GDN-g5' }, 'validation', 'with add'],
    ['a proposed rule retired', { action: 'retire', rule: 'GDN-g5' }, 'validation', 'with add'],
    [
      'replaces that names a rule in force',
      { action: 'reword', base_version: 1, replaces: 'GDN-g2', rule: 'GDN-g1' },
      'validation',
      'retire GDN-g2 in the same change',
    ],
  ];
  test.each(refused)('is refused for %s', async (_name, input, code, hint = '') => {
    expect(await refusal(() => draft('GDN-c4', input))).toMatchObject({
      code,
      ...(hint === '' ? {} : { hint: expect.stringContaining(hint) }),
    });
  });

  test('of a rule another open change holds is refused, naming that change and its age', async () => {
    const held = await opening([{ action: 'reword', base_version: 1, rule: 'GDN-g1' }]);
    setSystemTime(new Date(held.created_at.getTime() + 3 * 24 * 60 * 60 * 1000));
    try {
      expect(
        await refusal(() => draft('GDN-c4', { action: 'retire', base_version: 1, rule: 'GDN-g1' })),
      ).toEqual({
        code: 'conflict',
        hint: 'add the edit to GDN-c5, or wait until it closes',
        message: 'GDN-g1 is held by GDN-c5, opened 3d ago',
      });
    } finally {
      setSystemTime();
    }
  });

  test('of a rule two callers race for goes to one, and the other gets that refusal', async () => {
    const race = await Promise.allSettled([
      opening([{ action: 'reword', base_version: 1, rule: 'GDN-g1' }]),
      draft('GDN-c4', { action: 'reword', base_version: 1, rule: 'GDN-g1' }),
    ]);
    expect(race.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(race.find((result) => result.status === 'rejected')?.reason).toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/^GDN-g1 is held by GDN-c[45], opened just now$/),
    });
  });

  test('saves over what it holds, and leaves the version in force alone', async () => {
    await draft('GDN-c4', { action: 'reword', base_version: 1, rule: 'GDN-g1' });
    const change = await draft(
      'GDN-c4',
      { edit: 1, replaces: 'GDN-g4', rule: 'GDN-g1', wording: 'Do more.' },
      'agent-2',
    );
    expect(draftOf(change, 'GDN-g1')).toMatchObject({
      ...text('one'),
      edit: 2,
      replaces: 'GDN-g4',
      wording: 'Do more.',
    });
    expect(change.sessions).toEqual([session, 'agent-2']);
    expect((await rule('GDN-g1')).version).toMatchObject({ ...text('one'), replaces: null });
    const cleared = await draft('GDN-c4', { edit: 2, replaces: null, rule: 'GDN-g1' });
    expect(draftOf(cleared, 'GDN-g1')).toMatchObject({
      edit: 3,
      replaces: null,
      wording: 'Do more.',
    });
  });

  test('saved over an older edit, or with none, is refused with the newer text', async () => {
    await draft('GDN-c4', { edit: 1, rule: 'GDN-g6', wording: 'Do six now.' });
    const newer = {
      hint: expect.stringMatching(/Rule six[^]*Work on six[^]*Because of six[^]*Do six now\./),
      message: expect.stringContaining('edit 2'),
    };
    const save = { rule: 'GDN-g6', title: 'Late' };
    expect(await refusal(() => draft('GDN-c4', { ...save, edit: 1 }))).toMatchObject({
      code: 'conflict',
      ...newer,
    });
    expect(await refusal(() => draft('GDN-c4', save))).toMatchObject({
      code: 'validation',
      ...newer,
    });
  });

  test('that joins over another version, or names none, is refused with the text in force', async () => {
    const reword = { action: 'reword', rule: 'GDN-g1' } as const;
    const next = await opening([{ ...reword, base_version: 1, wording: 'Do one now.' }]);
    await approveGuidanceChange(fixture, next.id);
    const inForce = {
      hint: expect.stringMatching(/Rule one[^]*Work on one[^]*Because of one[^]*Do one now\./),
      message: expect.stringContaining('v2'),
    };
    const late = { ...reword, wording: 'Do one, late.' };
    expect(await refusal(() => draft('GDN-c4', { ...late, base_version: 1 }))).toMatchObject({
      code: 'conflict',
      ...inForce,
    });
    expect(await refusal(() => draft('GDN-c4', late))).toMatchObject({
      code: 'validation',
      ...inForce,
    });
    const retire = { action: 'retire', base_version: 1, rule: 'GDN-g1' } as const;
    expect(await refusal(() => opening([retire]))).toMatchObject({ code: 'conflict', ...inForce });
    expect(draftOf(await draft('GDN-c4', { ...late, base_version: 2 }), 'GDN-g1')).toMatchObject({
      base_version: 2,
      wording: 'Do one, late.',
    });
  });

  test('of a rule its change took up meanwhile is answered with the draft held there', async () => {
    const reword = { action: 'reword', base_version: 1, rule: 'GDN-g1' } as const;
    await draft('GDN-c4', { ...reword, wording: 'The first to land.' });
    expect(await refusal(() => draft('GDN-c4', { ...reword, wording: 'Second.' }))).toMatchObject({
      code: 'validation',
      hint: expect.stringContaining('The first to land.'),
      message: expect.stringContaining('names no edit'),
    });
  });

  test('saved with nothing changed writes nothing', async () => {
    const retiring = await draft('GDN-c4', { action: 'retire', base_version: 1, rule: 'GDN-g1' });
    const before = await stored();
    expect(await draft('GDN-c4', { edit: 1, rule: 'GDN-g6', title: 'Rule six' })).toEqual(retiring);
    expect(await draft('GDN-c4', { action: 'retire', edit: 1, rule: 'GDN-g1' })).toEqual(retiring);
    expect(await stored()).toEqual(before);
  });

  test('switches between reword and retire, from the version in force each time', async () => {
    await draft('GDN-c4', {
      action: 'reword',
      base_version: 1,
      replaces: 'GDN-g4',
      rule: 'GDN-g1',
      title: 'Mine',
    });
    const retired = await draft('GDN-c4', { action: 'retire', edit: 1, rule: 'GDN-g1' });
    expect(draftOf(retired, 'GDN-g1')).toMatchObject({
      action: 'retire',
      applies_to: null,
      base_version: 1,
      edit: 2,
      replaces: null,
      title: null,
      why: null,
      wording: null,
    });
    expect(
      (await refusal(() => draft('GDN-c4', { edit: 2, rule: 'GDN-g1', title: 'x' }))).code,
    ).toBe('validation');
    const again = await draft('GDN-c4', { action: 'reword', edit: 2, rule: 'GDN-g1', why: 'Now' });
    expect(draftOf(again, 'GDN-g1')).toMatchObject({
      ...text('one'),
      action: 'reword',
      edit: 3,
      replaces: null,
      why: 'Now',
    });
  });

  test('never switches to or from add', async () => {
    await draft('GDN-c4', { action: 'reword', base_version: 1, rule: 'GDN-g1' });
    for (const input of [
      { action: 'retire', edit: 1, rule: 'GDN-g6' },
      { action: 'reword', edit: 1, rule: 'GDN-g6' },
      { action: 'add', edit: 1, rule: 'GDN-g1' },
    ] as const) {
      expect((await refusal(() => draft('GDN-c4', input))).code).toBe('validation');
    }
  });

  test('of a proposed rule no change holds starts from its latest draft and keeps its number', async () => {
    const change = await draft('GDN-c4', {
      action: 'add',
      rule: 'GDN-g5',
      wording: 'Do five now.',
    });
    expect(draftOf(change, 'GDN-g5')).toMatchObject({
      ...text('five'),
      action: 'add',
      base_version: null,
      edit: 1,
      wording: 'Do five now.',
    });
    const again = { action: 'add', rule: 'GDN-g5' } as const;
    await remove('GDN-c4', 'GDN-g5');
    const { hint } = await refusal(() => draft('GDN-c4', { ...again, tags: ['x'] }));
    expect(hint).toContain('edit the rule');
    const back = await draft('GDN-c4', again);
    expect(draftOf(back, 'GDN-g5')?.wording).toBe('Do five now.');
    expect((await rule('GDN-g5')).kind).toBe('principle');
  });

  test('may name a rule the same change retires, in either order', async () => {
    const change = await opening([
      adding('seven', { replaces: 'GDN-g1' }),
      { action: 'retire', base_version: 1, rule: 'GDN-g1' },
    ]);
    expect(draftOf(change, 'GDN-g7')?.replaces).toBe('GDN-g1');
    const names = { code: 'validation', message: expect.stringContaining('GDN-g7') };
    expect(await refusal(() => remove(change.id, 'GDN-g1'))).toMatchObject(names);
    expect(
      await refusal(() => draft(change.id, { action: 'reword', edit: 1, rule: 'GDN-g1' })),
    ).toMatchObject(names);
    await draft(change.id, { edit: 1, replaces: null, rule: 'GDN-g7' });
    expect((await remove(change.id, 'GDN-g1')).drafts).toHaveLength(1);
  });

  test('twice of one rule in one opening is refused', async () => {
    const twice = { action: 'reword', base_version: 1, rule: 'GDN-g1' } as const;
    expect((await refusal(() => opening([twice, twice]))).code).toBe('validation');
  });
});

/** The Engine a caller of this kind writes through. */
const as = (caller?: Caller) =>
  new LocalEngine(caller === undefined ? fixture.store : fixture.store.withCaller(caller));
/** An edit of the open change by the session `name`. */
const from = (name: string) => ({ id: 'GDN-c4', session: name });

describe('a session', () => {
  const writes: [string, (engine: LocalEngine, by: { session?: string }) => Promise<unknown>][] = [
    [
      'open',
      (engine, by) =>
        engine.guidanceOpen({
          ...by,
          drafts: [adding('seven')],
          project: 'GDN',
          reason: 'r',
          title: 't',
        }),
    ],
    [
      'draft',
      (engine, by) => engine.guidanceDraft({ ...by, draft: adding('seven'), id: 'GDN-c4' }),
    ],
    [
      'edit the change itself',
      (engine, by) =>
        engine.guidanceEditChange({ ...by, id: 'GDN-c4', revision: 1, title: 'Else' }),
    ],
    ['remove', (engine, by) => engine.guidanceRemove({ ...by, id: 'GDN-c5', rule: 'GDN-g7' })],
  ];
  test.each(writes)('is required to %s, except from the console', async (_name, write) => {
    await opening([adding('seven'), adding('eight')]);
    for (const caller of [undefined, 'device:laptop', 'grant:bot', 'agent-run'] as const) {
      for (const by of [{}, { session: ' ' }]) {
        expect(await refusal(() => write(as(caller), by))).toMatchObject({
          code: 'validation',
          message: expect.stringContaining('must name the session'),
        });
      }
    }
    expect(await refusal(() => write(as('console'), { session }))).toMatchObject({
      code: 'validation',
      message: expect.stringContaining('names no session'),
    });
    const { sessions } = (await write(as('console'), {})) as Change;
    expect(sessions).not.toContain(null);
  });

  test('is kept with the caller on each draft and member row, and listed once, first edit first', async () => {
    const laptop = as('device:laptop');
    const operator = as('console');
    await laptop.guidanceDraft({
      ...from('b'),
      draft: { action: 'reword', base_version: 1, rule: 'GDN-g1' },
    });
    await laptop.guidanceDraft({ ...from('a'), draft: { edit: 1, rule: 'GDN-g1', title: 'x' } });
    await operator.guidanceDraft({ draft: { edit: 2, rule: 'GDN-g1', title: 'y' }, id: 'GDN-c4' });
    await laptop.guidanceRemove({ ...from('b'), rule: 'GDN-g1' });
    const change = await read('GDN-c4');
    expect(change.sessions).toEqual([session, 'b', 'a']);
    const row = { change_id: 'GDN-c4', reason: null, rule_id: 'GDN-g1' };
    const added = { ...row, from_value: null, kind: 'member', to_value: 'added' } as const;
    expect(change.history?.slice(1)).toMatchObject([
      { ...added, caller: 'device:laptop', session: 'b' },
      {
        ...row,
        caller: 'device:laptop',
        from_value: '1',
        kind: 'draft',
        session: 'a',
        to_value: '2',
      },
      { ...row, caller: 'console', from_value: '2', kind: 'draft', session: null, to_value: '3' },
      { ...added, caller: 'device:laptop', session: 'b', to_value: 'removed' },
    ]);
  });
});

test('a wording that opens with indented code is measured and kept as sent', async () => {
  const wording = `    ${'> '.repeat(33)}code`;
  const change = await draft('GDN-c4', {
    action: 'reword',
    base_version: 1,
    rule: 'GDN-g1',
    wording,
  });
  expect(draftOf(change, 'GDN-g1')?.wording).toBe(wording);
});

describe('taking a rule out', () => {
  test('leaves no number a save made over the draft taken out could match once it joins again', async () => {
    await draft('GDN-c4', {
      action: 'reword',
      base_version: 1,
      rule: 'GDN-g1',
      title: 'Read by one session',
    });
    await remove('GDN-c4', 'GDN-g1');
    const rejoined = await draft(
      'GDN-c4',
      { action: 'reword', base_version: 1, rule: 'GDN-g1', wording: 'Newer text.' },
      'agent-2',
    );
    expect(draftOf(rejoined, 'GDN-g1')).toMatchObject({ edit: 2, wording: 'Newer text.' });
    expect(
      await refusal(() => draft('GDN-c4', { edit: 1, rule: 'GDN-g1', wording: 'Stale text.' })),
    ).toMatchObject({
      code: 'conflict',
      hint: expect.stringContaining('wording: Newer text.'),
    });
    expect(
      draftOf(await draft('GDN-c4', { edit: 2, rule: 'GDN-g1', why: 'Read again' }), 'GDN-g1'),
    ).toMatchObject({ edit: 3 });
  });

  test('frees it and keeps its draft, and it can join again', async () => {
    await draft('GDN-c4', { action: 'reword', base_version: 1, rule: 'GDN-g1', title: 'Mine' });
    await remove('GDN-c4', 'GDN-g1');
    const change = await read('GDN-c4');
    expect(change.drafts.map((row) => row.rule)).toEqual(['GDN-g6']);
    expect(change.removed_drafts).toMatchObject([
      { edit: 1, rule: 'GDN-g1', state: 'removed', title: 'Mine' },
    ]);
    expect((await rule('GDN-g1')).held_by).toBeNull();
    const other = await opening([{ action: 'reword', base_version: 1, rule: 'GDN-g1' }]);
    expect(other.drafts[0]).toMatchObject({ edit: 1, title: 'Rule one' });
  });

  test('is refused for the only one, and for one the change does not hold', async () => {
    expect(await refusal(() => remove('GDN-c4', 'GDN-g6'))).toMatchObject({
      code: 'validation',
      hint: expect.stringContaining('withdraw'),
    });
    expect((await refusal(() => remove('GDN-c4', 'GDN-g1'))).code).toBe('validation');
  });
});

describe('closing a change', () => {
  const closings = {
    declined: (reason: string) => e.guidanceDecline({ id: 'GDN-c4', reason, revision: 2 }),
    withdrawn: (reason: string) => e.guidanceWithdraw({ id: 'GDN-c4', reason }),
  };
  test.each(['declined', 'withdrawn'] as const)(
    'as %s keeps its drafts, frees its rules, and ends every write',
    async (lifecycle) => {
      await draft('GDN-c4', { action: 'reword', base_version: 1, rule: 'GDN-g1', title: 'Mine' });
      expect((await refusal(() => closings[lifecycle](' '))).code).toBe('validation');
      const closed = await closings[lifecycle]('Not now');
      expect(closed).toMatchObject({
        drafts: [
          { rule: 'GDN-g6', state: 'closed' },
          { rule: 'GDN-g1', state: 'closed', title: 'Mine' },
        ],
        lifecycle,
        outcome_reason: 'Not now',
      });
      expect((await read('GDN-c4')).history?.at(-1)).toMatchObject({
        from_value: 'open',
        kind: 'lifecycle',
        reason: 'Not now',
        rule_id: null,
        session: null,
        to_value: lifecycle,
      });
      for (const write of [
        () => draft('GDN-c4', adding('x')),
        () => remove('GDN-c4', 'GDN-g1'),
        () => e.guidanceEditChange({ id: 'GDN-c4', revision: 1, session, title: 'x' }),
        () => e.guidanceDecline({ id: 'GDN-c4', reason: 'x', revision: 2 }),
        () => e.guidanceWithdraw({ id: 'GDN-c4', reason: 'x' }),
      ]) {
        expect(await refusal(write)).toEqual({
          code: 'conflict',
          hint: 'open a new change',
          message: `GDN-c4 is ${lifecycle}`,
        });
      }
      const next = await opening([
        { action: 'reword', base_version: 1, rule: 'GDN-g1' },
        { action: 'add', rule: 'GDN-g6' },
      ]);
      expect(next.drafts).toMatchObject([{ title: 'Rule one' }, { title: 'Rule six' }]);
    },
  );
});

describe('the revision', () => {
  const counted: [string, () => Promise<Change>][] = [
    ['a title', () => draft('GDN-c4', { edit: 1, rule: 'GDN-g6', title: 'x' })],
    ['a wording', () => draft('GDN-c4', { edit: 1, rule: 'GDN-g6', wording: 'x' })],
    ['an applies_to', () => draft('GDN-c4', { applies_to: 'x', edit: 1, rule: 'GDN-g6' })],
    ['a why', () => draft('GDN-c4', { edit: 1, rule: 'GDN-g6', why: 'x' })],
    ['a replaces', () => draft('GDN-c4', { edit: 1, replaces: 'GDN-g4', rule: 'GDN-g6' })],
    ['an action', () => draft('GDN-c4', { action: 'retire', edit: 1, rule: 'GDN-g1' })],
    [
      'a rule that joins',
      () => draft('GDN-c4', { action: 'reword', base_version: 1, rule: 'GDN-g2' }),
    ],
    ['a rule that leaves', () => remove('GDN-c4', 'GDN-g1')],
    [
      "the change's title",
      () => e.guidanceEditChange({ id: 'GDN-c4', revision: 1, session, title: 'x' }),
    ],
    [
      "the change's reason",
      () => e.guidanceEditChange({ id: 'GDN-c4', reason: 'x', revision: 2, session }),
    ],
    [
      'both at once, by one',
      () => e.guidanceEditChange({ id: 'GDN-c4', reason: 'x', revision: 2, session, title: 'x' }),
    ],
  ];
  test.each(counted)('goes up by one for %s', async (_name, edit) => {
    const { revision } = await draft('GDN-c4', {
      action: 'reword',
      base_version: 1,
      rule: 'GDN-g1',
    });
    expect((await edit()).revision).toBe(revision + 1);
  });

  test.each([
    ['kind', { kind: 'product' }],
    ['tags', { tag: ['x'] }],
    ['related rules', { relate: ['GDN-g1'] }],
    ['sources', { source: ['GDN-3'] }],
  ] as const)("stays the same for a rule's %s", async (_name, fields) => {
    const before = await e.getGuidanceChange({ id: 'GDN-c4' });
    await e.guidanceEditRule({ id: 'GDN-g6', ...(fields as object) });
    expect(await e.getGuidanceChange({ id: 'GDN-c4' })).toEqual(before);
  });

  test('goes up again when an earlier wording is restored', async () => {
    await draft('GDN-c4', { edit: 1, rule: 'GDN-g6', title: 'x' });
    const back = await draft('GDN-c4', { edit: 2, rule: 'GDN-g6', title: 'Rule six' });
    expect(back.revision).toBe(3);
  });
});

describe("editing a change's own words", () => {
  test('logs only the edited fields, and an edit that changes nothing writes nothing', async () => {
    const before = await stored();
    await e.guidanceEditChange({
      id: 'GDN-c4',
      reason: 'The rules moved',
      revision: 1,
      session,
      title: 'Revise',
    });
    expect(await stored()).toEqual(before);
    await e.guidanceEditChange({
      id: 'GDN-c4',
      reason: 'The rules moved',
      revision: 1,
      session,
      title: 'Rework',
    });
    expect((await read('GDN-c4')).history?.at(-1)).toMatchObject({
      change_id: 'GDN-c4',
      from_value: '{"title":"Revise"}',
      kind: 'field',
      rule_id: null,
      to_value: '{"title":"Rework"}',
    });
  });

  test('over a word edited since is refused with the newer text, and no other edit is in the way', async () => {
    const own = { id: 'GDN-c4', session };
    await e.guidanceEditChange({ ...own, reason: 'An agent said why', revision: 1 });
    const stale = { ...own, reason: 'Mine', revision: 1 };
    const newer = {
      code: 'conflict',
      hint: expect.stringMatching(/title: Revise\nreason: An agent said why/),
      message: 'GDN-c4 is at revision 2, not 1: reason edited',
    };
    expect(await refusal(() => e.guidanceEditChange(stale))).toMatchObject(newer);
    expect(await refusal(() => e.guidanceEditChange({ ...stale, title: 'Rework' }))).toMatchObject(
      newer,
    );

    // Only the reason moved, so a title made over the first revision still lands.
    await e.guidanceEditChange({ ...own, revision: 1, title: 'Rework' });
    // A draft and a follow-up written since are no edit of these words.
    await draft('GDN-c4', { edit: 1, rule: 'GDN-g6', title: 'x' });
    await e.guidanceFollowUps({ follow_ups: ['GDN-3'], id: 'GDN-c4' });
    expect(await e.guidanceEditChange({ ...own, reason: 'Mine', revision: 2 })).toMatchObject({
      reason: 'Mine',
      revision: 5,
      title: 'Rework',
    });
  });

  test('names a revision the change has reached, unless it changes nothing', async () => {
    const ahead = { id: 'GDN-c4', revision: 9, session };
    expect(await refusal(() => e.guidanceEditChange({ ...ahead, title: 'x' }))).toMatchObject({
      code: 'conflict',
      message: 'GDN-c4 is at revision 1, not 9',
    });
    expect((await e.guidanceEditChange({ ...ahead, title: 'Revise' })).revision).toBe(1);
  });

  test.each([{}, { title: ' ' }, { title: 'a\nb' }, { reason: '' }])(
    'is refused for %j',
    async (fields) => {
      const { code } = await refusal(() =>
        e.guidanceEditChange({ id: 'GDN-c4', revision: 1, session, ...fields }),
      );
      expect(code).toBe('validation');
    },
  );
});

describe('editing a rule', () => {
  test('sets its kind, tags, and links in any state, and logs what it changed', async () => {
    const edited = await e.guidanceEditRule({
      id: 'GDN-g4',
      kind: 'product',
      relate: ['GDN-g2', 'GDN-g6', 'GDN-g1'],
      source: ['GDN-a1', 'GDN-4', 'GDN-3', 'GDN-3'],
      tag: [' style ', 'Api'],
    });
    expect(edited).toMatchObject({
      kind: 'product',
      related: ['GDN-g1', 'GDN-g2', 'GDN-g6'],
      sources: ['GDN-3', 'GDN-4', 'GDN-a1'],
      state: 'retired',
      tags: ['Api', 'style'],
    });
    for (const id of ['GDN-g1', 'GDN-g6']) {
      expect((await rule(id)).related).toEqual(['GDN-g4']);
    }
    // The link is one record, so either rule takes it away.
    expect((await e.guidanceEditRule({ id: 'GDN-g1', unrelate: ['GDN-g4'] })).related).toEqual([]);
    await e.guidanceEditRule({
      id: 'GDN-g4',
      unrelate: ['GDN-g2'],
      unsource: ['GDN-4', 'GDN-a1'],
      untag: ['style'],
    });
    const after = await rule('GDN-g4');
    expect(after).toMatchObject({ related: ['GDN-g6'], sources: ['GDN-3'], tags: ['Api'] });
    expect(after.history?.at(-1)).toMatchObject({
      change_id: null,
      from_value: JSON.stringify({
        related: ['GDN-g2', 'GDN-g6'],
        sources: ['GDN-3', 'GDN-4', 'GDN-a1'],
        tags: ['Api', 'style'],
      }),
      kind: 'field',
      rule_id: 'GDN-g4',
      session: null,
      to_value: JSON.stringify({ related: ['GDN-g6'], sources: ['GDN-3'], tags: ['Api'] }),
    });
  });

  test('that changes nothing writes nothing', async () => {
    await e.guidanceEditRule({ id: 'GDN-g1', relate: ['GDN-g2'], tag: ['x'] });
    const before = await stored();
    await e.guidanceEditRule({
      id: 'GDN-g2',
      kind: 'principle',
      relate: ['GDN-g1'],
      unsource: ['GDN-3'],
      untag: ['x'],
    });
    expect(await stored()).toEqual(before);
  });

  test.each<Partial<EngineInput<'guidanceEditRule'>>>([
    {},
    { tag: [] },
    { relate: ['GDN-g1'] },
    { relate: ['OTH-g1'] },
    { source: ['GDN-1'] },
    { tag: ['a,b'] },
    { relate: ['GDN-g2'], unrelate: ['GDN-g2'] },
    { source: ['GDN-3'], unsource: ['GDN-3'] },
    { tag: [' x'], untag: ['x'] },
  ])('is refused for %j', async (fields) => {
    const { code } = await refusal(() => e.guidanceEditRule({ ...fields, id: 'GDN-g1' }));
    expect(code).toBe('validation');
  });
});

test('a rule is stamped by every write to it or its draft, and a change by every write in it', async () => {
  let tick = Date.now();
  const stamped = async (id: string, write: () => Promise<unknown>) => {
    tick += 60_000;
    setSystemTime(new Date(tick));
    await write();
    const { updated_at } = id.includes('-g') ? await rule(id) : await read(id);
    return updated_at.getTime() === tick;
  };
  const over = { id: 'GDN-c4', reason: 'Not now' };
  try {
    const reword = { action: 'reword', base_version: 1, rule: 'GDN-g1' } as const;
    expect(await stamped('GDN-g1', () => draft('GDN-c4', reword))).toBe(true);
    const save = { edit: 1, rule: 'GDN-g1', title: 'x' };
    expect(await stamped('GDN-g1', () => draft('GDN-c4', save))).toBe(true);
    expect(await stamped('GDN-c4', () => remove('GDN-c4', 'GDN-g1'))).toBe(true);
    const edit = { id: 'GDN-g6', kind: 'product' } as const;
    expect(await stamped('GDN-g6', () => e.guidanceEditRule(edit))).toBe(true);
    expect(
      await stamped('GDN-g6', () =>
        e.guidanceEditChange({ id: 'GDN-c4', revision: 1, session, title: 'x' }),
      ),
    ).toBe(false);
    expect(await stamped('GDN-g6', () => e.guidanceWithdraw(over))).toBe(true);
    // The save's instant is the draft's own, so closing it leaves that alone.
    expect((await read('GDN-c4')).drafts[0]?.updated_at.getTime()).toBeLessThan(tick);
  } finally {
    setSystemTime();
  }
});

test('settled versions never change across later drafts, declines, and settlements', async () => {
  const settled = (await rule('GDN-g1')).versions;
  expect(settled).toMatchObject([{ ...text('one'), change_id: 'GDN-c1', version: 1 }]);
  const reword = { action: 'reword', base_version: 1, rule: 'GDN-g1', title: 'Second' } as const;
  const declined = await opening([reword]);
  await e.guidanceDecline({ id: declined.id, reason: 'No', revision: 1 });
  expect((await rule('GDN-g1')).versions).toEqual(settled);
  const approved = await opening([reword]);
  await approveGuidanceChange(fixture, approved.id);
  await draft('GDN-c4', { action: 'reword', base_version: 2, rule: 'GDN-g1', title: 'Third' });
  const after = await rule('GDN-g1');
  expect(after.versions?.map(({ title, version }) => [version, title])).toEqual([
    [2, 'Second'],
    [1, 'Rule one'],
  ]);
  expect(after.versions?.slice(1)).toEqual(settled);
  expect(after.draft).toMatchObject({ base_version: 2, title: 'Third' });
});
