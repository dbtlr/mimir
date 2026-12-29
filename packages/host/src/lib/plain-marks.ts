import { diffWords } from './word-diff';
import type { DiffWord } from './word-diff';
import { SENTENCE_END } from './wording-marks';

/** A run of a plain text: unmarked, or what one of the two texts holds alone. */
export type PlainRun = { mark?: 'added' | 'removed'; text: string };

type Word = DiffWord & { from: number; to: number };

const wordsOf = (text: string): Word[] =>
  [...text.matchAll(/\S+/gu)].map(({ 0: word, index }) => ({
    ends: SENTENCE_END.test(word),
    from: index,
    key: word,
    to: index + word.length,
  }));

/** Whether two texts hold the same words in the same order, however their lines and spaces fall. */
export function sameWords(before: string, after: string): boolean {
  const is = wordsOf(after);
  const was = wordsOf(before);
  return was.length === is.length && was.every(({ key }, index) => key === is[index]?.key);
}

/** The text a range of its words covers, the spaces between them included. */
function textOf(text: string, words: readonly Word[], range: { from: number; to: number }): string {
  const first = words[range.from];
  const last = words[range.to - 1];
  return range.to > range.from && first && last ? text.slice(first.from, last.to) : '';
}

/**
 * The later of two plain texts with its changed words marked, the removed ones
 * before those that took their place (DESIGN.md, Changed words). Its own line
 * breaks and spaces are kept; `MarkedWording` does the same for Markdown.
 */
export function plainMarks(before: string, after: string): PlainRun[] {
  const was = wordsOf(before);
  const is = wordsOf(after);
  const runs: PlainRun[] = [];
  let end = 0;
  for (const span of diffWords(was, is)) {
    const added = textOf(after, is, span.after);
    const start = is[span.after.from]?.from ?? after.length;
    // The space that stood before this span in the later text; a removal at the end needs its own.
    const gap = added === '' ? '' : after.slice(end, start);
    const removed = span.kept ? '' : textOf(before, was, span.before);
    if (removed !== '') {
      runs.push(
        { text: added === '' && runs.length > 0 ? ' ' : gap },
        { mark: 'removed', text: removed },
      );
    }
    if (added !== '') {
      runs.push(
        { text: removed === '' ? gap : ' ' },
        span.kept ? { text: added } : { mark: 'added', text: added },
      );
      end = is[span.after.to - 1]?.to ?? end;
    }
  }
  return runs.filter((run) => run.text !== '');
}
