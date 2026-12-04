import { describe, expect, it } from 'vitest';

import { briefDetail, briefSummary } from '../lib/brief-inbox';

/*
 * The inbox's words (ADR 0048; ADR 0013, MMR-869 refinement): each row's
 * detail line and the page head's summary sentence.
 */

const ZONE = 'America/New_York';
/** Friday, 4 December 2026, 09:30 in New York. */
const NOW = Date.parse('2026-12-04T14:30:00.000Z');

describe('a row’s detail line', () => {
  it('counts the pieces and gives the time alone for a brief written today', () => {
    expect(
      briefDetail({ pieces: 4, savedAt: new Date('2026-12-04T12:02:00.000Z') }, ZONE, NOW),
    ).toBe('4 pieces, written 07:02');
  });

  it('reads one piece in the singular', () => {
    expect(
      briefDetail({ pieces: 1, savedAt: new Date('2026-12-04T12:02:00.000Z') }, ZONE, NOW),
    ).toBe('1 piece, written 07:02');
  });

  it('names yesterday, and an older day by its date, before the time', () => {
    expect(
      briefDetail({ pieces: 2, savedAt: new Date('2026-12-03T12:05:00.000Z') }, ZONE, NOW),
    ).toBe('2 pieces, written yesterday, 07:05');
    expect(
      briefDetail({ pieces: 3, savedAt: new Date('2026-11-28T12:03:00.000Z') }, ZONE, NOW),
    ).toBe('3 pieces, written 28 November, 07:03');
  });

  it('places the day in the reader’s zone, not UTC', () => {
    // 01:30 UTC on the 4th is still the 3rd in New York.
    expect(
      briefDetail({ pieces: 2, savedAt: new Date('2026-12-04T01:30:00.000Z') }, ZONE, NOW),
    ).toBe('2 pieces, written yesterday, 20:30');
  });
});

describe('the page head’s summary', () => {
  it('counts the unread briefs, newest first', () => {
    expect(briefSummary(3)).toBe('3 unread briefs, newest first.');
    expect(briefSummary(1)).toBe('1 unread brief.');
  });
});
