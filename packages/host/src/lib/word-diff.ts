/*
 * A word-level comparison of two texts, over words already split and keyed.
 * It knows nothing of Markdown: `wording-marks.ts` reads the words out of a
 * rule and draws the result.
 */

/** A word as the comparison sees it. */
export type DiffWord = {
  /** What makes two words the same: the text, and any formatting that counts. */
  key: string;
  /** The word ends a sentence, or the block that holds it. */
  ends: boolean;
};

/**
 * A stretch of the two texts, as a range of words in each: `kept` when both
 * hold the same words, else what the first text said and the second says in
 * its place. Either side of a changed span can be empty.
 */
export type DiffSpan = {
  kept: boolean;
  before: { from: number; to: number };
  after: { from: number; to: number };
};

/**
 * The most table cells one comparison fills, over all of its parts. Two texts
 * of 1,400 words with no sentence in common fit; past it, a part reads as
 * replaced whole, which is true, and costs nothing.
 */
const CELL_BUDGET = 2_000_000;

type Range = { from: number; to: number };
type Pair = { before: number; after: number };
const sizeOf = ({ from, to }: Range) => to - from;

/** The longest common subsequence of two key lists, as index pairs, or none once the budget is spent. */
function commonPairs(
  before: readonly string[],
  after: readonly string[],
  budget: { cells: number },
): Pair[] {
  const rows = before.length + 1;
  const columns = after.length + 1;
  const cells = rows * columns;
  if (before.length === 0 || after.length === 0 || cells > budget.cells) {
    return [];
  }
  budget.cells -= cells;
  // The budget keeps the shorter side under 1,415 words, so a length fits 16 bits.
  const lengths = new Uint16Array(cells);
  const at = (row: number, column: number) => lengths[row * columns + column] ?? 0;
  for (let row = before.length - 1; row >= 0; row -= 1) {
    for (let column = after.length - 1; column >= 0; column -= 1) {
      lengths[row * columns + column] =
        before[row] === after[column]
          ? at(row + 1, column + 1) + 1
          : Math.max(at(row + 1, column), at(row, column + 1));
    }
  }
  const pairs: Pair[] = [];
  let row = 0;
  let column = 0;
  while (row < before.length && column < after.length) {
    if (before[row] === after[column]) {
      pairs.push({ after: column, before: row });
      row += 1;
      column += 1;
    } else if (at(row + 1, column) >= at(row, column + 1)) {
      row += 1;
    } else {
      column += 1;
    }
  }
  return pairs;
}

/** The sentences of a range of words. */
function sentencesOf(words: readonly DiffWord[], { from, to }: Range): Range[] {
  const sentences: Range[] = [];
  let start = from;
  for (let index = from; index < to; index += 1) {
    if (words[index]?.ends === true || index === to - 1) {
      sentences.push({ from: start, to: index + 1 });
      start = index + 1;
    }
  }
  return sentences;
}

const keysOf = (words: readonly DiffWord[], { from, to }: Range): string[] =>
  words.slice(from, to).map((word) => word.key);

/**
 * The words the two texts share, in order: the same start and end, then whole
 * sentences, then the words between those. Whole sentences first keeps an
 * untouched one from being matched word by word to its neighbours, and makes a
 * long text cheap.
 */
function sharedWords(before: readonly DiffWord[], after: readonly DiffWord[]): Pair[] {
  const pairs: Pair[] = [];
  const shortest = Math.min(before.length, after.length);
  let head = 0;
  while (head < shortest && before[head]?.key === after[head]?.key) {
    pairs.push({ after: head, before: head });
    head += 1;
  }
  let tail = 0;
  while (
    tail < shortest - head &&
    before[before.length - 1 - tail]?.key === after[after.length - 1 - tail]?.key
  ) {
    tail += 1;
  }
  const budget = { cells: CELL_BUDGET };
  const left: Range = { from: head, to: before.length - tail };
  const right: Range = { from: head, to: after.length - tail };
  const sentences = {
    after: sentencesOf(after, right),
    before: sentencesOf(before, left),
  };
  const joined = (words: readonly DiffWord[]) => (sentence: Range) =>
    keysOf(words, sentence).join('\n');
  const anchors = commonPairs(
    sentences.before.map(joined(before)),
    sentences.after.map(joined(after)),
    budget,
  );
  let from = { after: right.from, before: left.from };
  const between = (to: Pair) => {
    const gap = {
      after: { from: from.after, to: to.after },
      before: { from: from.before, to: to.before },
    };
    for (const pair of commonPairs(keysOf(before, gap.before), keysOf(after, gap.after), budget)) {
      pairs.push({ after: gap.after.from + pair.after, before: gap.before.from + pair.before });
    }
  };
  for (const anchor of anchors) {
    const was = sentences.before[anchor.before];
    const is = sentences.after[anchor.after];
    if (was !== undefined && is !== undefined) {
      between({ after: is.from, before: was.from });
      for (let offset = 0; offset < sizeOf(was); offset += 1) {
        pairs.push({ after: is.from + offset, before: was.from + offset });
      }
      from = { after: is.to, before: was.to };
    }
  }
  between({ after: right.to, before: left.to });
  for (let offset = tail; offset > 0; offset -= 1) {
    pairs.push({ after: after.length - offset, before: before.length - offset });
  }
  return pairs;
}

/** Whether a range holds a whole sentence. */
const holdsSentence = (words: readonly DiffWord[], { from, to }: Range): boolean => {
  let start = from === 0 || words[from - 1]?.ends === true;
  for (let index = from; index < to; index += 1) {
    if (words[index]?.ends === true) {
      if (start) {
        return true;
      }
      start = true;
    }
  }
  return false;
};

const changedSize = (span: DiffSpan) => Math.max(sizeOf(span.before), sizeOf(span.after));

/**
 * Two texts as alternating kept and changed spans. A few words that happen to
 * match in the middle of a rewritten passage join it, so a rewrite reads as one
 * passage and not as confetti: kept words are absorbed when there are fewer
 * of them than of the words changed on each side. A whole sentence never is.
 */
export function diffWords(before: readonly DiffWord[], after: readonly DiffWord[]): DiffSpan[] {
  const spans: DiffSpan[] = [];
  const add = (span: DiffSpan) => {
    const last = spans.at(-1);
    if (last?.kept === span.kept) {
      last.before.to = span.before.to;
      last.after.to = span.after.to;
    } else {
      spans.push(span);
    }
    // A changed span that has grown may now outweigh the kept words before it, and those before them.
    for (;;) {
      const [first, kept, latest] = spans.slice(-3);
      if (
        first === undefined ||
        latest === undefined ||
        kept?.kept !== true ||
        sizeOf(kept.before) >= Math.min(changedSize(first), changedSize(latest)) ||
        holdsSentence(before, kept.before)
      ) {
        return;
      }
      spans.splice(-3, 3, {
        after: { from: first.after.from, to: latest.after.to },
        before: { from: first.before.from, to: latest.before.to },
        kept: false,
      });
    }
  };
  let next: Pair = { after: 0, before: 0 };
  const changedUpTo = (to: Pair) => {
    if (to.before > next.before || to.after > next.after) {
      add({
        after: { from: next.after, to: to.after },
        before: { from: next.before, to: to.before },
        kept: false,
      });
    }
  };
  for (const pair of sharedWords(before, after)) {
    changedUpTo(pair);
    add({
      after: { from: pair.after, to: pair.after + 1 },
      before: { from: pair.before, to: pair.before + 1 },
      kept: true,
    });
    next = { after: pair.after + 1, before: pair.before + 1 };
  }
  changedUpTo({ after: after.length, before: before.length });
  return spans;
}
