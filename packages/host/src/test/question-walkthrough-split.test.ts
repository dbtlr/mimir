import { describe, expect, it, test } from 'vitest';

import { openQuestions } from '../components/question-walkthrough/model';
import { splitQuestion, stepHeading } from '../components/question-walkthrough/split';

/** A note's steps and context, which most cases pin; the columns have cases of their own. */
function stepsAndContext(note: string) {
  const { steps, context } = splitQuestion(note);
  return { context, steps };
}

describe('a question note splits into steps and context', () => {
  it('each top-level item of a numbered list is a step, in order', () => {
    expect(stepsAndContext('1. Which store?\n2. Which port?\n3) Who signs?')).toStrictEqual({
      context: null,
      steps: ['Which store?', 'Which port?', 'Who signs?'],
    });
  });

  it('each top-level item of a bulleted list is a step, whatever its bullet', () => {
    expect(stepsAndContext('- One?\n* Two?\n+ Three?')).toStrictEqual({
      context: null,
      steps: ['One?', 'Two?', 'Three?'],
    });
  });

  it('a list nested under an item belongs to that item', () => {
    expect(
      stepsAndContext(
        '1. Where does the pin live?\n   - in the URL\n   - in storage\n2. Who sees it?',
      ),
    ).toStrictEqual({
      context: null,
      steps: ['Where does the pin live?\n- in the URL\n- in storage', 'Who sees it?'],
    });
  });

  it('a line that continues an item belongs to it, indented or lazy, across a blank line when indented', () => {
    expect(
      stepsAndContext(
        '- Does the rail stay\n  beside the steps?\n\n  It did in the mock.\n- Or go?',
      ),
    ).toStrictEqual({
      context: null,
      steps: ['Does the rail stay\nbeside the steps?\n\nIt did in the mock.', 'Or go?'],
    });
    expect(stepsAndContext('1. What about\nthe thing?\n2. Next?')).toStrictEqual({
      context: null,
      steps: ['What about\nthe thing?', 'Next?'],
    });
  });

  it('prose outside the list is the context, kept when it says more than a lead-in', () => {
    expect(
      stepsAndContext(
        'The console answers questions in a dialog.\nIt is cramped.\n\n1. Keep the dialog?\n2. Or a walkthrough?\n\nEither works for the agent.',
      ),
    ).toStrictEqual({
      context:
        'The console answers questions in a dialog.\nIt is cramped.\n\nEither works for the agent.',
      steps: ['Keep the dialog?', 'Or a walkthrough?'],
    });
  });

  it('a lone line ending in a colon is a lead-in and shows nothing', () => {
    expect(stepsAndContext('Open:\n\n1. One?\n2. Two?')).toStrictEqual({
      context: null,
      steps: ['One?', 'Two?'],
    });
    expect(stepsAndContext('Open questions:\n- One?')).toStrictEqual({
      context: null,
      steps: ['One?'],
    });
  });

  it('a heading or thematic break straight after the list ends it, and what follows is context', () => {
    expect(
      stepsAndContext('Open:\n1. First?\n2. Second?\n## Background\nSome context.'),
    ).toStrictEqual({
      context: 'Open:\n## Background\nSome context.',
      steps: ['First?', 'Second?'],
    });
    expect(stepsAndContext('Two things:\n- A?\n- B?\n---\nWhy it matters.')).toStrictEqual({
      context: 'Two things:\n---\nWhy it matters.',
      steps: ['A?', 'B?'],
    });
  });

  it('a list inside a block quote is context, not steps', () => {
    expect(
      stepsAndContext('> The agent asked:\n> 1. Quoted?\n> 2. Also quoted?\n\n- The real one?'),
    ).toStrictEqual({
      context: '> The agent asked:\n> 1. Quoted?\n> 2. Also quoted?',
      steps: ['The real one?'],
    });
  });

  it('a note with no list item is one step, the whole note, with no context', () => {
    expect(stepsAndContext('  Should cost show for each run?\nOr summed?  ')).toStrictEqual({
      context: null,
      steps: ['Should cost show for each run?\nOr summed?'],
    });
  });

  it('a thematic break and a fenced list are not items', () => {
    expect(stepsAndContext('Before\n\n---\n\n```\n- not a step\n```')).toStrictEqual({
      context: null,
      steps: ['Before\n\n---\n\n```\n- not a step\n```'],
    });
  });

  it('a long run of blank lines inside an item does not throw', () => {
    const note = `1. First?\n${'\n'.repeat(1_000_000)}   more of it\n2. Second?`;
    expect(stepsAndContext(note).steps).toHaveLength(2);
  });

  it('only a fence of the same kind and at least the same length closes a code block', () => {
    const note = 'Before:\n\n````md\n~~~\n- not a step\n```\n- still code\n````\n\n1. Real?';
    expect(stepsAndContext(note)).toStrictEqual({
      context: 'Before:\n\n````md\n~~~\n- not a step\n```\n- still code\n````',
      steps: ['Real?'],
    });
  });

  it('a wrapped line that starts with a later number stays in its sentence', () => {
    expect(
      stepsAndContext('The launch moved from late\n2025. Should we keep the old date?'),
    ).toStrictEqual({
      context: null,
      steps: ['The launch moved from late\n2025. Should we keep the old date?'],
    });
    expect(
      stepsAndContext(
        'The launch moved from late\n2025. We shipped anyway.\n\n1. Keep the old date?\n2. Or move it?',
      ),
    ).toStrictEqual({
      context: 'The launch moved from late\n2025. We shipped anyway.',
      steps: ['Keep the old date?', 'Or move it?'],
    });
  });

  it('only a non-empty bullet or a list numbered from 1 interrupts a paragraph', () => {
    expect(stepsAndContext('Two things to settle\n1. Which store?\n2. Which port?')).toStrictEqual({
      context: 'Two things to settle',
      steps: ['Which store?', 'Which port?'],
    });
    expect(stepsAndContext('Two things to settle\n- Which store?')).toStrictEqual({
      context: 'Two things to settle',
      steps: ['Which store?'],
    });
    expect(stepsAndContext('Settle this\n1.\n2. Which store?')).toStrictEqual({
      context: null,
      steps: ['Settle this\n1.\n2. Which store?'],
    });
  });

  it('a list may start at a later number where no paragraph is open', () => {
    expect(stepsAndContext('Some context.\n\n7. Seventh?\n8. Eighth?')).toStrictEqual({
      context: 'Some context.',
      steps: ['Seventh?', 'Eighth?'],
    });
    expect(stepsAndContext('## Still open\n7. Seventh?')).toStrictEqual({
      context: '## Still open',
      steps: ['Seventh?'],
    });
    expect(stepsAndContext('Still open\n===\n7. Seventh?')).toStrictEqual({
      context: 'Still open\n===',
      steps: ['Seventh?'],
    });
    // Inside a list, a later number is the next item, as in Markdown.
    expect(
      stepsAndContext('1. The launch moved from late\n2025. Should we keep it?'),
    ).toStrictEqual({
      context: null,
      steps: ['The launch moved from late', 'Should we keep it?'],
    });
  });

  it('a block quote or a code block does not hold a later number in its paragraph', () => {
    expect(stepsAndContext('> The agent asked this.\n2. The real one?')).toStrictEqual({
      context: '> The agent asked this.',
      steps: ['The real one?'],
    });
    expect(stepsAndContext('Before:\n```\ncode\n```\n2. Real?')).toStrictEqual({
      context: 'Before:\n```\ncode\n```',
      steps: ['Real?'],
    });
  });

  it('a tab after a bullet or a number opens an item', () => {
    expect(stepsAndContext('-\tWhich store?\n-\tWhich port?')).toStrictEqual({
      context: null,
      steps: ['Which store?', 'Which port?'],
    });
    expect(stepsAndContext('Open:\n1.\tWhich store?\n2)\tWhich port?')).toStrictEqual({
      context: null,
      steps: ['Which store?', 'Which port?'],
    });
    // A tab can spell a thematic break, which is no item.
    expect(stepsAndContext('Before\n\n-\t-\t-\n\n- After?')).toStrictEqual({
      context: 'Before\n\n-\t-\t-',
      steps: ['After?'],
    });
  });

  it('a tab widens to the next tab stop, which sets where an item’s continuation starts', () => {
    // After "-" or "1." a tab reaches column four, so a continuation needs four columns of indent.
    expect(
      stepsAndContext('-\tDoes the rail stay?\n\n    It did in the mock.\n-\tOr go?'),
    ).toStrictEqual({
      context: null,
      steps: ['Does the rail stay?\n\nIt did in the mock.', 'Or go?'],
    });
    expect(
      stepsAndContext('1.\tDoes the rail stay?\n\n   Three columns is context.'),
    ).toStrictEqual({
      context: '   Three columns is context.',
      steps: ['Does the rail stay?'],
    });
    // Two spaces then a tab reach column four, not six, so this is text, not indented code.
    expect(stepsAndContext('- Does the rail stay?\n\n  \tIt did in the mock.')).toStrictEqual({
      context: null,
      steps: ['Does the rail stay?\n\n  It did in the mock.'],
    });
  });

  it('reports the column each step’s text starts at, where its kept tabs were read from', () => {
    expect(splitQuestion('1. One?\n10. Two?\n-\tThree?\n  -   Four?').columns).toStrictEqual([
      3, 4, 4, 6,
    ]);
    expect(splitQuestion('No list here.').columns).toStrictEqual([0]);
  });

  it('keeps literal tabs in code when an unanswered step is saved again', () => {
    const diff =
      '1. Keep this diff?\n   ```diff\n   \tunchanged()\n   -\told()\n   +\tnew()\n   ```';
    const { steps, columns } = splitQuestion(`${diff}\n2. Ship today?`);
    expect(columns).toStrictEqual([3, 3]);
    expect(
      openQuestions(
        steps,
        [
          { answer: '', choice: 'open' },
          { answer: 'Yes', choice: 'answer' },
        ],
        columns,
      ),
    ).toBe(diff);
    expect(stepsAndContext('-\tKeep this TSV?\n\t```\n\t-\tfoo\n\t1.\tbar\n\t```').steps).toEqual([
      'Keep this TSV?\n```\n-\tfoo\n1.\tbar\n```',
    ]);
    expect(
      stepsAndContext('1. Keep this recipe?\n\n       \techo hi\n       -\told').steps,
    ).toEqual(['Keep this recipe?\n\n    \techo hi\n    -\told']);
  });

  it('a tabbed list nested under a tabbed item belongs to that item', () => {
    expect(
      stepsAndContext(
        '-\tWhere does the pin live?\n\t-\tin the URL\n\t-\tin storage\n-\tWho sees it?',
      ),
    ).toStrictEqual({
      context: null,
      steps: ['Where does the pin live?\n-   in the URL\n-   in storage', 'Who sees it?'],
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
  // A wrapped later number stays in the heading; a tabbed bullet starts the detail.
  expect(stepHeading('The launch moved from late\n2025. Keep the date?')).toStrictEqual({
    detail: null,
    heading: 'The launch moved from late\n2025. Keep the date?',
  });
  expect(stepHeading('Where does the pin live?\n-\tin the URL')).toStrictEqual({
    detail: '-\tin the URL',
    heading: 'Where does the pin live?',
  });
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
