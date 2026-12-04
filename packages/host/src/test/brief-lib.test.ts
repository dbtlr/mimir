import { describe, expect, it } from 'vitest';

import { briefMorning, briefName, stripCount, stripLead } from '../lib/brief';

/*
 * How a project page names a daily brief (ADR 0019, MMR-868 refinement): by
 * its weekday within the week, by its date past it.
 */

const ZONE = 'America/New_York';
// Friday 4 December 2026, 09:00 in New York.
const NOW = Date.parse('2026-12-04T14:00:00.000Z');

describe('naming a brief (MMR-868)', () => {
  it.each([
    ['today', '2026-12-04T12:02:00.000Z', "Friday's brief"],
    ['yesterday', '2026-12-03T12:02:00.000Z', "Thursday's brief"],
    ['six days back', '2026-11-28T12:02:00.000Z', "Saturday's brief"],
    ['a week back', '2026-11-27T12:02:00.000Z', 'The brief of 27 November'],
    ['last year', '2025-11-27T12:02:00.000Z', 'The brief of 27 November 2025'],
  ])('names a brief saved %s', (_when, at, name) => {
    expect(briefName(new Date(at), ZONE, NOW)).toBe(name);
  });

  it('names the previous brief in the strip’s lead the same way', () => {
    expect(stripLead(new Date('2026-12-03T11:58:00.000Z'), ZONE, NOW)).toBe(
      "Since Thursday's brief",
    );
    expect(stripLead(new Date('2026-11-20T11:58:00.000Z'), ZONE, NOW)).toBe(
      'Since the brief of 20 November',
    );
  });

  it.each([
    ['today', '2026-12-04T12:02:00.000Z', 'this morning'],
    ['yesterday', '2026-12-03T12:02:00.000Z', 'on Thursday'],
    ['a week back', '2026-11-27T12:02:00.000Z', 'on 27 November'],
  ])('says when a brief saved %s found nothing: %s', (_when, at, words) => {
    expect(briefMorning(new Date(at), ZONE, NOW)).toBe(words);
  });

  it.each([
    ['tasks', 1, '1 task finished'],
    ['tasks', 7, '7 tasks finished'],
    ['sessions', 1, '1 session'],
    ['seeds', 0, '0 new seeds'],
  ] as const)('counts %s: %i reads "%s"', (kind, count, words) => {
    expect(stripCount(kind, count)).toBe(words);
  });
});
