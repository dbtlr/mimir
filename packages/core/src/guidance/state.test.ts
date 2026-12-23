import { describe, expect, test } from 'bun:test';

import type { GuidanceChangeState } from '@mimir/contract';

import { awaitingSince, isCurrent, stateOfChange } from './state';
import type { CheckFacts } from './state';

/** The state table of docs/schema/guidance.md, over the facts it is derived from. */

const at = (minute: number): string => `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`;

/** A finished check of `revision`, whose findings were answered at these minutes, or not at all. */
const finished = (
  number: number,
  revision: number,
  minute = number,
  answers: (number | null)[] = [],
): CheckFacts => ({
  findings: answers.map((answered) => ({ answered_at: answered === null ? null : at(answered) })),
  finished_at: at(minute),
  number,
  revision,
});
const started = (number: number, revision: number): CheckFacts => ({
  findings: [],
  finished_at: null,
  number,
  revision,
});

describe('the state of an open change at revision 3', () => {
  const cases: [string, GuidanceChangeState, CheckFacts[], number?][] = [
    ['with no check', 'needs_check', []],
    ['with a check running', 'being_checked', [started(1, 3)]],
    ['with a clean check', 'awaiting_operator', [finished(1, 3)]],
    ['with a finding answered', 'awaiting_operator', [finished(1, 3, 1, [4])]],
    ['with a finding not answered', 'needs_check', [finished(1, 3, 1, [4, null])]],
    [
      'with a clean check after one whose finding has no answer',
      'needs_check',
      [finished(1, 2, 1, [null]), finished(2, 3)],
    ],
    [
      'with an unanswered finding and a new check',
      'being_checked',
      [finished(1, 3, 1, [null]), started(2, 3)],
    ],
    [
      'with a clean check and another running',
      'awaiting_operator',
      [finished(1, 3), started(2, 3)],
    ],
    [
      'with a crashed check before a clean one',
      'awaiting_operator',
      [started(1, 3), finished(2, 3)],
    ],
    ['edited after its check', 'changed_since_check', [finished(1, 2)]],
    ['edited while its only check ran', 'needs_check', [started(1, 2)]],
    ['edited, and being checked again', 'being_checked', [finished(1, 2), started(2, 3)]],
    ['sent back after its check', 'needs_check', [finished(1, 3)], 1],
    ['sent back while another check ran', 'needs_check', [finished(1, 3), started(2, 3)], 2],
    ['sent back, then edited', 'needs_check', [finished(1, 2)], 1],
    ['sent back, then checked again', 'awaiting_operator', [finished(1, 3), finished(2, 3)], 1],
    [
      'sent back, checked again, then edited',
      'changed_since_check',
      [finished(1, 1), finished(2, 2)],
      1,
    ],
  ];
  test.each(cases)('%s is %s', (_name, state, checks, sentBack = 0) => {
    expect(stateOfChange({ checks, lifecycle: 'open', revision: 3, sentBack })).toBe(state);
  });
});

test('the state of a closed change is its lifecycle, whatever its checks say', () => {
  for (const lifecycle of ['approved', 'declined', 'withdrawn'] as const) {
    const closed = { checks: [finished(1, 3)], lifecycle, revision: 3, sentBack: 0 };
    expect(stateOfChange(closed)).toBe(lifecycle);
  }
});

test('a check is current for one revision, until the change is sent back', () => {
  const standing = { checks: [], lifecycle: 'open', revision: 3, sentBack: 2 } as const;
  expect(
    [started(3, 3), finished(2, 3), finished(3, 2)].map((c) => isCurrent(standing, c)),
  ).toEqual([true, false, false]);
});

const since = (checks: CheckFacts[], sentBack = 0) =>
  awaitingSince({ checks, lifecycle: 'open', revision: 3, sentBack });

test('a change awaits the operator from its first clean check or its last answer', () => {
  expect(since([finished(1, 3, 5)])).toBe(at(5));
  // Another clean check does not move it, and it need not finish in order.
  expect(since([finished(1, 3, 7), finished(2, 3, 5), started(3, 3)])).toBe(at(5));
  expect(since([finished(1, 3, 5, [6, 9]), finished(2, 3, 7)])).toBe(at(9));
  // An answer to an earlier revision's finding counts; that check's finish does not.
  expect(since([finished(1, 2, 1, [8]), finished(2, 3, 5)])).toBe(at(8));
  expect(since([finished(1, 3, 1), finished(2, 3, 5)], 1)).toBe(at(5));
  expect(since([finished(1, 2, 1)])).toBeNull();
});
