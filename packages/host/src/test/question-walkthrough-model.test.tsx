import { render } from '@testing-library/react';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { describe, expect, it, test } from 'vitest';

import { MarkdownBody } from '../components/markdown-body';
import {
  answersRecord,
  groomWrite,
  isCallComplete,
  isChoiceComplete,
  openQuestions,
  outcomeOf,
} from '../components/question-walkthrough/model';
import type { GroomingCall, QuestionChoice } from '../components/question-walkthrough/model';
import { splitQuestion } from '../components/question-walkthrough/split';

const open: QuestionChoice = { answer: '', choice: 'open' };
const answer = (text: string): QuestionChoice => ({ answer: text, choice: 'answer' });
const none: QuestionChoice = { answer: '', choice: null };
/** Each code block in `markdown`, with the path of node types that holds it. */
function codeBlocks(markdown: string): { path: string; value: string }[] {
  type Node = { type: string; value?: string; children?: Node[] };
  const found: { path: string; value: string }[] = [];
  const walk = (node: Node, path: string) => {
    if (node.type === 'code') {
      found.push({ path, value: node.value ?? '' });
    }
    for (const child of node.children ?? []) {
      walk(child, `${path}/${child.type}`);
    }
  };
  walk(fromMarkdown(markdown), 'root');
  return found;
}

const call = (state: GroomingCall['state'], box = ''): GroomingCall => ({
  filled: null,
  open: box,
  state,
});

describe('completeness', () => {
  it('a choice is complete when left open, or answered with words', () => {
    expect(isChoiceComplete(none)).toBe(false);
    expect(isChoiceComplete(open)).toBe(true);
    expect(isChoiceComplete(answer('  \n '))).toBe(false);
    expect(isChoiceComplete(answer('Summed.'))).toBe(true);
  });

  it('a call is complete when groomed or not, or still needing answers with questions written', () => {
    expect(isCallComplete(call(null))).toBe(false);
    expect(isCallComplete(call('groomed'))).toBe(true);
    expect(isCallComplete(call('not_groomed'))).toBe(true);
    expect(isCallComplete(call('needs_answers', '  '))).toBe(false);
    expect(isCallComplete(call('needs_answers', '1. Which?'))).toBe(true);
  });
});

test('a left-open question reads as dropped while the call drops it', () => {
  expect(outcomeOf(answer('Yes.'), 'groomed')).toBe('answered');
  expect(outcomeOf(open, null)).toBe('left-open');
  expect(outcomeOf(open, 'needs_answers')).toBe('left-open');
  expect(outcomeOf(open, 'groomed')).toBe('dropped');
  expect(outcomeOf(open, 'not_groomed')).toBe('dropped');
  // A blank answer saves nothing, so it is left open.
  expect(outcomeOf(answer(' '), null)).toBe('left-open');
});

describe('the answers record', () => {
  it('holds each question in order: bold, then its answer quoted or "Left open."', () => {
    expect(
      answersRecord(['Which store?', 'Which port?'], [answer('SQLite.\nOne file.'), open]),
    ).toBe(
      'Answers:\n\n**Which store?**\n\n> SQLite.\n> One file.\n\n**Which port?**\n\nLeft open.',
    );
  });

  it('is absent when no question is answered', () => {
    expect(answersRecord(['Which store?'], [open])).toBeNull();
  });

  it('never splits into steps, even when a question holds a list', () => {
    const record = answersRecord(
      ['Where does the pin live?\n- in the URL\n  - deeper\n1) in storage', 'Who?\n\nReally?'],
      [answer('- the URL\n\n2. always'), open],
    );
    expect(record).not.toBeNull();
    expect(splitQuestion(record!).steps).toStrictEqual([record]);
  });
});

describe('a question that holds a fenced code block', () => {
  const { steps, columns } = splitQuestion(
    '1. Which shape?\n   ```ts\n   - a\n   type A = { b: string }\n   ```\n2. Who signs?\n3. When?',
  );
  const choices = [answer('The first.'), answer('Ana.'), open];

  it('keeps the code as code in the answers record, and every later question and answer outside it', () => {
    const { container } = render(
      <MarkdownBody breaks size="body">
        {answersRecord(steps, choices) ?? ''}
      </MarkdownBody>,
    );
    expect([...container.querySelectorAll('pre')].map((pre) => pre.textContent)).toStrictEqual([
      '- a\ntype A = { b: string }\n',
    ]);
    expect([...container.querySelectorAll('strong')].map((bold) => bold.textContent)).toStrictEqual(
      ['Which shape?', 'Who signs?', 'When?'],
    );
    expect(
      [...container.querySelectorAll('blockquote')].map((quote) => quote.textContent?.trim()),
    ).toStrictEqual(['The first.', 'Ana.']);
  });

  it('a fence closes only on its own kind, at least as long, so an inner fence stays code', () => {
    const nested = splitQuestion(
      '1. Which example?\n   ````md\n   ```\n   code\n   ```\n   ````\n2. Who signs?',
    ).steps;
    const { container } = render(
      <MarkdownBody breaks size="body">
        {answersRecord(nested, [answer('This one.'), answer('Ana.')]) ?? ''}
      </MarkdownBody>,
    );
    expect([...container.querySelectorAll('pre')].map((pre) => pre.textContent)).toStrictEqual([
      '```\ncode\n```\n',
    ]);
    expect([...container.querySelectorAll('strong')].map((bold) => bold.textContent)).toStrictEqual(
      ['Which example?', 'Who signs?'],
    );
  });

  it('a box edited to one plain question still splits back into that question alone', () => {
    const left = [open, answer('Ana.'), open];
    const write = groomWrite(steps, left, call('needs_answers', 'Is the shape settled?'));
    const next = splitQuestion(write!.note!);
    expect(next.steps).toStrictEqual(['Is the shape settled?']);
    expect(next.context).toBe(answersRecord(steps, left));
  });

  it('a Still needs answers note splits back into exactly the open questions', () => {
    const left = [open, answer('Ana.'), open];
    const write = groomWrite(
      steps,
      left,
      call('needs_answers', openQuestions(steps, left, columns)),
    );
    const next = splitQuestion(write!.note!);
    expect(next.steps).toStrictEqual([steps[0], steps[2]]);
    expect(next.context).toBe(answersRecord(steps, left));
  });
});

describe('the one groom write', () => {
  const steps = ['Which store?', 'Which port?', 'Who signs?'];

  it('Groomed and Not groomed carry the answers record, or no note with no answer', () => {
    expect(groomWrite(steps, [answer('SQLite.'), open, open], call('groomed'))).toStrictEqual({
      note: 'Answers:\n\n**Which store?**\n\n> SQLite.\n\n**Which port?**\n\nLeft open.\n\n**Who signs?**\n\nLeft open.',
      state: 'groomed',
    });
    expect(groomWrite(steps, [open, open, open], call('not_groomed'))).toStrictEqual({
      state: 'not_groomed',
    });
  });

  it('Still needs answers carries the open questions, then the answers record when any is answered', () => {
    expect(
      groomWrite(steps, [answer('SQLite.'), open, open], call('needs_answers', '1. Which port?')),
    ).toStrictEqual({
      note: '1. Which port?\n\nAnswers:\n\n**Which store?**\n\n> SQLite.\n\n**Which port?**\n\nLeft open.\n\n**Who signs?**\n\nLeft open.',
      state: 'needs_answers',
    });
    expect(groomWrite(steps, [open, open, open], call('needs_answers', ' Still? '))).toStrictEqual({
      note: 'Still?',
      state: 'needs_answers',
    });
  });

  it('writes nothing until the choices and the call are complete', () => {
    expect(groomWrite(steps, [answer('SQLite.'), open, none], call('groomed'))).toBeNull();
    expect(groomWrite(steps, [answer('SQLite.'), open, open], call(null))).toBeNull();
    expect(groomWrite(steps, [open, open, open], call('needs_answers', ''))).toBeNull();
  });
});

describe('the open questions box', () => {
  it('lists the questions left open, numbered, keeping each question’s lines under it', () => {
    expect(
      openQuestions(
        ['Which store?', 'Where does the pin live?\n- in the URL\n- in storage', 'Who signs?'],
        [answer('SQLite.'), open, open],
        [0, 0, 0],
      ),
    ).toBe('1. Where does the pin live?\n   - in the URL\n   - in storage\n2. Who signs?');
  });

  // A tab reaches the next multiple of four columns, so the indent under a new number must not move one (MMR-1028).
  it('keeps a question’s tab-indented code where it was when its number changes', () => {
    const note =
      '10. Keep this patch?\n\t-   Example:\n\t\t```diff\n        -\told()\n        +\tnew()\n\t\t```\n11. Ship today?';
    const { steps, columns } = splitQuestion(note);
    const box = openQuestions(steps, [open, answer('Yes.')], columns);
    expect(codeBlocks(box)).toStrictEqual(codeBlocks(note));
    expect(codeBlocks(note)).toStrictEqual([
      { path: 'root/list/listItem/list/listItem/code', value: '-\told()\n+\tnew()' },
    ]);
    expect(splitQuestion(box).steps).toStrictEqual([steps[0]]);
  });

  it('keeps tabs at every number width, and a space-indented question under a plain marker', () => {
    const tabbed = 'Pick one?\n\n\tcode()';
    for (const count of [1, 12, 123]) {
      const steps = Array.from({ length: count }, () => tabbed);
      const box = openQuestions(
        steps,
        steps.map(() => open),
        steps.map(() => 0),
      );
      const last = box.slice(box.lastIndexOf(`${String(count)}.`));
      // The question's code, as it reads alone, now one list item deeper.
      expect(codeBlocks(tabbed)).toStrictEqual([{ path: 'root/code', value: 'code()' }]);
      expect(codeBlocks(last)).toStrictEqual(
        codeBlocks(tabbed).map(({ path, value }) => ({
          path: path.replace(/^root/u, 'root/list/listItem'),
          value,
        })),
      );
      expect(splitQuestion(box).steps).toStrictEqual(steps);
    }
    expect(openQuestions(['Who?\n  - Ana'], [open], [4])).toBe('1. Who?\n     - Ana');
  });

  it('a Still needs answers note splits back into exactly the open questions', () => {
    const note =
      '1. Which store?\n2. Where does the pin live?\n   - in the URL\n   - in storage\n3. Who\n   signs?\n\n   Truly?\n4. Last?';
    const { steps, columns } = splitQuestion(note);
    const choices = [answer('SQLite.\n- one file'), open, open, answer('Nobody.')];
    const write = groomWrite(
      steps,
      choices,
      call('needs_answers', openQuestions(steps, choices, columns)),
    );
    expect(write?.state).toBe('needs_answers');
    const next = splitQuestion(write!.note!);
    expect(next.steps).toStrictEqual([steps[1], steps[2]]);
    expect(next.context).toBe(answersRecord(steps, choices));
  });
});
