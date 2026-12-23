import { expect, test } from 'bun:test';

import type { ScratchpadBody } from '@mimir/contract';

import { parseGfm } from '../gfm';
import { encodeScratchpadBody } from './codec';

const AT = '2026-08-03T12:34:56.789Z';

function journalOf(...contents: string[]): ScratchpadBody {
  return {
    agenda: [{ content: 'Settle it', number: 1, reason: null, state: 'open' }],
    journal: contents.map((content, index) => ({ at: AT, content, number: index + 1 })),
  };
}

/** The top-level blocks a reader of the frozen artifact sees, headings by their text. */
function outline(markdown: string): string[] {
  return (parseGfm(markdown)?.children ?? []).map((block) => {
    const text = block.type === 'heading' ? block.children[0] : undefined;
    return text?.type === 'text' ? text.value : block.type;
  });
}

test('a frozen body lists the Journal, then the Agenda with each state and reason', () => {
  expect(
    encodeScratchpadBody({
      agenda: [
        { content: 'Settle the boundary', number: 1, reason: null, state: 'open' },
        { content: 'Try the old shape', number: 2, reason: 'no policy', state: 'superseded' },
        { content: 'Record the decision', number: 3, reason: null, state: 'done' },
      ],
      journal: [{ at: AT, content: 'The codec is shared.', number: 1 }],
    }),
  ).toBe(
    `## Journal\n\n### 1 — ${AT}\n\nThe codec is shared.\n\n` +
      '## Agenda\n\n1. [ ] Settle the boundary\n' +
      '2. [-] Try the old shape — reason: no policy\n' +
      '3. [x] Record the decision\n',
  );
});

test.each([
  ['a fence left open', 'log:\n```\nerror: boom', 'code'],
  ['a longer tilde fence holding a shorter one', '~~~~ts\n~~~\nboom', 'code'],
  ['an open fence on its first line', '```', 'code'],
  ['a closed fence', '```\nboom\n```', 'code'],
  ['a fence that a list item ends', '- run:\n  ```\n  boom', 'list'],
  ['CRLF text with an open fence', '```\r\nboom', 'code'],
  ['an open HTML comment', '<!-- note', 'html'],
  ['a closed HTML comment', '<!-- note -->', 'html'],
  ['an open preformatted tag', '<pre>\nboom', 'html'],
  ['an indented open HTML comment', 'left:\n\n  <!-- todo', 'html'],
  [
    'an open fence that escaping a heading moves out of its list',
    '- a\n### b\n   ```\n   x',
    'list',
  ],
])('%s leaves the next entry and the Agenda in place', (_name, content, block) => {
  const blocks = outline(encodeScratchpadBody(journalOf(content, 'next')));
  // The prose around the block under test is not part of the claim.
  expect(blocks.filter((name) => name !== 'paragraph')).toEqual([
    'Journal',
    `1 — ${AT}`,
    block,
    `2 — ${AT}`,
    'Agenda',
    'list',
  ]);
});

test('a paragraph that starts with a triple-backtick code span opens no fence', () => {
  const markdown = encodeScratchpadBody(journalOf('```bun run check``` passes now', 'next'));
  expect(outline(markdown).slice(-2)).toEqual(['Agenda', 'list']);
});

test('a heading in an entry reads as its text, and one in a code block is kept', () => {
  const markdown = encodeScratchpadBody(journalOf('## Agenda\n\n```md\n## Agenda\n```'));
  expect(outline(markdown)).toEqual([
    'Journal',
    `1 — ${AT}`,
    'paragraph',
    'code',
    'Agenda',
    'list',
  ]);
  expect(markdown).toContain('\\## Agenda\n\n```md\n## Agenda\n```');
});

test('the later lines of an agenda item and its reason stay inside the item', () => {
  const markdown = encodeScratchpadBody({
    agenda: [
      { content: 'one\r\n2. [ ] not an item', number: 1, reason: null, state: 'open' },
      { content: 'two', number: 2, reason: 'why\n\n## Journal', state: 'superseded' },
      { content: 'log:\n```\nboom', number: 3, reason: null, state: 'done' },
      { content: 'four', number: 4, reason: null, state: 'open' },
    ],
    journal: [],
  });
  expect(outline(markdown)).toEqual(['Journal', 'Agenda', 'list']);
  const list = parseGfm(markdown)?.children.at(-1);
  expect(list?.type === 'list' ? list.children.length : 0).toBe(4);
});

test('a reason after an item that ends in a code block is prose, not code', () => {
  const markdown = encodeScratchpadBody({
    agenda: [{ content: 'run:\n```\nboom\n```', number: 1, reason: 'moot', state: 'superseded' }],
    journal: [],
  });
  const list = parseGfm(markdown)?.children.at(-1);
  const item = list?.type === 'list' ? list.children[0] : undefined;
  expect(item?.children.map((block) => block.type)).toEqual(['paragraph', 'code', 'paragraph']);
});
