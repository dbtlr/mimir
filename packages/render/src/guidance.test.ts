import { describe, expect, test } from 'bun:test';

import type {
  GuidanceCheckView,
  GuidanceChangeView,
  GuidanceDraftView,
  GuidanceHistory,
  GuidanceRuleRow,
  GuidanceRuleView,
  GuidanceVersionView,
} from '@mimir/contract';

import {
  renderGuidanceChange,
  renderGuidanceChanges,
  renderGuidanceRule,
  renderGuidanceRules,
  renderGuidanceSearch,
} from './index';

/** A terminal reader has the `mimir` command; an agent over MCP does not. */
const cli = { isTTY: false, plain: true, zone: 'UTC' };
const mcp = { ...cli, commands: false };

const FIRST = '2026-01-01T00:00:00.000Z';
const SECOND = '2026-02-01T00:00:00.000Z';

const v1: GuidanceVersionView = {
  applies_to: 'Every answer',
  change_id: 'ENG-c1',
  replaces: null,
  settled_at: FIRST,
  title: 'Print the text',
  version: 1,
  why: 'Readers copy it',
  wording: 'Print it.',
};
const v2: GuidanceVersionView = {
  ...v1,
  change_id: 'ENG-c2',
  replaces: 'ENG-g2',
  settled_at: SECOND,
  title: 'Print stored text exactly',
  version: 2,
  wording: 'Print it as stored.\nNever trim it.',
};
const rule: GuidanceRuleView = {
  created_at: FIRST,
  current_version: 2,
  guidance_number: 2,
  held_by: 'ENG-c4',
  id: 'ENG-g1',
  kind: 'principle',
  project_key: 'ENG',
  related: ['ENG-g3'],
  retired_at: null,
  seq: 1,
  sources: ['ENG-12', 'ENG-a1'],
  state: 'in_force',
  tags: ['output', 'text'],
  updated_at: SECOND,
  version: v2,
};
const proposed: GuidanceRuleView = {
  ...rule,
  current_version: null,
  held_by: 'ENG-c4',
  id: 'ENG-g3',
  related: [],
  sources: [],
  state: 'proposed',
  tags: [],
  version: null,
};
const retired: GuidanceRuleView = {
  ...proposed,
  current_version: 1,
  held_by: null,
  id: 'ENG-g2',
  retired_at: SECOND,
  state: 'retired',
};
const reword: GuidanceDraftView = {
  action: 'reword',
  applies_to: 'Every answer',
  base_version: 2,
  created_at: SECOND,
  edit: 3,
  replaces: null,
  rule: 'ENG-g1',
  state: 'held',
  title: 'Print text as stored',
  updated_at: SECOND,
  why: 'Agents send it back',
  wording: 'Leave it alone.',
};
const retire: GuidanceDraftView = {
  ...reword,
  action: 'retire',
  applies_to: null,
  base_version: 1,
  edit: 1,
  rule: 'ENG-g2',
  title: null,
  why: null,
  wording: null,
};
const row: GuidanceHistory = {
  at: SECOND,
  caller: 'grant:builder',
  change_id: 'ENG-c4',
  from_value: null,
  kind: 'member',
  reason: null,
  rule_id: 'ENG-g1',
  session: 's-1',
  to_value: 'added',
};
const change: GuidanceChangeView = {
  approved_since: [],
  checks: [],
  created_at: FIRST,
  drafts: [reword, retire],
  follow_ups: [],
  guidance_number: null,
  id: 'ENG-c4',
  lifecycle: 'open',
  outcome_reason: null,
  project_key: 'ENG',
  reason: 'Two readers trimmed it.',
  revision: 5,
  sent_back: null,
  seq: 4,
  sessions: ['s-1', 's-2'],
  settled_checks: 0,
  state: 'needs_check',
  title: 'Keep text whole',
  updated_at: SECOND,
};

const check: GuidanceCheckView = {
  caller: 'grant:builder',
  cases: [
    { as_intended: true, case: 'A tab', reading: 'It is kept.' },
    { as_intended: false, case: 'A blank cell', reading: 'It is dropped,\nor kept.' },
  ],
  current: true,
  findings: [
    {
      answer: null,
      answer_caller: null,
      answer_reason: null,
      answer_session: null,
      answered_at: null,
      number: 1,
      text: 'Blank cells are unclear',
    },
    {
      answer: 'left_open',
      answer_caller: 'console',
      answer_reason: 'So be it',
      answer_session: null,
      answered_at: SECOND,
      number: 2,
      text: 'It is long',
    },
  ],
  finished_at: SECOND,
  guidance_number: 3,
  harness: 't3',
  host: 'env-1',
  number: 2,
  revision: 5,
  session: 's-9',
  started_at: FIRST,
};
const crashed: GuidanceCheckView = {
  ...check,
  cases: null,
  current: false,
  findings: [],
  finished_at: null,
  harness: null,
  host: null,
  number: 1,
  revision: 4,
  session: 's-8',
};

const lines = (...text: string[]) => text.join('\n');
const head = (view: GuidanceRuleView) => renderGuidanceRule(view, mcp).split('\n')[0];

describe('a rule', () => {
  test('in force leads with its wording, and says that its draft is not', () => {
    expect<string>(renderGuidanceRule(rule, mcp)).toBe(
      lines(
        'ENG-g1 v2 · in force · principle',
        'title: Print stored text exactly',
        'wording: Print it as stored.',
        '         Never trim it.',
        'applies_to: Every answer',
        'why: Readers copy it',
        'replaces: ENG-g2',
        'settled_at: 2026-02-01 00:00 UTC by ENG-c2',
        'held_by: ENG-c4 (its draft is not in force)',
        'tags: output, text',
        'related: ENG-g3',
        'sources: ENG-12, ENG-a1',
        'created_at: 2026-01-01 00:00 UTC',
        'updated_at: 2026-02-01 00:00 UTC',
        'guidance_number: 2',
      ),
    );
  });

  test('not in force says its state and how this reader gets to the text', () => {
    const second = (view: GuidanceRuleView, p: typeof cli) =>
      renderGuidanceRule(view, p).split('\n').slice(0, 2);
    expect(second(proposed, mcp)).toEqual([
      'ENG-g3 · proposed · principle',
      'not in force - read its draft in ENG-c4, or pass draft true',
    ]);
    expect(second(proposed, cli)[1]).toBe(
      "not in force - run 'mimir get ENG-c4' to read its draft",
    );
    const free = { ...proposed, held_by: null };
    expect(second(free, mcp)[1]).toBe(
      'not in force, and no open change drafts it - pass history true to see which changes did',
    );
    expect(second(free, cli)[1]).toBe(
      'not in force, and no open change drafts it - the MCP get tool shows which changes did, with history true',
    );
    expect(renderGuidanceRule({ ...free, history: [row], versions: [] }, mcp)).not.toContain(
      'pass history true',
    );
    expect(second(retired, mcp)).toEqual([
      'ENG-g2 · retired · principle',
      'not in force - pass version 1 to read what it last said',
    ]);
    expect(second(retired, cli)[1]).toBe(
      'not in force - the MCP get tool reads what it last said, with version 1',
    );
  });

  test('labels an earlier version with the one in force, and any version of a retired rule', () => {
    expect(head({ ...rule, current_version: 3, version: v1 })).toBe(
      'ENG-g1 v1 · replaced by v3 · principle',
    );
    expect(head({ ...retired, version: v1 })).toBe('ENG-g2 v1 · retired · principle');
  });

  test('labels the draft it was asked for, and says when there is none', () => {
    expect(renderGuidanceRule({ ...rule, draft: reword }, mcp)).toEndWith(
      lines(
        '',
        '',
        'ENG-g1 · draft · reword of v2 · edit 3',
        'title: Print text as stored',
        'wording: Leave it alone.',
        'applies_to: Every answer',
        'why: Agents send it back',
        'created_at: 2026-02-01 00:00 UTC',
        'updated_at: 2026-02-01 00:00 UTC',
      ),
    );
    const asked = renderGuidanceRule({ ...proposed, draft: { ...reword, action: 'add' } }, mcp);
    expect(asked).not.toContain('pass draft true');
    expect(renderGuidanceRule({ ...retired, draft: null }, mcp)).toEndWith('\n\ndraft: none');
  });

  test('gives its other versions and its history, each version labelled', () => {
    const edited = {
      ...row,
      change_id: null,
      from_value: '{"kind":"product"}',
      kind: 'field' as const,
      session: null,
      to_value: '{"kind":"principle"}',
    };
    const text = renderGuidanceRule(
      {
        ...rule,
        history: [row, edited],
        versions: [
          { ...v2, reason: 'Parsers trimmed' },
          { ...v1, reason: 'Settle it' },
        ],
      },
      mcp,
    );
    expect(text.match(/^ENG-g1 v\d.*$/gm)).toEqual([
      'ENG-g1 v2 · in force · principle',
      'ENG-g1 v1 · replaced by v2',
    ]);
    expect(text).toContain('\nreason: Parsers trimmed\n');
    expect(text).toContain('\nreason: Settle it\n');
    expect(text).toEndWith(
      lines(
        'History',
        '2026-02-01 00:00 UTC member: added in ENG-c4 by grant:builder, session s-1',
        '2026-02-01 00:00 UTC field: {"kind":"product"} -> {"kind":"principle"} by grant:builder',
      ),
    );
  });
});

describe('a change', () => {
  test('that was approved says what each rule became, and calls none of them a draft', () => {
    const text = renderGuidanceChange(
      {
        ...change,
        drafts: [
          { ...reword, state: 'closed' },
          { ...retire, state: 'closed' },
        ],
        guidance_number: 1,
        lifecycle: 'approved',
        state: 'approved',
      },
      mcp,
    );
    expect(text).toContain('\nENG-g1 · settled as v3 · reword of v2 · edit 3\n');
    expect(text).toContain('\nENG-g2 · retired · retire v1 · edit 1\n');
    expect(text).not.toContain('· draft');
  });

  test('gives its revision, and each draft with the edit the next save names', () => {
    expect<string>(renderGuidanceChange(change, mcp)).toBe(
      lines(
        'ENG-c4 · needs a check · revision 5',
        'title: Keep text whole',
        'reason: Two readers trimmed it.',
        'sessions: s-1, s-2',
        'settled_checks: 0',
        'created_at: 2026-01-01 00:00 UTC',
        'updated_at: 2026-02-01 00:00 UTC',
        '',
        'ENG-g1 · draft · reword of v2 · edit 3',
        'title: Print text as stored',
        'wording: Leave it alone.',
        'applies_to: Every answer',
        'why: Agents send it back',
        'created_at: 2026-02-01 00:00 UTC',
        'updated_at: 2026-02-01 00:00 UTC',
        '',
        'ENG-g2 · draft · retire v1 · edit 1',
        'created_at: 2026-02-01 00:00 UTC',
        'updated_at: 2026-02-01 00:00 UTC',
      ),
    );
  });

  test('says who checked which revision, what each tried and found, and what still needs an answer', () => {
    const text = renderGuidanceChange(
      {
        ...change,
        approved_since: [
          { change: 'ENG-c6', guidance_number: 4, rules: ['ENG-g7', 'ENG-g8'] },
          { change: 'ENG-c5', guidance_number: 5, rules: ['ENG-g9'] },
        ],
        checks: [check, crashed],
        sent_back: { at: FIRST, check: 1, reason: 'Say which' },
        settled_checks: 1,
      },
      mcp,
    );
    expect(text).toContain(
      lines(
        '',
        'sent_back: 2026-01-01 00:00 UTC, which ended check 1 and any before it: Say which',
        'approved_since: ENG-c6 (ENG-g7, ENG-g8), ENG-c5 (ENG-g9)',
        'sessions: s-1, s-2',
        'settled_checks: 1',
        '',
      ),
    );
    expect(text).toEndWith(
      lines(
        'check 2 · of revision 5 · finished',
        'started_at: 2026-01-01 00:00 UTC by grant:builder, session s-9',
        'harness: t3',
        'host: env-1',
        'finished_at: 2026-02-01 00:00 UTC',
        'guidance_number: 3',
        'case 1 (read as intended): A tab',
        '  reading: It is kept.',
        'case 2 (not read as intended): A blank cell',
        '  reading: It is dropped,',
        '           or kept.',
        'finding 1 (needs an answer): Blank cells are unclear',
        'finding 2 (left open): It is long',
        '  reason: So be it',
        '  answered_at: 2026-02-01 00:00 UTC by console',
        '',
        'check 1 · of revision 4 · not finished · no longer counts',
        'started_at: 2026-01-01 00:00 UTC by grant:builder, session s-8',
        'guidance_number: 3',
      ),
    );
    const clean = renderGuidanceChange({ ...change, checks: [{ ...check, findings: [] }] }, mcp);
    expect(clean).toEndWith('\nfindings: none');
  });

  test('with its history gives the exact text each check read', () => {
    const { created_at: _c, edit: _e, state: _s, updated_at: _u, ...read } = reword;
    const snapshot = { drafts: [read], reason: 'Two readers', title: 'Keep text' };
    expect(renderGuidanceChange({ ...change, checks: [{ ...crashed, snapshot }] }, mcp)).toEndWith(
      lines(
        'guidance_number: 3',
        'What check 1 read',
        'title: Keep text',
        'reason: Two readers',
        'ENG-g1 · reword of v2',
        '  title: Print text as stored',
        '  wording: Leave it alone.',
        '  applies_to: Every answer',
        '  why: Agents send it back',
      ),
    );
  });

  test('lists the work it calls for under its own fields', () => {
    const follow_ups = [
      { id: 'ENG-12', status: 'ready', title: 'Fix the parser' },
      { id: 'OPS-s1', status: 'new', title: 'Say so\nin the docs' },
    ];
    expect(renderGuidanceChange({ ...change, follow_ups }, mcp)).toContain(
      lines(
        'updated_at: 2026-02-01 00:00 UTC',
        'follow-up: ENG-12 ready Fix the parser',
        'follow-up: OPS-s1 new Say so',
        '           in the docs',
        '',
        'ENG-g1 · draft',
      ),
    );
  });

  test('leads with where it stands', () => {
    const states = ['being_checked', 'changed_since_check', 'awaiting_operator'] as const;
    expect(
      states.map((state) => renderGuidanceChange({ ...change, state }, cli).split('\n')[0]),
    ).toEqual([
      'ENG-c4 · being checked · revision 5',
      'ENG-c4 · changed after its check · revision 5',
      "ENG-c4 · awaits the operator's ruling · revision 5",
    ]);
  });

  test('once closed says how and why, and shows a removed draft apart from the rest', () => {
    const closed = { from_value: 'open', kind: 'lifecycle' as const, to_value: 'withdrawn' };
    const text = renderGuidanceChange(
      {
        ...change,
        drafts: [{ ...reword, action: 'add', base_version: null, replaces: 'ENG-g2' }],
        history: [row, { ...row, ...closed, reason: 'Not\nneeded', rule_id: null, session: null }],
        lifecycle: 'withdrawn',
        outcome_reason: 'Not needed',
        removed_drafts: [{ ...retire, state: 'removed' }],
        state: 'withdrawn',
      },
      mcp,
    );
    expect(text).toStartWith('ENG-c4 · withdrawn · revision 5\n');
    expect(text).toContain('\noutcome_reason: Not needed\n');
    expect(text).toContain('\nreplaces: ENG-g2\n');
    expect(text.match(/^ENG-g.*$/gm)).toEqual([
      'ENG-g1 · draft · add · edit 3',
      'ENG-g2 · removed draft · retire v1 · edit 1',
    ]);
    const closing = '2026-02-01 00:00 UTC lifecycle: open -> withdrawn by grant:builder: ';
    expect(text).toEndWith(
      lines(
        'History',
        '2026-02-01 00:00 UTC member: added ENG-g1 by grant:builder, session s-1',
        `${closing}Not`,
        `${' '.repeat(closing.length)}needed`,
      ),
    );
  });
});

describe('a list', () => {
  const listed: GuidanceRuleRow = {
    applies_to: 'Every answer',
    current_version: 2,
    held_by: 'ENG-c4',
    id: 'ENG-g1',
    kind: 'principle',
    settled_at: SECOND,
    state: 'in_force',
    tags: ['output'],
    title: 'Print stored text exactly',
  };

  test('of rules gives each its state, and marks who holds a draft of it', () => {
    const unsettled = {
      ...listed,
      current_version: null,
      held_by: null,
      id: 'ENG-g3',
      settled_at: null,
      state: 'proposed' as const,
      tags: [],
    };
    expect<string>(
      renderGuidanceRules({ guidance_number: 2, rules: [listed, unsettled] }, mcp),
    ).toBe(
      lines(
        '2 rules · guidance number 2',
        '',
        'ENG-g1 v2 · in force · principle · Print stored text exactly',
        '  applies_to: Every answer',
        '  settled_at: 2026-02-01 00:00 UTC',
        '  held_by: ENG-c4 (its draft is not in force)',
        '  tags: output',
        'ENG-g3 · proposed · principle · Print stored text exactly',
        '  applies_to: Every answer',
      ),
    );
    expect<string>(renderGuidanceRules({ guidance_number: 0, rules: [] }, mcp)).toBe(
      '0 rules · guidance number 0',
    );
  });

  test('of search hits names each version and labels what is not in force', () => {
    const hit = {
      applies_to: 'Every answer',
      change: 'ENG-c2',
      current_version: 2,
      kind: 'principle' as const,
      match: 'title' as const,
      rule: 'ENG-g1',
      status: 'in_force' as const,
      title: 'Print stored text exactly',
      version: 2,
    };
    const hits = [
      hit,
      {
        ...hit,
        match: 'text' as const,
        snippet: 'Trim it.',
        status: 'replaced' as const,
        version: 1,
      },
      { ...hit, rule: 'ENG-g2', status: 'retired' as const, version: 1 },
      { ...hit, status: 'draft' as const, version: null },
    ];
    const text = renderGuidanceSearch({ guidance_number: 3, hits, rules_in_force: 1, total: 4 });
    expect<string>(text).toStartWith('4 hits · guidance number 3\n\n');
    expect(text.match(/^ENG-g.*$/gm)).toEqual([
      'ENG-g1 v2 · in force · principle · Print stored text exactly',
      'ENG-g1 v1 · replaced by v2 · principle · Print stored text exactly',
      'ENG-g2 v1 · retired · principle · Print stored text exactly',
      'ENG-g1 · draft · principle · Print stored text exactly',
    ]);
    expect(text).toContain('\n  change: ENG-c2\n  matched: text\n  snippet: Trim it.\n');
    expect<string>(
      renderGuidanceSearch({ guidance_number: 3, hits: [], rules_in_force: 5, total: 0 }),
    ).toBe(
      lines(
        '0 hits · guidance number 3',
        'nothing matched; 5 rules are in force: list with kind rules names them, and with state all the others too',
      ),
    );
  });

  test('of a history gives each rule it took over from, with why it changed', () => {
    const replaced = {
      id: 'ENG-g2',
      replaced_by: 'ENG-g1',
      retired_by: { change: 'ENG-c2', reason: 'One rule says it better' },
      state: 'retired' as const,
      title: 'Trim nothing',
      versions: [{ ...v1, reason: 'Settle it' }],
    };
    const text = renderGuidanceRule({ ...rule, history: [], lineage: [replaced] }, mcp);
    expect(text).toContain(
      lines(
        'ENG-g2 · retired · replaced by ENG-g1 · Trim nothing',
        'retired_by: ENG-c2: One rule says it better',
        '',
        'ENG-g2 v1 · retired',
      ),
    );
    expect(text).toContain('\nreason: Settle it');
  });

  test('of changes gives each its state, its revision, and its rules', () => {
    const { created_at, id, lifecycle, revision, state, title, updated_at } = change;
    const rules = ['ENG-g1', 'ENG-g2'];
    expect<string>(
      renderGuidanceChanges(
        [{ created_at, id, lifecycle, revision, rules, state, title, updated_at }],
        mcp,
      ),
    ).toBe(
      lines(
        '1 change',
        '',
        'ENG-c4 · needs a check or an answer · revision 5 · Keep text whole',
        '  rules: ENG-g1, ENG-g2',
        '  created_at: 2026-01-01 00:00 UTC',
        '  updated_at: 2026-02-01 00:00 UTC',
      ),
    );
    expect<string>(renderGuidanceChanges([], mcp)).toBe('0 changes');
  });
});
