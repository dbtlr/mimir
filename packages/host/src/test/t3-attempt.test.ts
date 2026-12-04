import { describe, expect, it } from 'vitest';

import { attemptFor, newAttempt } from '../lib/t3-attempt';
import { T3_ATTEMPT_PATTERN } from '../server/t3-states';

describe('newAttempt', () => {
  it('makes a distinct id the host accepts', () => {
    const ids = new Set(Array.from({ length: 50 }, newAttempt));
    expect(ids.size).toBe(50);
    for (const id of ids) {
      expect(id).toMatch(T3_ATTEMPT_PATTERN);
      expect(id).toHaveLength(22);
    }
  });
});

describe('attemptFor', () => {
  it('keeps the held attempt for a retry that sends the same thing', () => {
    const held = attemptFor(null, 'choice and text');

    expect(attemptFor(held, 'choice and text')).toBe(held);
  });

  it('makes a new attempt when nothing is held or what is sent changed', () => {
    const held = attemptFor(null, 'choice and text');
    const edited = attemptFor(held, 'choice and edited text');

    expect(held.attempt).toMatch(T3_ATTEMPT_PATTERN);
    expect(edited.attempt).not.toBe(held.attempt);
    expect(edited.sent).toBe('choice and edited text');
  });
});
