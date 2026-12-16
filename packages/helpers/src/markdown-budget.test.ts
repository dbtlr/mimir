import { describe, expect, test } from 'bun:test';

import type { MarkdownExcess } from './markdown-budget';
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

const deep = `${'> '.repeat(MARKDOWN_NESTING_LIMIT + 1)}deep`;
const deepItem = `2. ${'> '.repeat(MARKDOWN_NESTING_LIMIT)}deep`;
const nestingOn = (line: number): MarkdownExcess => ({
  kind: 'nesting',
  limit: MARKDOWN_NESTING_LIMIT,
  line,
});

/**
 * The leaf block a line leaves open decides how the next line reads
 * (MMR-1029, MMR-1034). Each case reads a line the parser nests too deep
 * after lines that a reader without that state takes for an open fence.
 */
describe('markdownExcess after paragraphs, tables, and HTML blocks', () => {
  test('a later-numbered or empty item cannot interrupt a paragraph, so its fence is text', () => {
    expect(markdownExcess(`Intro paragraph.\n2. \`\`\`\n   ${deep}`)).toEqual(nestingOn(3));
    expect(markdownExcess(`Intro paragraph.\n-\n  ${deep}`)).toEqual(nestingOn(3));
  });

  test('a line after a link definition continues its paragraph', () => {
    expect(markdownExcess(`[a]: https://example.com\n2. \`\`\`\n   ${deep}`)).toEqual(nestingOn(3));
  });

  test('indented code keeps a later-numbered item from starting, even past a blank line', () => {
    expect(markdownExcess(`    code\n\n2. \`\`\`\n   ${deep}`)).toEqual(nestingOn(4));
  });

  test('a lazy continuation line keeps the containers it did not mark', () => {
    const inner = `  ${'> '.repeat(MARKDOWN_NESTING_LIMIT)}deep`;
    expect(markdownExcess(`- para\nlazy\n${inner}`)).toEqual(nestingOn(3));
  });

  test('a table lets a later-numbered item start after it', () => {
    expect(markdownExcess(`a | b\n--|:-\n${deepItem}`)).toEqual(nestingOn(3));
    expect(markdownExcess(`para\na|b\n-|-\nrow\n${deepItem}`)).toEqual(nestingOn(5));
  });

  test('a fence marker inside an HTML block is not a fence', () => {
    expect(markdownExcess(`<!--\n\`\`\`\n-->\n${deep}`)).toEqual(nestingOn(4));
    expect(markdownExcess(`<!-- \`\`\` -->\n${deep}`)).toEqual(nestingOn(2));
    expect(markdownExcess(`<div>\n\`\`\`\n\n${deep}`)).toEqual(nestingOn(4));
    // The block ends with the quote that holds it.
    expect(markdownExcess(`> <pre>\n> \`\`\`\n\n${deep}`)).toEqual(nestingOn(4));
  });

  test('markers inside an HTML block, or a fence a numbered item opens, are not nesting', () => {
    expect(markdownExcess(`<div>\n${deep}\n</div>`)).toBeUndefined();
    expect(markdownExcess(`<a href="x">\n${deep}`)).toBeUndefined();
    // A container the line did not continue lets the item open, and its fence holds the rest.
    expect(markdownExcess(`> para\n2. \`\`\`\n   ${deep}`)).toBeUndefined();
  });

  test('a lone tag cannot interrupt a paragraph, so a fence after it still opens', () => {
    expect(markdownExcess(`para\n<span>\n\`\`\`\n${deep}`)).toBeUndefined();
    expect(markdownExcess(`para\n<span>\n${deep}`)).toEqual(nestingOn(3));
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
