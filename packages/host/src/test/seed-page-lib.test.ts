import { describe, expect, it } from 'vitest';

import { becameSummary, seedLaneWord, seedOutcome, seedTimeline } from '../lib/seed-page';
import { seedIn } from './browse-fixtures';

const FILED = new Date('2026-11-20T10:00:00.000Z');
const LATER = new Date('2026-11-24T09:30:00.000Z');
const LATEST = new Date('2026-11-26T16:05:00.000Z');

describe('seedLaneWord', () => {
  it.each([
    ['untriaged', 'new', 'Untriaged'],
    ['ready', 'promoted', 'Ready to resolve'],
    ['promoted', 'promoted', 'Promoted'],
    ['parked', 'parked', 'Parked'],
    ['settled', 'rejected', 'Rejected'],
    ['settled', 'resolved', 'Resolved'],
  ] as const)('names a %s seed (%s) %j', (lane, lifecycle, word) => {
    expect(seedLaneWord(seedIn(lane, { lifecycle }))).toBe(word);
  });
});

describe('seedOutcome', () => {
  it('reads the reason and date of the last move into a settled seed’s state', () => {
    const seed = seedIn('settled', {
      history: [
        { at: LATER, from: 'new', reason: 'promoted — spawned MMR-675', to: 'promoted' },
        { at: LATEST, from: 'promoted', reason: 'The first build shipped.', to: 'resolved' },
      ],
      lifecycle: 'resolved',
    });
    expect(seedOutcome(seed)).toStrictEqual({
      at: LATEST,
      lane: 'settled',
      reason: 'The first build shipped.',
      word: 'Resolved',
    });
  });

  it('reads the latest park when a seed was parked twice', () => {
    const seed = seedIn('parked', {
      history: [
        { at: LATER, from: 'new', reason: 'after v1', to: 'parked' },
        { at: LATER, from: 'parked', reason: null, to: 'new' },
        { at: LATEST, from: 'new', reason: 'after v2', to: 'parked' },
      ],
    });
    expect(seedOutcome(seed)).toMatchObject({ at: LATEST, reason: 'after v2', word: 'Parked' });
  });

  it('gives a park with no reason no outcome', () => {
    const seed = seedIn('parked', {
      history: [{ at: LATER, from: 'new', reason: null, to: 'parked' }],
    });
    expect(seedOutcome(seed)).toBeUndefined();
  });

  it('still settles a seed whose history lacks the move, dated by its last update', () => {
    const seed = seedIn('settled', { history: [], lifecycle: 'rejected', updatedAt: LATEST });
    expect(seedOutcome(seed)).toStrictEqual({
      at: LATEST,
      lane: 'settled',
      reason: null,
      word: 'Rejected',
    });
  });

  it.each(['untriaged', 'ready', 'promoted'] as const)('gives a %s seed no outcome', (lane) => {
    expect(seedOutcome(seedIn(lane))).toBeUndefined();
  });
});

describe('seedTimeline', () => {
  it('starts with the filing, then each lane change with its reason, oldest first', () => {
    const seed = seedIn('settled', {
      createdAt: FILED,
      history: [
        { at: LATER, from: 'new', reason: 'after v1', to: 'parked' },
        { at: LATER, from: 'parked', reason: null, to: 'new' },
        { at: LATER, from: 'new', reason: 'promoted — spawned MMR-675', to: 'promoted' },
        { at: LATEST, from: 'promoted', reason: 'Shipped.', to: 'resolved' },
      ],
      lifecycle: 'resolved',
    });
    expect(
      seedTimeline(seed).map(({ label, reason, became }) => ({ became, label, reason })),
    ).toStrictEqual([
      { became: undefined, label: 'Filed', reason: undefined },
      { became: undefined, label: 'Parked', reason: 'after v1' },
      { became: undefined, label: 'Unparked', reason: undefined },
      { became: 'MMR-675', label: 'Promoted', reason: undefined },
      { became: undefined, label: 'Resolved', reason: 'Shipped.' },
    ]);
  });

  it('keeps a promotion’s reason when it names no task', () => {
    const seed = seedIn('promoted', {
      history: [{ at: LATER, from: 'new', reason: 'imported', to: 'promoted' }],
    });
    expect(seedTimeline(seed).at(-1)).toMatchObject({
      became: undefined,
      label: 'Promoted',
      reason: 'imported',
    });
  });

  it('gives every row a key of its own', () => {
    const seed = seedIn('untriaged', {
      history: [
        { at: LATER, from: 'new', reason: null, to: 'parked' },
        { at: LATER, from: 'parked', reason: null, to: 'new' },
        { at: LATER, from: 'new', reason: null, to: 'parked' },
        { at: LATER, from: 'parked', reason: null, to: 'new' },
      ],
    });
    const keys = seedTimeline(seed).map((row) => row.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('becameSummary', () => {
  it('counts the tasks and says when every one is done', () => {
    expect(becameSummary(['done', 'done', 'done'])).toBe('3 tasks, all done');
  });

  it('names a lone task’s state', () => {
    expect(becameSummary(['abandoned'])).toBe('1 task, abandoned');
  });

  it('counts the done ones of a mix', () => {
    expect(becameSummary(['done', 'in_progress', 'abandoned'])).toBe('3 tasks, 1 done');
  });

  it('counts alone while a task has not loaded', () => {
    expect(becameSummary(['done', undefined])).toBe('2 tasks');
  });
});
