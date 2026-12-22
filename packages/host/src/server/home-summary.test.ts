import { expect, test } from 'bun:test';

import { homeSummary } from '../lib/home';

/* The sentence under Home's title: the inbox's clause, then the work's. */

const COUNTS = { cards: 10, entries: 5, running: 6, shipped: 4 };

test.each([
  [
    'counts the entries on the badge, then the work',
    {},
    '5 entries in your inbox want attention. 6 tasks are running, and 4 have shipped this week.',
  ],
  [
    'says one entry in the singular',
    { entries: 1, running: 1, shipped: 1 },
    '1 entry in your inbox wants attention. 1 task is running, and 1 has shipped this week.',
  ],
  [
    'opens with the work when nothing is on the badge',
    { entries: 0 },
    '6 tasks are running, and 4 have shipped this week.',
  ],
  [
    'opens with the work until the inbox read lands',
    { cards: 0, entries: undefined, running: 0, shipped: 0 },
    'Nothing is running, and nothing has shipped this week.',
  ],
  [
    'calls no week quiet while cards wait',
    { entries: 0, running: 0, shipped: 0 },
    'Nothing is running, and nothing has shipped this week.',
  ],
  [
    'calls the week quiet with nothing anywhere',
    { cards: 0, entries: 0, running: 0, shipped: 0 },
    'A quiet week: nothing is running, and nothing has shipped this week.',
  ],
] as const)('%s', (_, counts, sentence) => {
  expect(homeSummary({ ...COUNTS, ...counts })).toBe(sentence);
});
