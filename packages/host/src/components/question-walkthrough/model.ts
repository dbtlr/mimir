import type { Grooming } from '@mimir/contract';

import { FENCE, closesFence, splitQuestion } from './split';

/*
 * The question walkthrough's data (ADR 0019, MMR-958 refinement): the
 * operator's choice on each question, the grooming call, and the one `groom`
 * write they make together. Pure, so the write and its note are tested
 * without rendering.
 */

/** What the operator chose for one question: nothing yet, leave it open, or answer it with `answer`. */
export type QuestionChoice = { choice: 'open' | 'answer' | null; answer: string };

/**
 * The grooming call: the state chosen, or none yet; the "Questions still
 * open" box; and how many left-open questions filled that box when it first
 * opened, or null when it was not filled.
 */
export type GroomingCall = { state: Grooming | null; open: string; filled: number | null };

/** What a question comes to: answered, left open on the task, or dropped by the call. */
export type Outcome = 'answered' | 'left-open' | 'dropped';

export const NO_CHOICE: QuestionChoice = { answer: '', choice: null };
/** A question left open, as `openQuestions` lists it. */
const OPEN: QuestionChoice = { answer: '', choice: 'open' };
export const NO_CALL: GroomingCall = { filled: null, open: '', state: null };

/** Answered with words: a blank answer counts as no answer. */
export function isAnswered(choice: QuestionChoice): boolean {
  return choice.choice === 'answer' && choice.answer.trim() !== '';
}

/** Left open, or answered with words. */
export function isChoiceComplete(choice: QuestionChoice): boolean {
  return choice.choice === 'open' || isAnswered(choice);
}

/** Groomed or Not groomed, or Still needs answers with the open questions written. */
export function isCallComplete(call: GroomingCall): boolean {
  if (call.state === 'needs_answers') {
    return call.open.trim() !== '';
  }
  return call.state !== null;
}

/** A question's outcome under the call: a question not answered is left open, or dropped once the call drops it. */
export function outcomeOf(choice: QuestionChoice, state: Grooming | null): Outcome {
  if (isAnswered(choice)) {
    return 'answered';
  }
  return state === 'groomed' || state === 'not_groomed' ? 'dropped' : 'left-open';
}

/** The number of questions answered. */
export function answeredCount(choices: readonly QuestionChoice[]): number {
  return choices.filter(isAnswered).length;
}

/**
 * A line of a question as it sits in the answers record: a list marker that
 * starts it is escaped, so the record never splits into steps.
 */
function escapeMarker(line: string): string {
  return line
    .replace(/^(\s*)([-*+])(?=\s|$)/u, String.raw`$1\$2`)
    .replace(/^(\s*)(\d{1,9})([.)])(?=\s|$)/u, String.raw`$1$2\$3`);
}

/**
 * A question as bold paragraphs, one for each paragraph it holds. A fenced
 * code block stays as written, unbolded, so its fence closes it.
 */
function boldQuestion(question: string): string {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let code: string[] | null = null;
  // The run of the fence that opened the code block; only its own kind closes it.
  let opener = '';
  const endParagraph = () => {
    const text = paragraph.join('\n').trim();
    if (text !== '') {
      blocks.push(`**${text}**`);
    }
    paragraph = [];
  };
  for (const line of question.split('\n')) {
    if (code !== null) {
      code.push(line);
      if (closesFence(line, opener)) {
        blocks.push(code.join('\n'));
        code = null;
      }
    } else if (FENCE.test(line)) {
      endParagraph();
      opener = FENCE.exec(line)?.[1] ?? '';
      code = [line];
    } else if (line.trim() === '') {
      endParagraph();
    } else {
      paragraph.push(escapeMarker(line));
    }
  }
  endParagraph();
  if (code !== null) {
    blocks.push(code.join('\n'));
  }
  return blocks.join('\n\n');
}

/** An answer as a block quote. */
function quoted(answer: string): string {
  return answer
    .trim()
    .split('\n')
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n');
}

/**
 * The answers record: "Answers:", then each question in the split's order,
 * bold, with its answer quoted or "Left open.". Null when nothing is answered.
 */
export function answersRecord(
  steps: readonly string[],
  choices: readonly QuestionChoice[],
): string | null {
  if (answeredCount(choices) === 0) {
    return null;
  }
  const entries = steps.map((question, index) => {
    const choice = choices[index] ?? NO_CHOICE;
    return `${boldQuestion(question)}\n\n${isAnswered(choice) ? quoted(choice.answer) : 'Left open.'}`;
  });
  return ['Answers:', ...entries].join('\n\n');
}

/**
 * The questions left open, not those answered or not yet chosen, as a
 * numbered list, which fills the "Questions still open" box: each question's
 * later lines sit under its number, so the list splits back into the same
 * questions. A tab reaches the next multiple of four columns, so a question
 * whose later lines indent with one is set where its text starts at its
 * `columns` entry modulo four, its number padded with spaces,
 * and each tab keeps the width it had in the note (MMR-1028). Any other
 * question takes the plain `N. `.
 */
export function openQuestions(
  steps: readonly string[],
  choices: readonly QuestionChoice[],
  columns: readonly number[],
): string {
  return steps
    .map((question, index) => ({ column: columns[index] ?? 0, question }))
    .filter((_, index) => choices[index]?.choice === 'open')
    .map(({ column, question }, index) => {
      const number = `${String(index + 1)}.`;
      let width = number.length + 1;
      if (/\n *\t/u.test(question)) {
        width += (((column - width) % 4) + 4) % 4;
      }
      const marker = number.padEnd(width);
      const under = ' '.repeat(width);
      return question
        .split('\n')
        .map((line, at) => {
          if (at === 0) {
            return marker + line;
          }
          return line.trim() === '' ? '' : under + line;
        })
        .join('\n');
    })
    .join('\n');
}

/** The one `groom` write a Send makes: the state, and the note it carries when it has one. */
export type GroomWrite = { state: Grooming; note?: string };

/**
 * The write for the choices and the call, or null until every choice and the
 * call are complete. Groomed and Not groomed carry the answers record, or no
 * note with no answer; Still needs answers carries the open questions, then
 * the answers record when any question is answered.
 */
export function groomWrite(
  steps: readonly string[],
  choices: readonly QuestionChoice[],
  call: GroomingCall,
): GroomWrite | null {
  const { state } = call;
  if (state === null || !isCallComplete(call) || !choices.every(isChoiceComplete)) {
    return null;
  }
  const record = answersRecord(steps, choices);
  if (state === 'needs_answers') {
    const asked = call.open.trim();
    if (record === null) {
      return { note: asked, state };
    }
    // Ahead of the answers record the open questions must be a list, or the record would join them as one question.
    const listed =
      splitQuestion(asked).steps[0] === asked ? openQuestions([asked], [OPEN], [0]) : asked;
    return { note: `${listed}\n\n${record}`, state };
  }
  return record === null ? { state } : { note: record, state };
}
