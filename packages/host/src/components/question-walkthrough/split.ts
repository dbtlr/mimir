/*
 * A question note split into the walkthrough's steps (ADR 0019, MMR-958
 * refinement: The steps). Each top-level item of a Markdown list, numbered or
 * bulleted and outside a block quote, is one step; a line that continues an
 * item, and a list nested under it, belong to it. The rest of the note is its
 * context. Pure, so the split is tested without rendering.
 */

/** A question note's steps, in order, and its context; null when it has none worth showing. */
export type SplitQuestion = { steps: [string, ...string[]]; context: string | null };

/** A list item's marker at the start of a line: up to three spaces, a bullet or a number, then a space or the line's end. */
const MARKER = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)/u;
/** A thematic break, which a bullet's characters can also spell. */
const BREAK = /^ {0,3}([-*_])(?: *\1){2,} *$/u;
/** An ATX heading. */
const HEADING = /^ {0,3}#{1,6}(\s|$)/u;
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

/** Leading tabs as four columns each, so a line's indent is a count of spaces. */
function expandIndent(line: string): string {
  const indent = /^[ \t]*/u.exec(line)?.[0] ?? '';
  return indent.replaceAll('\t', '    ') + line.slice(indent.length);
}

function indentOf(line: string): number {
  return /^ */u.exec(line)?.[0].length ?? 0;
}

const isBlank = (line: string) => line.trim() === '';

/** The item a line opens: where its text starts, and that text; undefined when the line opens none. */
function openedItem(line: string): { column: number; text: string } | undefined {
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
  return { column, text: line.slice(Math.min(whole.length, column)) };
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

type OpenItem = { column: number; lines: string[]; blanks: number };

/**
 * Splits a question note into steps and context. A note with no list item is
 * one step, the whole note, with no context.
 */
export function splitQuestion(note: string): SplitQuestion {
  const steps: string[] = [];
  const context: string[] = [];
  let item: OpenItem | null = null;
  // The run of the fence that opened the code block the line is in; null outside one.
  let fence: string | null = null;

  const close = () => {
    if (item !== null) {
      steps.push(trimBlankEnds(item.lines).join('\n'));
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
        open.lines.push(line.slice(open.column));
        open.blanks = 0;
        continue;
      }
      const next = openedItem(line);
      if (next !== undefined) {
        close();
        item = { blanks: 0, column: next.column, lines: [next.text] };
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
    if (fence === null) {
      fence = FENCE.exec(line)?.[1] ?? null;
    } else if (closesFence(line, fence)) {
      fence = null;
    }
    const opened = fence === null ? openedItem(line) : undefined;
    if (opened === undefined) {
      context.push(raw);
    } else {
      item = { blanks: 0, column: opened.column, lines: [opened.text] };
    }
  }
  close();

  const [first, ...rest] = steps;
  if (first === undefined) {
    return { context: null, steps: [note.trim()] };
  }
  return { context: shownContext(context), steps: [first, ...rest] };
}

/**
 * A step's heading, its first paragraph up to a nested list, and the detail
 * that follows it, shown under the heading; null when there is none.
 */
export function stepHeading(step: string): { heading: string; detail: string | null } {
  const lines = step.split('\n');
  const end = lines.findIndex(
    (line, index) =>
      index > 0 && (isBlank(line) || openedItem(line) !== undefined || FENCE.test(line)),
  );
  if (end === -1) {
    return { detail: null, heading: step };
  }
  const detail = trimBlankEnds(lines.slice(end)).join('\n');
  return { detail: detail === '' ? null : detail, heading: lines.slice(0, end).join('\n') };
}
