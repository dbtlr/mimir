import { describe, expect, test } from 'bun:test';

import { guidanceHold, replacedBy, rulesChangedSince, standingOf } from './task-standing';
import type { SettledRule } from './task-standing';

/*
 * How a task stands, by docs/schema/task-checks.md: the table of states, the net
 * effect on each rule since a guidance number, and the verbs a standing holds.
 * What the store reads these from is proved in task-checks.conformance.test.ts.
 */

/** A rule settled at the given guidance numbers; `text` names each version's words, the last being current. */
function rule(
  seq: number,
  settled: readonly (readonly [settled_in: number, text: string, replaces?: string])[],
  retired: SettledRule['retired'] = null,
): SettledRule {
  const current = settled.at(-1)?.[1];
  return {
    id: `AUR-g${String(seq)}`,
    kind: 'principle',
    retired,
    versions: settled.map(([settled_in, text, replaces = null], index) => ({
      reads_as_current: text === current,
      replaces,
      settled_in,
      version: index + 1,
    })),
  };
}

const NONE: ReadonlySet<string> = new Set();
const since = (rules: SettledRule[], guidance_number: number, named: ReadonlySet<string> = NONE) =>
  rulesChangedSince(rules, { guidance_number, named }).map(
    ({ before, change, now, rule: { id } }) => [id, change, before, now],
  );

describe('the net effect since a guidance number', () => {
  test('is one row for each rule that differs, and none for one that does not', () => {
    const rules = [
      rule(1, [[1, 'a']]),
      rule(2, [
        [1, 'a'],
        [5, 'b'],
        [6, 'c'],
      ]),
      rule(3, [[5, 'a']]),
      rule(4, [[1, 'a']], { in: 6 }),
    ];
    expect(since(rules, 4)).toEqual([
      ['AUR-g2', 'reworded', 1, 3],
      ['AUR-g3', 'new', null, 1],
      ['AUR-g4', 'retired', 1, null],
    ]);
    // A change counts from the number after the one that made it.
    expect(since(rules, 5)).toEqual([
      ['AUR-g2', 'reworded', 2, 3],
      ['AUR-g4', 'retired', 1, null],
    ]);
    expect(since(rules, 6)).toEqual([]);
  });

  test('leaves out a rule settled and retired since, and one whose text is back', () => {
    expect(since([rule(1, [[5, 'a']], { in: 6 })], 4)).toEqual([]);
    const back = rule(2, [
      [1, 'a'],
      [5, 'b'],
      [6, 'a'],
    ]);
    expect(since([back], 4)).toEqual([]);
    expect(since([back], 5)).toEqual([['AUR-g2', 'reworded', 2, 3]]);
  });

  test('lists the rules the check named first, each part in the order of the rules', () => {
    const rules = [1, 2, 3, 4].map((seq) =>
      rule(seq, [
        [1, 'a'],
        [2, 'b'],
      ]),
    );
    expect(since(rules, 1, new Set(['AUR-g4', 'AUR-g2'])).map(([id]) => id)).toEqual([
      'AUR-g2',
      'AUR-g4',
      'AUR-g1',
      'AUR-g3',
    ]);
  });

  test('counts a retirement with no number only for a check that named the rule', () => {
    const retired = [rule(1, [[1, 'a']], { in: null })];
    expect(since(retired, 1)).toEqual([]);
    expect(since(retired, 1, new Set(['AUR-g1']))).toEqual([['AUR-g1', 'retired', 1, null]]);
  });
});

test('a retired rule names the rule in force that took over, through one that did not last', () => {
  const rules = [
    rule(1, [[1, 'a']], { in: 2 }),
    rule(2, [[2, 'a', 'AUR-g1']], { in: 3 }),
    rule(3, [
      [1, 'a'],
      [3, 'b', 'AUR-g2'],
    ]),
    rule(4, [[1, 'a']], { in: 3 }),
  ];
  expect(['AUR-g1', 'AUR-g2', 'AUR-g4'].map((id) => replacedBy(rules, id))).toEqual([
    'AUR-g3',
    'AUR-g3',
    null,
  ]);
  // Each taker counts by the link of its last version: a reword can clear it or name another.
  const cleared = [
    rule(1, [[1, 'a']], { in: 2 }),
    rule(3, [
      [2, 'a', 'AUR-g1'],
      [3, 'b'],
    ]),
    rule(
      4,
      [
        [2, 'a', 'AUR-g1'],
        [3, 'b', 'AUR-g2'],
      ],
      { in: 4 },
    ),
    rule(5, [[4, 'a', 'AUR-g4']]),
  ];
  expect(replacedBy(cleared, 'AUR-g1')).toBeNull();
  expect(replacedBy(cleared, 'AUR-g2')).toBe('AUR-g5');
  expect(replacedBy([...cleared, rule(6, [[3, 'a', 'AUR-g1']])], 'AUR-g1')).toBe('AUR-g6');
  // Damaged links that close a loop still end.
  const loop = [rule(1, [[1, 'a', 'AUR-g2']], { in: 2 }), rule(2, [[1, 'a', 'AUR-g1']], { in: 2 })];
  expect(replacedBy(loop, 'AUR-g1')).toBeNull();
});

describe('a standing', () => {
  const inForce = rule(1, [[1, 'a']]);
  const later = rule(2, [[2, 'a']]);
  const gone = rule(1, [[1, 'a']], { in: 2 });
  const check = { edited: false, guidance_number: 1, named: NONE };

  test.each([
    ['no rule', [], undefined, 'nothing_to_check'],
    ['the last rule retired after a check', [gone], check, 'nothing_to_check'],
    ['no check', [inForce], undefined, 'never_checked'],
    ['nothing since the check', [inForce], check, 'current'],
    ['a rule changed', [inForce, later], check, 'outdated'],
    ['the text edited', [inForce], { ...check, edited: true }, 'outdated'],
  ])('with %s', (_name, rules, latest, state) => {
    expect(standingOf(rules, latest).state).toBe(state as never);
  });

  test('reports an edit and changes only while it is outdated', () => {
    expect(standingOf([gone], { ...check, edited: true })).toEqual({
      changes: [],
      edited: false,
      state: 'nothing_to_check',
    });
    const both = standingOf([inForce, later], { ...check, edited: true });
    expect([both.edited, both.changes.length]).toEqual([true, 1]);
  });

  test('holds the verbs that need a check, and says why', () => {
    const never = standingOf([inForce], undefined);
    const edited = standingOf([inForce], { ...check, edited: true });
    const changed = standingOf([inForce, later], check);
    const both = standingOf([inForce, later], { ...check, edited: true });
    const free = [standingOf([], undefined), standingOf([inForce], check)];
    for (const verb of ['start', 'reopen'] as const) {
      expect(guidanceHold(verb, never)).toEqual({ why: 'never_checked' });
      expect(guidanceHold(verb, edited)).toEqual({ changes: [], edited: true, why: 'outdated' });
      expect(guidanceHold(verb, both)).toMatchObject({ edited: true, why: 'outdated' });
      expect(free.map((standing) => guidanceHold(verb, standing))).toEqual([null, null]);
    }
    for (const verb of ['stage', 'done'] as const) {
      expect(guidanceHold(verb, never)).toEqual({ why: 'never_checked' });
      // Text edited after the start holds up neither.
      expect(guidanceHold(verb, edited)).toBeNull();
      expect(guidanceHold(verb, both)).toEqual({
        changes: changed.changes,
        edited: false,
        why: 'outdated',
      });
      expect(free.map((standing) => guidanceHold(verb, standing))).toEqual([null, null]);
    }
  });
});
