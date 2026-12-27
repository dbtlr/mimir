import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { projectWork, review } from '../api/fns/views';
import { consoleRoutes } from '../router';
import { runningActivity } from './agent-fixtures';
import { serveAgent } from './agent-fns';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { blocked, decision, question, report, stopped } from './needs-you-fixtures';
import { engineContainer, engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { engineWork, frontierRow, nowRow } from './views-fixtures';
import { serveViews } from './views-fns';

vi.mock('../api/fns/agent');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

/*
 * Desktop Work shows each task once. The case
 * that repeated one: an agent grooming a task that asks a question. Needs you
 * holds its card, and the run rides on it, with its facts and Stop beside
 * Answer…; Now leaves the run out. Once answered, the run is Now's again, and
 * Up next leaves its task out. A phone keeps both, as before.
 */

// Mon Oct 12 2026, 18:00 in the suite's pinned zone (America/New_York).
const NOW = Date.parse('2026-10-12T22:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const TITLE = 'Show each clone’s last sync';

const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-1', status: 'ready', title: 'Initiative', type: 'initiative' }, [
    engineTree({ id: 'MMR-2', parent: 'MMR-1', status: 'ready', title: 'Phase A', type: 'phase' }, [
      engineTree({ id: 'MMR-640', parent: 'MMR-2', status: 'ready', title: TITLE, type: 'task' }),
    ]),
  ]),
]);

const PROJECT = engineProject({ id: 'MMR', title: 'Mimir' });
const PHASE = engineContainer({
  id: 'MMR-2',
  parent: 'MMR-1',
  status: 'ready',
  title: 'Phase A',
  type: 'phase',
});

/** MMR-640 asking where the pin lives, in the work read and the review read alike. */
const asking = () => {
  const row = question('MMR-640');
  return { row: { ...row, task: { ...row.task, parent: 'MMR-2', title: TITLE } } };
};

const answering = () => {
  const { row } = asking();
  return {
    review: report([row]),
    work: engineWork({
      needsYou: [row],
      now: [nowRow({ id: 'MMR-11', title: 'Wire the dialect' })],
    }),
  };
};

const startable = (id: string, title: string) =>
  frontierRow({ grooming: 'groomed', id, parent: 'MMR-2', status: 'ready', title });

/** MMR-640 answered and groomed: it can start while the run still grooms it. */
const answered = () =>
  engineWork({
    frontier: { ...engineWork().frontier, runnable: [startable('MMR-640', TITLE)] },
    now: [nowRow({ id: 'MMR-11', title: 'Wire the dialect' })],
  });

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** Serve the world and open `url`; the run grooms MMR-640 and can be stopped. */
async function open(
  url: string,
  {
    work,
    reviewed,
    record = PROJECT,
  }: {
    work: ReturnType<typeof engineWork>;
    reviewed?: ReturnType<typeof report>;
    record?: typeof PROJECT;
  },
) {
  serveBrowse({
    tasks: [engineTask({ id: 'MMR-640', parent: 'MMR-2', status: 'ready', title: TITLE })],
  });
  serveShell({ trees: { MMR: TREE } });
  serveNodes({ nodes: [record], notes: { [record.id]: [] } });
  const views = serveViews({
    nodes: { 'MMR-2': { ...work, scope: { id: 'MMR-2', kind: 'phase', title: 'Phase A' } } },
    projects: { MMR: work },
    ...(reviewed === undefined ? {} : { review: reviewed }),
  });
  const agent = serveAgent({ activity: runningActivity({ cancellable: true }, TITLE) });
  const client = quietClient();
  const rendered = await renderRoute(consoleRoutes, url, client);
  // Beside the sidebar a project's page is headed by its view's name, Work, and a phase's by its title.
  await screen.findByRole('heading', { level: 1 });
  // From 1024 the sidebar holds the project's views, so Work is the page's main region, not a tab panel.
  const panel = screen.getByRole('main');
  return { agent, client, panel, router: rendered.router, views };
}

const region = (panel: HTMLElement, name: string) =>
  within(panel).findByRole('region', { name: new RegExp(`^${name}`) });

/** The feed card a control or title sits in. */
const cardOf = (inside: HTMLElement): HTMLElement => {
  const card = inside.closest<HTMLElement>('[data-slot="feed-card"]');
  if (card === null) {
    throw new Error('not inside a feed card');
  }
  return card;
};

/** A card's own controls, after its title: its action, or Open, and a run's Stop. */
const actionsOf = (card: HTMLElement): HTMLElement => {
  const row = card.querySelector<HTMLElement>('[data-slot="feed-card-action"]');
  if (row === null) {
    throw new Error('the card has no controls');
  }
  return row;
};

/** Every place the page names MMR-640's title: a card's target or a row's link. */
const mentions = (panel: HTMLElement) => [
  ...within(panel).queryAllByRole('button', { name: TITLE }),
  ...within(panel).queryAllByRole('link', { name: TITLE }),
];

/** The facts of a question whose task still waits on MMR-11. */
const waits = (id: string) => ({ awaitingOn: ['MMR-11'], heldUp: null, id });

describe('desktop Work shows each task once', () => {
  beforeEach(() => {
    stubViewport('desktop');
  });

  it('holds a running task that needs an answer once, in Needs you, with Answer…, its run, and Stop', async () => {
    const { review: reviewed, work } = answering();
    const { panel } = await open('/p/MMR', { reviewed, work });

    const needs = await region(panel, 'Needs you');
    const stop = await within(needs).findByRole('button', { name: 'Stop run on MMR-640' });
    const card = stop.closest<HTMLElement>('[data-slot="feed-card"]');
    expect(card).not.toBeNull();
    expect(
      within(card as HTMLElement).getByRole('button', { name: 'Answer MMR-640' }),
    ).toBeVisible();
    expect(card).toHaveTextContent('Agent grooming');
    expect(card).toHaveTextContent('0.36M of 4M tokens');
    expect(mentions(panel)).toHaveLength(1);
    expect(within(panel).getAllByRole('button', { name: /^Stop run on / })).toHaveLength(1);
    // Now keeps its other work and its count, without the run's row.
    const now = await region(panel, 'Now');
    expect(within(now).getByRole('heading', { level: 2 })).toHaveTextContent(/^Now\s*1$/u);
  });

  it('opens a card with what the question still waits on, and a run’s facts take its place', async () => {
    const { row } = asking();
    const other = question('MMR-641');
    const { panel } = await open('/p/MMR', {
      reviewed: report([row, other], { facts: { tasks: [waits('MMR-640'), waits('MMR-641')] } }),
      work: engineWork({ needsYou: [row, other] }),
    });
    const needs = await region(panel, 'Needs you');
    const running = cardOf(
      await within(needs).findByRole('button', { name: 'Stop run on MMR-640' }),
    );
    expect(running).toHaveTextContent('Agent grooming');
    expect(running).not.toHaveTextContent('Still waits on');
    expect(cardOf(within(needs).getByRole('button', { name: 'Task MMR-641' }))).toHaveTextContent(
      'Still waits on MMR-11. Where does the pin live?',
    );
  });

  it('returns Stop’s confirm to the Stop on the task’s Needs you card', async () => {
    const { review: reviewed, work } = answering();
    const { panel } = await open('/p/MMR', { reviewed, work });
    const needs = await region(panel, 'Needs you');
    const stop = await within(needs).findByRole('button', { name: 'Stop run on MMR-640' });

    await userEvent.click(stop);
    const dialog = await screen.findByRole('alertdialog', { name: 'Stop the agent on MMR-640?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep running' }));

    await waitFor(() => {
      expect(within(needs).getByRole('button', { name: 'Stop run on MMR-640' })).toHaveFocus();
    });
  });

  it('returns Stop’s confirm to the task’s card when the run ended while the confirm was open', async () => {
    const { review: reviewed, work } = answering();
    const { agent, client, panel } = await open('/p/MMR', { reviewed, work });
    const needs = await region(panel, 'Needs you');
    await userEvent.click(
      await within(needs).findByRole('button', { name: 'Stop run on MMR-640' }),
    );
    const dialog = await screen.findByRole('alertdialog', { name: 'Stop the agent on MMR-640?' });

    // The run finishes on its own; the question still waits, so the card stays.
    agent.activity = { running: null };
    await client.invalidateQueries();
    await waitFor(() => {
      expect(within(needs).queryByRole('button', { name: 'Stop run on MMR-640' })).toBeNull();
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep running' }));

    await waitFor(() => {
      expect(within(needs).getByRole('button', { name: TITLE })).toHaveFocus();
    });
  });

  it('keeps focus on Stop when the run moves from Now onto its task’s Needs you card', async () => {
    const work = engineWork({
      frontier: { ...engineWork().frontier, runnable: [startable('MMR-640', TITLE)] },
      now: [nowRow({ id: 'MMR-11', title: 'Wire the dialect' })],
    });
    const { client, panel, views } = await open('/p/MMR', { reviewed: report([]), work });
    const now = await region(panel, 'Now');
    (await within(now).findByRole('button', { name: 'Stop run on MMR-640' })).focus();

    // The agent asks a question while it grooms: the task needs you in both reads.
    const { review: reviewed, work: asked } = answering();
    views.projects.MMR = asked;
    views.review = reviewed;
    await client.invalidateQueries();

    const needs = await region(panel, 'Needs you');
    await waitFor(() => {
      expect(within(needs).getByRole('button', { name: 'Stop run on MMR-640' })).toHaveFocus();
    });
  });

  describe('when the question is answered elsewhere while focus is on the card’s Stop', () => {
    const ROTATE = 'Rotate the signing key';
    const rotate = () => ({
      ...blocked('MMR-642'),
      task: { ...blocked('MMR-642').task, title: ROTATE },
    });

    it('follows the run’s Stop back to Now', async () => {
      const { review: reviewed, work } = answering();
      const { client, panel, views } = await open('/p/MMR', { reviewed, work });
      const needs = await region(panel, 'Needs you');
      (await within(needs).findByRole('button', { name: 'Stop run on MMR-640' })).focus();

      views.projects.MMR = answered();
      views.review = report([]);
      await client.invalidateQueries();

      const now = await region(panel, 'Now');
      await waitFor(() => {
        expect(within(now).getByRole('button', { name: 'Stop run on MMR-640' })).toHaveFocus();
      });
    });

    it('follows Stop when the last known card leaves before review succeeds', async () => {
      const pending = open('/p/MMR', { work: answering().work });
      vi.mocked(review).mockRejectedValue(new TypeError('fetch failed'));
      const { client, panel, views } = await pending;
      const needs = await region(panel, 'Needs you');
      await within(needs).findByText('Couldn’t load task details.');
      (await within(needs).findByRole('button', { name: 'Stop run on MMR-640' })).focus();

      views.projects.MMR = answered();
      await client.invalidateQueries();

      const now = await region(panel, 'Now');
      await expect(
        within(now).findByRole('button', { name: 'Stop run on MMR-640' }),
      ).resolves.toHaveFocus();
    });

    it('follows Stop back after the forward handoff mounted a new deck', async () => {
      const pending = open('/p/MMR', { work: answered() });
      vi.mocked(review).mockRejectedValueOnce(new TypeError('fetch failed'));
      const { client, panel, views } = await pending;
      await within(panel).findByText('Couldn’t load what needs you.');
      const now = await region(panel, 'Now');
      (await within(now).findByRole('button', { name: 'Stop run on MMR-640' })).focus();

      const asked = answering();
      views.projects.MMR = asked.work;
      views.review = asked.review;
      await client.invalidateQueries();
      const needs = await region(panel, String.raw`Needs you\s+1`);
      await expect(
        within(needs).findByRole('button', { name: 'Stop run on MMR-640' }),
      ).resolves.toHaveFocus();

      views.projects.MMR = answered();
      views.review = report([]);
      await client.invalidateQueries();
      await expect(
        within(now).findByRole('button', { name: 'Stop run on MMR-640' }),
      ).resolves.toHaveFocus();
    });

    it('follows it to Now past the cards that stay in Needs you', async () => {
      const { row } = asking();
      const { client, panel, views } = await open('/p/MMR', {
        reviewed: report([row, rotate()]),
        work: engineWork({
          needsYou: [row, rotate()],
          now: [nowRow({ id: 'MMR-11', title: 'Wire the dialect' })],
        }),
      });
      const needs = await region(panel, 'Needs you');
      (await within(needs).findByRole('button', { name: 'Stop run on MMR-640' })).focus();

      views.projects.MMR = { ...answered(), needsYou: [rotate()] };
      views.review = report([rotate()]);
      await client.invalidateQueries();

      const now = await region(panel, 'Now');
      await waitFor(() => {
        expect(within(now).getByRole('button', { name: 'Stop run on MMR-640' })).toHaveFocus();
      });
      expect(within(needs).getByRole('button', { name: ROTATE })).toBeVisible();
    });

    it('leaves focus on another card where it is', async () => {
      const { row } = asking();
      const { client, panel, views } = await open('/p/MMR', {
        reviewed: report([row, rotate()]),
        work: engineWork({
          needsYou: [row, rotate()],
          now: [nowRow({ id: 'MMR-11', title: 'Wire the dialect' })],
        }),
      });
      const needs = await region(panel, 'Needs you');
      const other = await within(needs).findByRole('button', { name: ROTATE });
      other.focus();

      views.projects.MMR = { ...answered(), needsYou: [rotate()] };
      views.review = report([rotate()]);
      await client.invalidateQueries();

      const now = await region(panel, 'Now');
      await within(now).findByRole('button', { name: 'Stop run on MMR-640' });
      expect(other).toHaveFocus();
    });

    it('does not hand focus to another run’s Stop on the same task', async () => {
      const { review: reviewed, work } = answering();
      const { agent, client, panel, views } = await open('/p/MMR', { reviewed, work });
      const needs = await region(panel, 'Needs you');
      (await within(needs).findByRole('button', { name: 'Stop run on MMR-640' })).focus();

      // The run ended as the question was answered, and a new run took up the task.
      agent.activity = runningActivity({ cancellable: true, id: 'run-2' }, TITLE);
      views.projects.MMR = answered();
      views.review = report([]);
      await client.invalidateQueries();

      const now = await region(panel, 'Now');
      const stop = await within(now).findByRole('button', { name: 'Stop run on MMR-640' });
      await waitFor(() => {
        expect(screen.getByText('Nothing here needs you.')).toHaveFocus();
      });
      expect(stop).not.toHaveFocus();
    });
  });

  it('gives the run back to Now once the question is answered, and Up next leaves its task out', async () => {
    const { review: reviewed, work } = answering();
    const { client, panel, views } = await open('/p/MMR', { reviewed, work });
    await within(panel).findByRole('button', { name: 'Stop run on MMR-640' });

    // Answered and groomed, the task can start while the run still grooms it.
    views.projects.MMR = engineWork({
      frontier: {
        ...engineWork().frontier,
        runnable: [startable('MMR-640', TITLE), startable('MMR-20', 'Add the SQLite dialect')],
      },
    });
    views.review = report([]);
    await client.invalidateQueries();

    const now = await region(panel, 'Now');
    await expect(within(now).findByRole('link', { name: TITLE })).resolves.toBeVisible();
    expect(within(now).getByRole('button', { name: 'Stop run on MMR-640' })).toBeVisible();
    const next = await region(panel, 'Up next');
    expect(within(next).queryByRole('button', { name: TITLE })).toBeNull();
    expect(within(next).getByRole('button', { name: 'Add the SQLite dialect' })).toBeVisible();
    // The head counts Ready to start, the list See all opens, which still holds the task.
    expect(within(next).getByRole('heading', { level: 2 })).toHaveTextContent(/2 ready/u);
    await waitFor(() => {
      expect(mentions(panel)).toHaveLength(1);
    });
    expect(within(panel).queryByRole('region', { name: /^Needs you/ })).toBeNull();
  });

  it('keeps the run in Now while its task’s card sits past the deck’s first page', async () => {
    const { row } = asking();
    const rows = [...['MMR-601', 'MMR-602', 'MMR-603', 'MMR-604'].map((id) => question(id)), row];
    const work = engineWork({
      needsYou: rows,
      now: [nowRow({ id: 'MMR-11', title: 'Wire the dialect' })],
    });
    const { panel } = await open('/p/MMR', { reviewed: report(rows), work });

    const now = await region(panel, 'Now');
    await expect(
      within(now).findByRole('button', { name: 'Stop run on MMR-640' }),
    ).resolves.toBeVisible();
  });

  it('rides the run on the task’s known card while the Needs you read is still on its way', async () => {
    const { work } = answering();
    const pending = open('/p/MMR', { work });
    vi.mocked(review).mockReturnValue(Promise.withResolvers<never>().promise);
    const { panel } = await pending;

    const needs = await region(panel, 'Needs you');
    const card = cardOf(await within(needs).findByRole('button', { name: TITLE }));
    const controls = actionsOf(card);
    expect(within(controls).getByRole('link', { name: 'Open MMR-640' })).toBeVisible();
    expect(within(controls).getByRole('button', { name: 'Stop run on MMR-640' })).toBeVisible();
    expect(card).toHaveTextContent('Agent grooming');
    expect(mentions(panel)).toHaveLength(1);
    expect(within(panel).getAllByRole('button', { name: /^Stop run on / })).toHaveLength(1);
  });

  it('keeps the run and its Stop on the task’s known card when the Needs you read failed', async () => {
    const { work } = answering();
    const pending = open('/p/MMR', { work });
    vi.mocked(review).mockRejectedValue(new TypeError('fetch failed'));
    const { panel } = await pending;

    const needs = await region(panel, 'Needs you');
    await expect(within(needs).findByText('Couldn’t load task details.')).resolves.toBeVisible();
    const card = cardOf(within(needs).getByRole('button', { name: TITLE }));
    expect(within(card).getByRole('button', { name: 'Stop run on MMR-640' })).toBeVisible();
    expect(mentions(panel)).toHaveLength(1);
  });

  it('keeps a bundle of decisions apart: work built on them stays in its own section', async () => {
    const work = engineWork({
      needsYou: [decision('MMR-q1', { tasks: ['MMR-640'] })],
    });
    const { panel } = await open('/p/MMR', {
      reviewed: report([decision('MMR-q1', { tasks: ['MMR-640'] })]),
      work,
    });

    const needs = await region(panel, 'Needs you');
    await expect(
      within(needs).findByRole('button', { name: /Review 1 decision/ }),
    ).resolves.toBeVisible();
    const now = await region(panel, 'Now');
    expect(within(now).getByRole('link', { name: TITLE })).toBeVisible();
    expect(within(needs).queryByRole('button', { name: 'Stop run on MMR-640' })).toBeNull();
  });

  it('does the same on a phase’s Work, whose deck holds the phase’s cards', async () => {
    const { review: reviewed, work } = answering();
    const { panel } = await open('/p/MMR/2', { record: PHASE, reviewed, work });

    const needs = await region(panel, 'Needs you');
    await expect(
      within(needs).findByRole('button', { name: 'Stop run on MMR-640' }),
    ).resolves.toBeVisible();
    expect(mentions(panel)).toHaveLength(1);
  });

  it('still lists the task in the project’s Tasks inventory', async () => {
    const { review: reviewed, work } = answering();
    const { panel, router } = await open('/p/MMR', { reviewed, work });
    await within(panel).findByRole('button', { name: 'Stop run on MMR-640' });

    await router.navigate({ params: { key: 'MMR' }, to: '/p/$key/tasks' });

    await expect(screen.findByText(TITLE)).resolves.toBeVisible();
  });
});

/*
 * Work keeps a task its own read lists as needing you on a card while the
 * review read, which carries the card's details, is pending, failed, or
 * disagrees (MMR-992): its card holds the line Skeleton, or after a failure a
 * line that says where the details are, and Open MMR-N; one Try again above
 * the cards reads the review again for all of them.
 */
describe('Work keeps the tasks it knows need you while their details are unread', () => {
  const BLOCKED_A = 'Integrate App Store receipts';
  const BLOCKED_B = 'Rotate the signing key';
  const blockedA = () => ({
    ...blocked('MMR-641'),
    task: { ...blocked('MMR-641').task, title: BLOCKED_A },
  });
  const blockedRows = () => [
    blockedA(),
    { ...blocked('MMR-642'), task: { ...blocked('MMR-642').task, title: BLOCKED_B } },
  ];
  /** MMR-641 blocked beside a decision and a stopped delivery, in the work read's needs-you rows. */
  const mixed = () => [blockedA(), decision('MMR-q1', {}), stopped('MMR-d1')];

  beforeEach(() => {
    stubViewport('desktop');
  });

  it('shows a known blocked task’s card with a loading line and Open while the review read is on its way', async () => {
    const rows = blockedRows();
    const pending = open('/p/MMR', { work: engineWork({ needsYou: rows }) });
    vi.mocked(review).mockReturnValue(Promise.withResolvers<never>().promise);
    const { panel } = await pending;

    const needs = await region(panel, 'Needs you');
    expect(within(needs).getByRole('heading', { level: 2 })).toHaveTextContent(/^Needs you\s*2$/u);
    const card = cardOf(await within(needs).findByRole('button', { name: BLOCKED_A }));
    expect(card).toHaveTextContent('Blocked');
    expect(card).toHaveTextContent('Loading details');
    const loading = within(needs).getByText('Loading task details.');
    expect(loading.closest('[aria-live="polite"]')).not.toBeNull();
    expect(within(actionsOf(card)).getByRole('link', { name: 'Open MMR-641' })).toHaveAttribute(
      'href',
      '/p/MMR/641',
    );
    expect(within(needs).queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('keeps the known cards after a failure, under one line with one Try again for them all', async () => {
    const rows = blockedRows();
    const pending = open('/p/MMR', { work: engineWork({ needsYou: rows }) });
    vi.mocked(review).mockRejectedValue(new TypeError('fetch failed'));
    const { panel } = await pending;

    const needs = await region(panel, 'Needs you');
    await expect(within(needs).findByText('Couldn’t load task details.')).resolves.toBeVisible();
    expect(within(needs).getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
    for (const [id, title] of [
      ['MMR-641', BLOCKED_A],
      ['MMR-642', BLOCKED_B],
    ] as const) {
      const card = cardOf(within(needs).getByRole('button', { name: title }));
      expect(card).toHaveTextContent('Open the task to see why it’s blocked.');
      expect(within(actionsOf(card)).getByRole('link', { name: `Open ${id}` })).toBeVisible();
    }
    expect(within(panel).queryByText('Couldn’t load what needs you.')).toBeNull();
  });

  it('keeps words typed for a known task in its preview while the review read has no card for it', async () => {
    const rows = blockedRows();
    const { client, panel } = await open('/p/MMR', {
      reviewed: report(rows),
      work: engineWork({ needsYou: rows }),
    });
    const needs = await region(panel, 'Needs you');
    await userEvent.click(await within(needs).findByRole('button', { name: 'Reply to MMR-641' }));
    const preview = await screen.findByRole('dialog', { name: BLOCKED_A });
    const box = () => within(preview).getByRole('textbox', { name: /^Your reply/u });
    await userEvent.type(box(), 'Approved');

    vi.mocked(review).mockResolvedValue(report([]));
    await act(async () => {
      await client.invalidateQueries();
    });
    await screen.findAllByRole('link', { hidden: true, name: 'Open MMR-642' });
    expect(preview).toBeVisible();
    expect(box()).toHaveValue('Approved');
    expect(preview).toHaveTextContent('Approve the account.');
  });

  it('holds Try again while it reads, then fills the cards in and hands its focus to the card', async () => {
    const rows = blockedRows();
    const pending = open('/p/MMR', { work: engineWork({ needsYou: rows }) });
    vi.mocked(review).mockRejectedValue(new TypeError('fetch failed'));
    const { panel } = await pending;
    const needs = await region(panel, 'Needs you');
    const retry = await within(needs).findByRole('button', { name: 'Try again' });

    const again = Promise.withResolvers<ReturnType<typeof report>>();
    vi.mocked(review).mockReturnValueOnce(again.promise);
    await userEvent.click(retry);
    // With nothing cached, reading again is loading again: the line goes, its focus to the current card.
    await waitFor(() => {
      expect(within(needs).queryByText('Couldn’t load task details.')).toBeNull();
    });
    const first = cardOf(within(needs).getByRole('button', { name: BLOCKED_A }));
    expect(first).toHaveTextContent('Loading details');
    expect(within(actionsOf(first)).getByRole('link', { name: 'Open MMR-641' })).toBeVisible();
    await waitFor(() => {
      expect(within(needs).getByRole('button', { name: BLOCKED_A })).toHaveFocus();
    });

    await act(async () => {
      again.resolve(report(rows));
      await again.promise;
    });

    await waitFor(() => {
      expect(within(needs).queryByText('Couldn’t load task details.')).toBeNull();
    });
    const card = cardOf(within(needs).getByRole('button', { name: BLOCKED_A }));
    expect(card).toHaveTextContent('Approve the account.');
    expect(within(card).getByRole('button', { name: 'Reply to MMR-641' })).toBeVisible();
    await waitFor(() => {
      expect(within(needs).getByRole('button', { name: BLOCKED_A })).toHaveFocus();
    });
  });

  it('holds Try again while it reads over a cached report that failed to refresh', async () => {
    // The cached report is from before the task came to need you; its refresh fails.
    const rows = blockedRows();
    const { client, panel, views } = await open('/p/MMR', {
      reviewed: report([]),
      work: engineWork({ needsYou: [] }),
    });
    views.projects.MMR = engineWork({ needsYou: rows });
    vi.mocked(review).mockRejectedValueOnce(new TypeError('fetch failed'));
    await client.invalidateQueries();

    const needs = await region(panel, 'Needs you');
    const retry = await within(needs).findByRole('button', { name: 'Try again' });
    expect(within(needs).getByRole('heading', { level: 2 })).toHaveTextContent(/^Needs you\s*2$/u);

    const again = Promise.withResolvers<ReturnType<typeof report>>();
    vi.mocked(review).mockReturnValueOnce(again.promise);
    await userEvent.click(retry);
    await waitFor(() => {
      expect(retry).toHaveAttribute('aria-disabled', 'true');
    });
    expect(retry).toHaveFocus();
    await userEvent.click(retry);
    expect(review).toHaveBeenCalledTimes(3);

    await act(async () => {
      again.resolve(report(rows));
      await again.promise;
    });
    await waitFor(() => {
      expect(within(needs).queryByRole('button', { name: 'Try again' })).toBeNull();
    });
    await waitFor(() => {
      expect(within(needs).getByRole('button', { name: BLOCKED_A })).toHaveFocus();
    });
  });

  it('announces a retry and its failure even when the same cards stay on screen', async () => {
    const { client, panel, views } = await open('/p/MMR', {
      reviewed: report([]),
      work: engineWork({ needsYou: [] }),
    });
    views.projects.MMR = engineWork({ needsYou: blockedRows() });
    vi.mocked(review).mockRejectedValueOnce(new TypeError('fetch failed'));
    await client.invalidateQueries();
    const needs = await region(panel, 'Needs you');
    const retry = await within(needs).findByRole('button', { name: 'Try again' });
    const status = within(needs).getByText('Couldn’t load task details.');
    const live = status.closest('[aria-live="polite"]');
    expect(live).not.toBeNull();
    const again = Promise.withResolvers<ReturnType<typeof report>>();
    vi.mocked(review).mockReturnValueOnce(again.promise);
    retry.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(live).toHaveTextContent('Loading details'));
    again.reject(new TypeError('fetch failed'));
    await waitFor(() => expect(live).toHaveTextContent('Couldn’t load task details.'));
    expect(retry).toHaveFocus();
  });

  it('keeps Open live and holds Try again while the browser is offline', async () => {
    const rows = blockedRows();
    const pending = open('/p/MMR', { work: engineWork({ needsYou: rows }) });
    vi.mocked(review).mockRejectedValue(new TypeError('fetch failed'));
    const { panel } = await pending;
    const needs = await region(panel, 'Needs you');
    const retry = await within(needs).findByRole('button', { name: 'Try again' });

    act(() => {
      onlineManager.setOnline(false);
    });
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });

    expect(retry).toHaveAttribute('aria-disabled', 'true');
    const link = within(
      actionsOf(cardOf(within(needs).getByRole('button', { name: BLOCKED_A }))),
    ).getByRole('link', { name: 'Open MMR-641' });
    expect(link).not.toHaveAttribute('aria-disabled');
  });

  it('keeps a task that just came to need you while the review read has not caught up', async () => {
    const work = engineWork({
      frontier: { ...engineWork().frontier, runnable: [startable('MMR-640', TITLE)] },
    });
    const { client, panel, views } = await open('/p/MMR', { reviewed: report([]), work });
    await region(panel, 'Now');

    // The work read lands first: the task now asks a question. The review read is still on its way.
    const { work: asked } = answering();
    views.projects.MMR = asked;
    vi.mocked(review).mockReturnValueOnce(Promise.withResolvers<never>().promise);
    // The held read never settles, so the invalidation is not awaited.
    void client.invalidateQueries();

    const needs = await region(panel, 'Needs you');
    const card = cardOf(await within(needs).findByRole('button', { name: TITLE }));
    expect(card).toHaveTextContent('Question');
    expect(within(actionsOf(card)).getByRole('link', { name: 'Open MMR-640' })).toBeVisible();
    // The run rides on the card, and the task shows once.
    expect(within(card).getByRole('button', { name: 'Stop run on MMR-640' })).toBeVisible();
    expect(mentions(panel)).toHaveLength(1);
  });

  it('keeps an answered task on its card while a fresh review read waits on a stale work read', async () => {
    const { review: reviewed, work } = answering();
    const { client, panel, views } = await open('/p/MMR', { reviewed, work });
    const needs = await region(panel, 'Needs you');
    const stop = await within(needs).findByRole('button', { name: 'Stop run on MMR-640' });
    stop.focus();

    // The review read lands first with the question answered; the work read still lists it.
    views.review = report([]);
    const fresh = Promise.withResolvers<ReturnType<typeof engineWork>>();
    vi.mocked(projectWork).mockReturnValueOnce(fresh.promise);
    // The held read never settles, so the invalidation is not awaited.
    void client.invalidateQueries();

    await waitFor(() => {
      expect(
        within(actionsOf(cardOf(within(needs).getByRole('button', { name: TITLE })))).getByRole(
          'link',
          { name: 'Open MMR-640' },
        ),
      ).toBeVisible();
    });
    expect(mentions(panel)).toHaveLength(1);
    expect(within(needs).getByRole('button', { name: 'Stop run on MMR-640' })).toHaveFocus();

    // The work read catches up: the task can start, and the run is Now's again.
    await act(async () => {
      fresh.resolve(
        engineWork({
          frontier: { ...engineWork().frontier, runnable: [startable('MMR-640', TITLE)] },
        }),
      );
      await fresh.promise;
    });
    const now = await region(panel, 'Now');
    await expect(within(now).findByRole('link', { name: TITLE })).resolves.toBeVisible();
    expect(within(panel).queryByRole('region', { name: /^Needs you/ })).toBeNull();
    expect(mentions(panel)).toHaveLength(1);
  });

  it('shows the task in Now while a fresh work read waits on a stale review read', async () => {
    const { review: reviewed, work } = answering();
    const { client, panel, views } = await open('/p/MMR', { reviewed, work });
    await within(panel).findByRole('button', { name: 'Stop run on MMR-640' });

    // The work read lands first with the question answered; the review read still holds the card.
    views.projects.MMR = engineWork({
      frontier: { ...engineWork().frontier, runnable: [startable('MMR-640', TITLE)] },
    });
    vi.mocked(review).mockReturnValueOnce(Promise.withResolvers<never>().promise);
    // The held read never settles, so the invalidation is not awaited.
    void client.invalidateQueries();

    const now = await region(panel, 'Now');
    await expect(within(now).findByRole('link', { name: TITLE })).resolves.toBeVisible();
    expect(mentions(panel)).toHaveLength(1);
  });

  it('says a known card’s details are unavailable once the review read lacks it and the work read failed to refresh', async () => {
    const row = blockedA();
    const { client, panel, views } = await open('/p/MMR', {
      reviewed: report([row]),
      work: engineWork({ needsYou: [row] }),
    });
    const needs = await region(panel, 'Needs you');
    await within(needs).findByText('Approve the account.');

    // The task leaves Needs you: the review read lands without it, the work read's refresh fails.
    views.review = report([]);
    vi.mocked(projectWork).mockRejectedValueOnce(new TypeError('fetch failed'));
    await client.invalidateQueries();

    const card = cardOf(await within(needs).findByRole('button', { name: BLOCKED_A }));
    await waitFor(() => {
      expect(card).toHaveTextContent('Open the task to see why it’s blocked.');
    });
    expect(card).not.toHaveTextContent('Loading details');
    expect(within(needs).getByText('Couldn’t load task details.')).toBeVisible();

    // Try again reads the work read too: the task has left, so its card goes.
    views.projects.MMR = engineWork();
    await userEvent.click(within(needs).getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(within(panel).queryByRole('button', { name: BLOCKED_A })).toBeNull();
    });
  });

  it('says the known cards’ details are unavailable while the review read waits offline', async () => {
    const rows = blockedRows();
    const pending = open('/p/MMR', { work: engineWork({ needsYou: rows }) });
    vi.mocked(review).mockReturnValue(Promise.withResolvers<never>().promise);
    const { client, panel } = await pending;
    const needs = await region(panel, 'Needs you');
    await within(needs).findAllByText('Loading details');

    // The connection drops mid-read: the read waits for the network, paused, with nothing in flight.
    act(() => {
      onlineManager.setOnline(false);
    });
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });
    await act(async () => {
      await client.cancelQueries({ queryKey: ['review'] });
    });
    void client.refetchQueries({ queryKey: ['review'] });
    await waitFor(() => {
      expect(client.getQueryState(['review', 'America/New_York'])?.fetchStatus).toBe('paused');
    });

    await expect(within(needs).findByText('Couldn’t load task details.')).resolves.toBeVisible();
    expect(within(needs).getByRole('button', { name: 'Try again' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    const card = cardOf(within(needs).getByRole('button', { name: BLOCKED_A }));
    expect(card).toHaveTextContent('Open the task to see why it’s blocked.');
    expect(card).not.toHaveTextContent('Loading details');
    expect(within(actionsOf(card)).getByRole('link', { name: 'Open MMR-641' })).toBeVisible();
  });

  it('says the known cards’ details are unavailable offline over a cached report that lacks them', async () => {
    const rows = blockedRows();
    const { panel } = await open('/p/MMR', {
      reviewed: report([]),
      work: engineWork({ needsYou: rows }),
    });
    const needs = await region(panel, 'Needs you');
    await within(needs).findByRole('button', { name: BLOCKED_A });

    act(() => {
      onlineManager.setOnline(false);
    });
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });

    await expect(within(needs).findByText('Couldn’t load task details.')).resolves.toBeVisible();
    const card = cardOf(within(needs).getByRole('button', { name: BLOCKED_A }));
    expect(card).toHaveTextContent('Open the task to see why it’s blocked.');
    expect(card).not.toHaveTextContent('Loading details');
  });

  describe('beside a decision or a stopped delivery the review read has not brought', () => {
    it('counts every record the work read lists while the review read is on its way', async () => {
      const pending = open('/p/MMR', { work: engineWork({ needsYou: mixed() }) });
      vi.mocked(review).mockReturnValue(Promise.withResolvers<never>().promise);
      const { panel } = await pending;

      const needs = await region(panel, 'Needs you');
      const card = cardOf(await within(needs).findByRole('button', { name: BLOCKED_A }));
      expect(within(actionsOf(card)).getByRole('link', { name: 'Open MMR-641' })).toBeVisible();
      expect(within(needs).getByRole('heading', { level: 2 })).toHaveTextContent(
        /^Needs you\s*1 card, 3 items$/u,
      );
    });

    it('says what needs you failed to load, not just the task’s details', async () => {
      const pending = open('/p/MMR', { work: engineWork({ needsYou: mixed() }) });
      vi.mocked(review).mockRejectedValue(new TypeError('fetch failed'));
      const { panel } = await pending;

      const needs = await region(panel, 'Needs you');
      await expect(
        within(needs).findByText('Couldn’t load what needs you.'),
      ).resolves.toBeVisible();
      expect(within(needs).queryByText('Couldn’t load task details.')).toBeNull();
      expect(within(needs).getAllByRole('button', { name: 'Try again' })).toHaveLength(1);
      expect(within(needs).getByRole('heading', { level: 2 })).toHaveTextContent(
        /^Needs you\s*1 card, 3 items$/u,
      );
      const card = cardOf(within(needs).getByRole('button', { name: BLOCKED_A }));
      expect(within(actionsOf(card)).getByRole('link', { name: 'Open MMR-641' })).toBeVisible();
    });

    it('says the same over a cached report that failed to refresh', async () => {
      const { client, panel, views } = await open('/p/MMR', {
        reviewed: report([]),
        work: engineWork({ needsYou: [] }),
      });
      views.projects.MMR = engineWork({ needsYou: mixed() });
      vi.mocked(review).mockRejectedValueOnce(new TypeError('fetch failed'));
      await client.invalidateQueries();

      const needs = await region(panel, 'Needs you');
      await expect(
        within(needs).findByText('Couldn’t load what needs you.'),
      ).resolves.toBeVisible();
      expect(within(needs).getByRole('heading', { level: 2 })).toHaveTextContent(
        /^Needs you\s*1 card, 3 items$/u,
      );
    });
  });
});

describe('a phone keeps the page as it was', () => {
  it('shows a known blocked task’s card while the review read is on its way', async () => {
    stubViewport('phone');
    const pending = open('/p/MMR', { work: engineWork({ needsYou: [blocked('MMR-641')] }) });
    vi.mocked(review).mockReturnValue(Promise.withResolvers<never>().promise);
    const { panel } = await pending;

    const needs = await region(panel, 'Needs you');
    const card = cardOf(await within(needs).findByRole('button', { name: 'Task MMR-641' }));
    expect(within(actionsOf(card)).getByRole('link', { name: 'Open MMR-641' })).toBeVisible();
  });

  it('shows the run’s row in Now beside the task’s card in Needs you', async () => {
    stubViewport('phone');
    const { review: reviewed, work } = answering();
    const { panel } = await open('/p/MMR', { reviewed, work });

    const needs = await region(panel, 'Needs you');
    await expect(
      within(needs).findByRole('button', { name: 'Answer MMR-640' }),
    ).resolves.toBeVisible();
    expect(within(needs).queryByRole('button', { name: 'Stop run on MMR-640' })).toBeNull();
    const now = await region(panel, 'Now');
    await expect(within(now).findByRole('link', { name: TITLE })).resolves.toBeVisible();
  });
});
