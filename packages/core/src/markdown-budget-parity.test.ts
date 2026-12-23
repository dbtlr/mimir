import { describe, expect, test } from 'bun:test';

import { MARKDOWN_NESTING_LIMIT, markdownExcess } from '@mimir/helpers';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/*
 * The Markdown budget's scanner against the parser it guards (MMR-993,
 * MMR-1029, MMR-1034). The scanner reads block structure line by line without
 * parsing; it may count a container the parser would not open, but must not
 * miss one. Each pair from one fixed list of lines that change how later
 * lines read (paragraphs, tables, fences, HTML blocks, definitions, lazy
 * continuation), each triple from a shorter list, and each HTML kind's edges
 * are followed by a line nested past the limit, and whatever the parser nests
 * past the limit, the scanner must refuse. The lists are samples, not every
 * shape Markdown allows.
 */

const PARSE = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };
const CONTAINERS = new Set(['blockquote', 'listItem', 'footnoteDefinition']);

/** The part of a syntax tree node the depth reads. */
type ParsedNode = { children?: ParsedNode[]; type: string };

/** The deepest quote, list item, or footnote definition nesting in a text, as the renderer's parser reads it. */
function parsedDepth(node: ParsedNode, depth = 0): number {
  const here = CONTAINERS.has(node.type) ? depth + 1 : depth;
  return (node.children ?? []).reduce(
    (deepest, child) => Math.max(deepest, parsedDepth(child, here)),
    here,
  );
}

const quotes = (count: number) => '> '.repeat(count);
/** A line behind a byte order mark. */
const marked = (line: string) => `\uFEFF${line}`;
const OVER = MARKDOWN_NESTING_LIMIT + 1;

/** Lines that open, continue, or close a leaf block, or change which containers a later line continues. */
const SHAPERS = [
  '',
  'para',
  'lazy 2. ```',
  '> para',
  '> - para',
  '- para',
  '[^a]: note',
  '[a]: b',
  '1. ```',
  '2. ```',
  '-',
  '2.',
  '```',
  '~~~',
  '    ```',
  '    code',
  '===',
  '# heading',
  'a|b',
  '-|-',
  '<!--',
  '-->',
  '<div>',
  '<span>',
  '>',
];

/**
 * Each HTML block kind that ends on a marker, as its opening and closing
 * lines. An opening alone hides every later line from both readers, so these
 * are combined in order rather than in every pair.
 */
const HTML_EDGES = [
  ['<pre>', '</pre>'],
  ['<script type="x">', '</SCRIPT>'],
  ['<!--', '-->'],
  ['<?', '?>'],
  ['<!X', '>'],
  ['<![CDATA[', ']]>'],
];

/** The lines whose readings depend most on the ones before: paragraph starts, tables, fences, and HTML block edges. */
const TRIPLE_SHAPERS = [
  '',
  'a|b',
  '-|-',
  '> para',
  '- para',
  '    code',
  '2. ```',
  '```',
  '<!--',
  '-->',
  '<div>',
  '<span>',
];

/**
 * A line nested past the limit: at the columns that continue nothing, a list
 * item, or a quote, and behind a numbered item that may or may not start.
 */
const DEEP = [
  `${quotes(OVER)}x`,
  `   ${quotes(OVER)}x`,
  `  ${quotes(OVER - 1)}x`,
  `> ${quotes(OVER - 1)}x`,
  `>   ${quotes(OVER - 2)}x`,
  `2. ${quotes(OVER - 1)}x`,
];

/** The texts the parser nests past the limit that the scanner lets through. */
function missed(prefixes: string[][], deep: string[]): string[] {
  // Two deep lines can be the same text, which needs one parse.
  const texts = new Set(
    prefixes.flatMap((prefix) => deep.map((line) => [...prefix, line].join('\n'))),
  );
  // The scan is cheap and the parse is not, so only what the scanner accepts is parsed.
  return [...texts].filter(
    (text) =>
      markdownExcess(text) === undefined &&
      parsedDepth(fromMarkdown(text, PARSE)) > MARKDOWN_NESTING_LIMIT,
  );
}

describe('the Markdown budget scanner against the GFM parser', () => {
  // Each first line is its own case here and in the triples, since the parses
  // of all of them add up to seconds on a loaded machine (MMR-1072).
  test.each(SHAPERS.map((first) => [first]))(
    'refuses every pair of shaping lines starting with %j followed by a line the parser nests too deep',
    (first) => {
      const prefixes = SHAPERS.map((second) => [first, second]);
      expect(missed(prefixes, DEEP)).toEqual([]);
    },
  );

  test.each(TRIPLE_SHAPERS.map((first) => [first]))(
    'refuses every triple of paragraph, fence, and HTML lines starting with %j followed by one nested too deep',
    (first) => {
      const prefixes = TRIPLE_SHAPERS.flatMap((second) =>
        TRIPLE_SHAPERS.map((third) => [first, second, third]),
      );
      expect(missed(prefixes, DEEP.slice(0, 2))).toEqual([]);
    },
  );

  test('refuses nesting after each HTML block kind ends, on its own line, its start line, or with its container', () => {
    const prefixes = HTML_EDGES.flatMap(([open = '', close = '']) => [
      [open, close],
      [open, '```', close],
      [`${open} \`\`\` ${close}`],
      [`para`, open, close],
      [`> ${open}`, `> ${close}`],
      [`> ${open}`, '```'],
      [`- ${open}`, '  ```', close],
    ]);
    expect(missed(prefixes, DEEP)).toEqual([]);
  });

  // micromark drops one byte order mark at the start of the document, so the first
  // line reads from what follows it. A second one, or one on a later line, is text.
  test('refuses nesting on or after a first line that starts with a byte order mark', () => {
    expect(missed([[]], DEEP.map(marked))).toEqual([]);
    expect(
      missed([...SHAPERS.map((line) => [marked(line)]), [marked(marked('```'))]], DEEP),
    ).toEqual([]);
  });

  // A line holding only `>` is blank inside its quote, so a list item or
  // footnote in the quote goes on past it (MMR-1065), and so does a fence the
  // item holds.
  test('refuses nesting in a quoted item that goes on past a line holding only its quote marker', () => {
    const prefixes = [
      ['> - para', '>'],
      ['> - para', '> '],
      ['> - ```', '>   code', '>', '>   ```'],
      ['> [^a]: note', '>'],
    ];
    const deep = [`>   ${quotes(OVER - 2)}x`, `>     ${quotes(OVER - 2)}x`, ...DEEP];
    expect(missed(prefixes, deep)).toEqual([]);
  });

  // GFM closes an item that starts empty at its first line with content once a
  // blank line has come between, however far that line is indented, so a fence
  // the item would have held is indented code the parser never opens (MMR-1065).
  test('refuses nesting after an item that started empty and was closed by a blank line', () => {
    const prefixes = ['-', '1.', '*', '> -', '> 1.'].flatMap((empty) => {
      const inQuote = empty.startsWith('>');
      const blank = inQuote ? '>' : '';
      const pad = inQuote ? '> ' : '';
      return [
        [empty, blank, `${pad}    \`\`\``],
        [empty, blank, blank, `${pad}     \`\`\``],
        [empty, blank, `${pad}    ~~~`],
      ];
    });
    const deep = [
      ...DEEP,
      `  ${quotes(OVER)}x`,
      `   ${quotes(OVER)}x`,
      `>   ${quotes(OVER - 1)}x`,
      `>    ${quotes(OVER - 1)}x`,
    ];
    expect(missed(prefixes, deep)).toEqual([]);
  });

  // micromark lets a lone tag (kind 7) interrupt a paragraph on a lazy line,
  // and puts the HTML block inside the containers the line did not continue,
  // so a later line outside them no longer continues the paragraph (MMR-1069).
  // Each tag is its own case, since the parses of all of them add up to seconds.
  test.each([
    ['<n>'],
    ['<span>'],
    ['<x y="1">'],
    ['</n>'],
    ['<n/>'],
    ['<div>'],
    ['<!-- -->'],
    ['<pre>'],
  ])('refuses nesting after a lone %s on a lazy line ends the paragraph', (tag) => {
    const starts = ['> a', '> > a', '- > a', '> - a', '- a', '[^a]: b', '> [a]: b', '> a|b'];
    const after = [undefined, '    x', 'b', '', '>', '  b'];
    const prefixes = starts.flatMap((start) =>
      after.map((line) => (line === undefined ? [start, tag] : [start, tag, line])),
    );
    const deep = [
      ...DEEP,
      `> 2) ${quotes(OVER - 2)}x`,
      `> > 2) ${quotes(OVER - 3)}x`,
      `  2) ${quotes(OVER - 2)}x`,
      `>   2) ${quotes(OVER - 3)}x`,
    ];
    expect(missed(prefixes, deep)).toEqual([]);
  });

  // GFM tries a table at each line a paragraph or link definition holds, so a
  // delimiter row matching the line before ends the definition there and the
  // table lets any block start after it (MMR-1069).
  test('refuses nesting after a table taken from a link definition', () => {
    const prefixes = [
      ['[a]:', '-|'],
      ['[a]:', '|-|'],
      ['[a]:', ':-'],
      ['[a]:', '   -|'],
      ['[a]: | b', '-|-'],
      ['> [a]:', '> -|'],
      ['- [a]:', '  -|'],
      ['[x]: y', '[a]:', '-|'],
      ['[a]:', 'b', '-|'],
      ['[a]:', '"t', '-|'],
      ['[a]: b "x', '-|'],
      ['[a]: b', '"x', '-|'],
      ['[a]: <b>', '"t"', '-|'],
    ];
    const deep = [...DEEP, `2) ${quotes(OVER - 1)}x`, `-   ${quotes(OVER - 1)}x`];
    expect(missed(prefixes, deep)).toEqual([]);
    // A later line indented four past its container heads no table.
    expect(
      missed(
        [
          ['- [a]:', '      b', '  -|', 'c'],
          ['1. [a]:', '       b', '   -:', '|'],
        ],
        [`- 2) ${quotes(OVER - 1)}x`, `- >>2) ${quotes(OVER - 2)}x`],
      ),
    ).toEqual([]);
  });

  // A table ends the paragraph before its header line, and a lone tag there
  // then starts an HTML block, which takes the delimiter row and the lines
  // after it raw until a blank or lazy line (MMR-1073).
  test('refuses nesting after a lone tag over a matching delimiter row opens an HTML block', () => {
    const containers = [
      ['', ''],
      ['>', '>'],
      ['> ', '> '],
      ['> > ', '> > '],
      ['> - ', '>   '],
      ['- > ', '  > '],
    ];
    const heads = ['<b>', '<span>', '</n>', '<x y="1">', '<n/>', '<pre/>', '<script/>'].flatMap(
      (tag) => ['-|', '|-|', ':-'].map((row) => [tag, row]),
    );
    heads.push(['<x y="|">', '-|-']);
    const prefixes = containers.flatMap(([open = '', inside = '']) =>
      ['c', '[a]:'].flatMap((start) =>
        heads.flatMap(([tag = '', row = '']) => [
          [`${open}${start}`, `${inside}${tag}`, `${inside}${row}`, `${inside}>x`, '    y'],
          // The HTML block takes a fence marker raw, so no fence hides the lines after it.
          [
            `${open}${start}`,
            `${inside}${tag}`,
            `${inside}${row}`,
            `${inside}\`\`\``,
            inside.trimEnd(),
          ],
        ]),
      ),
    );
    // A raw-text name closed with `/` is a lone tag (kind 7), not kind 1 (MMR-1073 review).
    prefixes.push(['<pre/>', '```', ''], ['<script/>', '~~~', '']);
    // An unquoted attribute value ends at `/`, so a tag with one there is
    // paragraph text, and no HTML block takes the rows after it (MMR-1073 review).
    for (const tag of ['<x y=a/b>', '<a href=http://x.com>', '<img src=a/b.png>', '<x y=/a>']) {
      prefixes.push(['c', tag, '-|'], ['c', tag, '-|', '```'], [tag, '```', '']);
    }
    const deep = [
      `${quotes(OVER)}x`,
      `> > 2) ${quotes(OVER - 2)}x`,
      `>   > 2) ${quotes(OVER - 2)}x`,
    ];
    expect(missed(prefixes, deep)).toEqual([]);
  });

  // A link definition's content goes on across lazy lines, so its destination
  // or title may sit on one; a setext underline after it is then text, and a
  // lazy lone tag after that stays in the item (MMR-1073).
  test('refuses nesting after a link definition completed on a lazy line', () => {
    const prefixes = [
      ['- [a]:', 'b', '  -', '<e>'],
      ['- [a]:', 'b "t"', '  -', '<e>'],
      ['- [a]:', 'b', '"t"', '  -', '<e>'],
      ['- [a]:', 'b', '"t', 'u"', '  -', '<e>'],
      ['- [a]: b', '"t"', '  -', '<e>'],
      ['- [a]:', '<b.c>', '  -', '<e>'],
      ['- [a]:', '<>', '  -', '<e>'],
      ['- [a]:', '===', '  -', '<e>'],
      ['- [a]:', 'b', '  ===', '<e>'],
      ['- [a]:', '-', '  -', '<e>'],
      ['- [a]:', '<e>', '  -', '<f>'],
      ['1. [a]:', 'b', '   -', '<e>'],
      ['- - [a]:', 'b', '    -', '<e>'],
      ['- - [a]:', '  b', '    -', '  <e>'],
      ['> [a]:', 'b', '> -', '<e>'],
      ['> - [a]:', '> b', '>   -', '> <e>'],
      ['[^n]: [a]:', 'b', '    -', '<e>'],
    ];
    expect(missed(prefixes, DEEP)).toEqual([]);
  });
});
