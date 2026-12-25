import { describe, expect, it } from 'vitest';

import { focusScroll, restingRoom } from '../components/patterns/resting-body';

/** A body 32 at both ends whose fields rest at 100 and 300. */
const end = { endPadding: 32, lastTop: 324, rests: [0, 100, 300], topPadding: 32 };

describe('restingRoom', () => {
  it('adds what takes the natural end to the next rest', () => {
    expect(restingRoom({ ...end, naturalEnd: 180 })).toBe(120);
    expect(restingRoom({ ...end, naturalEnd: 300 })).toBe(0);
  });

  it('adds nothing while the first label still clears the header by the field gap', () => {
    expect(restingRoom({ ...end, naturalEnd: 8 })).toBe(0);
    expect(restingRoom({ ...end, naturalEnd: 9 })).toBe(91);
  });

  it('shortens the end padding to the last rest, then the gap over the last label', () => {
    // The field needs 20 of the 32 under it: the end stops on its own rest.
    expect(restingRoom({ ...end, naturalEnd: 320 })).toBe(-20);
    // It needs all of the padding but the outline's 4, and 18 of the gap.
    expect(restingRoom({ ...end, naturalEnd: 346 })).toBe(-28);
  });

  it('takes from a lone field’s padding only what it needs, down to the outline’s room', () => {
    const lone = { endPadding: 32, lastTop: 24, rests: [0], topPadding: 24 };
    expect(restingRoom({ ...lone, naturalEnd: 10 })).toBe(-10);
    expect(restingRoom({ ...lone, naturalEnd: 40 })).toBe(-28);
  });

  it('leaves a last field taller than the body its padding', () => {
    expect(restingRoom({ ...end, naturalEnd: 357 })).toBe(0);
  });
});

describe('focusScroll', () => {
  it('rests a last field whose padding shortened at the end of the scroll', () => {
    // The end is the field's own rest, 300, with 12 left of the 32 under it.
    expect(
      focusScroll(
        { controlBottom: 688, controlTop: 352, fieldTop: 324, rest: 300 },
        {
          clientHeight: 400,
          endClearance: 32,
          holdClearance: 0,
          maxScroll: 300,
          rests: [0, 100, 300],
          scrollTop: 0,
        },
      ),
    ).toBe(300);
  });
});
