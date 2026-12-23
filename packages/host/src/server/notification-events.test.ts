import { describe, expect, test } from 'bun:test';

import type { InboxKind, InboxRow } from '@mimir/contract';

import { BODY_LIMIT, buildEvents, TITLE_LIMIT } from './notification-events';
import {
  askingTask,
  blockedTask,
  decision,
  guidanceChange,
  reviewOf,
  stoppedDelivery,
} from './notification-fixtures';

const row = (kind: InboxKind, subject: string, title: string, extra: Partial<InboxRow> = {}) =>
  ({
    clearing: 'persistent',
    id: 1,
    kind,
    project: 'MMR',
    read_at: null,
    started_at: '2026-12-20T09:00:00.000Z',
    subject,
    title,
    ...extra,
  }) satisfies InboxRow;

const review = reviewOf([
  blockedTask('MMR-1', 'Wire it', 'Need\n a key'),
  askingTask('MMR-2', 'Groom it', 'Which API?'),
  stoppedDelivery('MMR-d4', 4, 'Ship it', 'CI is red'),
  // Listed out of id order: a bundle shows the question the review ranks first.
  decision('MMR-q2', 'MMR-d3', 'Which store?'),
  decision('MMR-q10', 'MMR-d3', 'Which cache?'),
  decision('MMR-q3', null, 'Which name?'),
  guidanceChange('MMR-c4', ['MMR-g1', 'MMR-g2']),
]);

const eventFor = (entry: InboxRow) => buildEvents([entry], review, 4)[0]!;

describe('the text of each kind', () => {
  test.each([
    ['blocked', row('blocked', 'MMR-1', 'Wire it'), 'Wire it', 'Need a key', '/p/MMR/1'],
    [
      'blocked_holding from the start',
      row('blocked_holding', 'MMR-1', 'Wire it'),
      'Wire it',
      'Need a key',
      '/p/MMR/1',
    ],
    [
      'blocked_holding after blocked',
      row('blocked_holding', 'MMR-1', 'Wire it', { replaced_kind: 'blocked' }),
      'Now holding up work: Wire it',
      'Need a key',
      '/p/MMR/1',
    ],
    [
      'needs_answers',
      row('needs_answers', 'MMR-2', 'Groom it'),
      'Groom it',
      'Which API?',
      '/p/MMR/2',
    ],
    [
      'delivery_stopped',
      row('delivery_stopped', 'MMR-d4', 'Ship it'),
      'Ship it',
      'CI is red',
      '/p/MMR/d4',
    ],
    [
      'decisions',
      row('decisions', 'MMR-d3', 'Cache rework', { decisions: ['MMR-q10', 'MMR-q2'] }),
      '2 decisions on Cache rework',
      'Which store?',
      '/p/MMR/d3?mode=decisions',
    ],
    [
      'decisions_milestone, one',
      row('decisions_milestone', 'MMR-d3', 'Cache rework', { decisions: ['MMR-q10'] }),
      'Decision on Cache rework at milestone',
      'Which cache?',
      '/p/MMR/d3?mode=decisions',
    ],
    [
      'decisions with no delivery',
      row('decisions', 'MMR', 'Mimir', { decisions: ['MMR-q3'] }),
      'Decision on MMR',
      'Which name?',
      '/p/MMR?mode=decisions',
    ],
    [
      'guidance_change',
      row('guidance_change', 'MMR-c4', 'Keep cells whole'),
      'Keep cells whole',
      'Guidance change. Your call on 2 rules.',
      '/p/MMR/c4',
    ],
  ])('%s', (_name, entry, title, body, target) => {
    expect(eventFor(entry)).toMatchObject({ badge_count: 4, body, target, title });
  });

  test('a record the review read does not hold still makes an event, with its id as the body', () => {
    expect(eventFor(row('blocked', 'MMR-9', 'Gone'))).toMatchObject({
      body: 'MMR-9',
      ids: ['MMR-9'],
      title: 'Gone',
    });
  });

  test('a long milestone title is cut before its ending, and a long body at its limit', () => {
    const [event] = buildEvents(
      [row('decisions_milestone', 'MMR-d3', 'x'.repeat(200), { decisions: ['MMR-q1'] })],
      reviewOf([decision('MMR-q1', 'MMR-d3', 'y'.repeat(400))]),
      0,
    );
    expect(event!.title).toHaveLength(TITLE_LIMIT);
    expect(event!.title.endsWith('x… at milestone')).toBe(true);
    expect(event!.body).toHaveLength(BODY_LIMIT);
  });
});
