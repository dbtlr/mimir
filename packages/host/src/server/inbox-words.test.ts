import { describe, expect, test } from 'bun:test';

import type { InboxPageRow } from '../api/view-queries';
import {
  emptyBadgeSentence,
  emptyInboxSentence,
  inboxCardWords,
  inboxDoorName,
  inboxSentence,
  inboxWords,
} from '../lib/inbox-words';

/*
 * What an inbox entry says, by its kind (DESIGN.md, Inbox): pure words over the
 * read's row, shared by the page's rows and Home's cards.
 */

const row = (overrides: Partial<InboxPageRow>): InboxPageRow => ({
  badge: true,
  clearing: 'read',
  id: 1,
  kind: 'blocked',
  project: 'AUR',
  project_name: 'Aurora Mobile App',
  read_at: null,
  started_at: '2026-12-20T09:00:00.000Z',
  subject: 'AUR-1',
  title: 'Integrate App Store receipts',
  ...overrides,
});

/** The words as one line, as a reader hears them, after the title. */
const said = (overrides: Partial<InboxPageRow>): string => {
  const { lead, detail } = inboxWords(row(overrides));
  const text = detail.map((run) => (typeof run === 'string' ? run : run.id)).join('');
  return text === '' ? lead : `${lead} ${text}`;
};

const ids = (count: number, prefix = 'AUR-') =>
  Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1)}`);

describe('an entry’s words', () => {
  const cases: [string, Partial<InboxPageRow>, string][] = [
    [
      'a blocked task that holds up others',
      { held_up: ids(3), kind: 'blocked_holding', reason: 'Which store?' },
      'Blocked, holding up 3 tasks. Which store?',
    ],
    [
      'one that holds up a single task',
      { held_up: ids(1), kind: 'blocked_holding', reason: 'Which store?' },
      'Blocked, holding up 1 task. Which store?',
    ],
    [
      'one that is heavy with no task waiting on it',
      { held_up: [], kind: 'blocked_holding', reason: 'Which store?' },
      'Blocked, holding up work. Which store?',
    ],
    [
      'a blocked task',
      { kind: 'blocked', reason: 'Which clock wins?' },
      'Blocked. Which clock wins?',
    ],
    ['a blocked task with no reason', { kind: 'blocked', reason: ' ' }, 'Blocked.'],
    [
      'a stopped delivery',
      { kind: 'delivery_stopped', reason: 'CI is down.', subject: 'AUR-d1' },
      'Stopped. CI is down.',
    ],
    ['a stopped delivery with no reason', { kind: 'delivery_stopped', reason: null }, 'Stopped.'],
    [
      'decisions at milestone',
      {
        decisions: ids(3, 'AUR-q'),
        kind: 'decisions_milestone',
        subject: 'AUR-d1',
        tasks: ids(4),
      },
      'Decisions, at milestone. 3 open decisions across 4 tasks.',
    ],
    [
      'one decision on one task',
      { decisions: ids(1, 'AUR-q'), kind: 'decisions', subject: 'AUR-d1', tasks: ids(1) },
      'Decisions. 1 open decision across 1 task.',
    ],
    [
      'a delivery’s decisions with no task',
      { decisions: ids(2, 'AUR-q'), kind: 'decisions', subject: 'AUR-d1', tasks: [] },
      'Decisions. 2 open decisions. No tasks linked.',
    ],
    [
      'a project’s decisions with no delivery',
      { decisions: ids(2, 'AUR-q'), kind: 'decisions', subject: 'AUR', tasks: ids(2) },
      'Decisions. No delivery yet. Across 2 tasks.',
    ],
    [
      'a project’s decisions with no delivery and no task',
      { decisions: ids(2, 'AUR-q'), kind: 'decisions', subject: 'AUR', tasks: [] },
      'Decisions. No delivery yet. No tasks linked.',
    ],
    [
      'a guidance change of one rule',
      { kind: 'guidance_change', rules: ['AUR-g1'], subject: 'AUR-c1' },
      'Guidance change. Your call on 1 rule.',
    ],
    [
      'a guidance change of several rules',
      { kind: 'guidance_change', rules: ['AUR-g1', 'AUR-g2'], subject: 'AUR-c1' },
      'Guidance change. Your call on 2 rules.',
    ],
    ['a question', { kind: 'needs_answers', questions: 2 }, 'Question. 2 to answer.'],
    [
      'a question whose task also waits',
      { awaiting_on: ['BCN-3'], kind: 'needs_answers', questions: 1 },
      'Question. 1 to answer. Still waits on BCN-3.',
    ],
    [
      'a question whose task waits on several',
      { awaiting_on: ['BCN-3', 'BCN-4', 'AUR-9'], kind: 'needs_answers', questions: 1 },
      'Question. 1 to answer. Still waits on BCN-3, BCN-4, and AUR-9.',
    ],
    [
      'a task that needs answers with no note',
      { awaiting_on: ['BCN-3'], kind: 'needs_answers', questions: 0 },
      'Question. Still waits on BCN-3.',
    ],
    ['a brief', { kind: 'brief', pieces: 4, subject: 'AUR-b3' }, 'Brief. 4 pieces.'],
    ['a one-piece brief', { kind: 'brief', pieces: 1, subject: 'AUR-b3' }, 'Brief. 1 piece.'],
  ];
  test.each(cases)('%s', (_, overrides, words) => {
    expect(said(overrides)).toBe(words);
  });

  test('a record ID stands apart from the text, so it can be set in mono', () => {
    const { detail } = inboxWords(
      row({ awaiting_on: ['BCN-3'], kind: 'needs_answers', questions: 1 }),
    );
    expect(detail).toContainEqual({ id: 'BCN-3' });
  });
});

describe('an entry’s title', () => {
  test('is its record’s', () => {
    expect(inboxWords(row({})).title).toBe('Integrate App Store receipts');
  });

  test('counts a project’s decisions with no delivery, whose key already names the project', () => {
    const bundle = { kind: 'decisions', subject: 'AUR', title: 'Aurora Mobile App' } as const;
    expect(inboxWords(row({ ...bundle, decisions: ids(2, 'AUR-q') })).title).toBe(
      '2 open decisions',
    );
    expect(inboxWords(row({ ...bundle, decisions: ids(1, 'AUR-q') })).title).toBe(
      '1 open decision',
    );
  });
});

describe('what a card adds to its needs-you card', () => {
  test('a heavy entry leads with its weight, and a milestone says what it holds', () => {
    expect(inboxCardWords(row({ held_up: ids(3), kind: 'blocked_holding' }))).toEqual({
      lead: ['Holding up 3 tasks.'],
    });
    expect(inboxCardWords(row({ held_up: ids(1), kind: 'blocked_holding' }))).toEqual({
      lead: ['Holding up 1 task.'],
    });
    expect(
      inboxCardWords(
        row({
          decisions: ids(3, 'AUR-q'),
          kind: 'decisions_milestone',
          subject: 'AUR-d1',
          tasks: ids(4),
        }),
      ),
    ).toEqual({ detail: ['3 open decisions across 4 tasks.'], lead: ['At milestone.'] });
  });

  test('a guidance change says what it is, since its status line says Your call', () => {
    expect(inboxCardWords(row({ kind: 'guidance_change', rules: ['AUR-g1'] }))).toEqual({
      detail: ['1 rule.'],
      lead: ['Guidance change.'],
    });
  });

  test('a heavy one with no task to name says it holds up work, and any other adds nothing', () => {
    expect(inboxCardWords(row({ held_up: [], kind: 'blocked_holding' }))).toEqual({
      lead: ['Holding up work.'],
    });
    expect(inboxCardWords(row({ kind: 'blocked' }))).toEqual({});
  });
});

/** What a question's card opens with, its task waiting on `count` others. */
const lead = (count: number) =>
  inboxCardWords(row({ awaiting_on: ids(count, 'BCN-'), kind: 'needs_answers' })).lead;

describe('what a question’s task still waits on after the answer', () => {
  test('leads its card, each ID apart so it can be set in mono', () => {
    expect(lead(1)).toEqual(['Still waits on ', { id: 'BCN-1' }, '.']);
    expect(lead(2)).toEqual(['Still waits on ', { id: 'BCN-1' }, ' and ', { id: 'BCN-2' }, '.']);
  });

  test('names one and counts the rest from three, so the question keeps its room', () => {
    expect(lead(3)).toEqual(['Still waits on ', { id: 'BCN-1' }, ' and 2 more.']);
  });

  test('says nothing when nothing else holds the task', () => {
    expect(lead(0)).toBeUndefined();
  });
});

describe('the badge’s words', () => {
  test('Home’s line with nothing on the badge says how many cards need the operator', () => {
    expect(emptyBadgeSentence(10)).toBe('Nothing on your badge. 10 cards need you.');
    expect(emptyBadgeSentence(1)).toBe('Nothing on your badge. 1 card needs you.');
    expect(emptyBadgeSentence(0)).toBe('Nothing needs you.');
  });

  test('a door to the inbox names its number, and none at zero', () => {
    expect(inboxDoorName(5)).toBe('Inbox, 5 on your badge');
    expect(inboxDoorName(0)).toBe('Inbox');
  });
});

describe('the page’s sentences', () => {
  test('the head counts the entries, and names an order only when there is one', () => {
    expect(inboxSentence(10)).toBe('10 entries, heaviest first.');
    expect(inboxSentence(1)).toBe('1 entry.');
  });

  test('an empty inbox says how many cards still need the operator', () => {
    expect(emptyInboxSentence(10)).toBe('Nothing in your inbox. 10 cards still need you.');
    expect(emptyInboxSentence(1)).toBe('Nothing in your inbox. 1 card still needs you.');
    expect(emptyInboxSentence(0)).toBe('Nothing in your inbox.');
  });
});
