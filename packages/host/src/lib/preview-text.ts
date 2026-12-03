import type { FeedItem } from './timeline';

/*
 * The text a feed card's preview shows (ADR 0019, MMR-720 and MMR-873
 * refinements; DESIGN.md, Preview panel): a task's leading note and earlier
 * updates, where its description's opening is cut, and a seed's lede ended at
 * a whole sentence. Plain data; the preview's feature renders it.
 */

/** A first paragraph longer than this many characters of text is cut at a sentence's end. */
export const OPENING_LIMIT = 600;

/** The earlier updates a preview lists at most. */
export const PREVIEW_UPDATES = 4;

/**
 * A sentence's end: just past its `.`, `!`, or `?`, in the source and in its
 * text without markup, and whether an emphasis opened before it is still open.
 */
type SentenceEnd = { source: number; text: number; inEmphasis: boolean };

/**
 * A link or image, `[text](url)` or `![alt](url "title")`: its text counts, its
 * URL does not. Its text holds no bracket, so the scan from one `[` stops at
 * the next bracket and reading stays linear in the source.
 */
const LINK = /!?\[([^[\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/uy;

/** A code span's or fenced block's opening run: backticks, or three or more tildes. */
const CODE_RUN = /`+|~{3,}/uy;

const WORD = /[\p{L}\p{N}]/u;

/** An emphasis marker: `*` and `~` always, `_` unless it joins two word characters (`node_macos`). */
function isEmphasis(source: string, index: number): boolean {
  const char = source[index];
  if (char === '*' || char === '~') {
    return true;
  }
  return (
    char === '_' && !(WORD.test(source[index - 1] ?? '') && WORD.test(source[index + 1] ?? ''))
  );
}

/**
 * Reads inline markdown as its text: emphasis markers and link URLs go, code
 * spans and fenced blocks (backtick or `~~~`) keep their text, and an escape
 * keeps the character it escapes. A sentence ends at `.`, `!`, or `?` before
 * whitespace, as `firstSentence` splits one, never inside a code span, a fence,
 * or a link's text. An emphasis run closes the open run it repeats (`**` the
 * last `**`), else opens one.
 */
function readInline(source: string): { text: string; ends: SentenceEnd[] } {
  let text = '';
  const ends: SentenceEnd[] = [];
  const emphasis: string[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === '\\' && index + 1 < source.length) {
      text += source.charAt(index + 1);
      index += 2;
      continue;
    }
    CODE_RUN.lastIndex = index;
    const fence = CODE_RUN.exec(source)?.[0];
    if (fence !== undefined) {
      const close = source.indexOf(fence, index + fence.length);
      text += close === -1 ? fence : source.slice(index + fence.length, close);
      index = close === -1 ? index + fence.length : close + fence.length;
      continue;
    }
    LINK.lastIndex = index;
    const link = LINK.exec(source);
    if (link !== null) {
      text += link[1] ?? '';
      index += link[0].length;
      continue;
    }
    if (isEmphasis(source, index)) {
      let end = index + 1;
      while (source[end] === char && isEmphasis(source, end)) {
        end += 1;
      }
      const run = source.slice(index, end);
      if (emphasis.at(-1) === run) {
        emphasis.pop();
      } else {
        emphasis.push(run);
      }
      index = end;
      continue;
    }
    text += char;
    index += 1;
    if ('.!?'.includes(char) && /\s/u.test(source.charAt(index))) {
      ends.push({ inEmphasis: emphasis.length > 0, source: index, text: text.length });
    }
  }
  return { ends, text };
}

/**
 * A paragraph cut at a sentence's end (DESIGN.md, Preview panel, Rules): one
 * of `limit` characters of text or fewer shows whole; a longer one shows its
 * whole sentences up to the last that ends within `limit`, and at least its
 * first sentence. A cut that would leave an emphasis open is not made: the
 * paragraph shows whole. `rest` is what the cut leaves for "Show the full
 * description". No ellipsis is added.
 */
export function cutAtSentence(
  paragraph: string,
  limit = OPENING_LIMIT,
): { shown: string; rest?: string } {
  const source = paragraph.trim();
  const { text, ends } = readInline(source);
  if (text.length <= limit) {
    return { shown: source };
  }
  const end = ends.findLast((each) => each.text <= limit) ?? ends[0];
  if (end === undefined || end.inEmphasis) {
    return { shown: source };
  }
  return { rest: source.slice(end.source).trim(), shown: source.slice(0, end.source) };
}

const FENCE = /^ {0,3}(?:```|~~~)/u;

/** A markdown text's first block, up to its first blank line outside a fenced block, and what follows it. */
function firstBlock(markdown: string): { first: string; after: string } {
  const lines = markdown.split('\n');
  let fenced = false;
  for (const [index, line] of lines.entries()) {
    if (FENCE.test(line)) {
      fenced = !fenced;
    } else if (!fenced && line.trim() === '') {
      return {
        after: lines
          .slice(index + 1)
          .join('\n')
          .trim(),
        first: lines.slice(0, index).join('\n'),
      };
    }
  }
  return { after: '', first: markdown };
}

/** A line that is a heading on its own (ATX, `## Objective`) or a thematic break (`---`, `***`, `___`). */
const HEADING_OR_BREAK =
  /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$)/u;

/** A setext heading's underline, under its text's lines. */
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/u;

/**
 * Where a description's opening starts: past its leading headings (ATX or
 * setext), thematic breaks, and blank lines. A line index.
 */
function openingLine(lines: readonly string[]): number {
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim() === '' || HEADING_OR_BREAK.test(line)) {
      index += 1;
      continue;
    }
    if (FENCE.test(line) || BLOCK_MARKER.test(line)) {
      return index;
    }
    // A run of text lines is a setext heading when an underline ends it.
    let end = index;
    while (
      end < lines.length &&
      (lines[end] ?? '').trim() !== '' &&
      !SETEXT_UNDERLINE.test(lines[end] ?? '')
    ) {
      end += 1;
    }
    if (end === lines.length || !SETEXT_UNDERLINE.test(lines[end] ?? '')) {
      return index;
    }
    index = end + 1;
  }
  return index;
}

/**
 * A description as a preview's About block shows it: its opening, the first
 * block that is not a heading or a thematic break, cut at a sentence's end
 * past 600 characters of text; then the rest in its order, the headings and
 * breaks before the opening included, which "Show the full description"
 * opens in place. Empty when there is no description.
 */
export function splitDescription(description: string | null | undefined): {
  opening?: string;
  rest?: string;
} {
  const markdown = (description ?? '').trim();
  if (markdown === '') {
    return {};
  }
  const lines = markdown.split('\n');
  const start = openingLine(lines);
  const before = lines.slice(0, start).join('\n').trim();
  const { first, after } = firstBlock(lines.slice(start).join('\n'));
  if (first.trim() === '') {
    return { rest: markdown };
  }
  const { shown, rest } = cutAtSentence(first);
  const remainder = [before, rest ?? '', after].filter((part) => part !== '').join('\n\n');
  return remainder === '' ? { opening: shown } : { opening: shown, rest: remainder };
}

/**
 * The Engine's lede budget in characters, its "…" included: `SEED_LEDE_BUDGET`
 * in `packages/core/src/seeds/lede.ts`, which the console's bundle cannot
 * import.
 */
const LEDE_BUDGET = 240;

/**
 * The most a cut lede falls short of the budget: the Engine cuts at the last
 * space within it, dropping the part of a word that ran past it.
 */
const LEDE_CUT_WORD = 30;

/**
 * A lede the Engine cut at its budget ends at its last whole sentence
 * instead, so a preview never shows half a sentence (DESIGN.md, Preview
 * panel, Text after the reason). The Engine cuts only text longer than the
 * budget, at a word, and marks the cut with "…", so a cut lede ends in "…"
 * within a word of the budget; a shorter lede, its author's "…" included, is
 * kept as it is. Undefined when no sentence of a cut lede is whole.
 */
export function wholeSentences(lede: string): string | undefined {
  if (!lede.endsWith('…') || lede.length <= LEDE_BUDGET - LEDE_CUT_WORD) {
    return lede;
  }
  const cut = lede.slice(0, -1);
  const end = readInline(cut).ends.at(-1);
  return end === undefined ? undefined : cut.slice(0, end.source).trim();
}

/** A line's block marker: a heading's `#`s, a quote's `>`, a list item's bullet, number, or task box. */
const BLOCK_MARKER = /^ {0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/u;

/**
 * A note's text on one line, for its update row: no markup, the lines of a
 * list or a fenced block run together, whitespace collapsed.
 */
export function plainText(markdown: string): string {
  const lines = markdown
    .split('\n')
    .filter((line) => !FENCE.test(line))
    .map((line) => line.replace(BLOCK_MARKER, ''));
  return readInline(lines.join('\n')).text.replaceAll(/\s+/gu, ' ').trim();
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
