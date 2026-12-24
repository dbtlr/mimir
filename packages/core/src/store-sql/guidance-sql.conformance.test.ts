import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from '../engine';
import { postgresDialect } from '../store-postgres/dialect';
import { bootPglite } from '../store-postgres/testing';
import { sqliteDialect } from '../store-sqlite/dialect';
import { backends, errorOf } from '../testing/conformance';
import type { Instance } from '../testing/conformance';
import { approveGuidanceChange, checkGuidanceChange, checkTaskAsRead } from '../testing/guidance';
import type { StoreDialect } from './dialect';
import { createSqlStore } from './store';

/*
 * The guidance rules each database decides: the one held draft of a rule, what a
 * write that loses it is told, that an approval lands whole or not at all, and the
 * order and filters of the two lists, and which texts read alike to a task check. The
 * rules JavaScript decides are in `../guidance-verbs.conformance.test.ts`.
 */

beforeAll(bootPglite);

const dialects: Record<string, StoreDialect> = { postgres: postgresDialect, sqlite: sqliteDialect };
const session = 'agent-1';
type DraftInput = EngineInput<'guidanceDraft'>['draft'];

const adding = (title: string, more: Partial<DraftInput> = {}): DraftInput => ({
  action: 'add',
  applies_to: `Work on ${title}`,
  kind: 'principle',
  title,
  why: 'It matters',
  wording: 'Do it.',
  ...more,
});
const opening = (e: LocalEngine, drafts: DraftInput[], by = session) =>
  e.guidanceOpen({ drafts, project: 'GDN', reason: 'r', session: by, title: 't' });

describe.each(backends)('one held draft ($name)', ({ make, name }) => {
  let f: Instance;
  let e: LocalEngine;
  const dialect = dialects[name]!;

  beforeAll(async () => {
    f = await make();
    e = new LocalEngine(f.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await opening(e, [adding('one'), adding('two')]);
    await approveGuidanceChange(f, 'GDN-c1');
  });
  afterAll(async () => {
    await f.close();
  });

  /** A draft of g1 written past the Engine, as a write that has not seen the held one would. */
  const claim = (change: string, state: 'held' | 'removed') =>
    f.db
      .insertInto('guidance_draft')
      .values({
        action: 'retire',
        applies_to: null,
        base_version: 1,
        change_id: change,
        created_at: '2026-01-01T00:00:00.000Z',
        edit: 1,
        replaces: null,
        rule_id: 'GDN-g1',
        state,
        title: null,
        updated_at: '2026-01-01T00:00:00.000Z',
        why: null,
        wording: null,
      })
      .execute();

  test('the database refuses a second one, and keeps any number that were let go', async () => {
    const { id } = await opening(e, [
      { action: 'reword', base_version: 1, rule: 'GDN-g1' },
      { action: 'reword', base_version: 1, rule: 'GDN-g2' },
    ]);
    const lost = await claim('GDN-c1', 'held').catch((error: unknown) => error);
    expect(dialect.isUniqueViolation(lost)).toBe(true);
    await claim(id, 'removed');
    await claim(id, 'removed');
    await e.guidanceRemove({ id, rule: 'GDN-g1', session });
    await claim(id, 'held');
    await e.guidanceWithdraw({ id, reason: 'done' });
  });

  test('a write that loses it to a race is run again and told who holds the rule', async () => {
    let attempts = 0;
    // The first attempt meets the winner only at the constraint, as a racing write does.
    const raced: StoreDialect = {
      ...dialect,
      write: async (db, fn) => {
        attempts += 1;
        if (attempts === 1) {
          const winner = await opening(e, [{ action: 'reword', base_version: 1, rule: 'GDN-g1' }]);
          await claim(winner.id, 'held');
        }
        return dialect.write(db, fn);
      },
    };
    const loser = new LocalEngine(createSqlStore(f.db, raced));
    const refused = await errorOf(
      opening(loser, [{ action: 'retire', base_version: 1, rule: 'GDN-g1' }]),
    );
    expect(refused).toMatchObject({
      code: 'conflict',
      message: expect.stringMatching(/^GDN-g1 is held by GDN-c\d+, opened just now$/),
    });
    expect(attempts).toBe(2);
  });
});

describe.each(backends)('an approval ($name)', ({ make, name }) => {
  let f: Instance;
  let e: LocalEngine;
  const dialect = dialects[name]!;
  const whole = async () => {
    const { exported_at: _at, ...document } = await f.store.export();
    return document;
  };
  const approve = () => e.guidanceApprove({ id: 'GDN-c2', revision: 1, settled_checks: 1 });

  beforeAll(async () => {
    f = await make();
    e = new LocalEngine(f.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await opening(
      e,
      ['one', 'two', 'three'].map((title) => adding(title)),
    );
    await approveGuidanceChange(f, 'GDN-c1');
    await opening(e, [
      { action: 'reword', base_version: 1, rule: 'GDN-g1', wording: 'Else.' },
      { action: 'reword', base_version: 1, rule: 'GDN-g2', wording: 'Else.' },
      { action: 'retire', base_version: 1, rule: 'GDN-g3' },
      adding('four'),
    ]);
    await checkGuidanceChange(f, 'GDN-c2');
  });
  afterAll(async () => {
    await f.close();
  });

  test('that fails part way writes nothing, and lands whole once it can', async () => {
    // g2's next version is taken, so g1's is already written when g2's is refused.
    const taken = { rule_id: 'GDN-g2', version: 2 } as const;
    await f.db
      .insertInto('guidance_version')
      .values({
        ...taken,
        applies_to: 'x',
        change_id: 'GDN-c1',
        replaces: null,
        settled_at: '2026-01-01T00:00:00.000Z',
        title: 'x',
        why: 'x',
        wording: 'x',
      })
      .execute();
    const before = await whole();
    const failure = await approve().catch((error: unknown) => error);
    expect(dialect.isUniqueViolation(failure)).toBe(true);
    expect(await whole()).toEqual(before);
    await f.db
      .deleteFrom('guidance_version')
      .where('rule_id', '=', taken.rule_id)
      .where('version', '=', taken.version)
      .execute();
    expect((await approve()).guidance_number).toBe(2);
    expect(
      (await e.guidanceRules({ project: 'GDN' })).rules.map(({ current_version, id }) => [
        id,
        current_version,
      ]),
    ).toEqual([
      ['GDN-g1', 2],
      ['GDN-g2', 2],
      ['GDN-g4', 1],
    ]);
  });
});

describe.each(backends)('the guidance lists ($name)', ({ make }) => {
  let f: Instance;
  let e: LocalEngine;

  // GDN-c1 settles g1 to g10; c2 retires g1 and rewords g2; c3, withdrawn, drafts g11;
  // c4, declined, holds g11 again; c5, open, holds g3 and g12.
  beforeAll(async () => {
    f = await make();
    e = new LocalEngine(f.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await e.create({ key: 'OTH', name: 'Other', type: 'project' });
    const kinds = ['branding', 'product', 'architecture', 'principle'] as const;
    await opening(
      e,
      Array.from({ length: 10 }, (_, i) =>
        adding(`rule ${String(i + 1)}`, {
          kind: kinds[i % 4],
          tags: i % 2 === 0 ? ['odd', 'Zed', 'api'] : ['even'],
        }),
      ),
    );
    setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await approveGuidanceChange(f, 'GDN-c1');
    await opening(e, [
      { action: 'retire', base_version: 1, rule: 'GDN-g1' },
      { action: 'reword', base_version: 1, rule: 'GDN-g2', title: 'rule 2, again' },
    ]);
    setSystemTime(new Date('2026-02-01T00:00:00.000Z'));
    await approveGuidanceChange(f, 'GDN-c2');
    setSystemTime();
    await opening(e, [adding('first words')]);
    await e.guidanceWithdraw({ id: 'GDN-c3', reason: 'later' });
    await opening(e, [{ action: 'add', rule: 'GDN-g11', title: 'newer words' }]);
    await e.guidanceDecline({ id: 'GDN-c4', reason: 'no', revision: 1 });
    await opening(
      e,
      [{ action: 'reword', base_version: 1, rule: 'GDN-g3' }, adding('gone'), adding('held')],
      'b',
    );
    await e.guidanceRemove({ id: 'GDN-c5', rule: 'GDN-g12', session: 'a' });
    await e.guidanceRemove({ id: 'GDN-c5', rule: 'GDN-g3', session: 'b' });
    await e.guidanceDraft({
      draft: { action: 'reword', base_version: 1, rule: 'GDN-g3', title: 'not in force' },
      id: 'GDN-c5',
      session: 'c',
    });
  });
  afterAll(async () => {
    await f.close();
  });

  const seqs = async (fields: Omit<EngineInput<'guidanceRules'>, 'project'> = {}) =>
    (await e.guidanceRules({ ...fields, project: 'GDN' })).rules.map(({ id }) =>
      Number(id.slice(5)),
    );

  const listed = async (lifecycle?: EngineInput<'guidanceChanges'>['lifecycle']) =>
    (await e.guidanceChanges({ lifecycle, project: 'GDN' })).map(({ id, rules }) => [id, rules]);

  test('rules sort by kind, then by sequence as a number, in force unless asked', async () => {
    expect(await seqs()).toEqual([4, 8, 3, 7, 2, 6, 10, 5, 9]);
    expect(await seqs({ state: 'in_force' })).toEqual(await seqs());
    expect(await seqs({ state: 'retired' })).toEqual([1]);
    expect(await seqs({ state: 'proposed' })).toEqual([11, 12, 13]);
    expect(await seqs({ state: 'all' })).toEqual([4, 8, 11, 12, 13, 3, 7, 2, 6, 10, 1, 5, 9]);
    expect((await e.guidanceRules({ project: 'OTH', state: 'all' })).rules).toEqual([]);
  });

  test('rules filter by kind and by exact tag, together', async () => {
    expect(await seqs({ kind: 'product' })).toEqual([2, 6, 10]);
    expect(await seqs({ tag: 'odd' })).toEqual([3, 7, 5, 9]);
    expect(await seqs({ kind: 'branding', state: 'all', tag: 'odd' })).toEqual([1, 5, 9]);
    expect(await seqs({ tag: 'Odd' })).toEqual([]);
  });

  test('a rule row carries its version in force, or a proposed one its latest draft', async () => {
    const rows = new Map(
      (await e.guidanceRules({ project: 'GDN', state: 'all' })).rules.map((row) => [row.id, row]),
    );
    expect(rows.get('GDN-g2')).toEqual({
      applies_to: 'Work on rule 2',
      current_version: 2,
      held_by: null,
      id: 'GDN-g2',
      kind: 'product',
      settled_at: new Date('2026-02-01T00:00:00.000Z'),
      state: 'in_force',
      tags: ['even'],
      title: 'rule 2, again',
    });
    expect(rows.get('GDN-g1')).toMatchObject({ current_version: 1, state: 'retired' });
    expect(rows.get('GDN-g3')).toMatchObject({
      held_by: 'GDN-c5',
      tags: ['Zed', 'api', 'odd'],
      title: 'rule 3',
    });
    expect(rows.get('GDN-g11')).toMatchObject({
      current_version: null,
      held_by: null,
      settled_at: null,
      state: 'proposed',
      title: 'newer words',
    });
    expect(rows.get('GDN-g13')).toMatchObject({ held_by: 'GDN-c5', title: 'held' });
  });

  test('changes list oldest first by lifecycle, with the rules each holds or closed with', async () => {
    const open = ['GDN-c5', ['GDN-g13', 'GDN-g3']];
    expect(await listed()).toEqual([open]);
    expect(await listed('withdrawn')).toEqual([['GDN-c3', ['GDN-g11']]]);
    expect(await listed('declined')).toEqual([['GDN-c4', ['GDN-g11']]]);
    expect((await listed('approved')).map(([id]) => id)).toEqual(['GDN-c1', 'GDN-c2']);
    expect(await listed('all')).toHaveLength(5);
  });

  test("a change's sessions are listed once each, by first edit", async () => {
    expect((await e.getGuidanceChange({ id: 'GDN-c5' })).sessions).toEqual(['b', 'a', 'c']);
  });
});

describe.each(backends)('the guidance search ($name)', ({ make }) => {
  let f: Instance;
  let e: LocalEngine;

  // g1 is a principle whose title and text differ; g2 a branding rule with the words in
  // its title; g3, g4 and g5 spread the words over the fields. g6 took over from g5, then
  // g7 from g6 and g8 from nothing; g7's v2 takes over from g5 again.
  beforeAll(async () => {
    f = await make();
    e = new LocalEngine(f.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await opening(e, [
      adding('Cells', { wording: 'Never trim a stored value.' }),
      adding('Trim nothing', { kind: 'branding' }),
      adding('Values', { applies_to: 'Where we trim', why: 'A stored value is evidence.' }),
      adding('Partial', { wording: 'Trimmed and restored.' }),
      adding('Oldest'),
    ]);
    await approveGuidanceChange(f, 'GDN-c1');
    const takingOver = async (change: string, from: string, title: string) => {
      await e.guidanceOpen({
        drafts: [
          { action: 'retire', base_version: 1, rule: from },
          adding(title, { replaces: from }),
        ],
        project: 'GDN',
        reason: `Why ${title}`,
        session,
        title: 't',
      });
      await approveGuidanceChange(f, change);
    };
    await takingOver('GDN-c2', 'GDN-g5', 'Middle');
    await takingOver('GDN-c3', 'GDN-g6', 'Newest');
    await e.guidanceOpen({
      drafts: [
        {
          action: 'reword',
          base_version: 1,
          replaces: 'GDN-g5',
          rule: 'GDN-g7',
          wording: 'Twice.',
        },
      ],
      project: 'GDN',
      reason: 'Why again',
      session,
      title: 't',
    });
    await approveGuidanceChange(f, 'GDN-c4');
  });
  afterAll(async () => {
    await f.close();
  });

  const hits = async (query: string, more: { history?: boolean; limit?: number } = {}) =>
    (await e.guidanceSearch({ ...more, project: 'GDN', query })).hits.map(
      ({ match, rule, version }) => [rule, version, match],
    );

  test('words match whole, in any case, across the fields, and title matches come first', async () => {
    expect(await hits('TRIM stored')).toEqual([
      ['GDN-g1', 1, 'text'],
      ['GDN-g3', 1, 'text'],
    ]);
    // A title holds a term as it stands, so `trim` also matches inside a longer word there.
    expect(await hits('trim')).toEqual([
      ['GDN-g2', 1, 'title'],
      ['GDN-g1', 1, 'text'],
      ['GDN-g3', 1, 'text'],
    ]);
    expect(await hits('stor')).toEqual([]);
  });

  test('a limit cuts the hits and not the total', async () => {
    const found = await e.guidanceSearch({ limit: 1, project: 'GDN', query: 'trim' });
    expect({ rules: found.hits.map(({ rule }) => rule), total: found.total }).toEqual({
      rules: ['GDN-g2'],
      total: 3,
    });
  });

  test("a history lists a rule's newest text first, drafts among versions", async () => {
    expect(await hits('work', { history: true })).toEqual([
      ['GDN-g5', 1, 'text'],
      ['GDN-g6', 1, 'text'],
      ['GDN-g7', 1, 'text'],
    ]);
    await e.guidanceOpen({
      drafts: [{ action: 'reword', base_version: 2, rule: 'GDN-g7', wording: 'Work once more.' }],
      project: 'GDN',
      reason: 'r',
      session,
      title: 't',
    });
    expect((await hits('work', { history: true })).slice(2)).toEqual([
      ['GDN-g7', null, 'text'],
      ['GDN-g7', 1, 'text'],
    ]);
  });

  test('a history follows Replaces links back, nearest first, each rule once, with reasons', async () => {
    const rule = await e.getGuidanceRule({ history: true, id: 'GDN-g7' });
    expect(rule.versions?.map(({ reason, version }) => [version, reason])).toEqual([
      [2, 'Why again'],
      [1, 'Why Newest'],
    ]);
    expect(rule.retired_by).toBeNull();
    expect(
      rule.lineage?.map(({ id, replaced_by, retired_by, versions }) => [
        id,
        replaced_by,
        retired_by,
        versions.map(({ reason }) => reason),
      ]),
    ).toEqual([
      // g7's newest version names g5 itself, so g5 is as near as g6 is.
      ['GDN-g5', 'GDN-g7', { change: 'GDN-c2', reason: 'Why Middle' }, ['r']],
      ['GDN-g6', 'GDN-g7', { change: 'GDN-c3', reason: 'Why Newest' }, ['Why Middle']],
    ]);
    const middle = await e.getGuidanceRule({ history: true, id: 'GDN-g6' });
    expect(middle.retired_by).toEqual({ change: 'GDN-c3', reason: 'Why Newest' });
    expect(middle.lineage?.map(({ id }) => id)).toEqual(['GDN-g5']);
  });
});

describe.each(backends)('what a task check compares ($name)', ({ make }) => {
  let f: Instance;
  let e: LocalEngine;

  // GDN-3 to GDN-14 are checked at 1, twelve of them so that numbers sort as numbers.
  beforeAll(async () => {
    f = await make();
    e = new LocalEngine(f.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await e.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
    await e.create({ parent: 'GDN-1', title: 'Phase', type: 'phase' });
    await opening(e, [adding('Trim'), adding('Keep'), adding('Gone')]);
    await approveGuidanceChange(f, 'GDN-c1');
    for (const title of ['One', 'Two']) {
      await e.create({ description: 'Body', parent: 'GDN-2', title, type: 'task' });
    }
    for (let made = 0; made < 11; made += 1) {
      await checkTaskAsRead(e, 'GDN-3', { relies_on: ['GDN-g3'], session });
    }
    await checkTaskAsRead(e, 'GDN-4');
  });
  afterAll(async () => {
    await f.close();
  });

  const nodes = async () =>
    (await e.list({ project: 'GDN' })).items.map(({ guidance, id }) => [
      id,
      guidance?.state,
      guidance?.edited,
      guidance?.rules_changed,
    ]);
  const rewordKeep = async (base_version: number, title: string) => {
    const { id } = await opening(e, [{ action: 'reword', base_version, rule: 'GDN-g2', title }]);
    await approveGuidanceChange(f, id);
  };

  test('a text differs by its case or its accents, and not once it is back', async () => {
    const outdated = [
      ['GDN-3', 'outdated', false, 1],
      ['GDN-4', 'outdated', false, 1],
    ];
    await rewordKeep(1, 'keep');
    expect(await nodes()).toEqual(outdated);
    await rewordKeep(2, 'Keép');
    expect(await nodes()).toEqual(outdated);
    await rewordKeep(3, 'Keep');
    expect((await nodes()).map(([, state]) => state)).toEqual(['current', 'current']);
    await e.update({ id: 'GDN-4', title: 'two' });
    expect(await nodes()).toEqual([
      ['GDN-3', 'current', false, 0],
      ['GDN-4', 'outdated', true, 0],
    ]);
  });

  test('a description stored with whitespace around it reads as the check did', async () => {
    await f.db
      .updateTable('node')
      .set({ description: '\n Body\t', title: 'Two' })
      .where('id', '=', 'GDN-4')
      .execute();
    expect((await nodes())[1]).toEqual(['GDN-4', 'current', false, 0]);
    expect((await e.taskGuidance({ id: 'GDN-4' })).state).toBe('current');
  });

  test('the eleventh check is the latest, and a retirement with no number counts for it', async () => {
    expect(await e.taskGuidance({ id: 'GDN-3' })).toMatchObject({
      check: { number: 11 },
      checks: 11,
    });
    // An import can retire a rule and bring no change that did.
    await f.db
      .updateTable('guidance_rule')
      .set({ retired_at: '2026-01-01T00:00:00.000Z' })
      .where('id', '=', 'GDN-g3')
      .execute();
    expect(await nodes()).toEqual([
      ['GDN-3', 'outdated', false, 1],
      ['GDN-4', 'current', false, 0],
    ]);
    expect((await e.taskGuidance({ id: 'GDN-3' })).changes).toMatchObject([
      { change: 'retired', relation: 'relies_on', rule: 'GDN-g3' },
    ]);
  });
});
