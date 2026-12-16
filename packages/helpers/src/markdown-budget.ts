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
 * marked on one line or continued by indentation. It also tracks the leaf
 * block each line leaves open, because that decides how the next line reads:
 * fenced code and HTML blocks hide markers; an open paragraph keeps a
 * later-numbered or empty list item, a lone tag, or indented text from
 * starting a block, and carries lazy continuation lines; and indented code
 * keeps the same list items from starting (MMR-1029, MMR-1034).
 * Where it approximates, it may count a container the parser would not open,
 * never the reverse for the reported shapes. A parity test in the console's
 * tests checks that against the renderer's parser over fixed combinations of
 * the lines that change how later lines read.
 */

/** The deepest a line's blocks may nest: quotes, list items, and footnote definitions together. */
export const MARKDOWN_NESTING_LIMIT = 32;

/** The most link-reference and footnote definitions one text may hold. */
export const MARKDOWN_DEFINITION_LIMIT = 1000;

/** How a text exceeds the budget: the first line nested too deep, or too many definitions. */
export type MarkdownExcess =
  | { kind: 'nesting'; limit: number; line: number }
  | { kind: 'definitions'; count: number; limit: number };

/**
 * An open container: a quote, or a list item or footnote definition whose
 * content starts `offset` columns past the content of the container around it.
 */
type Container = { kind: 'quote' } | { footnote: boolean; kind: 'item'; offset: number };

/**
 * The leaf block the innermost container holds open after a line, as far as
 * it decides how the next line reads:
 * - a paragraph, with the cells its latest line would give a table header,
 *   and whether it holds only link definitions, which no setext underline closes;
 * - indented code, which like a paragraph keeps some blocks from starting
 *   after it, even across blank lines;
 * - a GFM table, whose rows let any block start after them;
 * - a code fence (its marker and length) or an HTML block with the condition
 *   that ends it, which hold raw lines until they end or a container around
 *   them closes.
 */
type Leaf =
  | { cells: number | undefined; definitionsOnly: boolean; kind: 'paragraph' }
  | { kind: 'indented' }
  | { kind: 'table' }
  | { kind: 'fence'; length: number; marker: string }
  | { end: RegExp | 'blank'; kind: 'html' };

/** A leaf that takes lines raw. */
type RawLeaf = Extract<Leaf, { kind: 'fence' | 'html' }>;

/**
 * A definition's label and colon at a block's start. A label holds no
 * unescaped bracket and is at most 999 characters, so each scan stops early.
 */
const DEFINITION = /\[((?:[^[\]\\]|\\[\s\S]){1,999})\]:/y;

/** A footnote's label: a caret, then at least one character and no whitespace. */
const FOOTNOTE_LABEL = /^\^[^ \t\n]+$/;

const ORDERED_MARKER = /(\d{1,9})[.)]/y;

const FENCE_OPEN = /(`{3,}|~{3,})/y;

const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/;

const SETEXT_UNDERLINE = /^(?:=+|-+)[ \t]*$/;

/** HTML blocks of CommonMark kinds 1 to 5: a start and what a later or the same line must contain to end it. */
const RAW_HTML_BLOCKS: { end: RegExp; start: RegExp }[] = [
  {
    end: /<\/(?:pre|script|style|textarea)>/i,
    start: /^<(?:pre|script|style|textarea)(?:[ \t>]|$)/i,
  },
  { end: /-->/, start: /^<!--/ },
  { end: /\]\]>/, start: /^<!\[CDATA\[/ },
  { end: />/, start: /^<![A-Za-z]/ },
  { end: /\?>/, start: /^<\?/ },
];

/** Kind 6: a block-level tag name, opened or closed, which ends at a blank line. */
const BLOCK_TAG_HTML =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[ \t>]|\/>|$)/i;

/**
 * Kind 7: one complete open or closing tag and nothing else on the line. An
 * open tag with a raw-text name is kind 1 instead; a closing one is kind 7.
 * It ends at a blank line and cannot interrupt a paragraph.
 */
const LONE_TAG_HTML =
  /^(?:<(?!(?:pre|script|style|textarea)(?:[ \t/>]|$))[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \t]*=[ \t]*(?:[^ \t"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$/i;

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
function closesFence(rest: string, fence: { length: number; marker: string }): boolean {
  const run = /^(`+|~+)[ \t]*$/.exec(rest)?.[1];
  return run !== undefined && run.startsWith(fence.marker) && run.length >= fence.length;
}

/**
 * Continue the containers a line keeps open, from the outermost: a quote by
 * its marker, a list item or footnote definition by indentation past the
 * container around it, or a blank line. Returns how many continue and the
 * cursor after their markers.
 */
function continueContainers(
  line: string,
  stack: Container[],
  blank: boolean,
): { cursor: Cursor; kept: number } {
  let cursor: Cursor = { base: 0, column: 0, index: 0 };
  let kept = 0;
  let footnoteIndented = false;
  for (const container of stack) {
    const next = skipSpaces(line, cursor);
    if (container.kind === 'item') {
      const content = cursor.base + container.offset;
      // GFM continues a footnote nested in one that took its indent from this
      // line with no further indent, reading the outer indent as its own.
      const sharesIndent = container.footnote && footnoteIndented && next.column === cursor.base;
      if (!blank && next.column < content && !sharesIndent) {
        break;
      }
      footnoteIndented = container.footnote && !blank;
      cursor.base = sharesIndent ? cursor.base : content;
    } else {
      footnoteIndented = false;
      if (next.column - cursor.base > 3 || line[next.index] !== '>') {
        break;
      }
      cursor = afterQuote(line, { ...next, column: next.column + 1, index: next.index + 1 });
    }
    kept += 1;
  }
  return { cursor, kept };
}

/**
 * The leaf an open fence or HTML block holds after one more raw line, every
 * container around it continued: the same block, or none when the line ends it.
 */
function continueRawLeaf(leaf: RawLeaf, line: string, cursor: Cursor): Leaf | undefined {
  const next = skipSpaces(line, cursor);
  const rest = line.slice(next.index);
  if (leaf.kind === 'fence') {
    return next.column - cursor.base <= 3 && closesFence(rest, leaf) ? undefined : leaf;
  }
  if (leaf.end === 'blank') {
    return rest === '' ? undefined : leaf;
  }
  return leaf.end.test(rest) ? undefined : leaf;
}

/**
 * The cells a line would give a GFM table header: the segments between
 * unescaped pipes, without an outer pipe's empty edge. A pipe inside a code
 * span still divides cells. `undefined` when the line cannot head a table.
 */
function tableHeadCells(text: string): number | undefined {
  if (/^\|[ \t]*$/.test(text)) {
    return undefined;
  }
  let cells = 1;
  let lastHasContent = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\' && (text[index + 1] === '|' || text[index + 1] === '\\')) {
      lastHasContent = true;
      index += 1;
    } else if (char === '|') {
      cells += 1;
      lastHasContent = false;
    } else if (!isSpace(char)) {
      lastHasContent = true;
    }
  }
  // An outer pipe opens or closes the row rather than dividing two cells.
  if (text.startsWith('|')) {
    cells -= 1;
  }
  if (cells > 1 && !lastHasContent) {
    cells -= 1;
  }
  return cells;
}

const DELIMITER_CELL = /^[ \t]*:?-+:?[ \t]*$/;

const SPACES = /^[ \t]*$/;

/**
 * The cells of a GFM table delimiter row, which needs a pipe or a colon, or
 * `undefined` when the line is not one. Each cell is checked on its own, so
 * the time stays linear in the line's length.
 */
function delimiterRowCells(text: string): number | undefined {
  if (!text.includes('|') && !text.includes(':')) {
    return undefined;
  }
  const cells = text.split('|');
  // An outer pipe opens or closes the row rather than dividing two cells. As
  // in the table tokenizer, only spaces and tabs are blank; U+00A0 is content.
  if (cells.length > 1 && SPACES.test(cells[0] ?? '')) {
    cells.shift();
  }
  if (cells.length > 1 && SPACES.test(cells.at(-1) ?? '')) {
    cells.pop();
  }
  return cells.every((cell) => DELIMITER_CELL.test(cell)) ? cells.length : undefined;
}

/**
 * The HTML block a line's content starts, or `undefined`. A lone tag (kind 7)
 * starts none where an open paragraph would take the line instead. A kind
 * that ends on its own start line leaves no block open, reported as `null`.
 */
function htmlBlockStart(
  rest: string,
  loneTagKept: boolean,
): { end: RegExp | 'blank'; kind: 'html' } | null | undefined {
  if (!rest.startsWith('<')) {
    return undefined;
  }
  for (const block of RAW_HTML_BLOCKS) {
    if (block.start.test(rest)) {
      return block.end.test(rest.slice(1)) ? null : { end: block.end, kind: 'html' };
    }
  }
  if (BLOCK_TAG_HTML.test(rest) || (!loneTagKept && LONE_TAG_HTML.test(rest))) {
    return { end: 'blank', kind: 'html' };
  }
  return undefined;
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
  let leaf: Leaf | undefined;
  let definitions = 0;
  let lineNumber = 0;
  let lineStart = 0;
  while (lineStart <= markdown.length) {
    const newline = markdown.indexOf('\n', lineStart);
    const lineEnd = newline === -1 ? markdown.length : newline;
    const line = markdown.slice(lineStart, lineEnd);
    const at = lineStart;
    lineNumber += 1;
    lineStart = lineEnd + 1;
    // Only spaces and tabs make a blank line; U+00A0 and other Unicode spaces are text.
    const blank = SPACES.test(line);
    const { cursor: continued, kept } = continueContainers(line, stack, blank);

    // A fence or HTML block takes the line raw while every container around it continues.
    if (leaf?.kind === 'fence' || leaf?.kind === 'html') {
      if (kept === stack.length) {
        leaf = continueRawLeaf(leaf, line, continued);
        continue;
      }
      leaf = undefined;
    }

    // A paragraph or indented code that every container continues keeps some
    // blocks from starting; a paragraph a container dropped may take the line lazily.
    const dropped = stack.splice(kept);
    const paragraphOpen = leaf?.kind === 'paragraph';
    const interrupting =
      dropped.length === 0 && (leaf?.kind === 'paragraph' || leaf?.kind === 'indented');
    const tableOpen = leaf?.kind === 'table' && dropped.length === 0;
    const leafBefore = leaf;
    const thematicBreak = thematicBreakStarts(line);
    let cursor = continued;
    let codeInItem = false;
    let paragraphText = false;

    // Open the containers the line starts. One past the limit settles the
    // line, so no line costs more than that many steps.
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
      const marker = listMarker(line, next.index);
      if (marker !== undefined) {
        const after = skipSpaces(line, {
          base: 0,
          column: next.column + marker.length,
          index: next.index + marker.length,
        });
        const empty = after.index >= line.length;
        // An empty item, or a numbered one not starting at 1, cannot interrupt a
        // paragraph, even behind a container this line opens first.
        if (interrupting && (empty || (marker.start ?? 1) !== 1)) {
          paragraphText = true;
          break;
        }
        const gap = after.column - (next.column + marker.length);
        const content = empty || gap > 4 ? next.column + marker.length + 1 : after.column;
        stack.push({ footnote: false, kind: 'item', offset: content - cursor.base });
        if (!empty && gap > 4) {
          codeInItem = true;
          break;
        }
        cursor = { ...after, base: content };
        continue;
      }
      DEFINITION.lastIndex = at + next.index;
      // A footnote label is not empty and holds no whitespace; GFM reads any
      // other `[^…]:` as a link definition.
      const [footnote, label] = DEFINITION.exec(markdown) ?? [];
      if (footnote !== undefined && label !== undefined && FOOTNOTE_LABEL.test(label)) {
        definitions += 1;
        // A footnote definition holds blocks; its continuation lines are indented
        // four past the container around it, however far its marker was indented.
        stack.push({ footnote: true, kind: 'item', offset: 4 });
        // GFM consumes all separator whitespace after the opening colon.
        const after = skipSpaces(line, {
          base: 0,
          column: next.column + footnote.length,
          index: next.index + footnote.length,
        });
        cursor = { ...after, base: after.column };
        continue;
      }
      break;
    }

    if (stack.length > MARKDOWN_NESTING_LIMIT) {
      return { kind: 'nesting', limit: MARKDOWN_NESTING_LIMIT, line: lineNumber };
    }
    // What the rest of the line starts, or continues, inside the containers.
    const opensNone = stack.length === kept;
    const continuable = paragraphOpen && opensNone;
    const next = skipSpaces(line, cursor);
    const rest = line.slice(next.index);
    const indented = codeInItem || next.column - cursor.base > 3;
    leaf = undefined;
    if (rest === '') {
      // Indented code may go on after blank lines, and still holds its place until it ends.
      if (interrupting && opensNone && leafBefore?.kind === 'indented') {
        leaf = leafBefore;
      }
      continue;
    }
    const paragraph = leafBefore?.kind === 'paragraph' ? leafBefore : undefined;
    if (interrupting && continuable && !indented && paragraph !== undefined) {
      // A setext underline closes a paragraph with text in it; a delimiter row
      // matching its latest line's cells turns that line into a table header.
      if (!paragraph.definitionsOnly && SETEXT_UNDERLINE.test(rest)) {
        continue;
      }
      if (paragraph.cells !== undefined && delimiterRowCells(rest) === paragraph.cells) {
        leaf = { kind: 'table' };
        continue;
      }
    }
    if (paragraphText || (indented && continuable)) {
      stack.push(...dropped);
      // An indented line continues the paragraph but cannot head a table.
      const cells = indented ? undefined : tableHeadCells(rest);
      leaf = { cells, definitionsOnly: false, kind: 'paragraph' };
      continue;
    }
    if (indented) {
      // Indented code starting on a line that closed a container, and opened
      // none, ends with that line in the parser, keeping nothing from starting.
      leaf = dropped.length > 0 && opensNone ? undefined : { kind: 'indented' };
      continue;
    }
    const breaks =
      thematicBreak !== undefined &&
      next.index >= thematicBreak.first &&
      next.index <= thematicBreak.last;
    if (breaks || ATX_HEADING.test(rest)) {
      continue;
    }
    FENCE_OPEN.lastIndex = next.index;
    const opened = FENCE_OPEN.exec(line)?.[1];
    if (
      opened !== undefined &&
      !(opened.startsWith('`') && rest.slice(opened.length).includes('`'))
    ) {
      leaf = { kind: 'fence', length: opened.length, marker: opened[0] ?? '`' };
      continue;
    }
    const html = htmlBlockStart(rest, continuable);
    if (html !== undefined) {
      leaf = html ?? undefined;
      continue;
    }
    DEFINITION.lastIndex = at + next.index;
    const isDefinition = DEFINITION.test(markdown);
    if (isDefinition) {
      definitions += 1;
    }
    // Text: a table row, or a line that continues the open paragraph (lazily
    // keeping any container this line did not continue), or starts one.
    if (tableOpen && opensNone) {
      leaf = { kind: 'table' };
      continue;
    }
    if (continuable) {
      stack.push(...dropped);
    }
    const definitionsOnly = isDefinition && (!continuable || paragraph?.definitionsOnly === true);
    leaf = { cells: tableHeadCells(rest), definitionsOnly, kind: 'paragraph' };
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

/**
 * The list marker at `index`, followed by a space or the line's end: its
 * length and, for an ordered marker, the number it starts at.
 */
function listMarker(line: string, index: number): { length: number; start?: number } | undefined {
  const char = line[index];
  let marker: { length: number; start?: number } | undefined;
  if (char === '-' || char === '*' || char === '+') {
    marker = { length: 1 };
  } else {
    ORDERED_MARKER.lastIndex = index;
    const ordered = ORDERED_MARKER.exec(line);
    if (ordered !== null) {
      marker = { length: ordered[0].length, start: Number(ordered[1]) };
    }
  }
  if (marker === undefined) {
    return undefined;
  }
  const after = line[index + marker.length];
  return after === undefined || isSpace(after) ? marker : undefined;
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
