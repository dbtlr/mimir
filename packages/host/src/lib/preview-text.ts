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
function isDefinition(node: Root['children'][number]): boolean {
  return node.type === 'definition' || node.type === 'footnoteDefinition';
}

/** A whole blank line at the start of a text, with any line ending. */
const LEADING_BLANK_LINES = /^(?:[ \t]*(?:\r\n|\r|\n))+/u;

/**
 * A description as a preview's About block shows it: its opening, the source
 * of the first top-level block that is not a heading, a thematic break, or a
 * definition, whole; then the rest in its order, the headings, breaks, and
 * definitions before the opening included, which "Show the full description"
 * opens in place. The opening carries every top-level definition's source
 * after it, and the rest holds them all already, so a reference resolves in
 * either part. A description of headings alone is all opening; a rest of
 * definitions alone is none. Empty when there is no description.
 */
export function splitDescription(description: string | null | undefined): {
  opening?: string;
  rest?: string;
} {
  if (description == null || description.trim() === '') {
    return {};
  }
  const blocks = parseGfm(description, { blocksOnly: true }).children;
  const first = blocks.find(
    (node) => node.type !== 'heading' && node.type !== 'thematicBreak' && !isDefinition(node),
  );
  const start = first?.position?.start.offset;
  const end = first?.position?.end.offset;
  if (start === undefined || end === undefined) {
    return { opening: description.trim() };
  }
  // Definitions keep their source order around the opening, so the first definition of a label
  // still wins, an opening that ends in an unclosed fence swallows none, and a later footnote
  // definition never takes an indented opening as its continuation.
  const definitions = blocks.filter(isDefinition);
  const sourceOf = (node: Root['children'][number]) =>
    description.slice(node.position?.start.offset, node.position?.end.offset);
  const before = (node: Root['children'][number]) => (node.position?.start.offset ?? 0) < start;
  const opening = [
    ...definitions.filter(before).map(sourceOf),
    description.slice(start, end),
    ...definitions.filter((node) => !before(node)).map(sourceOf),
  ].join('\n\n');
  if (!blocks.some((node) => node !== first && !isDefinition(node))) {
    return { opening };
  }
  // Only blank lines go from the front of what follows: an indented code block keeps its indent.
  const after = description.slice(end).replace(LEADING_BLANK_LINES, '').trimEnd();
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
 * strikethrough's tildes are markup, so none is text.
 */
export function plainText(markdown: string): string {
  return textOf(parseGfm(markdown, { blocksOnly: false }))
    .replaceAll(/\s+/gu, ' ')
    .trim();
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
