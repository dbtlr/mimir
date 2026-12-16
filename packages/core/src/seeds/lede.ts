import { markdownExcess } from '@mimir/helpers';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/**
 * The seed lede (MMR-263) — a bounded, read-time projection of a seed's
 * `## Seed Description` prose. Nothing is stored: the list path batch-reads the
 * body section for live seeds and derives the lede here, single-sourced so every
 * transport (CLI queue, triage report, HTTP list wire → console preview) shows
 * the same preview (the derive-don't-store spine, ADR 0021). Seed bodies are
 * markdown, so the lede is the body projected to plain prose (MMR-457) — never
 * raw markup — before it is flattened and cut.
 */

/** The lede character budget — the RETURNED lede never exceeds this many
 * characters, trailing ellipsis included (a truncation reserves one character
 * for it). A budget in characters (not lines) keeps the derivation
 * transport-neutral; the console shows the lede as given.
 * Chosen minimal-but-legible: two console lines of body prose. */
export const SEED_LEDE_BUDGET = 240;

/** The least a sentence cut may keep: half the budget. A lede that stops at a
 * short opening sentence ("Found by the MMR-675 review.") says where a seed
 * came from and nothing of what it is, so below this floor the word cut, which
 * fills the budget and ends in an ellipsis, is the better preview (MMR-935). */
export const SEED_LEDE_SENTENCE_FLOOR = SEED_LEDE_BUDGET / 2;

/**
 * Derive the bounded lede from a seed's description markdown. The markdown is
 * first projected to plain prose ({@link markdownToPlainText}): no heading,
 * emphasis, list, quote or link markup survives. Whitespace runs (including
 * newlines) then collapse to single spaces so the lede is one clean flowed
 * string; an absent description, or one with no prose (empty, whitespace-only, or
 * only code, block html or rules), yields `null` (no lede). Prose within
 * {@link SEED_LEDE_BUDGET} is returned whole. Longer prose is cut at its last whole
 * sentence within the budget, with no ellipsis, when that keeps at least
 * {@link SEED_LEDE_SENTENCE_FLOOR} characters. Otherwise it is cut at the last word
 * boundary that keeps the result — trailing ellipsis included — within the budget.
 */
export function deriveLede(description: string | null): string | null {
  if (description === null) {
    return null;
  }
  const flattened = markdownToPlainText(description).replace(/\s+/g, ' ').trim();
  if (flattened === '') {
    return null;
  }
  if (flattened.length <= SEED_LEDE_BUDGET) {
    return flattened;
  }
  // A cut lede ends at its last whole sentence within the budget (MMR-935; ADR
  // 0019's MMR-935 refinement), with no ellipsis: it ends at the sentence's end.
  const sentenceEnd = lastSentenceEnd(flattened, SEED_LEDE_BUDGET);
  if (sentenceEnd >= SEED_LEDE_SENTENCE_FLOOR) {
    return flattened.slice(0, sentenceEnd);
  }
  // No sentence end past the floor: reserve one character for the ellipsis so
  // the returned string stays ≤ budget, and cut at the last word boundary.
  const slice = flattened.slice(0, SEED_LEDE_BUDGET - 1);
  const lastSpace = slice.lastIndexOf(' ');
  // No space to cut on → hard cut, code-point-safe: a UTF-16 cut landing
  // mid-surrogate-pair would leave a lone high surrogate at the boundary (not a
  // valid string), so back off one unit when the last unit is a high surrogate.
  const cut = lastSpace > 0 ? slice.slice(0, lastSpace) : trimLoneSurrogate(slice);
  return `${cut.trimEnd()}…`;
}

/** A sentence terminator, any closing quotes or brackets attached to it, then
 * whitespace — the only shape that ends a sentence. */
const SENTENCE_END = /[.?!][)\]"'”’»]*(?=\s)/g;

/** Abbreviations whose period never ends a sentence ("Dr. Smith", "e.g. Redis").
 * Compared lowercase, internal dots removed. `ms` is left out: in this text it
 * is milliseconds, which does end sentences ("takes about 10 ms. The next"). */
const ALWAYS_ABBREVIATIONS: ReadonlySet<string> = new Set([
  'mr',
  'mrs',
  'dr',
  'prof',
  'st',
  'vs',
  'eg',
  'ie',
  'cf',
]);

/** Abbreviations whose period can end a sentence, so it does not when the next
 * character is lowercase or a digit ("etc. and", "fig. 2"). */
const MIDSTREAM_ABBREVIATIONS: ReadonlySet<string> = new Set([
  'etc',
  'approx',
  'fig',
  'no',
  'inc',
  'ltd',
]);

/**
 * The index just past the last sentence end that lies within `limit` characters
 * of `text` (0 when there is none). A sentence ends at `.`, `?` or `!`, with any
 * closing quote or bracket, before whitespace, so a URL, a path, a decimal or a
 * version number (no whitespace after the dot) never splits. The rule errs
 * towards refusing an end, since a refused end only moves the cut to an earlier
 * sentence or to the word cut. Refused:
 * - a `?` or `!` the text continues after in lowercase ("(maybe?) but");
 * - any terminator with a closing quote or bracket that lowercase follows,
 *   since the quoted or bracketed text sits inside a longer sentence
 *   ("reads 'Nothing changes.' with the ids in sans");
 * - a dot that closes an ellipsis;
 * - a period after a single letter ("J. R. R."), a number ("1. build it"), or
 *   a title or Latin abbreviation ("Dr. Smith", "(e.g. Redis)");
 * - a period after a dotted initialism ("p.m. tomorrow") or a counting
 *   abbreviation ("etc. and", "fig. 2") that lowercase or, for the latter, a
 *   digit follows.
 * - any end inside a quotation or a bracket that is still open there, since it
 *   closes a sentence of the quoted text and not the one that holds it
 *   ("reads 'Nothing changes. It stays.' with the ids in sans").
 * A period after an ordinary word ends a sentence whatever follows, because a
 * sentence may open with a lowercase identifier.
 */
function lastSentenceEnd(text: string, limit: number): number {
  let end = 0;
  const insideAt = openMarkTracker(text);
  for (const match of text.matchAll(SENTENCE_END)) {
    const stop = match.index + match[0].length;
    if (stop > limit) {
      break;
    }
    // Read through the match's own closers first, so `built.'` closes its quotation.
    if (!insideAt(stop) && endsSentence(text, match.index, match[0], stop)) {
      end = stop;
    }
  }
  return end;
}

/** An opening bracket or curly quote, and the closer it waits for. */
const CLOSER_OF: ReadonlyMap<string, string> = new Map([
  ['(', ')'],
  ['[', ']'],
  ['“', '”'],
  ['‘', '’'],
  ['«', '»'],
]);

const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * Reads `text` left to right and answers, for each position asked in order,
 * whether a quotation or bracket opened before it is still open. A straight
 * quote opens after the start, whitespace, or another opening mark, and closes
 * when the same quote is open. A mark with a letter or digit after it never
 * closes, so an apostrophe inside a word ("PR's") neither opens nor closes.
 */
function openMarkTracker(text: string): (upTo: number) => boolean {
  const awaited: string[] = [];
  let index = 0;
  return (upTo) => {
    for (; index < upTo; index += 1) {
      const mark = text[index] ?? '';
      const before = text[index - 1] ?? ' ';
      const after = text[index + 1] ?? ' ';
      const opened = awaited.lastIndexOf(mark);
      const closer = CLOSER_OF.get(mark);
      if ((mark === '"' || mark === "'") && /[\s([“‘«"']/u.test(before) && /\S/u.test(after)) {
        awaited.push(mark);
      } else if (closer !== undefined) {
        awaited.push(closer);
      } else if (opened !== -1 && !WORD_CHARACTER.test(after)) {
        awaited.length = opened;
      }
    }
    return awaited.length > 0;
  };
}

function endsSentence(text: string, dotIndex: number, matched: string, stop: number): boolean {
  const next = text.slice(stop).trimStart()[0] ?? '';
  const lowercaseNext = /\p{Ll}/u.test(next);
  if (lowercaseNext && (matched.length > 1 || !matched.startsWith('.'))) {
    return false;
  }
  if (!matched.startsWith('.')) {
    return true;
  }
  if (text[dotIndex - 1] === '.') {
    return false;
  }
  // The word the period closes, without an opening bracket or quote before it.
  const token = /(\S+)$/.exec(text.slice(0, dotIndex))?.[1] ?? '';
  const dotted = token.replace(/^[^\p{L}\p{N}]+/u, '');
  const word = dotted.replaceAll('.', '').toLowerCase();
  if (/^(?:\p{L}|\d+)$/u.test(word) || ALWAYS_ABBREVIATIONS.has(word)) {
    return false;
  }
  if (dotted.includes('.') && /\p{L}/u.test(dotted.at(-1) ?? '') && lowercaseNext) {
    return false;
  }
  return !(MIDSTREAM_ABBREVIATIONS.has(word) && (lowercaseNext || /\d/.test(next)));
}

/** A high surrogate at the end of the string — the head of a pair the cut split. */
const TRAILING_HIGH_SURROGATE = /[\uD800-\uDBFF]$/;

/** Drop a trailing lone high surrogate — the tail of a pair the budget cut split. */
function trimLoneSurrogate(text: string): string {
  return TRAILING_HIGH_SURROGATE.test(text) ? text.slice(0, -1) : text;
}

/** The slice of an mdast node the projection reads; the parser's tree satisfies it. */
type MdNode = {
  readonly type: string;
  readonly value?: string;
  readonly alt?: string | null;
  readonly children?: readonly MdNode[];
};

/** Containers whose children are blocks, or a table's rows and cells: their
 * text is joined with a space so words from adjacent blocks never glue together. */
const BLOCK_CONTAINERS: ReadonlySet<string> = new Set([
  'root',
  'blockquote',
  'list',
  'listItem',
  'table',
  'tableRow',
]);

/** Nodes that contribute no text: code is dropped whole (see
 * {@link markdownToPlainText}); rules, link definitions, and footnote
 * definitions carry no prose. (Raw html is context-dependent — see {@link htmlText}.) */
const DROPPED_NODES: ReadonlySet<string> = new Set([
  'code',
  'thematicBreak',
  'definition',
  'footnoteDefinition',
  'yaml',
]);

/** The parser the console renders with and the Markdown budget models (MMR-1029). */
const GFM = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };

/**
 * Project markdown (GFM, the dialect the console renders and the Markdown
 * budget checks) to plain prose: the text a reader sees, minus the markup.
 * Blocks and table cells are separated by a space; emphasis, strong,
 * strikethrough and links give their text, inline code its text without
 * backticks, images their alt text, and hard breaks a space. A task-list
 * item's checkbox is markup, not text.
 *
 * Fenced and indented code blocks, block-level html, html comments and thematic
 * breaks are DROPPED entirely: a preview should not show code, and dropping it
 * keeps it from eating the budget. Consequently a body that is only a code block
 * has no prose and yields an empty string (so `deriveLede` returns `null`).
 * Inline html keeps its literal text, because the parser reads bare placeholders
 * such as `<id>` in prose as inline html.
 */
export function markdownToPlainText(markdown: string): string {
  // A text over the Markdown budget (MMR-993), stored before writes checked it,
  // would take the parser seconds: its source is the plain text instead. The
  // budget reads GFM, so this parse must too, or text the budget lets through
  // could nest deeper here (MMR-1029).
  if (markdownExcess(markdown) !== undefined) {
    return markdown;
  }
  const root = fromMarkdown(markdown, GFM);
  return childrenText(root, ' ');
}

/**
 * Raw html: a block-level node (a direct child of a block container) and any
 * comment are dropped; inline html (a child of phrasing content) is literal
 * text — typically a placeholder like `<id>` that the author meant as prose.
 */
function htmlText(node: MdNode, parent: MdNode): string {
  const value = node.value ?? '';
  if (BLOCK_CONTAINERS.has(parent.type) || value.startsWith('<!--')) {
    return '';
  }
  return value;
}

function nodeText(node: MdNode, parent: MdNode): string {
  if (DROPPED_NODES.has(node.type)) {
    return '';
  }
  if (node.type === 'html') {
    return htmlText(node, parent);
  }
  if (node.type === 'text' || node.type === 'inlineCode') {
    return node.value ?? '';
  }
  if (node.type === 'image' || node.type === 'imageReference') {
    return node.alt ?? '';
  }
  if (node.type === 'break') {
    return ' ';
  }
  if (node.type === 'listItem') {
    return childrenText(node, ' ').trimStart();
  }
  return childrenText(node, BLOCK_CONTAINERS.has(node.type) ? ' ' : '');
}

function childrenText(node: MdNode, separator: string): string {
  return (node.children ?? []).map((child) => nodeText(child, node)).join(separator);
}
