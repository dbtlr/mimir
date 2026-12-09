import type { Grooming } from '@mimir/contract';

import type { CopyPart } from '../decisions-walkthrough/copy';
import { answeredCount, isAnswered, isCallComplete, isChoiceComplete } from './model';
import type { GroomingCall, Outcome, QuestionChoice } from './model';

/*
 * The question walkthrough's words that follow the operator's choices (ADR
 * 0019, MMR-958 refinement): each reply bar's line, the buttons' labels, the
 * grooming call's rows, and the done screen's heading. Pure, so each wording
 * is tested without rendering.
 */

/** "3 answers", "1 answer". */
function counted(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

/** "3 questions", "1 question". */
export function questionCount(count: number): string {
  return counted(count, 'question', 'questions');
}

/** A question step's reply bar line, which follows its choice. */
export function questionLine(choice: QuestionChoice): string {
  if (choice.choice === null) {
    return 'Leave it open or answer it to continue.';
  }
  if (choice.choice === 'open') {
    return 'Nothing is saved for this question.';
  }
  return isAnswered(choice)
    ? 'Kept as a draft until you send.'
    : 'Write your answer, or leave it open, to continue.';
}

/** Where a question step's button leads: the next question, or the closing step from the last. */
export type StepTarget = 'continue' | 'review';

/** A question step's button: "Leave open and continue", "Answer and review", or the bare move while nothing is chosen. */
export function stepButtonLabel(choice: QuestionChoice, target: StepTarget): string {
  if (choice.choice === null) {
    return target === 'review' ? 'Review' : 'Continue';
  }
  return `${choice.choice === 'open' ? 'Leave open' : 'Answer'} and ${target}`;
}

/** Leave it open's detail: where the question goes, which on a one-question screen the call decides. */
export function leaveOpenDetail(oneQuestion: boolean): string {
  return oneQuestion
    ? 'Skip the answer. Your grooming call decides whether the question stays open.'
    : 'It waits on the last step, where it can stay on the task as an open question.';
}

/** The grooming call's rows, in order; the row that opens a box is last. */
export const CALL_CHOICES: readonly { value: Grooming; label: string; detail: string }[] = [
  {
    detail: 'Understood well enough to run. The questions left open are dropped.',
    label: 'Groomed',
    value: 'groomed',
  },
  {
    detail: 'Return the task to grooming. The questions left open are dropped.',
    label: 'Not groomed',
    value: 'not_groomed',
  },
  {
    detail: 'The questions still open become the task’s next question.',
    label: 'Still needs answers',
    value: 'needs_answers',
  },
];

/** The state's name as the bar's line says it sets it. */
const SETS: Record<Grooming, string> = {
  groomed: 'Groomed',
  needs_answers: 'Needs answers',
  not_groomed: 'Not groomed',
};

/** The line that waits for the call. */
export const MAKE_THE_CALL = 'Make the grooming call to send.';

/** The line while offline holds the commit. */
export const OFFLINE_LINE = 'You’re offline. Send works when the connection is back.';

/**
 * The closing step's reply bar line: what Send saves and sets, and the open
 * questions it drops, once the call is complete.
 */
export function callLine(
  call: GroomingCall,
  { answered, left }: { answered: number; left: number },
): string {
  const { state } = call;
  if (state === null || !isCallComplete(call)) {
    return MAKE_THE_CALL;
  }
  const sets =
    answered === 0
      ? `Sets ${SETS[state]}.`
      : `Saves ${counted(answered, 'answer', 'answers')} and sets ${SETS[state]}.`;
  if (state === 'needs_answers') {
    return `${sets} The open questions become its next question.`;
  }
  return left === 0 ? sets : `${sets} Drops ${counted(left, 'open question', 'open questions')}.`;
}

/**
 * The line over a commit: the first incomplete question's line, as the
 * one-question screen reads it, then the call's.
 */
export function commitLine(choices: readonly QuestionChoice[], call: GroomingCall): string {
  const waiting = choices.find((choice) => !isChoiceComplete(choice));
  if (waiting !== undefined) {
    return questionLine(waiting);
  }
  const answered = answeredCount(choices);
  return callLine(call, { answered, left: choices.length - answered });
}

/** The box under the call: what Send does, the same for every call. */
export function sendBox(task: string, answered: number): CopyPart[] {
  return answered === 0
    ? ['Sending sets the grooming of ', { id: task }, '.']
    : [
        'Sending sets the grooming of ',
        { id: task },
        ` and saves your ${counted(answered, 'answer', 'answers')} with it as one note.`,
      ];
}

/** The open-questions box's help once it was filled. */
export function filledHelp(count: number): string {
  return `Filled from the ${questionCount(count)} you left open.`;
}

/** "Send 3 answers", "Send 1 answer", or "Set grooming" when nothing is answered. */
export function sendLabel(answered: number): string {
  return answered === 0 ? 'Set grooming' : `Send ${counted(answered, 'answer', 'answers')}`;
}

/** The one-question commit: "Send answer" while Answer it is chosen, else "Set grooming". */
export function oneQuestionCommitLabel(choice: QuestionChoice): string {
  return choice.choice === 'answer' ? 'Send answer' : 'Set grooming';
}

/** An outcome's word on the closing step, the rail, and the done screen. */
export const OUTCOME_WORD: Record<Outcome, string> = {
  answered: 'Answered',
  dropped: 'Dropped',
  'left-open': 'Left open',
};

/** The done screen's heading. */
export function doneHeading(answered: number): string {
  return answered === 0 ? 'Grooming set' : 'Answers recorded';
}

/** The next question waiting, on the done screen. */
export function nextQuestionLine(task: string, count: number): CopyPart[] {
  return [{ id: task }, ` has ${questionCount(count)} for you`];
}

/** A Send's commit while its write runs. */
export { SENDING } from '../decisions-walkthrough/copy';

/** What the call set, as the done screen says it after the answers. */
const CALL_SET: Record<Grooming, string> = {
  groomed: ' is now Groomed.',
  needs_answers: ' still needs answers: the questions still open are its next question.',
  not_groomed: ' is now Not groomed.',
};

/** The done screen's lead: the answers saved, then the grooming call that was set. */
export function doneLead(task: string, answered: number, state: Grooming): CopyPart[] {
  const call: CopyPart[] = [{ id: task }, CALL_SET[state]];
  return answered === 0
    ? call
    : [`${counted(answered, 'answer', 'answers')} saved as one note. `, ...call];
}
