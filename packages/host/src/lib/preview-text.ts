import { fromMarkdown } from 'mdast-util-from-markdown';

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
 * Turns off the parser's inline constructs: blocks are found before inline
 * text is read, so the split needs none, and some take seconds on long runs of
 * brackets or emphasis markers (`'[a]('.repeat(40_000)`).
 */
const BLOCKS_ONLY = {
  disable: {
    null: [
      'attention',
      'autolink',
      'characterEscape',
      'characterReference',
      'codeText',
      'hardBreakEscape',
      'htmlText',
      'labelEnd',
      'labelStartImage',
      'labelStartLink',
    ],
  },
};

/**
 * A description as a preview's About block shows it: its opening, the source
 * of the first top-level block that is not a heading or a thematic break,
 * whole; then the rest in its order, the headings and breaks before the
 * opening included, which "Show the full description" opens in place. A
 * description of headings alone is all opening. Empty when there is no
 * description.
 */
export function splitDescription(description: string | null | undefined): {
  opening?: string;
  rest?: string;
} {
  if (description == null || description.trim() === '') {
    return {};
  }
  const first = fromMarkdown(description, { extensions: [BLOCKS_ONLY] }).children.find(
    (node) => node.type !== 'heading' && node.type !== 'thematicBreak',
  );
  const start = first?.position?.start.offset;
  const end = first?.position?.end.offset;
  if (start === undefined || end === undefined) {
    return { opening: description.trim() };
  }
  const opening = description.slice(start, end);
  // Only blank lines go from the front of what follows: an indented code block keeps its indent.
  const after = description
    .slice(end)
    .replace(/^(?:[ \t]*\n)+/u, '')
    .trimEnd();
  const rest = [description.slice(0, start).trim(), after]
    .filter((part) => part !== '')
    .join('\n\n');
  return rest === '' ? { opening } : { opening, rest };
}

/** The nodes whose children are blocks, which a note's one line runs together with a space. */
const HOLDS_BLOCKS = new Set(['root', 'blockquote', 'list', 'listItem']);

/** A node's text: its value, an image's alt, a hard break as a space, and its blocks a space apart. */
function textOf(node: MarkdownNode): string {
  if (node.type === 'break') {
    return ' ';
  }
  if (node.type === 'image') {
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

/** A note's text on one line, for its update row: the parsed text, whitespace collapsed. */
export function plainText(markdown: string): string {
  return textOf(fromMarkdown(markdown)).replaceAll(/\s+/gu, ' ').trim();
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
