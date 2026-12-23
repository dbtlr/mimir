import { expect, test } from 'bun:test';

import type {
  ExportedGuidanceChange,
  ExportedGuidanceRule,
  ExportedGuidanceSource,
} from '../export';
import { guidanceFaults } from './validate';
import type { GuidanceRecords } from './validate';

const at = '2026-12-01T12:00:00.000Z';
type Draft = ExportedGuidanceChange['drafts'][number];
type Version = ExportedGuidanceRule['versions'][number];

const text = { applies_to: 'All work', title: 'Title', why: 'It matters', wording: 'Do it.' };
const NO_TEXT = { applies_to: null, title: null, why: null, wording: null };

const version = (number: number, change: string, more: Partial<Version> = {}): Version => ({
  ...text,
  change_id: change,
  replaces: null,
  settled_at: at,
  version: number,
  ...more,
});
const rule = (id: string, versions: Version[], more: Partial<ExportedGuidanceRule> = {}) => ({
  created_at: at,
  id,
  kind: 'principle' as const,
  project_key: id.slice(0, 3),
  retired_at: null,
  seq: Number(id.slice(5)),
  sources: [],
  tags: [],
  updated_at: at,
  versions,
  ...more,
});
const draft = (of: string, more: Partial<Draft> = {}): Draft => ({
  ...(more.action === 'retire' ? NO_TEXT : text),
  action: 'reword',
  base_version: 1,
  created_at: at,
  edit: 1,
  replaces: null,
  rule: of,
  state: 'closed',
  updated_at: at,
  ...more,
});
const change = (
  id: string,
  lifecycle: ExportedGuidanceChange['lifecycle'],
  drafts: Draft[],
): ExportedGuidanceChange => ({
  created_at: at,
  drafts,
  id,
  lifecycle,
  outcome_reason: lifecycle === 'declined' || lifecycle === 'withdrawn' ? 'No' : null,
  project_key: id.slice(0, 3),
  reason: 'The rules moved',
  revision: 1,
  seq: Number(id.slice(5)),
  title: 'Revise',
  updated_at: at,
});
const adds = (of: string, more: Partial<Draft> = {}) =>
  draft(of, { action: 'add', base_version: null, ...more });

/**
 * GDN-g1 is in force at v2 and held by the open c3 as a reword; g2 is retired and
 * g3 took over from it; g4 is in force and c3 would retire it; g5 is proposed, and
 * c3 would have it replace g4. c4 is withdrawn: its closed draft of g3 says g1 is
 * replaced, and so does c3's removed one, though g1 stayed in force. OTH-g1 and
 * OTH-c1 are another project's.
 */
const board = () => ({
  artifacts: [
    { id: 'GDN-a1', project_key: 'GDN' },
    { id: 'OTH-a1', project_key: 'OTH' },
  ],
  guidance_changes: [
    change('GDN-c1', 'approved', [adds('GDN-g1'), adds('GDN-g2'), adds('GDN-g4')]),
    change('GDN-c2', 'approved', [
      draft('GDN-g1'),
      draft('GDN-g2', { action: 'retire' }),
      adds('GDN-g3', { replaces: 'GDN-g2' }),
    ]),
    change('GDN-c3', 'open', [
      draft('GDN-g1', { base_version: 2, state: 'held' }),
      draft('GDN-g4', { action: 'retire', state: 'held' }),
      adds('GDN-g5', { replaces: 'GDN-g4', state: 'held' }),
      draft('GDN-g3', { replaces: 'GDN-g1', state: 'removed' }),
    ]),
    change('GDN-c4', 'withdrawn', [draft('GDN-g3', { replaces: 'GDN-g1' })]),
    change('OTH-c1', 'open', [adds('OTH-g1', { state: 'held' })]),
  ],
  guidance_history: [
    {
      at,
      caller: null,
      change_id: 'GDN-c1' as string | null,
      from_value: null,
      kind: 'member' as const,
      reason: null,
      rule_id: 'GDN-g1' as string | null,
      session: 's',
      to_value: 'added',
    },
  ],
  guidance_relations: [{ related_id: 'GDN-g2', rule_id: 'GDN-g1' }],
  guidance_rules: [
    rule('GDN-g1', [version(1, 'GDN-c1'), version(2, 'GDN-c2')], {
      sources: [
        { artifact: null, task: 'GDN-3' },
        { artifact: 'GDN-a1', task: null },
      ],
      tags: ['api'],
    }),
    rule('GDN-g2', [version(1, 'GDN-c1')], { retired_at: at }),
    rule('GDN-g3', [version(1, 'GDN-c2', { replaces: 'GDN-g2' })]),
    rule('GDN-g4', [version(1, 'GDN-c1')]),
    rule('GDN-g5', []),
    rule('OTH-g1', []),
  ],
  nodes: [
    { id: 'GDN-2', project_id: 'GDN', type: 'phase' },
    { id: 'GDN-3', project_id: 'GDN', type: 'task' },
    { id: 'OTH-3', project_id: 'OTH', type: 'task' },
  ],
  projects: [{ key: 'GDN' }, { key: 'OTH' }],
});
type Board = ReturnType<typeof board>;

const found = (records: GuidanceRecords) =>
  guidanceFaults(records).map(({ id, message }) => `${id} ${message}`);

test('a board in every state has no fault, a dead draft that replaces a rule in force included', () => {
  expect(found(board())).toEqual([]);
});

const at0 = <Row>(rows: Row[], index: number): Row => {
  const row = rows[index];
  if (row === undefined) {
    throw new Error(`the board has no row ${String(index)}`);
  }
  return row;
};
/** Edit one rule, change, or draft of the board, each by its number. */
const onRule =
  (seq: number, edit: (rule: ExportedGuidanceRule) => object) =>
  (b: Board): void => {
    const row = at0(b.guidance_rules, seq - 1);
    Object.assign(row, edit(row));
  };
const onVersion = (seq: number, number: number, edit: Partial<Version>) =>
  onRule(seq, ({ versions }) => {
    Object.assign(at0(versions, number - 1), edit);
    return {};
  });
const onChange =
  (seq: number, edit: Partial<ExportedGuidanceChange>) =>
  (b: Board): void => {
    Object.assign(at0(b.guidance_changes, seq - 1), edit);
  };
const onDraft =
  (seq: number, place: number, edit: Partial<Draft>) =>
  (b: Board): void => {
    Object.assign(at0(at0(b.guidance_changes, seq - 1).drafts, place - 1), edit);
  };
const sourced = (source: ExportedGuidanceSource) => onRule(1, () => ({ sources: [source] }));
const related = (rule_id: string, related_id: string) => (b: Board) => {
  b.guidance_relations = [{ related_id, rule_id }];
};
const logged =
  (edit: Partial<Board['guidance_history'][number]>) =>
  (b: Board): void => {
    Object.assign(at0(b.guidance_history, 0), edit);
  };

const cases: [name: string, edit: (b: Board) => void, faults: string[]][] = [
  // Identities and references.
  [
    'a rule id of another sequence',
    onRule(5, () => ({ seq: 9 })),
    ['GDN-g5 identity disagrees with project or seq'],
  ],
  [
    'a change id of another kind',
    onChange(4, { id: 'GDN-g4' }),
    ['GDN-g4 identity disagrees with project or seq'],
  ],
  [
    'a missing project',
    (b) => {
      b.projects = [{ key: 'GDN' }];
    },
    ['OTH-g1 names project OTH, which is missing', 'OTH-c1 names project OTH, which is missing'],
  ],
  [
    'a version of a missing change',
    onVersion(1, 1, { change_id: 'GDN-c9' }),
    ['GDN-g1 v1 names change GDN-c9, which is missing'],
  ],
  [
    'a version of another project’s change',
    onVersion(1, 1, { change_id: 'OTH-c1' }),
    ['GDN-g1 v1 names change OTH-c1, which is in another project'],
  ],
  [
    'a draft of a missing rule',
    onDraft(4, 1, { rule: 'GDN-g9' }),
    ['GDN-c4 draft of GDN-g9 names rule GDN-g9, which is missing'],
  ],
  [
    'a draft of another project’s rule',
    onDraft(4, 1, { rule: 'OTH-g1' }),
    ['GDN-c4 draft of OTH-g1 names rule OTH-g1, which is in another project'],
  ],
  [
    'a dead draft over a missing version',
    onDraft(4, 1, { base_version: 7 }),
    ['GDN-c4 draft of GDN-g3 is based on v7, which is missing'],
  ],
  [
    'a dead draft that replaces a missing rule',
    onDraft(4, 1, { replaces: 'GDN-g9' }),
    ['GDN-c4 draft of GDN-g3 replaces GDN-g9, which is missing'],
  ],
  [
    'a version that replaces another project’s rule',
    onVersion(3, 1, { replaces: 'OTH-g1' }),
    ['GDN-g3 v1 replaces OTH-g1, which is in another project'],
  ],
  [
    'a source task that is missing',
    sourced({ artifact: null, task: 'GDN-9' }),
    ['GDN-g1 source GDN-9 is missing'],
  ],
  [
    'a source task of another project',
    sourced({ artifact: null, task: 'OTH-3' }),
    ['GDN-g1 source OTH-3 is in another project'],
  ],
  [
    'a source node that is no task',
    sourced({ artifact: null, task: 'GDN-2' }),
    ['GDN-g1 source GDN-2 is a phase, not a task'],
  ],
  [
    'a source artifact that is missing',
    sourced({ artifact: 'GDN-a9', task: null }),
    ['GDN-g1 source GDN-a9 is missing'],
  ],
  [
    'a source artifact of another project',
    sourced({ artifact: 'OTH-a1', task: null }),
    ['GDN-g1 source OTH-a1 is in another project'],
  ],
  [
    'a related rule that is missing',
    related('GDN-g1', 'GDN-g9'),
    ['GDN-g1 is related to GDN-g9, which is missing'],
  ],
  [
    'a pair whose first rule is missing',
    related('GDN-g8', 'GDN-g9'),
    ['GDN-g8 is missing, but is related to GDN-g9'],
  ],
  [
    'a related rule of another project',
    related('GDN-g1', 'OTH-g1'),
    ['GDN-g1 is related to OTH-g1, which is in another project'],
  ],
  [
    'a log row of a missing change',
    logged({ change_id: 'GDN-c9', rule_id: null }),
    ['GDN-c9 history row 1 names change GDN-c9, which is missing'],
  ],
  [
    'a log row of a missing rule',
    logged({ change_id: null, rule_id: 'GDN-g9' }),
    ['GDN-g9 history row 1 names rule GDN-g9, which is missing'],
  ],
  [
    'a log row across projects',
    logged({ rule_id: 'OTH-g1' }),
    ['GDN-c1 history row 1 names rule OTH-g1, which is in another project'],
  ],
  [
    'a log row of nothing',
    logged({ change_id: null, rule_id: null }),
    ['guidance history row 1 names no change and no rule'],
  ],

  // Versions.
  [
    'versions that skip a number',
    onVersion(4, 1, { version: 2 }),
    [
      'GDN-g4 versions do not count up from 1 without a gap',
      'GDN-c3 draft of GDN-g4 is based on v1, but v2 is current',
    ],
  ],
  [
    'a version stated twice',
    onRule(3, ({ versions }) => ({ versions: [...versions, ...versions] })),
    ['GDN-g3 versions do not count up from 1 without a gap'],
  ],
  [
    'a retired rule with no version',
    onRule(2, () => ({ versions: [] })),
    [
      'GDN-g2 is retired but has no version',
      'GDN-c2 draft of GDN-g2 is based on v1, which is missing',
    ],
  ],
  [
    'a version of a change not approved',
    onVersion(1, 1, { change_id: 'GDN-c4' }),
    ['GDN-g1 v1 was settled by GDN-c4, which is withdrawn'],
  ],

  // A draft against its action, its change, and its rule.
  [
    'an add with a base',
    onDraft(3, 3, { base_version: 1 }),
    ['GDN-c3 draft of GDN-g5 has a base_version that disagrees with add'],
  ],
  [
    'a reword with no base',
    onDraft(3, 1, { base_version: null }),
    ['GDN-c3 draft of GDN-g1 has a base_version that disagrees with reword'],
  ],
  [
    'a retirement with text',
    onDraft(3, 2, { why: 'Kept' }),
    ['GDN-c3 draft of GDN-g4 has text that disagrees with retire'],
  ],
  [
    'a retirement that replaces',
    onDraft(3, 2, { replaces: 'GDN-g2' }),
    ['GDN-c3 draft of GDN-g4 has text that disagrees with retire'],
  ],
  [
    'a reword with a missing text',
    onDraft(3, 1, { wording: null }),
    ['GDN-c3 draft of GDN-g1 has text that disagrees with reword'],
  ],
  [
    'a held draft in a closed change',
    onDraft(4, 1, { state: 'held' }),
    ['GDN-c4 draft of GDN-g3 is held, but the change is withdrawn'],
  ],
  [
    'a closed draft in an open change',
    onDraft(3, 1, { state: 'closed' }),
    ['GDN-c3 draft of GDN-g1 is closed, but the change is open'],
  ],
  [
    'two held drafts of one rule',
    onDraft(3, 4, { base_version: 2, replaces: null, rule: 'GDN-g1', state: 'held' }),
    ['GDN-c3 draft of GDN-g1 is a second held draft of the rule'],
  ],
  [
    'a proposed rule with no draft',
    (b) => {
      b.guidance_rules.push(rule('GDN-g6', []));
    },
    ['GDN-g6 has no version and no draft'],
  ],
  [
    'a held draft behind its rule',
    onDraft(3, 1, { base_version: 1 }),
    ['GDN-c3 draft of GDN-g1 is based on v1, but v2 is current'],
  ],
  [
    'a held draft of a retired rule',
    onRule(1, () => ({ retired_at: at })),
    ['GDN-c3 draft of GDN-g1 is held, but the rule is retired'],
  ],
  [
    'a held add of a rule with a version',
    onDraft(3, 1, { action: 'add', base_version: null }),
    ['GDN-c3 draft of GDN-g1 adds a rule that has a version'],
  ],
  [
    'a held reword of a proposed rule',
    onDraft(3, 3, { action: 'reword', base_version: 1 }),
    ['GDN-c3 draft of GDN-g5 is based on v1, which is missing'],
  ],

  // Replacement.
  [
    'a version that replaces its own rule',
    onVersion(3, 1, { replaces: 'GDN-g3' }),
    ['GDN-g3 v1 replaces its own rule'],
  ],
  [
    'a dead draft that replaces its own rule',
    onDraft(4, 1, { replaces: 'GDN-g3' }),
    ['GDN-c4 draft of GDN-g3 replaces its own rule'],
  ],
  [
    'a version that replaces a rule in force',
    onVersion(3, 1, { replaces: 'GDN-g1' }),
    ['GDN-g3 v1 replaces GDN-g1, which is not retired'],
  ],
  [
    'a held draft that replaces a rule in force',
    onDraft(3, 3, { replaces: 'GDN-g3' }),
    ['GDN-c3 draft of GDN-g5 replaces GDN-g3, which is neither retired nor retired by this change'],
  ],
  [
    'a held draft whose retirement was let go',
    onDraft(3, 2, { state: 'removed' }),
    ['GDN-c3 draft of GDN-g5 replaces GDN-g4, which is neither retired nor retired by this change'],
  ],

  // The change itself.
  [
    'an open change with no held draft',
    onChange(3, {
      drafts: [draft('GDN-g3', { state: 'removed' }), adds('GDN-g5', { state: 'removed' })],
    }),
    ['GDN-c3 is open but holds no draft'],
  ],
  [
    'an open change with an outcome',
    onChange(3, { outcome_reason: 'Done' }),
    ['GDN-c3 has an outcome_reason that disagrees with open'],
  ],
  [
    'a withdrawn change with none',
    onChange(4, { outcome_reason: null }),
    ['GDN-c4 has an outcome_reason that disagrees with withdrawn'],
  ],
  [
    'a declined change with none',
    onChange(4, { lifecycle: 'declined', outcome_reason: null }),
    ['GDN-c4 has an outcome_reason that disagrees with declined'],
  ],

  // Text, pairs, sources, and instants.
  [
    'blank change text',
    onChange(4, { outcome_reason: ' ', reason: '\t', title: '' }),
    ['GDN-c4 title is blank', 'GDN-c4 reason is blank', 'GDN-c4 outcome_reason is blank'],
  ],
  [
    'blank version text',
    onVersion(1, 1, { applies_to: ' ', title: '', why: ' ', wording: '\n' }),
    [
      'GDN-g1 v1 title is blank',
      'GDN-g1 v1 wording is blank',
      'GDN-g1 v1 applies_to is blank',
      'GDN-g1 v1 why is blank',
    ],
  ],
  ['blank draft text', onDraft(4, 1, { why: ' ' }), ['GDN-c4 draft of GDN-g3 why is blank']],
  [
    'a tag no write takes',
    onRule(1, () => ({ tags: ['a,b'] })),
    [`GDN-g1 a tag can't hold a comma: "a,b"; use one tag per word and pass them separately`],
  ],
  [
    'an unordered pair',
    related('GDN-g2', 'GDN-g1'),
    ['GDN-g2 is related to GDN-g1, but the lower sequence comes first'],
  ],
  [
    'a rule related to itself',
    related('GDN-g1', 'GDN-g1'),
    ['GDN-g1 is related to GDN-g1, but the lower sequence comes first'],
  ],
  [
    'a repeated pair',
    (b) => {
      b.guidance_relations.push({ related_id: 'GDN-g2', rule_id: 'GDN-g1' });
    },
    ['GDN-g1 is related to GDN-g2 twice'],
  ],
  [
    'a source of both kinds',
    sourced({ artifact: 'GDN-a1', task: 'GDN-3' }),
    ['GDN-g1 a source must name exactly one of a task and an artifact'],
  ],
  [
    'a source of neither kind',
    sourced({ artifact: null, task: null }),
    ['GDN-g1 a source must name exactly one of a task and an artifact'],
  ],
  [
    'a source named twice',
    onRule(1, ({ sources }) => ({ sources: [...sources, ...sources.slice(1)] })),
    ['GDN-g1 source GDN-a1 is named twice'],
  ],
  [
    'a rule instant',
    onRule(2, () => ({ created_at: '', retired_at: '2026-12-01', updated_at: 'x' })),
    ['created_at', 'updated_at', 'retired_at'].map(
      (field) => `GDN-g2 ${field} is not a canonical UTC instant`,
    ),
  ],
  [
    'a version instant',
    onVersion(1, 2, { settled_at: '2026-12-01T12:00:00Z' }),
    ['GDN-g1 v2 settled_at is not a canonical UTC instant'],
  ],
  [
    'a change instant',
    onChange(4, { created_at: 'x', updated_at: 'x' }),
    [
      'GDN-c4 created_at is not a canonical UTC instant',
      'GDN-c4 updated_at is not a canonical UTC instant',
    ],
  ],
  [
    'a draft instant',
    onDraft(4, 1, { created_at: 'x', updated_at: '2026-12-01T12:00:00.000+01:00' }),
    [
      'GDN-c4 draft of GDN-g3 created_at is not a canonical UTC instant',
      'GDN-c4 draft of GDN-g3 updated_at is not a canonical UTC instant',
    ],
  ],
  [
    'a log instant',
    logged({ at: 'x' }),
    ['GDN-c1 history row 1 at is not a canonical UTC instant'],
  ],
];

test.each(cases)('%s is the only fault reported', (_name, edit, faults) => {
  const edited = board();
  edit(edited);
  expect(found(edited)).toEqual(faults);
});
