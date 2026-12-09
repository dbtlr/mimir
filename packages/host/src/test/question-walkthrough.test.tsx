import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, test, vi } from 'vitest';

import { groom } from '../api/fns/nodes';
import { review } from '../api/fns/views';
import { browserTimeZone } from '../api/queries';
import type { ReviewReport } from '../api/view-queries';
import { toast } from '../components/patterns/notice';
import { nextQuestionOf } from '../components/question-walkthrough/source';
import { openQuestionDraft, writeQuestionDraft } from '../lib/question-drafts';
import { readMark } from '../lib/walkthrough-mark';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { blocked, question, report } from './needs-you-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { serveViews } from './views-fns';

/*
 * The question walkthrough at `/p/KEY/SEQ?mode=questions` (ADR 0019, MMR-958
 * refinement): the steps its question note splits into, the closing step's
 * grooming call, the one-question screen, the one `groom` write, offline, a
 * question that changes while open, the done screen, and drafts. The split,
 * the write's note, and the wording are swept in the pure tests beside this.
 */

vi.mock('../api/fns/browse');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/views');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

const NOTE = 'Open:\n\n1. Which store?\n2. Which port?\n3. Who signs?';

function served(rows = [question('MMR-7', NOTE)]): ReviewReport {
  return report(rows);
}

let world: ReturnType<typeof serveViews>;

beforeEach(() => {
  localStorage.clear();
  serveBrowse();
  serveShell();
  serveNodes({
    nodes: [
      engineTask({
        description: 'The first paragraph.\n\nThe rest of it.',
        id: 'MMR-7',
        status: 'ready',
        summary: 'Answer a question in its own walkthrough.',
        title: 'Answer in a walkthrough',
      }),
      engineTask({ id: 'MMR-8', status: 'ready', title: 'Another task' }),
    ],
  });
  world = serveViews({ review: served() });
});

afterEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5000 } } });

async function open(path = '/p/MMR/7?mode=questions', qc = client()) {
  const view = await renderRoute(consoleRoutes, path, qc);
  const layer = await screen.findByRole('dialog', { name: /MMR-7/u });
  return { ...view, layer, qc };
}

/** Serve `next` as the review read and refetch it, as a poll would, until the page has rendered it. */
async function refetch(qc: QueryClient, next: ReviewReport) {
  world.review = next;
  await act(() => qc.refetchQueries({ queryKey: ['review', browserTimeZone()] }));
  // The cache tells its observers in a timeout, so the render waits a turn.
  await act(async () => {
    const turn = Promise.withResolvers<void>();
    setTimeout(turn.resolve, 0);
    await turn.promise;
  });
}

const heading = (layer: HTMLElement, name: string | RegExp) =>
  within(layer).findByRole('heading', { name });
const button = (layer: HTMLElement, name: string | RegExp) =>
  within(layer).getByRole('button', { name });
const pick = (layer: HTMLElement, name: string) =>
  fireEvent.click(within(layer).getByRole('radio', { name }));
const answerWith = (layer: HTMLElement, text: string) => {
  pick(layer, 'Answer it');
  fireEvent.change(within(layer).getByRole('textbox', { name: 'Your answer' }), {
    target: { value: text },
  });
};

/** Answer the first question, leave the other two open, and reach the closing step. */
async function toClosing(layer: HTMLElement) {
  await heading(layer, 'Which store?');
  answerWith(layer, 'SQLite.');
  fireEvent.click(button(layer, 'Answer and continue (MMR-7)'));
  await heading(layer, 'Which port?');
  pick(layer, 'Leave it open');
  fireEvent.click(button(layer, 'Leave open and continue (MMR-7)'));
  await heading(layer, 'Who signs?');
  pick(layer, 'Leave it open');
  fireEvent.click(button(layer, 'Leave open and review (MMR-7)'));
  return heading(layer, 'Check your answers');
}

describe('opening', () => {
  it('splits the note into one step per question, with nothing chosen, and focuses the heading', async () => {
    const { layer } = await open();
    const first = await heading(layer, 'Which store?');
    await waitFor(() => expect(first).toHaveFocus());
    expect(layer).toHaveAccessibleName('Answer in a walkthrough MMR-7');
    expect(within(layer).getByText('1 of 3')).toBeInTheDocument();
    const group = within(layer).getByRole('radiogroup', { name: 'Your answer to MMR-7' });
    for (const radio of within(group).getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }
    expect(button(layer, 'Continue (MMR-7)')).toBeDisabled();
    expect(layer).toHaveTextContent('Leave it open or answer it to continue.');
    const rail = within(layer).getByRole('navigation', { name: 'Questions' });
    expect(
      within(rail)
        .getAllByRole('button')
        .map((entry) => entry.textContent),
    ).toStrictEqual(['Which store?', 'Which port?', 'Who signs?', 'Check and send']);
    // The lone "Open:" lead-in shows nothing.
    expect(layer).not.toHaveTextContent('From the question note');
  });

  it('shows the note’s context under each step when it says more than a lead-in', async () => {
    world.review = served([
      question('MMR-7', 'The dialog is cramped.\n\n- Keep it?\n- Or replace it?'),
    ]);
    const { layer } = await open();
    await heading(layer, 'Keep it?');
    expect(layer).toHaveTextContent('From the question noteThe dialog is cramped.');
  });

  it('opens About this task closed, with the summary, the opening, and the full description', async () => {
    const { layer } = await open();
    await heading(layer, 'Which store?');
    const about = button(layer, 'About this task');
    expect(about).toHaveAttribute('aria-expanded', 'false');
    expect(layer).not.toHaveTextContent('Answer a question in its own walkthrough.');
    fireEvent.click(about);
    await waitFor(() => {
      expect(layer).toHaveTextContent('Answer a question in its own walkthrough.');
    });
    expect(layer).toHaveTextContent('The first paragraph.');
    fireEvent.click(button(layer, 'Show the full description'));
    expect(layer).toHaveTextContent('The rest of it.');
  });

  it('drops a mode it does not know', async () => {
    const { router } = await renderRoute(consoleRoutes, '/p/MMR/7?mode=decisions', client());
    await screen.findByRole('heading', { name: 'Answer in a walkthrough' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(router.state.location.search).not.toHaveProperty('mode');
  });

  it('says nothing waits when the task does not need answers', async () => {
    world.review = served([blocked('MMR-8')]);
    const { layer } = await open();
    await heading(layer, 'Nothing waits on you here');
    expect(within(layer).getByRole('link', { name: 'Back to MMR-7' })).toHaveAttribute(
      'href',
      '/p/MMR/7',
    );
  });

  it('drops the task’s draft when it has no question waiting', async () => {
    writeQuestionDraft('MMR-7', {
      call: { filled: null, open: '', state: 'groomed' },
      choices: [{ answer: 'Old.', choice: 'answer' }],
      question: NOTE,
    });
    world.review = served([blocked('MMR-8')]);
    const { layer } = await open();
    await heading(layer, 'Nothing waits on you here');
    expect(openQuestionDraft('MMR-7', NOTE)).toBeNull();
  });

  it('keeps the draft when only a cached read, refetched and refused, says no question waits', async () => {
    writeQuestionDraft('MMR-7', {
      call: { filled: null, open: '', state: 'groomed' },
      choices: [{ answer: 'Old.', choice: 'answer' }],
      question: NOTE,
    });
    const qc = client();
    qc.setQueryData(['review', browserTimeZone()], served([blocked('MMR-8')]), { updatedAt: 0 });
    vi.mocked(review).mockRejectedValue(new Error('unreachable'));
    const { layer } = await open(undefined, qc);
    await heading(layer, 'Nothing waits on you here');
    expect(openQuestionDraft('MMR-7', NOTE)).not.toBeNull();
  });
});

describe('a question step', () => {
  it('moves on only once the choice is complete, and its line and button follow the choice', async () => {
    const { layer } = await open();
    await heading(layer, 'Which store?');
    pick(layer, 'Answer it');
    expect(layer).toHaveTextContent('Write your answer, or leave it open, to continue.');
    expect(button(layer, 'Answer and continue (MMR-7)')).toBeDisabled();
    fireEvent.change(within(layer).getByRole('textbox', { name: 'Your answer' }), {
      target: { value: '   ' },
    });
    expect(button(layer, 'Answer and continue (MMR-7)')).toBeDisabled();
    fireEvent.change(within(layer).getByRole('textbox', { name: 'Your answer' }), {
      target: { value: 'SQLite.' },
    });
    expect(layer).toHaveTextContent('Kept as a draft until you send.');
    pick(layer, 'Leave it open');
    expect(layer).toHaveTextContent('Nothing is saved for this question.');
    expect(button(layer, 'Leave open and continue (MMR-7)')).toBeEnabled();
  });

  it('ignores the second click of a double click on its button', async () => {
    const { layer } = await open();
    await heading(layer, 'Which store?');
    pick(layer, 'Leave it open');
    fireEvent.click(button(layer, 'Leave open and continue (MMR-7)'), { detail: 1 });
    await heading(layer, 'Which port?');
    pick(layer, 'Leave it open');
    fireEvent.click(button(layer, 'Leave open and continue (MMR-7)'), { detail: 2 });
    await act(() => Promise.resolve());
    expect(within(layer).getByRole('heading', { name: 'Which port?' })).toBeInTheDocument();
  });
});

describe('the closing step', () => {
  it('lists each outcome, reads Dropped while the call drops a question, and Change returns to it', async () => {
    const { layer } = await open();
    await toClosing(layer);
    // The header's progress, and the rail's entry.
    expect(within(layer).getAllByText('Check and send')).toHaveLength(2);
    const list = within(layer).getByRole('list', { name: 'Your answers' });
    expect(list).toHaveTextContent('Which store?AnsweredSQLite.');
    expect(list).toHaveTextContent('Which port?Left open');
    const call = within(layer).getByRole('radiogroup', { name: 'Your grooming call' });
    for (const radio of within(call).getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
    }
    expect(button(layer, 'Send 1 answer')).toBeDisabled();
    expect(layer).toHaveTextContent('Make the grooming call to send.');
    expect(layer).toHaveTextContent(
      'Sending sets the grooming of MMR-7 and saves your 1 answer with it as one note.',
    );

    pick(layer, 'Groomed');
    expect(list).toHaveTextContent('Which port?Dropped');
    expect(layer).toHaveTextContent('Saves 1 answer and sets Groomed. Drops 2 open questions.');
    expect(button(layer, 'Send 1 answer')).toBeEnabled();

    fireEvent.click(button(layer, 'Change your answer to question 2'));
    await heading(layer, 'Which port?');
    expect(within(layer).getByRole('radio', { name: 'Leave it open' })).toBeChecked();
  });

  it('fills Still needs answers with the questions left open, and sends one groom with both', async () => {
    const { layer } = await open();
    await toClosing(layer);
    pick(layer, 'Still needs answers');
    const box = within(layer).getByRole('textbox', { name: 'Questions still open' });
    expect(box).toHaveValue('1. Which port?\n2. Who signs?');
    expect(box).toHaveAccessibleDescription('Filled from the 2 questions you left open.');
    expect(layer).toHaveTextContent(
      'Saves 1 answer and sets Needs answers. The open questions become its next question.',
    );
    fireEvent.click(button(layer, 'Send 1 answer'));
    await heading(layer, 'Answers recorded');
    expect(groom).toHaveBeenCalledExactlyOnceWith({
      data: {
        ids: ['MMR-7'],
        note: '1. Which port?\n2. Who signs?\n\nAnswers:\n\n**Which store?**\n\n> SQLite.\n\n**Which port?**\n\nLeft open.\n\n**Who signs?**\n\nLeft open.',
        state: 'needs_answers',
      },
    });
  });

  it('holds Send while Still needs answers has a blank box', async () => {
    const { layer } = await open();
    await toClosing(layer);
    pick(layer, 'Still needs answers');
    fireEvent.change(within(layer).getByRole('textbox', { name: 'Questions still open' }), {
      target: { value: ' ' },
    });
    expect(button(layer, 'Send 1 answer')).toBeDisabled();
  });

  it('reads Set grooming and writes no note when nothing is answered', async () => {
    const { layer } = await open();
    await heading(layer, 'Which store?');
    for (const [name, next] of [
      ['Which store?', 'Leave open and continue (MMR-7)'],
      ['Which port?', 'Leave open and continue (MMR-7)'],
      ['Who signs?', 'Leave open and review (MMR-7)'],
    ] as const) {
      await heading(layer, name);
      pick(layer, 'Leave it open');
      fireEvent.click(button(layer, next));
    }
    await heading(layer, 'Check your answers');
    pick(layer, 'Not groomed');
    expect(layer).toHaveTextContent('Sending sets the grooming of MMR-7.');
    expect(layer).toHaveTextContent('Sets Not groomed. Drops 3 open questions.');
    fireEvent.click(button(layer, 'Set grooming'));
    await heading(layer, 'Grooming set');
    expect(groom).toHaveBeenCalledExactlyOnceWith({
      data: { ids: ['MMR-7'], state: 'not_groomed' },
    });
  });
});

describe('one question', () => {
  beforeEach(() => {
    world.review = served([question('MMR-7', 'Should cost show for each run?')]);
  });

  it('is one screen with the call, its commit disabled until both are complete', async () => {
    const { layer } = await open();
    await heading(layer, 'Should cost show for each run?');
    expect(within(layer).queryByText('1 of 1')).toBeNull();
    expect(
      within(within(layer).getByRole('navigation', { name: 'Questions' })).getAllByRole('button'),
    ).toHaveLength(1);
    expect(layer).toHaveTextContent(
      'Skip the answer. Your grooming call decides whether the question stays open.',
    );
    expect(button(layer, 'Set grooming (MMR-7)')).toBeDisabled();
    answerWith(layer, 'Summed.');
    expect(layer).toHaveTextContent('Make the grooming call to send.');
    expect(button(layer, 'Send answer (MMR-7)')).toBeDisabled();
    pick(layer, 'Groomed');
    expect(layer).toHaveTextContent('Saves 1 answer and sets Groomed.');
    fireEvent.click(button(layer, 'Send answer (MMR-7)'));
    await heading(layer, 'Answers recorded');
    expect(groom).toHaveBeenCalledExactlyOnceWith({
      data: {
        ids: ['MMR-7'],
        note: 'Answers:\n\n**Should cost show for each run?**\n\n> Summed.',
        state: 'groomed',
      },
    });
  });

  it('leaves the Still needs answers box empty when the question is answered, not left open', async () => {
    const { layer } = await open();
    await heading(layer, 'Should cost show for each run?');
    pick(layer, 'Still needs answers');
    answerWith(layer, 'Summed.');
    const box = within(layer).getByRole('textbox', { name: 'Questions still open' });
    expect(box).toHaveValue('');
    expect(layer).not.toHaveTextContent('Filled from');
  });

  it('fills an empty Still needs answers box when the question is then left open', async () => {
    const { layer } = await open();
    await heading(layer, 'Should cost show for each run?');
    pick(layer, 'Still needs answers');
    pick(layer, 'Leave it open');
    const box = within(layer).getByRole('textbox', { name: 'Questions still open' });
    expect(box).toHaveValue('1. Should cost show for each run?');
    expect(layer).toHaveTextContent('Filled from the 1 question you left open.');
  });

  it('holds the commit offline, with the offline line, and keeps every choice', async () => {
    const { layer, qc } = await open();
    await heading(layer, 'Should cost show for each run?');
    answerWith(layer, 'Summed.');
    pick(layer, 'Groomed');
    vi.mocked(review).mockRejectedValue(new Error('unreachable'));
    await act(() => qc.refetchQueries({ queryKey: ['review', browserTimeZone()] }));
    await waitFor(() => {
      expect(layer).toHaveTextContent('You’re offline. Send works when the connection is back.');
    });
    expect(button(layer, 'Send answer (MMR-7)')).toBeDisabled();
    expect(within(layer).getByRole('textbox', { name: 'Your answer' })).toHaveValue('Summed.');
  });
});

describe('the write', () => {
  it('holds Send, Back, Change, and Close while it runs, and sends once for a double click', async () => {
    const gate = Promise.withResolvers<Awaited<ReturnType<typeof groom>>>();
    vi.mocked(groom).mockReturnValue(gate.promise);
    const { layer } = await open();
    await toClosing(layer);
    pick(layer, 'Groomed');
    fireEvent.click(button(layer, 'Send 1 answer'), { detail: 1 });
    fireEvent.click(button(layer, 'Sending…'), { detail: 2 });
    await waitFor(() => expect(button(layer, 'Sending…')).toBeDisabled());
    expect(button(layer, 'Back')).toBeDisabled();
    expect(button(layer, 'Change your answer to question 1')).toBeDisabled();
    expect(button(layer, 'Close the walkthrough')).toBeDisabled();
    await act(async () => {
      gate.resolve([]);
      await gate.promise;
    });
    await heading(layer, 'Answers recorded');
    expect(groom).toHaveBeenCalledOnce();
  });

  it('keeps every answer and the call when refused, with focus back on Send', async () => {
    vi.mocked(groom).mockRejectedValueOnce(new Error('The host refused the write.'));
    const { layer } = await open();
    await toClosing(layer);
    pick(layer, 'Groomed');
    const send = button(layer, 'Send 1 answer');
    act(() => send.focus());
    fireEvent.click(send);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('The host refused the write.');
    });
    await waitFor(() => expect(button(layer, 'Send 1 answer')).toBeEnabled());
    expect(within(layer).getByRole('radio', { name: 'Groomed' })).toBeChecked();
    expect(layer).toHaveTextContent('Which store?AnsweredSQLite.');
    expect(openQuestionDraft('MMR-7', NOTE)?.choices[0]).toStrictEqual({
      answer: 'SQLite.',
      choice: 'answer',
    });
  });
});

describe('a question that changes while open', () => {
  it('says it no longer waits on every step and holds Send at Nothing to send', async () => {
    const { layer, qc } = await open();
    await heading(layer, 'Which store?');
    await refetch(qc, served([question('MMR-7', '1. Something else entirely?')]));
    await waitFor(() => {
      expect(layer).toHaveTextContent('This question no longer waits on you');
    });
    expect(within(layer).queryByRole('radiogroup')).toBeNull();
    fireEvent.click(button(layer, 'Continue (MMR-7)'));
    await heading(layer, 'Which port?');
    fireEvent.click(button(layer, 'Continue (MMR-7)'));
    await heading(layer, 'Who signs?');
    fireEvent.click(button(layer, 'Review (MMR-7)'));
    await heading(layer, 'Check your answers');
    expect(button(layer, 'Nothing to send')).toBeDisabled();
    expect(within(layer).queryByRole('radiogroup', { name: 'Your grooming call' })).toBeNull();
  });

  it('treats the question its own Send is writing as unchanged until the result shows', async () => {
    const after = served([question('MMR-8', '1. Next?\n2. And?')]);
    const { layer, qc } = await open();
    vi.mocked(groom).mockImplementation(async () => {
      await refetch(qc, after);
      expect(layer).not.toHaveTextContent('This question no longer waits on you');
      return [];
    });
    await toClosing(layer);
    pick(layer, 'Groomed');
    fireEvent.click(button(layer, 'Send 1 answer'));
    await heading(layer, 'Answers recorded');
    expect(layer).not.toHaveTextContent('This question no longer waits on you');
  });
});

describe('the done screen', () => {
  it('shows each outcome, the call, the next question waiting, and the link back', async () => {
    world.review = served([question('MMR-7', NOTE), question('MMR-8', '1. Next?\n2. And?')]);
    const { layer, router } = await open();
    await toClosing(layer);
    pick(layer, 'Groomed');
    fireEvent.click(button(layer, 'Send 1 answer'));
    const done = await heading(layer, 'Answers recorded');
    await waitFor(() => expect(done).toHaveFocus());
    expect(layer).toHaveTextContent('1 answer saved as one note. MMR-7 is now Groomed.');
    const outcomes = within(layer).getByRole('list', { name: 'Questions' });
    expect(outcomes).toHaveTextContent('AnsweredWhich store?');
    expect(outcomes).toHaveTextContent('DroppedWhich port?');
    expect(layer).toHaveTextContent('MMR-8 has 2 questions for you');
    const next = within(layer).getByRole('link', { name: 'Answer it' });
    expect(next).toHaveAttribute('href', '/p/MMR/8?mode=questions');
    expect(within(layer).getByRole('link', { name: 'Back to MMR-7' })).toHaveAttribute(
      'href',
      '/p/MMR/7',
    );
    fireEvent.click(next);
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/8'));
    expect(readMark(router.state.location.state)).toBeUndefined();
  });

  it('leaves the next question out when none waits', async () => {
    const { layer } = await open();
    await toClosing(layer);
    pick(layer, 'Groomed');
    fireEvent.click(button(layer, 'Send 1 answer'));
    await heading(layer, 'Answers recorded');
    expect(within(layer).queryByRole('link', { name: 'Answer it' })).toBeNull();
  });
});

describe('drafts', () => {
  it('restores the choices and the call when the walkthrough opens again on the same question', async () => {
    const first = await open();
    await toClosing(first.layer);
    pick(first.layer, 'Groomed');
    first.unmount();

    const { layer } = await open();
    await heading(layer, 'Which store?');
    expect(within(layer).getByRole('radio', { name: 'Answer it' })).toBeChecked();
    expect(within(layer).getByRole('textbox', { name: 'Your answer' })).toHaveValue('SQLite.');
    expect(openQuestionDraft('MMR-7', NOTE)?.call.state).toBe('groomed');
  });

  it('drops a draft written for another question', async () => {
    writeQuestionDraft('MMR-7', {
      call: { filled: null, open: '', state: 'groomed' },
      choices: [{ answer: 'Old.', choice: 'answer' }],
      question: 'An older question?',
    });
    const { layer } = await open();
    await heading(layer, 'Which store?');
    expect(within(layer).getByRole('radio', { name: 'Answer it' })).not.toBeChecked();
  });

  it('removes the draft once a Send is recorded', async () => {
    const { layer } = await open();
    await toClosing(layer);
    pick(layer, 'Groomed');
    fireEvent.click(button(layer, 'Send 1 answer'));
    await heading(layer, 'Answers recorded');
    expect(openQuestionDraft('MMR-7', NOTE)).toBeNull();
  });
});

test('the next question waiting is the queue’s first on another task, counted by its split', () => {
  const read = report([
    question('MMR-7', NOTE),
    blocked('MMR-9'),
    question('MMR-8', 'A single question?'),
  ]);
  expect(nextQuestionOf(read, 'MMR-7')).toStrictEqual({ count: 1, task: 'MMR-8' });
  expect(nextQuestionOf(read, 'MMR-8')).toStrictEqual({ count: 3, task: 'MMR-7' });
  expect(nextQuestionOf(report([question('MMR-7', NOTE)]), 'MMR-7')).toBeNull();
});
