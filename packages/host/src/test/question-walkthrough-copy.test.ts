import { describe, expect, it, test } from 'vitest';

import {
  CALL_CHOICES,
  callLine,
  commitLine,
  doneHeading,
  doneLead,
  filledHelp,
  leaveOpenDetail,
  nextQuestionLine,
  oneQuestionCommitLabel,
  questionLine,
  sendBox,
  sendLabel,
  stepButtonLabel,
} from '../components/question-walkthrough/copy';
import type { GroomingCall, QuestionChoice } from '../components/question-walkthrough/model';

const none: QuestionChoice = { answer: '', choice: null };
const open: QuestionChoice = { answer: '', choice: 'open' };
const blank: QuestionChoice = { answer: ' ', choice: 'answer' };
const answered: QuestionChoice = { answer: 'Summed.', choice: 'answer' };
const call = (state: GroomingCall['state'], box = ''): GroomingCall => ({
  filled: null,
  open: box,
  state,
});

describe('a question step', () => {
  it('its line follows the choice', () => {
    expect(questionLine(none)).toBe('Leave it open or answer it to continue.');
    expect(questionLine(blank)).toBe('Write your answer, or leave it open, to continue.');
    expect(questionLine(open)).toBe('Nothing is saved for this question.');
    expect(questionLine(answered)).toBe('Kept as a draft until you send.');
  });

  it('its button follows the choice, and the last question’s reviews', () => {
    expect(stepButtonLabel(open, 'continue')).toBe('Leave open and continue');
    expect(stepButtonLabel(answered, 'continue')).toBe('Answer and continue');
    expect(stepButtonLabel(blank, 'review')).toBe('Answer and review');
    expect(stepButtonLabel(open, 'review')).toBe('Leave open and review');
    expect(stepButtonLabel(none, 'continue')).toBe('Continue');
    expect(stepButtonLabel(none, 'review')).toBe('Review');
  });

  it('Leave it open says where the question goes, on a one-question screen too', () => {
    expect(leaveOpenDetail(false)).toBe(
      'It waits on the last step, where it can stay on the task as an open question.',
    );
    expect(leaveOpenDetail(true)).toBe(
      'Skip the answer. Your grooming call decides whether the question stays open.',
    );
  });
});

describe('the grooming call', () => {
  it('offers three calls, the one that opens a box last', () => {
    expect(CALL_CHOICES.map((choice) => [choice.value, choice.label, choice.detail])).toStrictEqual(
      [
        [
          'groomed',
          'Groomed',
          'Understood well enough to run. The questions left open are dropped.',
        ],
        [
          'not_groomed',
          'Not groomed',
          'Return the task to grooming. The questions left open are dropped.',
        ],
        [
          'needs_answers',
          'Still needs answers',
          'The questions still open become the task’s next question.',
        ],
      ],
    );
  });

  it('the reply bar’s line follows the call, the answers, and the questions dropped', () => {
    expect(callLine(call(null), { answered: 2, left: 1 })).toBe('Make the grooming call to send.');
    expect(callLine(call('needs_answers', ''), { answered: 2, left: 1 })).toBe(
      'Make the grooming call to send.',
    );
    expect(callLine(call('groomed'), { answered: 2, left: 2 })).toBe(
      'Saves 2 answers and sets Groomed. Drops 2 open questions.',
    );
    expect(callLine(call('not_groomed'), { answered: 1, left: 1 })).toBe(
      'Saves 1 answer and sets Not groomed. Drops 1 open question.',
    );
    expect(callLine(call('groomed'), { answered: 3, left: 0 })).toBe(
      'Saves 3 answers and sets Groomed.',
    );
    expect(callLine(call('groomed'), { answered: 0, left: 2 })).toBe(
      'Sets Groomed. Drops 2 open questions.',
    );
    expect(callLine(call('needs_answers', '1. Who?'), { answered: 2, left: 1 })).toBe(
      'Saves 2 answers and sets Needs answers. The open questions become its next question.',
    );
    expect(callLine(call('needs_answers', '1. Who?'), { answered: 0, left: 1 })).toBe(
      'Sets Needs answers. The open questions become its next question.',
    );
  });

  it('the box under the call says what Send does, the same for every call', () => {
    expect(sendBox('MMR-958', 2)).toStrictEqual([
      'Sending sets the grooming of ',
      { id: 'MMR-958' },
      ' and saves your 2 answers with it as one note.',
    ]);
    expect(sendBox('MMR-958', 1)).toStrictEqual([
      'Sending sets the grooming of ',
      { id: 'MMR-958' },
      ' and saves your 1 answer with it as one note.',
    ]);
    expect(sendBox('MMR-958', 0)).toStrictEqual([
      'Sending sets the grooming of ',
      { id: 'MMR-958' },
      '.',
    ]);
  });

  it('a filled box says where its questions came from', () => {
    expect(filledHelp(2)).toBe('Filled from the 2 questions you left open.');
    expect(filledHelp(1)).toBe('Filled from the 1 question you left open.');
  });

  it('Send names its answers, or the grooming write when none is answered', () => {
    expect(sendLabel(3)).toBe('Send 3 answers');
    expect(sendLabel(1)).toBe('Send 1 answer');
    expect(sendLabel(0)).toBe('Set grooming');
  });
});

describe('one question', () => {
  it('its commit names the answer, or the grooming write when it is left open', () => {
    expect(oneQuestionCommitLabel(answered)).toBe('Send answer');
    expect(oneQuestionCommitLabel(blank)).toBe('Send answer');
    expect(oneQuestionCommitLabel(open)).toBe('Set grooming');
    expect(oneQuestionCommitLabel(none)).toBe('Set grooming');
  });

  it('its line reads the question’s, then the call’s', () => {
    expect(commitLine([blank], call('groomed'))).toBe(
      'Write your answer, or leave it open, to continue.',
    );
    expect(commitLine([answered], call(null))).toBe('Make the grooming call to send.');
    expect(commitLine([answered], call('groomed'))).toBe('Saves 1 answer and sets Groomed.');
    expect(commitLine([open], call('not_groomed'))).toBe(
      'Sets Not groomed. Drops 1 open question.',
    );
  });
});

test('the done screen’s heading and the next question waiting', () => {
  expect(doneHeading(2)).toBe('Answers recorded');
  expect(doneHeading(0)).toBe('Grooming set');
  expect(nextQuestionLine('MMR-959', 3)).toStrictEqual([
    { id: 'MMR-959' },
    ' has 3 questions for you',
  ]);
  expect(nextQuestionLine('MMR-959', 1)).toStrictEqual([
    { id: 'MMR-959' },
    ' has 1 question for you',
  ]);
});

test('the done screen’s lead says what was saved, then the call that was set', () => {
  expect(doneLead('MMR-958', 2, 'needs_answers')).toStrictEqual([
    '2 answers saved as one note. ',
    { id: 'MMR-958' },
    ' still needs answers: the questions still open are its next question.',
  ]);
  expect(doneLead('MMR-958', 0, 'groomed')).toStrictEqual([{ id: 'MMR-958' }, ' is now Groomed.']);
  expect(doneLead('MMR-958', 1, 'not_groomed')).toStrictEqual([
    '1 answer saved as one note. ',
    { id: 'MMR-958' },
    ' is now Not groomed.',
  ]);
});
