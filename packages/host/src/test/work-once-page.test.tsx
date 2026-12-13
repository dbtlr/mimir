import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { review } from '../api/fns/views';
import { consoleRoutes } from '../router';
import { runningActivity } from './agent-fixtures';
import { serveAgent } from './agent-fns';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { decision, question, report } from './needs-you-fixtures';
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
 * Desktop Work shows each task once (ADR 0050, MMR-977 refinement). The case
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

/** Every place the page names MMR-640's title: a card's target or a row's link. */
const mentions = (panel: HTMLElement) => [
  ...within(panel).queryAllByRole('button', { name: TITLE }),
  ...within(panel).queryAllByRole('link', { name: TITLE }),
];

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
    expect(within(next).getByRole('heading', { level: 2 })).toHaveTextContent(/2 can start/u);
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

  it('keeps the run in Now while the Needs you read is still on its way', async () => {
    const { work } = answering();
    const pending = open('/p/MMR', { work });
    vi.mocked(review).mockReturnValue(Promise.withResolvers<never>().promise);
    const { panel } = await pending;

    const now = await region(panel, 'Now');
    await expect(within(now).findByRole('link', { name: TITLE })).resolves.toBeVisible();
    expect(within(now).getByRole('button', { name: 'Stop run on MMR-640' })).toBeVisible();
  });

  it('keeps the run in Now when the Needs you read failed', async () => {
    const { work } = answering();
    const pending = open('/p/MMR', { work });
    vi.mocked(review).mockRejectedValue(new TypeError('fetch failed'));
    const { panel } = await pending;

    const needs = await region(panel, 'Needs you');
    await expect(within(needs).findByText('Couldn’t load what needs you.')).resolves.toBeVisible();
    const now = await region(panel, 'Now');
    expect(within(now).getByRole('link', { name: TITLE })).toBeVisible();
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

describe('a phone keeps the page as it was', () => {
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
