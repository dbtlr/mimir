import { describe, expect, it } from 'vitest';

import { dateBoundChips } from '../lib/date-bound-chips';

/*
 * A list's carried date bounds as chips (ADR 0013, MMR-725 refinement): a
 * bare date named as written, a zoned instant by its calendar day in the
 * browser's zone, and a date outside this year with its year.
 */

const NOW = Date.parse('2026-12-04T14:00:00.000Z');

describe('date bound chips', () => {
  it('names a zoned instant by its day in the zone, and a bare date as written', () => {
    expect(
      dateBoundChips(
        { atOrAfter: '2026-11-19T23:30:00.000Z', atOrBefore: '2026-11-24' },
        { now: NOW, zone: 'Europe/Berlin' },
      ),
    ).toEqual([
      { key: 'atOrAfter', lead: 'Since', value: '20 November' },
      { key: 'atOrBefore', lead: 'Until', value: '24 November' },
    ]);
  });

  it('names an early-year instant and date with their year, and never throws', () => {
    expect(
      dateBoundChips(
        { atOrAfter: '0100-03-04T10:00:00.000Z', atOrBefore: '0100-03-05' },
        { now: NOW, zone: 'Europe/Berlin' },
      ),
    ).toEqual([
      { key: 'atOrAfter', lead: 'Since', value: '4 March 100' },
      { key: 'atOrBefore', lead: 'Until', value: '5 March 100' },
    ]);
  });
});
