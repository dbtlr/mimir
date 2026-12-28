import { expect, test } from 'bun:test';

import { MimirError } from '../errors';
import { refuseUnstorableText } from './stored-text';

const WHOLE = 'Party 🎉';
/** What a cut in the middle of the emoji leaves on each side. */
const HIGH_HALF = WHOLE.slice(0, 7);
const LOW_HALF = WHOLE.slice(7);

function refusalOf(value: unknown, name?: string): string | undefined {
  try {
    refuseUnstorableText(value, name);
    return undefined;
  } catch (error) {
    if (error instanceof MimirError && error.code === 'validation') {
      return error.message;
    }
    throw error;
  }
}

const HALF = 'contains half a character (an unpaired UTF-16 surrogate)';
const NUL = 'contains a NUL character (U+0000)';

test.each([
  ['the first half of a cut emoji', { title: HIGH_HALF }, `title ${HALF}`],
  ['the second half', { title: LOW_HALF }, `title ${HALF}`],
  [
    'a nested field',
    { options: [{ label: 'A' }, { label: HIGH_HALF }] },
    `options[1].label ${HALF}`,
  ],
  ['an object key', { labels: { [HIGH_HALF]: 'A' } }, `labels.${HIGH_HALF} ${HALF}`],
  ['a NUL', { title: 'a\u0000b' }, `title ${NUL}`],
  ['a NUL beside half a character', { title: `\u0000${HIGH_HALF}` }, `title ${NUL}`],
])('%s is refused by name', (_name, value, message) => {
  expect(refusalOf(value)).toBe(message);
});

test('a bare string is refused under the name its caller gives', () => {
  expect(refusalOf(HIGH_HALF, 'remote')).toBe(`remote ${HALF}`);
});

test('whole characters pass, in text and in a key', () => {
  expect(
    refusalOf({ [WHOLE]: [WHOLE, '👩\u200D💻', 'é', '\uFFFD', '\n\t'], at: new Date(), n: null }),
  ).toBe(undefined);
});
