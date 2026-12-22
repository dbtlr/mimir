import { expect, test } from 'bun:test';

import { normalizeClientName } from './client-credential';

test('normalizes a client name by trimming it and refuses empty, non-printing, or overlong names', () => {
  expect(normalizeClientName('  Drews-MacBook-Pro.local ')).toBe('Drews-MacBook-Pro.local');
  expect(normalizeClientName('laptop (work)')).toBe('laptop (work)');
  expect(normalizeClientName('Café 笔记本')).toBe('Café 笔记本');
  expect(normalizeClientName('cafe\u0301')).toBe('caf\u00E9');
  expect(normalizeClientName('my\u00A0laptop')).toBe('my laptop');
  expect(normalizeClientName('my  \u3000laptop')).toBe('my laptop');
  expect(normalizeClientName('x'.repeat(128))).toBe('x'.repeat(128));
  for (const input of [
    '',
    '  ',
    'line\nbreak',
    'nul\u0000',
    'del\u007F',
    'zero\u200Bwidth',
    'byte\uFEFForder',
    'pal\u202Epot',
    'isolate\u2066',
    'line\u2028separator',
    'private\uE000',
    'lone\uD800',
    'grapheme\u034Fjoiner',
    'hangul\u3164filler',
    'variation\uFE0Fselector',
    'variation\u{E0100}supplement',
    'braille\u2800blank',
    'x'.repeat(129),
  ]) {
    expect(normalizeClientName(input)).toBeNull();
  }
});
