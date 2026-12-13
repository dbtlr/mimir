import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EngineSeedDetail } from '../api/browse-queries';
import { consoleRoutes } from '../router';
import { seedIn } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineNote, engineTag, engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { connectedCatalog } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

/*
 * Desktop record pages (MMR-980; ADR 0019's MMR-980 refinement): from 1024,
 * beside the sidebar, a task's and a seed's header loses its trail, the tabs
 * lose Details, and what Details held sits in the record margin beside every
 * tab. 768 to 1023 and the phone keep the trail and the tab.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/t3');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-1', status: 'in_progress', title: 'Core experience', type: 'initiative' }, [
    engineTree(
      { id: 'MMR-2', parent: 'MMR-1', status: 'in_progress', title: 'Push', type: 'phase' },
      [engineTree({ id: 'MMR-5', parent: 'MMR-2', status: 'under_review', type: 'task' })],
    ),
  ]),
]);

const SUMMARY = 'Receipts now round-trip through ingestion, with retry and backoff.';
const SUBMITTED = new Date('2026-06-03T10:00:00.000Z');

/** A task under review with a PR, tags, size and priority, and the run that submitted it. */
const reviewed = engineTask({
  branch: 'mmr-5-push-receipts-with-a-very-long-unbroken-branch-name',
  description: 'Log a delivery receipt back to the ingestion service.',
  externalRef: 'https://github.com/x/pull/653',
  harness: 'claude',
  history: [
    { at: SUBMITTED, from: 'in_progress', kind: 'lifecycle', reason: null, to: 'under_review' },
  ],
  id: 'MMR-5',
  lifecycle: 'under_review',
  parent: 'MMR-2',
  priority: 'p1',
  size: 'medium',
  status: 'under_review',
  summary: SUMMARY,
  tags: [engineTag('push'), engineTag('receipts')],
  title: 'Silent push delivery receipts',
  workerHarness: 'claude',
  workerSession: 'claude-code/7f3a-0c1d-4be2-9a77-0123456789ab',
});

const quietClient = () =>
  new QueryClient({ defaultOptions: { queries: { refetchInterval: false, retry: false } } });

/** Render the task page for `node` at `search`, with `notes` on it. */
async function openTask(
  node: EngineNode,
  notes: ReturnType<typeof engineNote>[] = [],
  search = '',
) {
  serveShell({ trees: { MMR: TREE } });
  serveNodes({ nodes: [node], notes: { [node.id]: notes } });
  const rendered = await renderRoute(
    consoleRoutes,
    `/p/MMR/${node.id.replace('MMR-', '')}${search}`,
    quietClient(),
  );
  await screen.findByRole('heading', { level: 1, name: node.title });
  return rendered;
}

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Record views' }))
    .getAllByRole('tab')
    .map((tab) => tab.textContent.replaceAll(/\s+/g, ' ').trim());

/** The margin's groups by name, each its facts' labels in order. */
function marginGroups(name: string) {
  const margin = screen.getByRole('complementary', { name });
  return Object.fromEntries(
    within(margin)
      .getAllByRole('region')
      .map((group) => [
        group.getAttribute('aria-labelledby') === null
          ? ''
          : (document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent ??
            ''),
        [...group.querySelectorAll('dt')].map((dt) => dt.textContent),
      ]),
  );
}

beforeEach(() => {
  serveBrowse();
  serveViews();
  serveT3Launch(connectedCatalog([]));
  stubViewport('desktop');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the desktop task record (MMR-980)', () => {
  it('drops the trail and the Details tab, holding Status, Record, and Run in the margin', async () => {
    await openTask(reviewed);

    expect(screen.queryByRole('navigation', { name: 'Ancestors' })).toBeNull();
    expect(tabNames()).toStrictEqual(['Work', 'Timeline 2']);
    expect(marginGroups('About this task')).toStrictEqual({
      // The header's status line shows the status, and the review banner the pull request.
      Record: ['Parent', 'Created', 'Updated', 'Completed'],
      Run: ['Harness', 'Worker', 'Branch'],
      Status: ['Size', 'Priority', 'Tags'],
    });
    const margin = screen.getByRole('complementary', { name: 'About this task' });
    expect(within(margin).getByRole('link', { name: 'Push' })).toHaveAttribute('href', '/p/MMR/2');
    // Tags as the mono Badge (ADR 0019, MMR-626).
    expect(within(margin).getByText('push')).toHaveClass('font-mono');
  });

  it('keeps the margin beside the Timeline and Artifacts tabs', async () => {
    await openTask(
      {
        ...reviewed,
        artifacts: [{ createdAt: SUBMITTED, id: 'MMR-a1', tags: [], title: 'Spec' }],
      },
      [],
      '?tab=timeline',
    );

    expect(tabNames()).toStrictEqual(['Work', 'Timeline 2', 'Artifacts 1']);
    expect(screen.getByRole('complementary', { name: 'About this task' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: /Artifacts/ }));
    await expect(screen.findByRole('tabpanel')).resolves.toHaveTextContent('Spec');
    expect(screen.getByRole('complementary', { name: 'About this task' })).toBeInTheDocument();
  });

  it('opens a direct link to ?tab=details on Work, whose margin holds the facts', async () => {
    const { router } = await openTask(reviewed, [], '?tab=details');

    expect(screen.getByRole('tab', { name: 'Work' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty('tab');
    });
  });

  it('leaves a review summary that repeats the header out of the banner, keeping the pull request', async () => {
    await openTask(reviewed, [engineNote(SUMMARY, '2026-06-03T10:05:00.000Z')]);

    const banner = await screen.findByRole('region', { name: 'Submitted for review' });
    expect(within(banner).queryByText(SUMMARY)).toBeNull();
    expect(within(banner).getByRole('link', { name: /653/ })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /653/ })).toHaveLength(1);
  });

  it('keeps a review summary that says something the header does not', async () => {
    await openTask(reviewed, [
      engineNote('Tests green; ready for a look.', '2026-06-03T10:05:00.000Z'),
    ]);

    const banner = await screen.findByRole('region', { name: 'Submitted for review' });
    expect(within(banner).getByText('Tests green; ready for a look.')).toBeInTheDocument();
  });

  it('shows the run once while an agent is at work: the banner keeps its note, the margin its facts and Open in T3', async () => {
    await openTask(
      {
        ...reviewed,
        externalRef: null,
        harness: 't3',
        history: [],
        host: 'env-1',
        lifecycle: 'in_progress',
        session: 'thread-1',
        status: 'in_progress',
      },
      [engineNote('Wiring the receipt callback.')],
    );

    const banner = await screen.findByRole('region', { name: 'Agent at work' });
    expect(within(banner).getByText('Wiring the receipt callback.')).toBeInTheDocument();
    expect(within(banner).queryByText('Branch')).toBeNull();
    const run = within(screen.getByRole('complementary', { name: 'About this task' })).getByRole(
      'region',
      { name: 'Run' },
    );
    await expect(
      within(run).findByRole('link', { name: /Open in T3/ }),
    ).resolves.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Open in T3/ })).toHaveLength(1);
    expect(within(run).getByText(reviewed.branch ?? '')).toBeInTheDocument();
  });

  it.each([
    ['blocked on you', { blockOwner: 'you' as const, hold: 'blocked' as const }, 'Blocked on you'],
    ['parked with a reason', { hold: 'parked' as const, holdReason: 'After 2.4' }, 'Parked'],
  ])('keeps the %s banner beside the margin', async (_name, hold, title) => {
    await openTask({ ...reviewed, ...hold, externalRef: null, status: 'ready' });

    await expect(screen.findByRole('region', { name: title })).resolves.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'About this task' })).toBeInTheDocument();
  });

  it('has no Run group for a task that never ran, and leaves grooming to the header chip', async () => {
    await openTask(
      engineTask({
        grooming: 'not_groomed',
        id: 'MMR-5',
        parent: 'MMR-2',
        status: 'ready',
        title: 'Never started',
      }),
    );

    expect(marginGroups('About this task')).toStrictEqual({
      Record: ['Parent', 'Created', 'Updated', 'Completed'],
    });
  });

  it('keeps the trail and the Details tab, with no margin, from 768 to 1023', async () => {
    stubViewport('tablet');
    await openTask(reviewed);

    expect(screen.getByRole('navigation', { name: 'Ancestors' })).toBeInTheDocument();
    expect(tabNames()).toStrictEqual(['Work', 'Details', 'Timeline 2']);
    expect(screen.queryByRole('complementary', { name: 'About this task' })).toBeNull();
  });

  it('moves the facts between the Details tab and the margin as the window crosses 1024', async () => {
    const resize = stubViewport('tablet');
    await openTask(reviewed);
    expect(screen.queryByRole('complementary', { name: 'About this task' })).toBeNull();

    resize('desktop');
    await expect(
      screen.findByRole('complementary', { name: 'About this task' }),
    ).resolves.toBeInTheDocument();
    expect(tabNames()).toStrictEqual(['Work', 'Timeline 2']);
  });
});

const PROJECTS = [
  engineProject({ id: 'MMR', title: 'Mimir' }),
  engineProject({ id: 'BCN', title: 'Beacon Analytics' }),
];

const storm = seedIn('untriaged', {
  id: 'MMR-s13',
  kind: 'bug',
  project: 'MMR',
  requester: 'BCN',
  title: 'Receipt retry storms the ingestion service',
});

async function openSeed(seed: EngineSeedDetail) {
  serveShell({ projects: PROJECTS });
  serveBrowse({ seeds: [seed], upstream: { [seed.id]: [] } });
  serveNodes({ nodes: [] });
  await renderRoute(consoleRoutes, `/p/MMR/s${seed.id.split('-s')[1] ?? ''}`, quietClient());
  await screen.findByRole('heading', { level: 1, name: seed.title });
}

describe('the desktop seed record (MMR-980)', () => {
  it('drops the trail and the Details tab, holding the facts in the margin without the project', async () => {
    await openSeed(storm);

    expect(screen.queryByRole('navigation', { name: 'Ancestors' })).toBeNull();
    expect(tabNames()).toStrictEqual(['Work', 'Timeline 1']);
    expect(marginGroups('About this seed')).toStrictEqual({
      Details: ['Kind', 'Requested by', 'Filed', 'Updated'],
    });
    const margin = screen.getByRole('complementary', { name: 'About this seed' });
    expect(within(margin).getByRole('link', { name: /BCN/ })).toHaveAttribute('href', '/p/BCN');
  });

  it('keeps the margin beside the outcome banner of a settled seed', async () => {
    await openSeed(seedIn('settled', { ...storm, lifecycle: 'resolved' }));

    expect(screen.getByRole('complementary', { name: 'About this seed' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Your call' })).toBeNull();
  });

  it('keeps the trail and the Details tab with the project from 768 to 1023', async () => {
    stubViewport('tablet');
    await openSeed(storm);

    expect(screen.getByRole('navigation', { name: 'Ancestors' })).toBeInTheDocument();
    expect(tabNames()).toStrictEqual(['Work', 'Details', 'Timeline 1']);
    await userEvent.click(screen.getByRole('tab', { name: 'Details' }));
    await expect(screen.findByRole('tabpanel')).resolves.toHaveTextContent('Project');
  });
});
