import { describe, expect, it, test } from 'vitest';

import { splitQuestion, stepHeading } from '../components/question-walkthrough/split';

describe('a question note splits into steps and context', () => {
  it('each top-level item of a numbered list is a step, in order', () => {
    expect(splitQuestion('1. Which store?\n2. Which port?\n3) Who signs?')).toStrictEqual({
      context: null,
      steps: ['Which store?', 'Which port?', 'Who signs?'],
    });
  });

  it('each top-level item of a bulleted list is a step, whatever its bullet', () => {
    expect(splitQuestion('- One?\n* Two?\n+ Three?')).toStrictEqual({
      context: null,
      steps: ['One?', 'Two?', 'Three?'],
    });
  });

  it('a list nested under an item belongs to that item', () => {
    expect(
      splitQuestion(
        '1. Where does the pin live?\n   - in the URL\n   - in storage\n2. Who sees it?',
      ),
    ).toStrictEqual({
      context: null,
      steps: ['Where does the pin live?\n- in the URL\n- in storage', 'Who sees it?'],
    });
  });

  it('a line that continues an item belongs to it, indented or lazy, across a blank line when indented', () => {
    expect(
      splitQuestion('- Does the rail stay\n  beside the steps?\n\n  It did in the mock.\n- Or go?'),
    ).toStrictEqual({
      context: null,
      steps: ['Does the rail stay\nbeside the steps?\n\nIt did in the mock.', 'Or go?'],
    });
    expect(splitQuestion('1. What about\nthe thing?\n2. Next?')).toStrictEqual({
      context: null,
      steps: ['What about\nthe thing?', 'Next?'],
    });
  });

  it('prose outside the list is the context, kept when it says more than a lead-in', () => {
    expect(
      splitQuestion(
        'The console answers questions in a dialog.\nIt is cramped.\n\n1. Keep the dialog?\n2. Or a walkthrough?\n\nEither works for the agent.',
      ),
    ).toStrictEqual({
      context:
        'The console answers questions in a dialog.\nIt is cramped.\n\nEither works for the agent.',
      steps: ['Keep the dialog?', 'Or a walkthrough?'],
    });
  });

  it('a lone line ending in a colon is a lead-in and shows nothing', () => {
    expect(splitQuestion('Open:\n\n1. One?\n2. Two?')).toStrictEqual({
      context: null,
      steps: ['One?', 'Two?'],
    });
    expect(splitQuestion('Open questions:\n- One?')).toStrictEqual({
      context: null,
      steps: ['One?'],
    });
  });

  it('a heading or thematic break straight after the list ends it, and what follows is context', () => {
    expect(
      splitQuestion('Open:\n1. First?\n2. Second?\n## Background\nSome context.'),
    ).toStrictEqual({
      context: 'Open:\n## Background\nSome context.',
      steps: ['First?', 'Second?'],
    });
    expect(splitQuestion('Two things:\n- A?\n- B?\n---\nWhy it matters.')).toStrictEqual({
      context: 'Two things:\n---\nWhy it matters.',
      steps: ['A?', 'B?'],
    });
  });

  it('a list inside a block quote is context, not steps', () => {
    expect(
      splitQuestion('> The agent asked:\n> 1. Quoted?\n> 2. Also quoted?\n\n- The real one?'),
    ).toStrictEqual({
      context: '> The agent asked:\n> 1. Quoted?\n> 2. Also quoted?',
      steps: ['The real one?'],
    });
  });

  it('a note with no list item is one step, the whole note, with no context', () => {
    expect(splitQuestion('  Should cost show for each run?\nOr summed?  ')).toStrictEqual({
      context: null,
      steps: ['Should cost show for each run?\nOr summed?'],
    });
  });

  it('a thematic break and a fenced list are not items', () => {
    expect(splitQuestion('Before\n\n---\n\n```\n- not a step\n```')).toStrictEqual({
      context: null,
      steps: ['Before\n\n---\n\n```\n- not a step\n```'],
    });
  });

  it('a long run of blank lines inside an item does not throw', () => {
    const note = `1. First?\n${'\n'.repeat(1_000_000)}   more of it\n2. Second?`;
    expect(splitQuestion(note).steps).toHaveLength(2);
  });

  it('only a fence of the same kind and at least the same length closes a code block', () => {
    const note = 'Before:\n\n````md\n~~~\n- not a step\n```\n- still code\n````\n\n1. Real?';
    expect(splitQuestion(note)).toStrictEqual({
      context: 'Before:\n\n````md\n~~~\n- not a step\n```\n- still code\n````',
      steps: ['Real?'],
    });
  });
});

test('a step’s heading is its first paragraph; what follows it is its detail', () => {
  expect(stepHeading('Where does the pin live?\n- in the URL\n- in storage')).toStrictEqual({
    detail: '- in the URL\n- in storage',
    heading: 'Where does the pin live?',
  });
  expect(stepHeading('Does the rail stay\nbeside the steps?\n\nIt did in the mock.')).toStrictEqual(
    { detail: 'It did in the mock.', heading: 'Does the rail stay\nbeside the steps?' },
  );
  expect(stepHeading('One line?')).toStrictEqual({ detail: null, heading: 'One line?' });
  // Inline code that starts a line is not a fence: a backtick fence's info string holds no backtick.
  expect(stepHeading('Should we rename\n```foo``` to bar?')).toStrictEqual({
    detail: null,
    heading: 'Should we rename\n```foo``` to bar?',
  });
  // A code block straight after the question goes whole to the detail, which renders it as Markdown.
  expect(stepHeading('Which shape?\n```ts\ntype A = 1\n```')).toStrictEqual({
    detail: '```ts\ntype A = 1\n```',
    heading: 'Which shape?',
  });
});
