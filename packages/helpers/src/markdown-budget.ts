/**
 * The Markdown budget (MMR-993): the shapes a description may not take
 * because the GFM parser behind the console's renderer slows down or fails on
 * them (MMR-s215). Blocks nested deeper than {@link MARKDOWN_NESTING_LIMIT}
 * cost the parser time that grows with the square of their depth, and a few
 * thousand levels crash it; link and footnote definitions past
 * {@link MARKDOWN_DEFINITION_LIMIT} are resolved across the whole text. Both
 * limits sit far above anything written by hand.
 *
 * {@link markdownExcess} reads the text once, line by line, without parsing
 * it, so it is cheap to run on input of any size before anything expensive
 * does. It reads the block structure as CommonMark does closely enough to
 * count containers: quotes, list items, and footnote definitions, whether
 * marked on one line or continued by indentation, with fenced and indented
 * code left alone. Where it approximates, it may count a container the parser
 * would not open, never the reverse for the reported shapes.
 */

/** The deepest a line's blocks may nest: quotes, list items, and footnote definitions together. */
export const MARKDOWN_NESTING_LIMIT = 32;

/** The most link-reference and footnote definitions one text may hold. */
export const MARKDOWN_DEFINITION_LIMIT = 1000;

/** How a text exceeds the budget: the first line nested too deep, or too many definitions. */
export type MarkdownExcess =
  | { kind: 'nesting'; limit: number; line: number }
  | { kind: 'definitions'; count: number; limit: number };

/** An open container: a quote, or a list item or footnote definition whose content starts at `content`. */
type Container = { kind: 'quote' } | { kind: 'item'; content: number };

/** An open code fence: its marker, its length, and how many containers hold it. */
type Fence = { marker: string; length: number; depth: number };

/**
 * A definition's label and colon at a block's start. A label holds no
 * unescaped bracket and is at most 999 characters, so each scan stops early.
 */
const DEFINITION = /\[((?:[^[\]\\]|\\[\s\S]){1,999})\]:/y;

const ORDERED_MARKER = /\d{1,9}[.)]/y;

const FENCE_OPEN = /(`{3,}|~{3,})/y;

/** Where a scan of one line stands: the index, its column, and the column the containers have consumed. */
type Cursor = { index: number; column: number; base: number };

function isSpace(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

/** The cursor at the first non-space character from `at`, tabs stopping every four columns. */
function skipSpaces(line: string, at: Cursor): Cursor {
  let { index, column } = at;
  while (isSpace(line[index])) {
    column = line[index] === '\t' ? column + 4 - (column % 4) : column + 1;
    index += 1;
  }
  return { base: at.base, column, index };
}

/**
 * The starts from which the rest of a line is a thematic break (one of `-`,
 * `*`, or `_` three or more times, and spaces), as the first and last such
 * index, or `undefined` when no tail of the line is one. Found in one pass
 * from the line's end, so checking each list marker against it costs nothing.
 */
function thematicBreakStarts(line: string): { first: number; last: number } | undefined {
  let index = line.length - 1;
  while (isSpace(line[index])) {
    index -= 1;
  }
  const marker = line[index];
  if (marker !== '-' && marker !== '*' && marker !== '_') {
    return undefined;
  }
  let count = 0;
  let last = -1;
  for (; index >= 0 && (line[index] === marker || isSpace(line[index])); index -= 1) {
    if (line[index] === marker) {
      count += 1;
      if (count === 3) {
        last = index;
      }
    }
  }
  return count >= 3 ? { first: index + 1, last } : undefined;
}

/** Whether a fence's closing line ends it: the same marker, at least as long, and nothing after. */
function closesFence(rest: string, fence: Fence): boolean {
  const run = /^(`+|~+)[ \t]*$/.exec(rest)?.[1];
  return run !== undefined && run.startsWith(fence.marker) && run.length >= fence.length;
}

/**
 * How a Markdown text exceeds the budget, or `undefined` when it is within it.
 * Nesting is checked line by line and reports the first line nested past the limit;
 * definitions are counted across the whole text.
 */
export function markdownExcess(source: string): MarkdownExcess | undefined {
  // CommonMark recognizes CR, LF and CRLF. Keep definition offsets on the same text.
  const markdown = source.replace(/\r\n?/g, '\n');
  const stack: Container[] = [];
  let fence: Fence | undefined;
  let definitions = 0;
  let lineNumber = 0;
  let lineStart = 0;
  while (lineStart <= markdown.length) {
    const newline = markdown.indexOf('\n', lineStart);
    const lineEnd = newline === -1 ? markdown.length : newline;
    const line = markdown.slice(lineStart, lineEnd);
    lineNumber += 1;
    const blank = line.trim() === '';
    const thematicBreak = thematicBreakStarts(line);
    let cursor: Cursor = { base: 0, column: 0, index: 0 };

    // Continue the containers the line keeps open.
    let kept = 0;
    for (const container of stack) {
      const next = skipSpaces(line, cursor);
      if (container.kind === 'item') {
        if (!blank && next.column < container.content) {
          break;
        }
        cursor.base = container.content;
      } else {
        if (next.column - cursor.base > 3 || line[next.index] !== '>') {
          break;
        }
        cursor = afterQuote(line, { ...next, column: next.column + 1, index: next.index + 1 });
      }
      kept += 1;
    }
    stack.length = kept;

    if (fence !== undefined) {
      if (kept < fence.depth) {
        fence = undefined;
      } else {
        const next = skipSpaces(line, cursor);
        if (next.column - cursor.base <= 3 && closesFence(line.slice(next.index), fence)) {
          fence = undefined;
        }
        lineStart = lineEnd + 1;
        continue;
      }
    }

    // Open the containers the line starts, then a fence or a definition. One
    // past the limit settles the line, so no line costs more than that many steps.
    while (stack.length <= MARKDOWN_NESTING_LIMIT) {
      const next = skipSpaces(line, cursor);
      if (next.index >= line.length || next.column - cursor.base > 3) {
        break;
      }
      const char = line[next.index];
      if (char === '>') {
        stack.push({ kind: 'quote' });
        cursor = afterQuote(line, { ...next, column: next.column + 1, index: next.index + 1 });
        continue;
      }
      if (
        thematicBreak !== undefined &&
        next.index >= thematicBreak.first &&
        next.index <= thematicBreak.last
      ) {
        break;
      }
      const markerLength = listMarkerLength(line, next.index);
      if (markerLength > 0) {
        const after = skipSpaces(line, {
          base: 0,
          column: next.column + markerLength,
          index: next.index + markerLength,
        });
        const gap = after.column - (next.column + markerLength);
        const empty = after.index >= line.length;
        const content = empty || gap > 4 ? next.column + markerLength + 1 : after.column;
        stack.push({ content, kind: 'item' });
        if (!empty && gap > 4) {
          break;
        }
        cursor = { ...after, base: content };
        continue;
      }
      DEFINITION.lastIndex = lineStart + next.index;
      const definition = DEFINITION.exec(markdown);
      if (definition !== null) {
        definitions += 1;
        if (definition[1]?.startsWith('^') !== true || definition[0].includes('\n')) {
          break;
        }
        // A footnote definition holds blocks; its continuation lines are indented four.
        stack.push({ content: next.column + 4, kind: 'item' });
        // GFM consumes all separator whitespace after the opening colon.
        const after = skipSpaces(line, {
          base: 0,
          column: next.column + definition[0].length,
          index: next.index + definition[0].length,
        });
        cursor = { ...after, base: after.column };
        continue;
      }
      FENCE_OPEN.lastIndex = next.index;
      const opened = FENCE_OPEN.exec(line)?.[1];
      const info = opened === undefined ? '' : line.slice(next.index + opened.length);
      if (opened !== undefined && !(opened.startsWith('`') && info.includes('`'))) {
        fence = { depth: stack.length, length: opened.length, marker: opened[0] ?? '`' };
      }
      break;
    }

    if (stack.length > MARKDOWN_NESTING_LIMIT) {
      return { kind: 'nesting', limit: MARKDOWN_NESTING_LIMIT, line: lineNumber };
    }
    lineStart = lineEnd + 1;
  }
  if (definitions > MARKDOWN_DEFINITION_LIMIT) {
    return { count: definitions, kind: 'definitions', limit: MARKDOWN_DEFINITION_LIMIT };
  }
  return undefined;
}

/**
 * A quote consumes one optional column after its marker. A tab advances to
 * the next tab stop, leaving any further columns as content indentation.
 */
function afterQuote(line: string, at: Cursor): Cursor {
  const char = line[at.index];
  const step = isSpace(char) ? 1 : 0;
  const base = at.column + step;
  const column = char === '\t' ? at.column + 4 - (at.column % 4) : base;
  return { base, column, index: at.index + step };
}

/** The length of the list marker at `index`, followed by a space or the line's end, or 0. */
function listMarkerLength(line: string, index: number): number {
  let length = 0;
  const char = line[index];
  if (char === '-' || char === '*' || char === '+') {
    length = 1;
  } else {
    ORDERED_MARKER.lastIndex = index;
    length = ORDERED_MARKER.exec(line)?.[0].length ?? 0;
  }
  if (length === 0) {
    return 0;
  }
  const after = line[index + length];
  return after === undefined || isSpace(after) ? length : 0;
}

/**
 * What exceeds the budget, as the clause after a field's name: "description
 * nests quotes, lists, or footnotes more than 32 levels deep on line 3".
 */
export function describeMarkdownExcess(excess: MarkdownExcess): string {
  if (excess.kind === 'nesting') {
    return `nests quotes, lists, or footnotes more than ${excess.limit} levels deep on line ${excess.line}`;
  }
  return `holds ${excess.count.toLocaleString('en-US')} link and footnote definitions, more than ${excess.limit.toLocaleString('en-US')}`;
}
