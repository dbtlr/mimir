import { describe, expect, test } from 'bun:test';

import type { NodeView, TaskGuidanceView, TaskStanding, TreeView } from '@mimir/contract';

import {
  renderNodeSetRecords,
  renderNodeSetTable,
  renderTaskGuidance,
  renderTree,
  recordsOf,
  tableOf,
} from './index';

const p = { isTTY: false, plain: true, zone: 'UTC' };

const standing: TaskGuidanceView = {
  changes: [
    {
      before: { applies_to: 'All', title: 'Logs', version: 1, why: 'w', wording: 'Print it.' },
      change: 'reworded',
      fields: ['wording'],
      kind: 'principle',
      now: { applies_to: 'All', title: 'Logs', version: 2, why: 'w', wording: 'Keep it.' },
      relation: 'relies_on',
      replaced_by: null,
      replaces: null,
      rule: 'AUR-g1',
    },
    {
      before: { applies_to: 'All', title: 'Old', version: 1, why: 'w', wording: 'Drop it.' },
      change: 'retired',
      fields: [],
      kind: 'principle',
      now: null,
      relation: null,
      replaced_by: 'AUR-g4',
      replaces: null,
      rule: 'AUR-g3',
    },
  ],
  check: {
    at: '2026-12-01T09:00:00.000Z',
    caller: 'device:laptop',
    description: null,
    guidance_number: 142,
    number: 2,
    outcome: 'fits',
    reason: null,
    rules: [
      { granted_in: null, relation: 'relies_on', rule: 'AUR-g1', version: 1 },
      { granted_in: 1, relation: 'departs_from', rule: 'AUR-g2', version: 3 },
    ],
    session: 's-1',
    title: 'Read a CSV',
  },
  checks: 2,
  description: 'Read each row.\nKeep the order.',
  edited: true,
  exceptions: [
    {
      at: '2026-11-30T09:00:00.000Z',
      caller: 'console',
      check: 1,
      reason: 'Until AUR-40',
      rule: 'AUR-g2',
      version: 3,
    },
  ],
  guidance_number: 149,
  rules_in_force: 6,
  state: 'outdated',
  task: 'AUR-12',
  text: '5f0c2a9be1d47730',
  title: 'Read a CSV file',
};

test('a standing gives the state, the check, the departures, both wordings, and the next check', () => {
  expect<string>(renderTaskGuidance(standing, p)).toBe(
    [
      'AUR-12 · 2 rules changed, edited since its check',
      'rules_in_force: 6',
      'guidance_number: 149',
      'text: 5f0c2a9be1d47730',
      'checks: 2',
      '',
      'check 2 · fits',
      'at: 2026-12-01 09:00 UTC by device:laptop, session s-1',
      'guidance_number: 142',
      'relies_on: AUR-g1 v1',
      'departs_from: AUR-g2 v3 (granted in check 1)',
      'title it read: Read a CSV',
      'description it read: (none)',
      '',
      'AUR-g2 v3 · exception that stands',
      'reason: Until AUR-40',
      'granted: 2026-11-30 09:00 UTC in check 1 by console',
      '',
      'AUR-g1 · reworded · v1 to v2 · principle · the task relied on it',
      'wording (v1): Print it.',
      'wording (v2): Keep it.',
      '',
      'AUR-g3 · retired · v1 · principle',
      'title: Old',
      'wording: Drop it.',
      'applies_to: All',
      'why: w',
      'replaced_by: AUR-g4',
      '',
      'mimir check AUR-12 --guidance 149 --text 5f0c2a9be1d47730',
    ].join('\n'),
  );
});

test.each(['', '  '])('a blank title that a check read, %j, prints as none', (title) => {
  const { check } = standing;
  const read = { ...standing, check: check === null ? null : { ...check, title } };
  for (const reader of [p, { ...p, commands: false }]) {
    expect(renderTaskGuidance(read, reader)).toContain('\ntitle it read: (none)\n');
  }
});

test('a reader without the mimir command gets the two values and no command', () => {
  const text = renderTaskGuidance(standing, { ...p, commands: false });
  expect(text).toEndWith('a check names guidance_number 149, text 5f0c2a9be1d47730');
  expect(text).not.toContain('mimir ');
});

test('the words that text covers print for a reader with no record of the task, and once beside one', () => {
  expect(renderTaskGuidance(standing, p, { words: true })).toStartWith(
    [
      'AUR-12 · 2 rules changed, edited since its check',
      'title: Read a CSV file',
      'description: Read each row.',
      '             Keep the order.',
      'rules_in_force: 6',
    ].join('\n'),
  );
  const blank = { ...standing, description: null, title: ' ' };
  expect(renderTaskGuidance(blank, p, { words: true })).toContain(
    '\ntitle: (none)\ndescription: (none)\n',
  );
  const node = task(
    { edited: true, rules_changed: 2, state: 'outdated' },
    { description: standing.description, title: standing.title },
  );
  const shown = { expand: new Set<never>(), kind: 'node', node, presentation: p } as const;
  const value = { ...shown, standing, tableColumns: [] };
  expect(tableOf(value)).toContain('\ndescription: Read each row.\n');
  expect(recordsOf(value).match(/Read each row\./gu)).toHaveLength(1);
});

test('a task that is current is offered no check, and its two values still show', () => {
  const text = renderTaskGuidance({ ...standing, changes: [], edited: false, state: 'current' }, p);
  expect(text).toStartWith('AUR-12 · current\nrules_in_force: 6\nguidance_number: 149\ntext: 5f0c');
  expect(text).not.toContain('mimir check');
});

test.each([
  ['done', 'replaced_by: AUR-g4'],
  ['abandoned', 'mimir check AUR-12 --guidance 149 --text 5f0c2a9be1d47730'],
] as const)('get ends a task that is %s with %s', (lifecycle, last) => {
  const node = task({ edited: true, rules_changed: 2, state: 'outdated' }, { lifecycle });
  const shown = { expand: new Set<never>(), kind: 'node', node, presentation: p } as const;
  expect(
    recordsOf({ ...shown, standing, tableColumns: [] })
      .split('\n')
      .at(-1),
  ).toBe(last);
});

test('a task never checked is sent to the rules first, and one with no rule to nothing', () => {
  const none = { ...standing, changes: [], check: null, checks: 0, edited: false, exceptions: [] };
  expect(renderTaskGuidance({ ...none, state: 'never_checked' }, p)).toContain(
    "read the rules in force first, each one that applies: the project's Guidance page, or list with kind rules over MCP, names them; mimir get AUR-gN reads one, from g1 up\nmimir check AUR-12",
  );
  expect(
    renderTaskGuidance({ ...none, state: 'never_checked' }, { ...p, commands: false }),
  ).toEndWith(
    'read the rules in force first, each one that applies: list with kind rules names them\na check names guidance_number 149, text 5f0c2a9be1d47730',
  );
  expect<string>(
    renderTaskGuidance({ ...none, rules_in_force: 0, state: 'nothing_to_check' }, p),
  ).toBe(
    'AUR-12 · no rule in force to check it against\nrules_in_force: 0\nguidance_number: 149\ntext: 5f0c2a9be1d47730\nchecks: 0',
  );
});

const task = (guidance: TaskStanding, more: Partial<NodeView> = {}): NodeView => ({
  createdAt: '2026-12-01T09:00:00Z',
  grooming: 'groomed',
  guidance,
  id: 'AUR-12',
  lifecycle: 'todo',
  parent: null,
  status: 'ready',
  title: 'Read a CSV',
  type: 'task',
  updatedAt: '2026-12-01T09:00:00Z',
  ...more,
});

/** What a record's `guidance` line says, or undefined without one. */
const row = (text: string) => /^ {2}guidance +(.*)$/m.exec(text)?.[1];

describe('a task in a list, a tree, and on its own', () => {
  const still = { edited: false, rules_changed: 0 };
  test.each([
    [{ ...still, state: 'never_checked' }, 'not checked', 'not checked'],
    [{ ...still, rules_changed: 1, state: 'outdated' }, '1 rule changed', '1 rule changed'],
    [
      { edited: true, rules_changed: 2, state: 'outdated' },
      '2 rules changed, edited since its check',
      '2 rules changed, edited since its check',
    ],
    [{ ...still, state: 'current' }, undefined, 'current'],
    [{ ...still, state: 'nothing_to_check' }, undefined, undefined],
  ] satisfies [TaskStanding, string | undefined, string | undefined][])(
    '%j',
    (guidance, listed, alone) => {
      const node = task(guidance);
      const set = {
        emptyMessage: '',
        presentation: p,
        result: { items: [node], returned: 1, startsAt: 0, total: 1 },
        unit: 'task',
      };
      const after = listed === undefined ? '' : ` · ${listed}`;
      expect(renderNodeSetTable(set)).toEndWith(`groomed      Read a CSV${after}`);
      const tree: TreeView = { ...node, children: [] };
      expect<string>(renderTree(tree, p)).toBe(`AUR-12 · * ready · Read a CSV${after}`);
      expect(row(renderNodeSetRecords(set))).toBe(listed);
      expect(
        row(
          recordsOf({ expand: new Set(), kind: 'node', node, presentation: p, tableColumns: [] }),
        ),
      ).toBe(alone);
    },
  );

  test('a finished task says nothing', () => {
    const node = task(
      { ...still, state: 'never_checked' },
      { grooming: undefined, lifecycle: 'done', status: 'done' },
    );
    expect<string>(renderTree({ ...node, children: [] }, p)).toBe('AUR-12 · v done · Read a CSV');
  });
});
