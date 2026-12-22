import { expect, test } from 'bun:test';

import type { InboxKind } from '@mimir/contract';

import { eventPayload } from './push-payload';

const tagFor = (kind: InboxKind, subject: string) =>
  eventPayload(
    {
      badge_count: 1,
      body: 'b',
      ids: [subject],
      kind,
      project: 'MMR',
      subject,
      target: '/p/MMR',
      title: 't',
    },
    'https://mimir.example',
  ).notification.tag;

test("a notification's tag names its record, so any later entry for it replaces it", () => {
  expect(tagFor('blocked_holding', 'MMR-1')).toBe(tagFor('blocked', 'MMR-1'));
  expect(tagFor('decisions_milestone', 'MMR-d3')).toBe(tagFor('decisions', 'MMR-d3'));
  // A stopped delivery and its bundle of decisions are two records under one subject.
  expect(tagFor('decisions', 'MMR-d3')).not.toBe(tagFor('delivery_stopped', 'MMR-d3'));
});
