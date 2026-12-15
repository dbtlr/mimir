import { describe, expect, it } from 'vitest';

import { needsYouCards, withKnownTasks } from '../components/needs-you-deck-model';
import { needsYouTasks, upNext, workOnce } from '../lib/scoped-work';
import { blocked, decision, question, report, stopped } from './needs-you-fixtures';
import { engineWork, frontierRow, nowRow } from './views-fixtures';

/*
 * Desktop Work shows each task once (ADR 0050, MMR-977 refinement): Needs you
 * claims its tasks first, Now the rest of what is in flight with the agent's
 * run, and Up next what is left that can start, each before its display cap.
 * The composition is pure, so its rules are swept here; the page tests prove
 * the sections render what it returns.
 */

const ready = (id: string) => frontierRow({ grooming: 'groomed', id, status: 'ready' });
const frontier = (...ids: string[]) => ({ ...engineWork().frontier, runnable: ids.map(ready) });
const ids = (rows: readonly { task: { id: string } }[]) => rows.map((row) => row.task.id);

describe('the tasks Needs you claims', () => {
  it('holds a question’s and a blocked task’s own cards, never a bundle’s decisions or a stopped delivery', () => {
    const cards = needsYouCards(
      report([
        question('MMR-7'),
        blocked('MMR-8'),
        decision('MMR-q1', { tasks: ['MMR-9'] }),
        decision('MMR-q2', { delivery: 'MMR-d1', tasks: ['MMR-10'] }),
        stopped('MMR-d1'),
      ]),
    );

    expect([...needsYouTasks(cards)]).toStrictEqual(['MMR-7', 'MMR-8']);
  });
});

describe('the tasks Work knows need you (MMR-992)', () => {
  it('adds a card for each task the work read lists that no review card holds, after them, in its order', () => {
    const cards = needsYouCards(report([question('MMR-7')]));
    const known = withKnownTasks(cards, [
      blocked('MMR-9'),
      question('MMR-7'),
      decision('MMR-q1', { tasks: ['MMR-10'] }),
      question('MMR-8'),
    ]);

    expect(known.map((card) => [card.key, card.unread === true])).toStrictEqual([
      ['MMR-7', false],
      ['MMR-9', true],
      ['MMR-8', true],
    ]);
    expect([...needsYouTasks(known)]).toStrictEqual(['MMR-7', 'MMR-9', 'MMR-8']);
  });

  it('gives a known card what its row says and leaves its detail and action to the review read', () => {
    const [card] = withKnownTasks([], [question('MMR-8')]);

    expect(card).toMatchObject({
      id: 'MMR-8',
      lead: { kind: 'attention', word: 'Question' },
      preview: {
        open: { id: 'MMR-8', kind: 'task' },
        reason: { strong: 'Needs an answer before it can start.' },
      },
      projectKey: 'MMR',
      title: 'Task MMR-8',
    });
    expect(card?.detail).toBeUndefined();
    expect(card?.action).toBeUndefined();
  });
});

describe('each task once', () => {
  it('gives the run to Needs you when its task has a card there, so Now leaves it out', () => {
    const once = workOnce({
      frontier: frontier(),
      needsYou: new Set(['MMR-640']),
      now: [nowRow({ id: 'MMR-11' })],
      run: 'MMR-640',
    });

    expect(once.runInNeedsYou).toBe(true);
    expect(ids(once.now)).toStrictEqual(['MMR-11']);
  });

  it('keeps the run in Now once its task’s card has left Needs you', () => {
    const once = workOnce({
      frontier: frontier('MMR-640', 'MMR-20'),
      needsYou: new Set(),
      now: [],
      run: 'MMR-640',
    });

    expect(once.runInNeedsYou).toBe(false);
    // Up next shows other startable work: the run's task is already in Now.
    expect(ids(once.next.cards)).toStrictEqual(['MMR-20']);
  });

  it('keeps the run and every task in its own section until the Needs you read lands', () => {
    const once = workOnce({
      frontier: frontier('MMR-20'),
      needsYou: undefined,
      now: [nowRow({ id: 'MMR-11' })],
      run: 'MMR-640',
    });

    expect(once.runInNeedsYou).toBe(false);
    expect(ids(once.now)).toStrictEqual(['MMR-11']);
    expect(ids(once.next.cards)).toStrictEqual(['MMR-20']);
  });

  it('leaves out of Now a task Needs you holds, before Now’s cap counts it', () => {
    const once = workOnce({
      frontier: frontier(),
      needsYou: new Set(['MMR-12']),
      now: [nowRow({ id: 'MMR-11' }), nowRow({ id: 'MMR-12' }), nowRow({ id: 'MMR-13' })],
      run: undefined,
    });

    expect(ids(once.now)).toStrictEqual(['MMR-11', 'MMR-13']);
  });

  it('fills Up next’s three cards from what no section above holds', () => {
    const once = workOnce({
      frontier: frontier('MMR-20', 'MMR-21', 'MMR-22', 'MMR-23', 'MMR-24'),
      needsYou: new Set(['MMR-20']),
      now: [nowRow({ id: 'MMR-21' })],
      run: 'MMR-22',
    });

    expect(ids(once.next.cards)).toStrictEqual(['MMR-23', 'MMR-24']);
    // "N can start" counts the Tasks list's Ready to start, which See all opens and never subtracts.
    expect(once.next.total).toBe(5);
  });

  it('keeps the unlocks row, which names a prerequisite rather than showing a task', () => {
    const work = engineWork().frontier;
    const once = workOnce({
      frontier: {
        ...work,
        nextToUnlock: [
          {
            prerequisite: { id: 'MMR-11', status: 'in_progress', title: 'Wire it' },
            tasks: [{ ...ready('MMR-24'), awaitingOn: ['MMR-11'] }],
          },
        ],
      },
      needsYou: new Set(),
      now: [nowRow({ id: 'MMR-11' })],
      run: undefined,
    });

    expect(once.next.unlocks).toStrictEqual({ count: 1, id: 'MMR-11' });
  });
});

describe('Up next without the page’s claims', () => {
  it('is the frontier’s first three that can start, as before', () => {
    const next = upNext(frontier('MMR-20', 'MMR-21', 'MMR-22', 'MMR-23'));

    expect(ids(next.cards)).toStrictEqual(['MMR-20', 'MMR-21', 'MMR-22']);
    expect(next.total).toBe(4);
  });
});
