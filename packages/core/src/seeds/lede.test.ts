import { describe, expect, test } from 'bun:test';

import { markdownToPlainText } from './lede';

/**
 * The prose projection behind seed ledes and search text reads GFM, the
 * dialect the console renders and the Markdown budget checks (MMR-1029).
 */
const prose = (markdown: string) => markdownToPlainText(markdown).replace(/\s+/g, ' ').trim();

describe('markdownToPlainText', () => {
  test('reads the dialect the budget checks, so nesting the budget lets through stays shallow here', () => {
    // GFM holds the lists in an HTML block after the table; read as plain
    // CommonMark they nest 6,000 deep and took 13 s to parse (PR #730 review).
    const hidden = `a|b\n-|-\n<span>\n${'- '.repeat(6000)}x`;
    expect(prose(hidden)).toBe('a b');
  });

  test('gives tables, strikethrough, and task items as prose, and drops footnote definitions', () => {
    const markdown = [
      '| a | b |',
      '|---|---|',
      '| c | d |',
      '',
      '- [x] done ~~old~~ item',
      '- [ ] next',
      '',
      'Note[^1] here.',
      '',
      '[^1]: footnote text',
    ].join('\n');
    expect(prose(markdown)).toBe('a b c d done old item next Note here.');
  });
});
