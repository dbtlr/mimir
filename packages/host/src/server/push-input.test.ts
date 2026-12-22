import { expect, test } from 'bun:test';

import { parsePushKindInput, parsePushSubscribeInput } from './push-input';

/*
 * A console tab keeps running an older build until it reloads, so the old field
 * names are still read, in the old vocabulary.
 */

const SUBSCRIPTION = { auth: 'a', endpoint: 'e', label: 'l', p256dh: 'p', serverKey: 'k' };

test("an older tab's subscribe mutes the kinds its old keys stood for", () => {
  expect(
    parsePushSubscribeInput({
      ...SUBSCRIPTION,
      muted: ['briefs', 'retired_kind', 'task_blocked', 'decisions'],
    }),
  ).toEqual({
    ...SUBSCRIPTION,
    mutedKinds: ['blocked_holding', 'blocked', 'decisions_milestone', 'decisions', 'brief'],
  });
});

test("an older tab's set kind changes every kind its old key stood for", () => {
  expect(parsePushKindInput({ endpoint: 'e', kind: 'decisions', muted: true })).toEqual({
    endpoint: 'e',
    kinds: ['decisions_milestone', 'decisions'],
    muted: true,
  });
  expect(() => parsePushKindInput({ endpoint: 'e', kind: 'blocked', muted: true })).toThrow();
});

test('the new field names carry the new vocabulary', () => {
  expect(parsePushKindInput({ endpoint: 'e', inboxKind: 'decisions', muted: false })).toEqual({
    endpoint: 'e',
    kinds: ['decisions'],
    muted: false,
  });
  expect(parsePushSubscribeInput({ ...SUBSCRIPTION, mutedKinds: ['decisions'] })).toEqual({
    ...SUBSCRIPTION,
    mutedKinds: ['decisions'],
  });
});
