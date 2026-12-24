/* oxlint-disable no-map-spread -- each fixture is an independent copy of an exported document. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { engineSchemas } from '@mimir/contract';

import { LocalEngine } from './engine';
import { canonicalJson } from './export';
import type { StoreExport } from './export';
import { bootPglite } from './store-postgres/testing';
import { backends, refusalOf, sqliteInstance, withoutStamp } from './testing/conformance';
import type { Instance } from './testing/conformance';
import {
  approveGuidanceChange,
  checkGuidanceChange,
  cleanCase,
  readForCheck,
} from './testing/guidance';
import { addingRule, seedGuidanceBoard } from './testing/guidance-board';
import { documentSource } from './transfer-source';
import { parseTransferDocument } from './transfer-validate';

/*
 * Guidance through export and import. Row order, foreign keys and append-only
 * ids are each database's, so the round trip runs on both and across them. Which
 * documents are refused is a pure table in `guidance/validate.test.ts`.
 */

beforeAll(bootPglite);

/** What one backend's seeded board exported, for the case that crosses to the other. */
const exported = new Map<string, StoreExport>();

const open: Instance[] = [];
const target = async (make: () => Promise<Instance>): Promise<Instance> => {
  const instance = await make();
  open.push(instance);
  return instance;
};
afterAll(async () => {
  await Promise.all(open.map((instance) => instance.close()));
});

const fresh = { dryRun: false, mode: 'fresh' } as const;
const resume = { dryRun: false, mode: 'resume' } as const;

/** What the Engine reads of the board's guidance, every rule and change whole. */
async function reads({ store }: Instance) {
  const e = new LocalEngine(store);
  const { rules } = await e.guidanceRules({ project: 'GDN', state: 'all' });
  const changes = await e.guidanceChanges({ lifecycle: 'all', project: 'GDN' });
  const whole: unknown[] = [];
  for (const { id } of changes) {
    whole.push(await e.getGuidanceChange({ history: true, id }));
  }
  for (const { id } of rules) {
    whole.push(await e.getGuidanceRule({ draft: true, history: true, id }));
  }
  return { changes, rules, whole };
}

describe.each(backends)('guidance transfer ($name)', ({ make, name }) => {
  let source: Instance;
  let document: StoreExport;

  beforeAll(async () => {
    source = await target(make);
    await seedGuidanceBoard(source);
    document = await source.store.export();
    exported.set(name, document);
  });

  test('the document states every rule, change, link and log row in its order', () => {
    expect(document.schema_version).toBe(24);
    expect(document.projects.map(({ counters, key }) => [key, counters])).toMatchObject([
      ['GDN', { guidance_change: 7, guidance_rule: 10 }],
      ['OTH', { guidance_change: 1, guidance_rule: 1 }],
    ]);
    expect(document.guidance_rules.map(({ id }) => id)).toEqual([
      ...Array.from({ length: 10 }, (_, index) => `GDN-g${String(index + 1)}`),
      'OTH-g1',
    ]);
    expect(document.guidance_rules[0]).toMatchObject({
      kind: 'principle',
      retired_at: null,
      sources: [
        { artifact: null, task: 'GDN-3' },
        { artifact: null, task: 'GDN-4' },
        { artifact: 'GDN-a1', task: null },
      ],
      tags: ['Draft', 'api', 'zeta'],
      versions: [
        { change_id: 'GDN-c1', title: 'Rule one', version: 1 },
        { change_id: 'GDN-c3', title: 'Rule one, again', version: 2 },
      ],
    });
    expect(document.guidance_changes.map(({ id, lifecycle }) => [id, lifecycle])).toEqual([
      ['GDN-c1', 'approved'],
      ['GDN-c2', 'approved'],
      ['GDN-c3', 'approved'],
      ['GDN-c4', 'withdrawn'],
      ['GDN-c5', 'open'],
      ['GDN-c6', 'declined'],
      ['GDN-c7', 'open'],
      ['OTH-c1', 'open'],
    ]);
    expect(
      document.guidance_changes[4]?.drafts.map(({ edit, rule, state }) => [rule, state, edit]),
    ).toEqual([
      ['GDN-g2', 'removed', 1],
      ['GDN-g3', 'held', 1],
      ['GDN-g9', 'held', 1],
      ['GDN-g2', 'held', 3],
    ]);
    expect(document.projects.map(({ guidance_number }) => guidance_number)).toEqual([3, 0]);
    expect(document.guidance_changes.map(({ guidance_number }) => guidance_number)).toEqual([
      1,
      2,
      3,
      ...Array.from({ length: 5 }, () => null),
    ]);
    expect(document.guidance_changes[4]?.checks).toMatchObject([
      {
        caller: 'device:reader',
        cases: [{ as_intended: true }],
        findings: [{ answer: 'left_open', answer_caller: 'grant:guide', answer_session: 's3' }],
        guidance_number: 3,
        number: 1,
        revision: 1,
        snapshot: { drafts: [{ rule: 'GDN-g2' }, { rule: 'GDN-g3' }, { rule: 'GDN-g9' }] },
      },
      {
        findings: [
          { answer: 'fixed', answer_caller: 'console', answer_session: null },
          { answer: null, answered_at: null, text: 'g3 is used' },
        ],
        number: 2,
        revision: 2,
      },
    ]);
    expect(document.guidance_changes[6]?.checks).toMatchObject([
      { cases: null, finished_at: null, harness: 't3', host: 'env-1', session: 's8' },
    ]);
    expect(document.guidance_changes.map(({ follow_ups }) => follow_ups)).toEqual([
      [],
      [],
      [],
      ['GDN-3', 'GDN-4', 'OTH-s1'],
      ...Array.from({ length: 4 }, () => []),
    ]);
    expect(document.guidance_relations).toEqual([
      { related_id: 'GDN-g2', rule_id: 'GDN-g1' },
      { related_id: 'GDN-g10', rule_id: 'GDN-g1' },
      { related_id: 'GDN-g4', rule_id: 'GDN-g2' },
    ]);
    expect(document.guidance_history[0]).toMatchObject({
      caller: 'grant:guide',
      change_id: 'GDN-c1',
      kind: 'member',
      rule_id: 'GDN-g1',
      session: 's1',
      to_value: 'added',
    });
    expect(document.guidance_history.at(-1)).toMatchObject({
      change_id: null,
      kind: 'field',
      rule_id: 'GDN-g4',
    });
  });

  test('a fresh import writes it whole, and the next rule and change get new numbers', async () => {
    const to = await target(make);
    await to.store.import(documentSource(document), fresh);
    expect(withoutStamp(await to.store.export())).toEqual(withoutStamp(document));
    expect(await reads(to)).toEqual(await reads(source));
    const next = await new LocalEngine(to.store).guidanceOpen({
      drafts: [addingRule('eleven')],
      project: 'GDN',
      reason: 'r',
      session: 's',
      title: 't',
    });
    expect([next.id, next.drafts[0]?.rule]).toEqual(['GDN-c8', 'GDN-g11']);
  });

  test('a check names the same text on an import, whatever order the document lists rules in', async () => {
    const to = await target(make);
    const guidance_rules = document.guidance_rules.toReversed();
    await to.store.import(documentSource({ ...document, guidance_rules }), fresh);
    const read = await readForCheck(new LocalEngine(to.store), 'GDN-3');
    expect(read).toEqual(await readForCheck(new LocalEngine(source.store), 'GDN-3'));
  });

  test('a resume skips the records present and writes the ones that are not, previewed first', async () => {
    const to = await target(make);
    await to.store.import(
      documentSource({
        ...document,
        guidance_changes: document.guidance_changes.filter(({ id }) => id !== 'GDN-c4'),
        guidance_history: document.guidance_history.filter(
          (row) => row.rule_id !== 'GDN-g8' && row.change_id !== 'GDN-c4',
        ),
        guidance_rules: document.guidance_rules.filter(({ id }) => id !== 'GDN-g8'),
      }),
      fresh,
    );
    const preview = await to.store.import(documentSource(document), { ...resume, dryRun: true });
    expect(preview).toMatchObject({ applied: false, created: 2 });
    expect((await to.store.export()).guidance_changes).toHaveLength(7);
    expect(await to.store.import(documentSource(document), resume)).toMatchObject({ created: 2 });
    const { guidance_history: log, ...finished } = withoutStamp(await to.store.export());
    const { guidance_history: sourceLog, ...whole } = withoutStamp(document);
    expect(finished).toEqual(whole);
    // The rows a resume adds follow the ones already there.
    expect(new Set(log.map(canonicalJson))).toEqual(new Set(sourceLog.map(canonicalJson)));
    expect(await to.store.import(documentSource(document), resume)).toMatchObject({ created: 0 });
  });
});

test.each([
  ['postgres', 'sqlite'],
  ['sqlite', 'postgres'],
])('a document from %s is byte for byte the one %s exports of it', async (from, onto) => {
  const document = exported.get(from);
  const backend = backends.find(({ name }) => name === onto);
  if (document === undefined || backend === undefined) {
    throw new Error('each backend exports its board in beforeAll');
  }
  const to = await target(backend.make);
  await to.store.import(documentSource(document), fresh);
  expect(canonicalJson(withoutStamp(await to.store.export()))).toBe(
    canonicalJson(withoutStamp(document)),
  );
  expect(await to.store.import(documentSource(document), resume)).toMatchObject({ created: 0 });
});

const source = (): StoreExport => {
  const document = exported.get('sqlite');
  if (document === undefined) {
    throw new Error('sqlite exports its board in beforeAll');
  }
  return structuredClone(document);
};

/* What JavaScript decides about a transfer runs on SQLite alone. */
describe('a guidance document', () => {
  test('that states a rule or a change twice is refused', () => {
    for (const key of ['guidance_changes', 'guidance_rules'] as const) {
      const document = source();
      const [first] = document[key];
      const twice = { ...document, [key]: [...document[key], first] };
      expect(() => parseTransferDocument(twice)).toThrow(
        `claims one identity twice: guidance ${String(first?.id)}`,
      );
    }
  });

  test('that lists its sets in another order, or pads a tag, resumes as the same records', async () => {
    const document = source();
    const shuffled = {
      ...document,
      guidance_changes: document.guidance_changes.map((change) => ({
        ...change,
        checks: change.checks.toReversed(),
        follow_ups: change.follow_ups.toReversed(),
      })),
      guidance_relations: document.guidance_relations.toReversed(),
      guidance_rules: document.guidance_rules.map((rule) => ({
        ...rule,
        sources: rule.sources.toReversed(),
        tags: rule.tags.toReversed().flatMap((tag) => [` ${tag}`, tag]),
        versions: rule.versions.toReversed(),
      })),
    };
    const to = await target(sqliteInstance);
    await to.store.import(documentSource(shuffled), fresh);
    expect(withoutStamp(await to.store.export())).toEqual(withoutStamp(document));
    expect(await to.store.import(documentSource(shuffled), resume)).toMatchObject({ created: 0 });
  });

  test('that differs from the records present is refused by a resume', async () => {
    const to = await target(sqliteInstance);
    await to.store.import(documentSource(source()), fresh);
    const before = withoutStamp(await to.store.export());
    const edits: [string, (document: StoreExport) => void][] = [
      ['GDN-c4', (d) => Object.assign(d.guidance_changes[3]?.drafts[0] ?? {}, { why: 'Else' })],
      ['GDN-c4', (d) => Object.assign(d.guidance_changes[3] ?? {}, { reason: 'Else' })],
      ['GDN-c4', (d) => Object.assign(d.guidance_changes[3] ?? {}, { follow_ups: ['GDN-3'] })],
      ['GDN-c5', (d) => Object.assign(d.guidance_changes[4]?.checks[0] ?? {}, { session: 'x' })],
      [
        'GDN-c5',
        (d) => Object.assign(d.guidance_changes[4]?.checks[1]?.findings[1] ?? {}, { text: 'Else' }),
      ],
      ['GDN-g1', (d) => Object.assign(d.guidance_rules[0]?.versions[0] ?? {}, { why: 'Else' })],
      ['GDN-g1', (d) => Object.assign(d.guidance_rules[0] ?? {}, { sources: [] })],
      ['GDN-g4', (d) => Object.assign(d, { guidance_relations: d.guidance_relations.slice(0, 2) })],
      ['GDN-g4', (d) => Object.assign(d.guidance_history.at(-1) ?? {}, { session: 'else' })],
    ];
    for (const [id, edit] of edits) {
      const document = source();
      edit(document);
      expect(await refusalOf(to.store.import(documentSource(document), resume))).toContain(
        `${id} already exists and differs`,
      );
    }
    // Rows are only appended, so an earlier draft cannot join the later ones of its rule.
    const partial = await target(sqliteInstance);
    const document = source();
    await partial.store.import(
      documentSource({
        ...document,
        guidance_changes: document.guidance_changes.filter(({ id }) => id !== 'GDN-c6'),
        guidance_history: document.guidance_history.filter((r) => r.change_id !== 'GDN-c6'),
      }),
      fresh,
    );
    expect(await refusalOf(partial.store.import(documentSource(document), resume))).toContain(
      'GDN-g2 already exists and differs',
    );
    expect(withoutStamp(await to.store.export())).toEqual(before);
  });

  test('that holds an approval the target lacks raises its guidance number, and none lowers it', async () => {
    const from = await target(sqliteInstance);
    const e = new LocalEngine(from.store);
    await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
    const approving = async (name: string) => {
      const { id } = await e.guidanceOpen({
        drafts: [addingRule(name)],
        project: 'GDN',
        reason: 'r',
        session: 's',
        title: 't',
      });
      await approveGuidanceChange(from, id);
      return from.store.export();
    };
    const earlier = await approving('one');
    const later = await approving('two');
    const to = await target(sqliteInstance);
    await to.store.import(documentSource(earlier), fresh);
    expect(await to.store.import(documentSource(later), resume)).toMatchObject({ created: 2 });
    expect(withoutStamp(await to.store.export())).toEqual(withoutStamp(later));
    expect(await to.store.import(documentSource(earlier), resume)).toMatchObject({ created: 0 });
    expect((await to.store.export()).projects[0]?.guidance_number).toBe(2);
  });

  test('whose counters lag is written with counters that cover its records', async () => {
    const document = source();
    for (const { counters } of document.projects) {
      Object.assign(counters, { guidance_change: 0, guidance_rule: 0 });
    }
    const to = await target(sqliteInstance);
    await to.store.import(documentSource(document), fresh);
    const counters = async () => (await to.store.export()).projects.map((row) => row.counters);
    expect(await counters()).toMatchObject([
      { guidance_change: 7, guidance_rule: 10 },
      { guidance_change: 1, guidance_rule: 1 },
    ]);
    // A resume raises a counter the target holds too low, and lowers none.
    await to.db.updateTable('project').set({ last_guidance_rule_seq: 0 }).execute();
    await to.db.updateTable('project').set({ last_guidance_change_seq: 40 }).execute();
    await to.store.import(documentSource(document), resume);
    expect(await counters()).toMatchObject([
      { guidance_change: 40, guidance_rule: 10 },
      { guidance_change: 40, guidance_rule: 1 },
    ]);
  });
});

/** Every write the Engine can make to guidance, in an order that makes each one land. */
test('a board exports a document import accepts after every guidance write', async () => {
  const { store } = await target(sqliteInstance);
  const e = new LocalEngine(store);
  const session = 's';
  await e.create({ key: 'GDN', name: 'Guidance', type: 'project' });
  await e.seedCreate({ kind: 'idea', project: 'GDN', title: 'Ask' });
  const opening = (drafts: Parameters<LocalEngine['guidanceOpen']>[0]['drafts']) =>
    e.guidanceOpen({ drafts, project: 'GDN', reason: 'r', session, title: 't' });
  const steps: [string, () => Promise<unknown>][] = [
    ['guidanceOpen', () => opening([addingRule('one'), addingRule('two'), addingRule('three')])],
    [
      'guidanceEditRule',
      () => e.guidanceEditRule({ id: 'GDN-g1', relate: ['GDN-g2'], tag: ['a'] }),
    ],
    [
      'guidanceEditChange',
      () => e.guidanceEditChange({ id: 'GDN-c1', revision: 1, session, title: 'Again' }),
    ],
    [
      'guidanceDraft',
      () =>
        e.guidanceDraft({ draft: { edit: 1, rule: 'GDN-g1', why: 'Else' }, id: 'GDN-c1', session }),
    ],
    ['guidanceFollowUps', () => e.guidanceFollowUps({ follow_ups: ['GDN-s1'], id: 'GDN-c1' })],
    ['guidanceRemove', () => e.guidanceRemove({ id: 'GDN-c1', rule: 'GDN-g3', session })],
    [
      'guidanceDraft',
      () => e.guidanceDraft({ draft: { action: 'add', rule: 'GDN-g3' }, id: 'GDN-c1', session }),
    ],
    ['guidanceStartCheck', () => e.guidanceStartCheck({ id: 'GDN-c1', session: 'r' })],
    [
      'guidanceFinishCheck',
      () =>
        e.guidanceFinishCheck({
          cases: [cleanCase],
          check: 1,
          findings: ['One', 'Two'],
          id: 'GDN-c1',
          session: 'r',
        }),
    ],
    [
      'guidanceAnswer',
      () =>
        e.guidanceAnswer({
          answer: 'left_open',
          check: 1,
          finding: 1,
          id: 'GDN-c1',
          reason: 'So be it',
          session,
        }),
    ],
    [
      'guidanceEditChange',
      () => e.guidanceEditChange({ id: 'GDN-c1', reason: 'Clearer', revision: 5, session }),
    ],
    [
      'guidanceAnswer',
      () => e.guidanceAnswer({ answer: 'fixed', check: 1, finding: 2, id: 'GDN-c1', session }),
    ],
    ['check', () => checkGuidanceChange({ store }, 'GDN-c1')],
    ['guidanceSendBack', () => e.guidanceSendBack({ id: 'GDN-c1', reason: 'Why?', revision: 6 })],
    ['guidanceApprove', () => approveGuidanceChange({ store }, 'GDN-c1', { note: 'Good' })],
    [
      'guidanceOpen',
      () =>
        opening([
          { action: 'retire', base_version: 1, rule: 'GDN-g1' },
          addingRule('four', { replaces: 'GDN-g1' }),
        ]),
    ],
    [
      'guidanceDraft',
      () =>
        e.guidanceDraft({
          draft: { action: 'reword', base_version: 1, replaces: 'GDN-g1', rule: 'GDN-g2' },
          id: 'GDN-c2',
          session,
        }),
    ],
    [
      'guidanceDraft',
      () =>
        e.guidanceDraft({
          draft: { action: 'retire', edit: 1, rule: 'GDN-g2' },
          id: 'GDN-c2',
          session,
        }),
    ],
    [
      'guidanceDraft',
      () =>
        e.guidanceDraft({
          draft: { action: 'reword', edit: 2, rule: 'GDN-g2' },
          id: 'GDN-c2',
          session,
        }),
    ],
    ['guidanceDecline', () => e.guidanceDecline({ id: 'GDN-c2', reason: 'No', revision: 4 })],
    ['guidanceOpen', () => opening([{ action: 'add', replaces: null, rule: 'GDN-g4' }])],
    ['guidanceWithdraw', () => e.guidanceWithdraw({ id: 'GDN-c3', reason: 'Later' })],
    ['guidanceOpen', () => opening([{ action: 'retire', base_version: 1, rule: 'GDN-g1' }])],
    ['guidanceApprove', () => approveGuidanceChange({ store }, 'GDN-c4')],
    [
      'guidanceOpen',
      () => opening([{ action: 'reword', base_version: 1, replaces: 'GDN-g1', rule: 'GDN-g3' }]),
    ],
    ['archive', () => e.archive({ id: 'GDN' })],
  ];
  const writes = Object.entries(engineSchemas).flatMap(([name, { kind }]) =>
    name.startsWith('guidance') && kind === 'mutation' ? [name] : [],
  );
  expect(steps.map(([name]) => name)).toEqual(expect.arrayContaining(writes));
  for (const [name, write] of steps) {
    await write();
    const document = await store.export();
    const to = await sqliteInstance();
    try {
      await to.store.import(documentSource(document), fresh);
      expect(withoutStamp(await to.store.export()), name).toEqual(withoutStamp(document));
    } finally {
      await to.close();
    }
  }
});
