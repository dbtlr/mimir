/*
 * A question note split into the walkthrough's steps (ADR 0019, MMR-958
 * refinement: The steps). Each top-level item of a Markdown list, numbered or
 * bulleted and outside a block quote, is one step; a line that continues an
 * item, and a list nested under it, belong to it. The rest of the note is its
 * context. As in Markdown, only a bullet or a list numbered from 1 interrupts a
 * paragraph, and a tab after a marker widens to the next tab stop. Pure, so
 * the split is tested without rendering.
 */

/**
 * A question note's steps, in order, and its context; null when it has none
 * worth showing. `columns` holds each step's text column in the note: a tab a
 * step keeps was read from there, so it keeps its width only where the step's
 * text starts at that column modulo four. A note with no list item is its own
 * step, at column 0.
 */
export type SplitQuestion = {
  steps: [string, ...string[]];
  columns: number[];
  context: string | null;
};

/** A list item's marker at the start of a tab-expanded line: up to three spaces, a bullet or a number, then spaces or the line's end. */
const MARKER = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)/u;
/** A line's leading whitespace, and a possible marker with the whitespace after it: the part whose tabs widen to tab stops. */
const PREFIX = /^[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?/u;
/** A thematic break, which a bullet's characters can also spell. */
const BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/u;
/** An ATX heading. */
const HEADING = /^ {0,3}#{1,6}(\s|$)/u;
/** The `=` underline that turns the paragraph above it into a heading. BREAK handles three or more dashes. */
const SETEXT_UNDERLINE = /^ {0,3}=+[ \t]*$/u;
/** A fence that opens or closes a code block; a backtick fence's info string holds no backtick. */
export const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/u;

/**
 * Whether a line closes the code block a fence run opened: a fence of the same
 * character, at least as long, with nothing after it but spaces.
 */
export function closesFence(line: string, opener: string): boolean {
  const run = /^ {0,3}(`{3,}|~{3,})[ \t]*$/u.exec(line)?.[1];
  return run !== undefined && run.startsWith(opener.charAt(0)) && run.length >= opener.length;
}

/**
 * A line with each tab in its indent, and in the gap after a list marker,
 * widened to the next tab stop of four columns, so a line's indent and an
 * item's text column are counts of spaces.
 */
function expandIndent(line: string): string {
  const prefix = PREFIX.exec(line)?.[0] ?? '';
  let expanded = '';
  for (const char of prefix) {
    expanded += char === '\t' ? ' '.repeat(4 - (expanded.length % 4)) : char;
  }
  return expanded + line.slice(prefix.length);
}

function indentOf(line: string): number {
  return /^ */u.exec(line)?.[0].length ?? 0;
}

const isBlank = (line: string) => line.trim() === '';

/**
 * The item a line opens: where its text starts, and that text; undefined when
 * the line opens none. A line that would otherwise continue an open paragraph
 * opens only a bullet or a list numbered from 1, and never an empty item.
 */
function openedItem(
  raw: string,
  interruptsParagraph = false,
): { column: number; text: string } | undefined {
  const line = expandIndent(raw);
  if (BREAK.test(line)) {
    return undefined;
  }
  const match = MARKER.exec(line);
  if (match === null) {
    return undefined;
  }
  const [whole, indent = '', marker = '', gap = ''] = match;
  // Five or more spaces after the marker start indented code: the item's text is one space in.
  const column = indent.length + marker.length + (gap.length > 4 ? 1 : Math.max(gap.length, 1));
  const text = line.slice(Math.min(whole.length, column));
  const ordered = /^\d/u.test(marker);
  if (interruptsParagraph && (isBlank(text) || (ordered && Number.parseInt(marker, 10) !== 1))) {
    return undefined;
  }
  return { column, text };
}

/**
 * Whether a context line leaves an ordinary paragraph open, which a later
 * line may continue: text outside a code block, not a heading or the
 * underline that makes one, a thematic break, a block quote, or indented code.
 */
function leavesParagraphOpen(line: string, paragraphOpen: boolean): boolean {
  return !(
    isBlank(line) ||
    HEADING.test(line) ||
    (paragraphOpen && SETEXT_UNDERLINE.test(line)) ||
    BREAK.test(line) ||
    line.trimStart().startsWith('>') ||
    (!paragraphOpen && indentOf(line) >= 4)
  );
}

/** Blank lines at either end dropped. */
function trimBlankEnds(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && isBlank(lines[start]!)) {
    start += 1;
  }
  while (end > start && isBlank(lines[end - 1]!)) {
    end -= 1;
  }
  return lines.slice(start, end);
}

/** Context worth showing: not empty, and not a lone lead-in line such as "Open:". */
function shownContext(lines: readonly string[]): string | null {
  const text = trimBlankEnds(lines).join('\n');
  if (text === '' || (!text.includes('\n') && text.trimEnd().endsWith(':'))) {
    return null;
  }
  return text;
}

type OpenItem = { column: number; lines: string[]; blanks: number; fence: string | null };

function startItem({ column, text }: { column: number; text: string }): OpenItem {
  return { blanks: 0, column, fence: FENCE.exec(text)?.[1] ?? null, lines: [text] };
}

/** Strip the item's columns, preserving literal code tabs beyond that boundary. */
function codeLine(raw: string, columns: number): string {
  let at = 0;
  let width = 0;
  while (width < columns) {
    width += raw[at] === '\t' ? 4 - (width % 4) : 1;
    at += 1;
  }
  return ' '.repeat(width - columns) + raw.slice(at);
}

/**
 * Splits a question note into steps and context. A note with no list item is
 * one step, the whole note, with no context.
 */
export function splitQuestion(note: string): SplitQuestion {
  const steps: string[] = [];
  const columns: number[] = [];
  const context: string[] = [];
  let item: OpenItem | null = null;
  // The run of the fence that opened the code block the line is in; null outside one.
  let fence: string | null = null;
  // Whether the context's last line is in an ordinary paragraph, which only some items may interrupt.
  let paragraphOpen = false;

  const close = () => {
    if (item !== null) {
      steps.push(trimBlankEnds(item.lines).join('\n'));
      columns.push(item.column);
      // The list leaves one blank line in the context it parted, not one per line it held.
      const last = context.at(-1);
      if (item.blanks > 0 && last !== undefined && !isBlank(last)) {
        context.push('');
      }
      item = null;
    }
  };

  for (const raw of note.split(/\r?\n/u)) {
    const line = expandIndent(raw);
    if (item !== null) {
      const open: OpenItem = item;
      if (isBlank(line)) {
        open.blanks += 1;
        continue;
      }
      const indent = indentOf(line);
      // An indented line continues the item, across blank lines: more text, or a nested list.
      if (indent >= open.column) {
        // A loop, not a spread: a pasted run of blank lines can outgrow a call's argument limit.
        for (let blank = 0; blank < open.blanks; blank += 1) {
          open.lines.push('');
        }
        const rest = line.slice(open.column);
        if (open.fence !== null) {
          open.lines.push(codeLine(raw, open.column));
          if (closesFence(rest, open.fence)) {
            open.fence = null;
          }
        } else {
          open.fence = FENCE.exec(rest)?.[1] ?? null;
          open.lines.push(indent >= open.column + 4 ? codeLine(raw, open.column) : rest);
        }
        open.blanks = 0;
        continue;
      }
      const next = openedItem(line);
      if (next !== undefined) {
        close();
        item = startItem(next);
        continue;
      }
      // A lazy line, straight after the item's text, continues it too, unless it opens another block.
      if (
        open.blanks === 0 &&
        !line.trimStart().startsWith('>') &&
        !FENCE.test(line) &&
        !BREAK.test(line) &&
        !HEADING.test(line)
      ) {
        open.lines.push(line.trimStart());
        continue;
      }
      close();
    }
    // Whether the line is in a code block, or opens or closes one.
    let code = fence !== null;
    if (fence === null) {
      fence = FENCE.exec(line)?.[1] ?? null;
      code = fence !== null;
    } else if (closesFence(line, fence)) {
      fence = null;
    }
    const opened = code ? undefined : openedItem(line, paragraphOpen);
    if (opened === undefined) {
      context.push(raw);
      paragraphOpen = !code && leavesParagraphOpen(line, paragraphOpen);
    } else {
      item = startItem(opened);
      paragraphOpen = false;
    }
  }
  close();

  const [first, ...rest] = steps;
  if (first === undefined) {
    return { columns: [0], context: null, steps: [note.trim()] };
  }
  return { columns, context: shownContext(context), steps: [first, ...rest] };
}

/**
 * A step's heading, its first paragraph up to a nested list, and the detail
 * that follows it, shown under the heading; null when there is none.
 */
export function stepHeading(step: string): { heading: string; detail: string | null } {
  const lines = step.split('\n');
  const end = lines.findIndex(
    (line, index) =>
      index > 0 && (isBlank(line) || openedItem(line, true) !== undefined || FENCE.test(line)),
  );
  if (end === -1) {
    return { detail: null, heading: step };
  }
  const detail = trimBlankEnds(lines.slice(end)).join('\n');
  return { detail: detail === '' ? null : detail, heading: lines.slice(0, end).join('\n') };
}
