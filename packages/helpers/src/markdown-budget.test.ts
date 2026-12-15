import { describe, expect, test } from 'bun:test';

import {
  MARKDOWN_DEFINITION_LIMIT,
  MARKDOWN_NESTING_LIMIT,
  describeMarkdownExcess,
  markdownExcess,
} from './markdown-budget';

/**
 * The Markdown budget (MMR-993): the reported shapes that make the GFM parser
 * slow or crash it (MMR-s215) are over it, and an ordinary long description is
 * within it. The fixtures stay small: the scan never parses, so a text just
 * past a limit proves the refusal as well as one many times past it.
 */
/** A list `count` levels deep, each level indented under the one before. */
const levels = (count: number) =>
  Array.from({ length: count }, (_, level) => `${'  '.repeat(level)}- x`).join('\n');

describe('markdownExcess', () => {
  test('a long ordinary description is within the budget', () => {
    const section = [
      '## Acceptance check',
      '',
      'Some **prose** with a [link](https://example.com) and `code`, then a [reference][docs].',
      '',
      '- an item',
      '  - a nested item',
      '    1. a numbered step',
      '',
      '> a quote',
      '> > quoting a quote',
      '',
      'A footnote.[^why]',
      '',
      '[docs]: https://example.com/docs',
      '[^why]: Because it matters.',
      '',
      '```ts',
      'if (list[0]) {',
      '  console.log(list[0]);',
      '}',
      '```',
      '',
    ].join('\n');
    const description = section.repeat(80);
    expect(description.length).toBeGreaterThan(20_000);
    expect(markdownExcess(description)).toBeUndefined();
  });

  test('quotes nested past the limit on one line are over it', () => {
    expect(markdownExcess(`${'>'.repeat(MARKDOWN_NESTING_LIMIT)} x`)).toBeUndefined();
    expect(markdownExcess(`${'>'.repeat(MARKDOWN_NESTING_LIMIT + 1)} x`)).toEqual({
      kind: 'nesting',
      limit: MARKDOWN_NESTING_LIMIT,
      line: 1,
    });
  });

  test('line endings give the same nesting limit and line number', () => {
    for (const separator of ['\n', '\r\n', '\r']) {
      const text = ['Notes', '', `${'>'.repeat(33)}deep`].join(separator);
      expect(markdownExcess(text)).toEqual({ kind: 'nesting', limit: 32, line: 3 });
    }
  });

  test('lists nested past the limit are over it, bullets and numbers alike', () => {
    expect(markdownExcess(`${'- '.repeat(MARKDOWN_NESTING_LIMIT)}x`)).toBeUndefined();
    expect(markdownExcess(`intro\n\n${'- '.repeat(MARKDOWN_NESTING_LIMIT + 1)}x`)).toMatchObject({
      kind: 'nesting',
      line: 3,
    });
    expect(markdownExcess(`${'1. * + '.repeat(11)}x`)).toMatchObject({ kind: 'nesting' });
  });

  test('footnote definitions nested past the limit are over it', () => {
    expect(markdownExcess('[^a]:'.repeat(MARKDOWN_NESTING_LIMIT))).toBeUndefined();
    expect(markdownExcess('[^a]:'.repeat(MARKDOWN_NESTING_LIMIT + 1))).toMatchObject({
      kind: 'nesting',
      line: 1,
    });
  });

  test('footnote separator spaces are consumed before counting nested blocks', () => {
    for (const marker of ['> ', '- ', '[^b]:']) {
      const text = `[^a]:     ${marker.repeat(32)}deep`;
      expect(markdownExcess(text)).toMatchObject({ kind: 'nesting', line: 1 });
    }
  });

  test('nesting built from indentation counts too', () => {
    expect(markdownExcess(levels(MARKDOWN_NESTING_LIMIT))).toBeUndefined();
    expect(markdownExcess(levels(MARKDOWN_NESTING_LIMIT + 1))).toMatchObject({
      kind: 'nesting',
      line: MARKDOWN_NESTING_LIMIT + 1,
    });
  });

  test('tab stops after quote markers distinguish indented code from a fence', () => {
    const text = `>\t  ~~~\n> ${'> '.repeat(32)}deep`;
    expect(markdownExcess(text)).toMatchObject({ kind: 'nesting', line: 2 });
    expect(markdownExcess(`>\t  ${'> '.repeat(33)}code`)).toBeUndefined();
  });

  test('markers that open no block are not nesting', () => {
    const over = MARKDOWN_NESTING_LIMIT + 1;
    for (const text of [
      '-x '.repeat(over),
      '1.x '.repeat(over),
      '[^a] '.repeat(over),
      // A run of spaced dashes or stars is a thematic break, not a list.
      '- '.repeat(over),
      ' * '.repeat(over),
      // Inside a fence, markers are code.
      `\`\`\`\n${'> '.repeat(over)}x\n\`\`\`\n`,
      // Four spaces more than a list's content makes indented code.
      `- a\n\n      ${'- '.repeat(over)}x`,
    ]) {
      expect(markdownExcess(text)).toBeUndefined();
    }
  });

  test('repeated definitions past the limit are over it', () => {
    expect(markdownExcess('[a]: b\n'.repeat(MARKDOWN_DEFINITION_LIMIT))).toBeUndefined();
    expect(markdownExcess('[a]: b\n'.repeat(MARKDOWN_DEFINITION_LIMIT + 1))).toEqual({
      count: MARKDOWN_DEFINITION_LIMIT + 1,
      kind: 'definitions',
      limit: MARKDOWN_DEFINITION_LIMIT,
    });
    // A label may break across lines, and footnote definitions count with links.
    expect(
      markdownExcess('[a\nb]: c\n\n[^n]: note\n\n'.repeat(MARKDOWN_DEFINITION_LIMIT)),
    ).toMatchObject({ count: MARKDOWN_DEFINITION_LIMIT * 2, kind: 'definitions' });
  });
});

describe('describeMarkdownExcess', () => {
  test('names what to change and where', () => {
    expect(describeMarkdownExcess({ kind: 'nesting', limit: 32, line: 3 })).toBe(
      'nests quotes, lists, or footnotes more than 32 levels deep on line 3',
    );
    expect(describeMarkdownExcess({ count: 40_000, kind: 'definitions', limit: 1000 })).toBe(
      'holds 40,000 link and footnote definitions, more than 1,000',
    );
  });
});
