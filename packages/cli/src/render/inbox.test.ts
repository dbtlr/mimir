import { expect, test } from 'bun:test';

import type { InboxRow } from '@mimir/contract';

import { markableIdOf, renderInbox, renderMark } from './inbox';

const row = (over: Partial<InboxRow>): InboxRow => ({
  clearing: 'persistent',
  id: 1,
  kind: 'delivery_stopped',
  project: 'MMR',
  read_at: null,
  started_at: '2026-10-01T12:00:00.000Z',
  subject: 'MMR-d1',
  title: 'Run',
  ...over,
});

test('each row leads with the id read and dismiss take, so a stopped delivery and its decisions bundle differ', () => {
  const stopped = row({});
  const bundle = row({
    clearing: 'read',
    decisions: ['MMR-q1', 'MMR-q2'],
    id: 2,
    kind: 'decisions',
  });
  const lines = renderInbox([stopped, bundle], { isTTY: false, plain: true, zone: 'UTC' }).split(
    '\n',
  );

  expect(lines[0]).toStartWith('delivery_stopped  MMR-d1  Run (unread, since ');
  expect(lines[1]).toStartWith('decisions  MMR-q1  Run (unread, since ');
  expect(lines[2]).toBe('  decisions: MMR-q1, MMR-q2');
  expect([stopped, bundle].map((r) => markableIdOf(r))).toEqual(['MMR-d1', 'MMR-q1']);
});

test("a marked bundle prints its decision ids beneath, as the list does, and another entry doesn't", () => {
  const presentation = { isTTY: false, plain: true, zone: 'UTC' };
  const print = (entry: InboxRow) =>
    renderMark({
      entry: { ...entry, dismissed_at: null },
      id: 'MMR-q1',
      presentation,
      verb: 'read',
    });
  const bundle = row({ decisions: ['MMR-q1', 'MMR-q2'], kind: 'decisions' });

  expect(print(bundle)).toBe('Marked read: decisions  MMR-q1  Run\n  decisions: MMR-q1, MMR-q2');
  expect(print(row({}))).toBe('Marked read: delivery_stopped  MMR-d1  Run');
});
