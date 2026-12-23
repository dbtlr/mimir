import { expect, test } from 'bun:test';

import { INBOX_KIND_VALUES, INBOX_KINDS } from '@mimir/contract';

import { inboxKindOf } from './inbox';
import type { InboxFacts } from './inbox';

const blocked = (over: Partial<Extract<InboxFacts, { source: 'blocked' }>> = {}): InboxFacts => ({
  blocking: false,
  inLiveDelivery: false,
  priority: null,
  source: 'blocked',
  ...over,
});

test('the kind table lists each kind once, in its order, with the spec defaults', () => {
  expect(INBOX_KIND_VALUES.map((kind) => INBOX_KINDS[kind].order)).toEqual([
    0, 1, 2, 3, 4, 5, 6, 7,
  ]);
  expect(
    INBOX_KIND_VALUES.map((kind) => {
      const { badge, clearing, push } = INBOX_KINDS[kind];
      return [kind, clearing, badge, push];
    }),
  ).toEqual([
    ['blocked_holding', 'persistent', true, true],
    ['blocked', 'read', true, false],
    ['delivery_stopped', 'persistent', true, true],
    ['decisions_milestone', 'persistent', true, true],
    ['decisions', 'read', true, false],
    ['guidance_change', 'persistent', true, false],
    ['needs_answers', 'read', false, false],
    ['brief', 'read', false, false],
  ]);
});

test('a task blocked on you with nothing waiting on it is blocked', () => {
  expect(inboxKindOf(blocked())).toBe('blocked');
  expect(inboxKindOf(blocked({ priority: 'p2' }))).toBe('blocked');
});

test.each([
  ['a dependent still waits', { blocking: true }],
  ['it is in a live delivery', { inLiveDelivery: true }],
  ['it is p0', { priority: 'p0' as const }],
  ['it is p1', { priority: 'p1' as const }],
])('a task blocked on you is holding up work when %s', (_, over) => {
  expect(inboxKindOf(blocked(over))).toBe('blocked_holding');
});

test('a bundle at milestone is heavier than one before it', () => {
  expect(inboxKindOf({ deliveryLifecycle: 'milestone', source: 'decisions' })).toBe(
    'decisions_milestone',
  );
  expect(inboxKindOf({ deliveryLifecycle: 'running', source: 'decisions' })).toBe('decisions');
  expect(inboxKindOf({ deliveryLifecycle: null, source: 'decisions' })).toBe('decisions');
});

test('a stopped delivery, a task needing answers, and a brief each have their kind', () => {
  expect(inboxKindOf({ source: 'delivery' })).toBe('delivery_stopped');
  expect(inboxKindOf({ source: 'needs_answers' })).toBe('needs_answers');
  expect(inboxKindOf({ source: 'brief' })).toBe('brief');
});
