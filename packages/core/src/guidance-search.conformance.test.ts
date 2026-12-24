import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { EngineInput } from '@mimir/contract';

import { LocalEngine } from './engine';
import { errorOf, sqliteOnly } from './testing/conformance';
import type { Instance } from './testing/conformance';
import { approveGuidanceChange } from './testing/guidance';

/*
 * What a search of rules finds, and what every ordinary read leaves out. Each
 * text holds a word of its own, so a word that turns up names the text that
 * leaked. Word matching, order, and lineage are in
 * `store-sql/guidance-sql.conformance.test.ts`.
 */

const session = 'agent-1';

const adding = (title: string, word: string, more: { replaces?: string } = {}) =>
  ({
    action: 'add',
    applies_to: 'Everything',
    kind: 'principle',
    title,
    why: 'It matters',
    wording: `Keep the ${word}.`,
    ...more,
  }) as const;

/** The words of texts that are not in force, and where the history read finds each. */
const HIDDEN = [
  { change: 'GDN-c1', rule: 'GDN-g1', status: 'replaced', version: 1, word: 'aardvark' },
  { change: 'GDN-c1', rule: 'GDN-g2', status: 'retired', version: 1, word: 'cobra' },
  { change: 'GDN-c3', rule: 'GDN-g4', status: 'draft', version: null, word: 'ferret' },
  { change: 'GDN-c4', rule: 'GDN-g5', status: 'draft', version: null, word: 'gibbon' },
  { change: 'GDN-c5', rule: 'GDN-g6', status: 'draft', version: null, word: 'elk' },
  { change: 'GDN-c5', rule: 'GDN-g7', status: 'draft', version: null, word: 'heron' },
  { change: 'GDN-c5', rule: 'GDN-g1', status: 'draft', version: null, word: 'ibis' },
] as const;

/** What a search of `GDN` is refused with. */
const refusalOf = (e: LocalEngine, input: Partial<EngineInput<'guidanceSearch'>>) =>
  errorOf(e.guidanceSearch({ project: 'GDN', query: 'keep', ...input }));

describe.each(sqliteOnly)('guidance search ($name)', (backend) => {
  let f: Instance;
  let e: LocalEngine;
  let task: string;

  const opening = (drafts: EngineInput<'guidanceOpen'>['drafts'], project = 'GDN') =>
    e.guidanceOpen({ drafts, project, reason: 'r', session, title: 't' });

  beforeAll(async () => {
    f = await backend.make();
    e = new LocalEngine(f.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    await e.create({ parent: 'GDN', title: 'Plan', type: 'initiative' });
    await e.create({ parent: 'GDN-1', title: 'Phase', type: 'phase' });
    task = (await e.create({ parent: 'GDN-2', title: 'Task', type: 'task' })).id;
    await e.create({ key: 'OTH', name: 'Other', type: 'project' });
    // g1 and g2 are settled; then g1 is reworded and g3 takes over from g2.
    await opening([adding('Cells', 'aardvark'), adding('Rows', 'cobra')]);
    await approveGuidanceChange(f, 'GDN-c1');
    await opening([
      { action: 'reword', base_version: 1, rule: 'GDN-g1', wording: 'Keep the bison.' },
      { action: 'retire', base_version: 1, rule: 'GDN-g2' },
      adding('Lines', 'dingo', { replaces: 'GDN-g2' }),
    ]);
    await approveGuidanceChange(f, 'GDN-c2');
    await opening([adding('Files', 'ferret')]);
    await e.guidanceDecline({ id: 'GDN-c3', reason: 'No', revision: 1 });
    await opening([adding('Paths', 'gibbon')]);
    await e.guidanceWithdraw({ id: 'GDN-c4', reason: 'No' });
    await opening([
      adding('Names', 'elk'),
      adding('Marks', 'heron'),
      { action: 'reword', base_version: 2, rule: 'GDN-g1', wording: 'Keep the ibis.' },
    ]);
    await e.guidanceRemove({ id: 'GDN-c5', rule: 'GDN-g7', session });
    await opening([adding('Cells', 'bison'), adding('Away', 'cobra')], 'OTH');
    await approveGuidanceChange(f, 'OTH-c1');
  });
  afterAll(async () => {
    await f.close();
  });

  test('a rule in force is found by id, version, title, kind and Applies to, without its wording', async () => {
    expect(await e.guidanceSearch({ project: 'GDN', query: 'bison' })).toEqual({
      guidance_number: 2,
      hits: [
        {
          applies_to: 'Everything',
          change: 'GDN-c2',
          current_version: 2,
          kind: 'principle',
          match: 'text',
          rule: 'GDN-g1',
          snippet: 'Everything Keep the bison. It matters',
          status: 'in_force',
          title: 'Cells',
          version: 2,
        },
      ],
      rules_in_force: 2,
      total: 1,
    });
  });

  test('text that is not in force matches nothing and appears in no ordinary read', async () => {
    const answers: unknown[] = [
      await e.guidanceRules({ project: 'GDN' }),
      await e.overview({ project: 'GDN' }),
      await e.packedPage({ project: 'GDN', timeZone: 'UTC' }),
      await e.next({ project: 'GDN' }),
      await e.list({ project: 'GDN', status: 'all' }),
      await e.tree({ id: 'GDN' }),
      await e.getNode({ id: task }),
    ];
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      answers.push(await e.getGuidanceRule({ id: `GDN-g${String(n)}` }));
    }
    for (const { word } of HIDDEN) {
      const rules = await e.guidanceSearch({ project: 'GDN', query: word });
      expect({ hits: rules.hits, total: rules.total, word }).toEqual({ hits: [], total: 0, word });
      const records = await e.search({ project: 'GDN', query: word });
      expect({ total: records.total, word }).toEqual({ total: 0, word });
      answers.push(rules, records);
    }
    const shown = JSON.stringify(answers);
    expect(HIDDEN.filter(({ word }) => shown.includes(word))).toEqual([]);
  });

  test.each(HIDDEN)(
    'the history read finds $word, labelled $status',
    async ({ word, ...expected }) => {
      const found = await e.guidanceSearch({ history: true, project: 'GDN', query: word });
      expect(found.total).toBe(1);
      expect(found.hits[0]).toMatchObject(expected);
    },
  );

  test('the history read finds no text in force', async () => {
    for (const word of ['bison', 'dingo']) {
      expect(await e.guidanceSearch({ history: true, project: 'GDN', query: word })).toMatchObject({
        hits: [],
        total: 0,
      });
    }
  });

  test('a draft that an approval settled is listed once, as its version', async () => {
    const found = await e.guidanceSearch({ history: true, project: 'GDN', query: 'keep' });
    expect(found.hits.filter(({ rule }) => rule === 'GDN-g2')).toMatchObject([
      { status: 'retired', version: 1 },
    ]);
    expect(found.total).toBe(HIDDEN.length);
  });

  test('search, list and history stay inside the project asked for', async () => {
    const other = await e.guidanceSearch({ project: 'OTH', query: 'bison' });
    expect(other.hits.map(({ rule }) => rule)).toEqual(['OTH-g1']);
    expect(await e.guidanceSearch({ history: true, project: 'OTH', query: 'keep' })).toMatchObject({
      total: 0,
    });
    for (const filter of ['related', 'replaces'] as const) {
      expect(await errorOf(e.guidanceRules({ [filter]: 'OTH-g1', project: 'GDN' }))).toMatchObject({
        code: 'validation',
        message: 'OTH-g1 is not a rule of GDN',
      });
      expect(await errorOf(e.guidanceRules({ [filter]: 'GDN-g99', project: 'GDN' }))).toMatchObject(
        { code: 'not_found' },
      );
    }
  });

  test('the list filters by a related rule and by the rule taken over from', async () => {
    const ids = async (filter: { related?: string; replaces?: string }) =>
      (await e.guidanceRules({ ...filter, project: 'GDN' })).rules.map(({ id }) => id);
    await e.guidanceEditRule({ id: 'GDN-g1', relate: ['GDN-g3'] });
    expect(await ids({ related: 'GDN-g1' })).toEqual(['GDN-g3']);
    expect(await ids({ related: 'GDN-g3' })).toEqual(['GDN-g1']);
    expect(await ids({ replaces: 'GDN-g2' })).toEqual(['GDN-g3']);
    expect(await ids({ replaces: 'GDN-g1' })).toEqual([]);
  });

  test('a search refuses an empty query, a limit out of range, and an unknown project', async () => {
    expect(await refusalOf(e, { query: '  ' })).toMatchObject({ code: 'validation' });
    expect(await refusalOf(e, { limit: 0 })).toMatchObject({ code: 'validation' });
    expect(await refusalOf(e, { limit: 101 })).toMatchObject({ code: 'validation' });
    expect(await refusalOf(e, { project: 'NOPE' })).toMatchObject({ code: 'not_found' });
  });
});
