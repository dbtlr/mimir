import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { openQuestionDraft, removeQuestionDraft, writeQuestionDraft } from '../lib/question-drafts';
import type { QuestionDraft } from '../lib/question-drafts';

const draft = (question: string): QuestionDraft => ({
  call: { filled: 1, open: '1. Who?', state: 'needs_answers' },
  choices: [
    { answer: 'Summed.', choice: 'answer' },
    { answer: '', choice: 'open' },
  ],
  question,
});

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

test('an opening on the same question restores its draft', () => {
  expect(openQuestionDraft('MMR-7', '1. Which?\n2. Who?')).toBeNull();
  writeQuestionDraft('MMR-7', draft('1. Which?\n2. Who?'));
  expect(openQuestionDraft('MMR-7', '1. Which?\n2. Who?')).toStrictEqual(
    draft('1. Which?\n2. Who?'),
  );
});

test('an opening on a different question removes the draft', () => {
  writeQuestionDraft('MMR-7', draft('1. Which?\n2. Who?'));
  expect(openQuestionDraft('MMR-7', '1. Something new?')).toBeNull();
  expect(openQuestionDraft('MMR-7', '1. Which?\n2. Who?')).toBeNull();
});

test('a recorded Send removes the draft; other tasks keep theirs', () => {
  writeQuestionDraft('MMR-7', draft('Q'));
  writeQuestionDraft('MMR-8', draft('Q'));
  removeQuestionDraft('MMR-7');
  expect(openQuestionDraft('MMR-7', 'Q')).toBeNull();
  expect(openQuestionDraft('MMR-8', 'Q')).not.toBeNull();
});

test('a corrupt draft reads as none, and storage that refuses is ignored', () => {
  localStorage.setItem('mimir-question-draft:MMR-7', '{not json');
  expect(openQuestionDraft('MMR-7', 'Q')).toBeNull();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied');
  });
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied');
  });
  expect(() => writeQuestionDraft('MMR-7', draft('Q'))).not.toThrow();
  expect(openQuestionDraft('MMR-7', 'Q')).toBeNull();
});
