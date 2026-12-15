import { markdownExcess } from '@mimir/helpers';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

import type { FeedItem } from './timeline';

/*
 * The text a feed card's preview shows (ADR 0019, MMR-720 and MMR-873
 * refinements; DESIGN.md, Preview panel): a task's leading note and earlier
 * updates, where its description's opening ends, and an update row's one line
 * of text, read with the Markdown parser `react-markdown` runs on. Plain data;
 * the preview's feature renders it.
 */

/** The earlier updates a preview lists at most. */
export const PREVIEW_UPDATES = 4;

type Root = ReturnType<typeof fromMarkdown>;

/** A node of a parsed Markdown text. */
type MarkdownNode = Root | Root['children'][number];

/**
 * Turns off the parser's inline constructs, GFM's included: blocks are found
 * before inline text is read, so the split needs none, and some take seconds
 * on long runs of brackets or emphasis markers (`'[a]('.repeat(40_000)`).
 */
const BLOCKS_ONLY = {
  disable: {
    null: [
      'attention',
      'autolink',
      'characterEscape',
      'characterReference',
      'codeText',
      'emailAutolink',
      'gfmFootnoteCall',
      'gfmPotentialFootnoteCall',
      'hardBreakEscape',
      'htmlText',
      'labelEnd',
      'labelStartImage',
      'labelStartLink',
      'protocolAutolink',
      'strikethrough',
      'tasklistCheck',
      'wwwAutolink',
    ],
  },
};

/** A note or description as `MarkdownBody` reads it: GFM tables, footnotes, task lists, and strikethrough. */
function parseGfm(markdown: string, { blocksOnly }: { blocksOnly: boolean }): Root {
  return fromMarkdown(markdown, {
    extensions: blocksOnly ? [gfm(), BLOCKS_ONLY] : [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
}

/** A link-reference or footnote definition, which renders nothing of its own. */
function isDefinition(node: MarkdownNode): boolean {
  return node.type === 'definition' || node.type === 'footnoteDefinition';
}

/** The containers that render only a bar or a bullet around their blocks. */
const BLOCK_CONTAINERS = new Set(['root', 'blockquote', 'list', 'listItem']);

/**
 * Whether a node renders nothing but its containers' marks: a definition, or a
 * quote, list, or list item that holds definitions and such containers alone,
 * which would show an empty bar or bullet.
 */
function definitionsAlone(node: MarkdownNode): boolean {
  return (
    isDefinition(node) ||
    (BLOCK_CONTAINERS.has(node.type) &&
      'children' in node &&
      node.children.length > 0 &&
      node.children.every(definitionsAlone))
  );
}

/** Whether a node is or holds a definition at any depth; code is a leaf, so text in it is not one. */
function holdsDefinition(node: MarkdownNode): boolean {
  return isDefinition(node) || ('children' in node && node.children.some(holdsDefinition));
}

/** A whole blank line at the start of a text, with any line ending. */
const LEADING_BLANK_LINES = /^(?:[ \t]*(?:\r\n|\r|\n))+/u;

/**
 * A Markdown text without its leading blank lines and trailing whitespace. The
 * first line keeps its indent, so an indented code block that leads the text
 * stays code, as a full `trim()` would not leave it.
 */
export function trimBlankLines(markdown: string): string {
  return markdown.replace(LEADING_BLANK_LINES, '').trimEnd();
}

/**
 * A description as a preview's About block shows it: its opening, the source
 * of the first top-level block that is not a heading or a thematic break,
 * whole; then the rest in its order, the headings and breaks before the
 * opening included, which "Show the full description" opens in place. A
 * description that holds a link-reference or footnote definition anywhere is
 * all opening, since the renderer resolves, numbers, and anchors those across
 * the whole text (MMR-914); one of definitions alone, top-level or in quotes
 * and lists that hold nothing else, renders nothing but empty marks, so it has
 * no opening. A description of headings alone is all opening. A description
 * over the Markdown budget (MMR-993) is all opening too, unparsed, and
 * `MarkdownBody` shows it as plain text. Empty when there is no description.
 */
export function splitDescription(description: string | null | undefined): {
  opening?: string;
  rest?: string;
} {
  if (description == null || description.trim() === '') {
    return {};
  }
  if (markdownExcess(description) !== undefined) {
    return { opening: trimBlankLines(description) };
  }
  const root = parseGfm(description, { blocksOnly: true });
  if (definitionsAlone(root)) {
    return {};
  }
  const whole = trimBlankLines(description);
  if (holdsDefinition(root)) {
    return { opening: whole };
  }
  const blocks = root.children;
  const first = blocks.find((node) => node.type !== 'heading' && node.type !== 'thematicBreak');
  const start = first?.position?.start.offset;
  const end = first?.position?.end.offset;
  if (start === undefined || end === undefined) {
    return { opening: whole };
  }
  const opening = description.slice(start, end);
  if (blocks.length === 1) {
    return { opening };
  }
  const after = trimBlankLines(description.slice(end));
  const rest = [description.slice(0, start).trim(), after]
    .filter((part) => part !== '')
    .join('\n\n');
  return { opening, rest };
}

/** The nodes whose children are blocks or cells, which a note's one line runs together with a space. */
const HOLDS_BLOCKS = new Set([
  'root',
  'blockquote',
  'footnoteDefinition',
  'list',
  'listItem',
  'table',
  'tableRow',
]);

/**
 * A node's text: its value, an image's alt, a hard break as a space, and its
 * blocks and cells a space apart. Raw HTML keeps its tags, as the rendered note
 * shows them: `MarkdownBody` draws HTML as literal text, so `Option<String>`
 * stays whole.
 */
function textOf(node: MarkdownNode): string {
  if (node.type === 'break') {
    return ' ';
  }
  if (node.type === 'image' || node.type === 'imageReference') {
    return node.alt ?? '';
  }
  if ('value' in node) {
    return node.value;
  }
  if ('children' in node) {
    return node.children.map(textOf).join(HOLDS_BLOCKS.has(node.type) ? ' ' : '');
  }
  return '';
}

/**
 * A note's text on one line, for its update row: the text it renders as GFM,
 * whitespace collapsed. A task item's checkbox, a footnote reference, and a
 * strikethrough's tildes are markup, so none is text. A note over the
 * Markdown budget (MMR-993) is not parsed: its source is the text.
 */
export function plainText(markdown: string): string {
  const text =
    markdownExcess(markdown) === undefined
      ? textOf(parseGfm(markdown, { blocksOnly: false }))
      : markdown;
  return text.replaceAll(/\s+/gu, ' ').trim();
}

/** A note on the record's timeline. */
export type NoteItem = Extract<FeedItem, { variant: 'annotation' }>;

/**
 * The note that leads a task's preview and its earlier updates (ADR 0019,
 * MMR-873 refinement), from the record's timeline, oldest first as
 * `buildFeed` gives it. With no reason leading, the newest note leads and is
 * not repeated as an update; with a reason leading, every note is an update.
 * The updates are newest first, four at most.
 */
export function previewEntries(
  items: readonly FeedItem[],
  { reasonLeads }: { reasonLeads: boolean },
): { note?: NoteItem; updates: FeedItem[] } {
  const newestFirst = items.toReversed();
  const note = reasonLeads
    ? undefined
    : newestFirst.find((item): item is NoteItem => item.variant === 'annotation');
  const updates = newestFirst.filter((item) => item !== note).slice(0, PREVIEW_UPDATES);
  return note === undefined ? { updates } : { note, updates };
}
