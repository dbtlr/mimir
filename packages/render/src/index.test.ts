import { expect, test } from 'bun:test';

import { renderNotice } from './index';

test('an exported renderer prints a stored control character visibly', () => {
  const presentation = { isTTY: false, plain: true, zone: 'UTC' };

  expect<string>(renderNotice({ line: 'tagged MMR-1: \u001B[2J', presentation })).toBe(
    String.raw`[ok] tagged MMR-1: \x1b[2J`,
  );
});
