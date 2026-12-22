import { expect, test } from 'bun:test';

import { visibleControls } from './controls';

test('Unicode directional controls and line separators use visible hex escapes', () => {
  const marks =
    '\u061C\u200E\u200F\u2028\u2029\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069';
  const escapes = String.raw`\u061c\u200e\u200f\u2028\u2029\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069`;
  expect(visibleControls(marks)).toBe(escapes);
  expect(visibleControls(escapes)).toBe(escapes.replaceAll('\\', String.raw`\\`));
});

test('literal backslash runs distinguish escape spellings from Unicode controls', () => {
  expect(visibleControls(String.raw`\\u202E`)).toBe(String.raw`\\\\u202E`);
  expect(visibleControls('\\\\\u202E')).toBe(String.raw`\\\\\u202e`);
  const ordinary = `שלום\n\tمي\u200Cخوانم ${String.raw`\s+ \u200c C:\Users\xavier`}`;
  expect(visibleControls(ordinary)).toBe(ordinary);
});
