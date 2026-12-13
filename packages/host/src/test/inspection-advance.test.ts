import { describe, expect, it } from 'vitest';

import { nextAfterRemoval } from '../components/patterns/feed/inspection-advance';

describe('nextAfterRemoval (ADR 0050, MMR-976 refinement)', () => {
  it('moves to the row that followed the task when the write was sent', () => {
    expect(nextAfterRemoval(['A', 'B', 'C'], 'B', ['A', 'C'])).toBe('C');
  });

  it('skips followers that left with it, to the first one still listed', () => {
    expect(nextAfterRemoval(['A', 'B', 'C', 'D'], 'B', ['A', 'D'])).toBe('D');
  });

  it('keeps to the order at the send when the list reordered meanwhile', () => {
    // D now follows A, but C followed B when the write was sent.
    expect(nextAfterRemoval(['A', 'B', 'C', 'D'], 'B', ['A', 'D', 'C'])).toBe('C');
  });

  it('falls back to the nearest row above when the task was last', () => {
    expect(nextAfterRemoval(['A', 'B', 'C'], 'C', ['A', 'B'])).toBe('B');
  });

  it('falls back to the nearest row above that is still listed', () => {
    expect(nextAfterRemoval(['A', 'B', 'C'], 'C', ['A'])).toBe('A');
  });

  it('never picks a row that arrived after the send', () => {
    expect(nextAfterRemoval(['A', 'B'], 'B', ['X', 'A'])).toBe('A');
    expect(nextAfterRemoval(['B'], 'B', ['X'])).toBeNull();
  });

  it('is nothing once no row from the send is listed', () => {
    expect(nextAfterRemoval(['A', 'B'], 'A', [])).toBeNull();
  });

  it('is nothing for a task that was not in the order sent', () => {
    expect(nextAfterRemoval(['A', 'B'], 'Z', ['A', 'B'])).toBeNull();
  });
});
