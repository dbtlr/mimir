import { describe, expect, test } from 'bun:test';

import type { EngineChange } from '../api/guidance-queries';
import {
  changeEffects,
  changeMoment,
  effectOnRule,
  guidanceCountLine,
  heldFrom,
  rulesInView,
  settledOn,
} from '../components/guidance-rule-words';
import { change, check, draft, ruleRow } from '../test/guidance-fixtures';

const clock = { now: Date.parse('2026-12-23T18:00:00.000Z'), zone: 'UTC' };
const OLD = new Date('2026-12-18T09:00:00.000Z');

describe('when a change came to stand where it does', () => {
  test.each<[string, Partial<EngineChange>, string]>([
    ['checked today', { checks: [check()], state: 'awaiting_operator' }, 'Checked 14:20'],
    [
      'being checked',
      { checks: [check({ finished_at: null })], state: 'being_checked' },
      'Started 14:05',
    ],
    [
      'edited after its check, some days ago',
      {
        checks: [check({ started_at: new Date('2026-12-18T08:00:00.000Z') })],
        drafts: [draft({ updated_at: OLD })],
        revision: 2,
        state: 'changed_since_check',
      },
      'Edited 18 December',
    ],
    ['never checked', {}, 'Saved 14:05'],
    [
      'sent back',
      {
        checks: [check({ current: false })],
        sent_back: { at: new Date('2026-12-23T16:30:00.000Z'), check: 1, reason: 'More.' },
      },
      'Sent back 16:30',
    ],
  ])('%s', (_name, over, words) => {
    expect(changeMoment(change(over), clock)).toBe(words);
  });
});

test('a version’s days read as a range that ends today, or one day', () => {
  const now = new Date(clock.now);
  expect(settledOn(now, clock)).toBe('Today, 18:00');
  expect(settledOn(OLD, clock)).toBe('18 December');
  expect(heldFrom(OLD, now, clock)).toBe('18 December to today');
  expect(heldFrom(now, now, clock)).toBe('Today');
});

const mixed = change({
  drafts: [
    draft({ action: 'retire', rule: 'MMR-g11', title: null }),
    draft(),
    draft({ action: 'add', rule: 'MMR-g13', title: 'A new rule' }),
  ],
});

test('a change says what it does to each rule by its title in force, or the one it proposes', () => {
  expect(changeEffects(mixed, (rule) => `Title of ${rule}`)).toEqual([
    { rules: [{ id: 'MMR-g7', title: 'Title of MMR-g7' }], verb: 'changes' },
    { rules: [{ id: 'MMR-g13', title: 'A new rule' }], verb: 'adds' },
    { rules: [{ id: 'MMR-g11', title: 'Title of MMR-g11' }], verb: 'retires' },
  ]);
  expect(effectOnRule(change(), 'MMR-g7')).toBe('would change this wording.');
  expect(effectOnRule(mixed, 'MMR-g7')).toBe('would change this wording and two more rules.');
  expect(effectOnRule(mixed, 'MMR-g11')).toBe('would retire this rule, with two more rules.');
});

test('a view keeps the rules in force that its kinds, tag, and search all name', () => {
  const rules = [
    ruleRow({ id: 'MMR-g1', kind: 'principle', tags: ['store'] }),
    ruleRow({ id: 'MMR-g2', tags: ['store'] }),
    ruleRow({ id: 'MMR-g3' }),
    ruleRow({ id: 'MMR-g4', state: 'retired' }),
  ];
  const ids = (
    ...view: Parameters<typeof rulesInView> extends [unknown, ...infer Rest] ? Rest : never
  ) => rulesInView(rules, ...view).map((rule) => rule.id);
  expect(ids({}, undefined)).toEqual(['MMR-g1', 'MMR-g2', 'MMR-g3']);
  expect(ids({ kind: 'architecture', tag: 'store' }, undefined)).toEqual(['MMR-g2']);
  expect(ids({}, new Set(['MMR-g3', 'MMR-g4']))).toEqual(['MMR-g3']);
});

test.each([
  [{ inForce: 12, shown: undefined, waiting: 1 }, '12 rules in force. 1 change waits on you.'],
  [{ inForce: 1, shown: undefined, waiting: 0 }, '1 rule in force.'],
  [{ inForce: 0, shown: undefined, waiting: 2 }, 'No rules in force. 2 changes wait on you.'],
  [{ inForce: 12, shown: 3, waiting: 1 }, '3 of 12 rules in force'],
])('the count line %#', (counts, line) => {
  expect(guidanceCountLine(counts)).toBe(line);
});
