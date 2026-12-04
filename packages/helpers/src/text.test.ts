import { describe, expect, test } from 'bun:test';

import { codePointLength, isBlankText } from './text';

describe('isBlankText', () => {
  test('text a reader can see is not blank', () => {
    expect(isBlankText(' Fix it. ')).toBe(false);
  });

  test('whitespace, zero-width characters, and control characters are blank', () => {
    expect(isBlankText('')).toBe(true);
    expect(isBlankText(' \n\t ')).toBe(true);
    expect(isBlankText('\u200B\u200C\u200D\u2060\uFEFF\u0007')).toBe(true);
  });
});

describe('codePointLength', () => {
  test('counts a surrogate pair once', () => {
    expect(codePointLength('😀a')).toBe(2);
  });
});
