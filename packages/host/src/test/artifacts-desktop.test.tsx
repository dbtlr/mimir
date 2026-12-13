import type { EngineTree } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArtifactRecord, ArtifactSummary } from '../api/browse-queries';
import { consoleRoutes } from '../router';
import { engineArtifact, engineArtifactRecord } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineContainer } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

/*
 * Desktop Artifacts (MMR-979; ADR 0019's MMR-979 refinement): from 1024 the
 * list's rows spend the width on the records an artifact is on and its tags,
 * and an opened artifact reads as one page, its markdown in reading prose
 * beside a margin that holds Attached to and Details, with no tabs.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

/** 09:00 on Wednesday 25 November 2026 in New York, the suite's zone. */
const NOW = Date.parse('2026-11-25T14:00:00.000Z');

const task = (id: string, title: string, status: EngineTree['status'] = 'ready') =>
  engineTree({ id, status, title, type: 'task' });

const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-2', status: 'in_progress', title: 'Console', type: 'initiative' }, [
    task('MMR-3', 'Wire up the welcome carousel', 'in_progress'),
    task('MMR-5', 'Silent push delivery receipts', 'under_review'),
    task('MMR-7', 'Land the reviewed export change', 'staged'),
    task('MMR-11', 'Cache the home feed locally'),
    task('MMR-25', 'Fix crash on cold start', 'in_progress'),
  ]),
]);

const quietClient = () =>
  new QueryClient({ defaultOptions: { queries: { refetchInterval: false, retry: false } } });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  serveViews();
  serveShell({ projects: [engineProject({ id: 'MMR', title: 'Mimir' })], trees: { MMR: TREE } });
  stubViewport('desktop');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** An artifact frozen an hour before NOW. */
const row = (over: Partial<ArtifactSummary>) =>
  engineArtifact({ createdAt: new Date(NOW - 3_600_000), id: 'MMR-a1', title: 'A1', ...over });

/** The list at /p/MMR/artifacts holding `items`, once its newest day shows. */
async function renderList(items: ArtifactSummary[], path = '/p/MMR/artifacts') {
  serveNodes({
    nodes: [
      engineContainer({
        id: 'MMR',
        parent: null,
        status: 'in_progress',
        title: 'Mimir',
        type: 'project',
      }),
    ],
  });
  serveBrowse({ artifacts: items, records: { 'MMR-a1': engineArtifactRecord({ id: 'MMR-a1' }) } });
  const rendered = await renderRoute(consoleRoutes, path, quietClient());
  await screen.findByRole('button', { name: /^Today/ });
  return rendered;
}

/** A wide row's On column, or null when it names no records. */
const onColumn = (link: HTMLElement) =>
  link.querySelector<HTMLElement>('[data-slot="artifact-on"]');

describe('the desktop Artifacts list (MMR-979)', () => {
  it('carries the kind as a word, each other tag as a chip, and the records it is on with their titles', async () => {
    await renderList([
      row({
        links: ['MMR-25', 'MMR-5'],
        tags: ['session_summary', 'receipts', 'release-2.4'],
        title: 'Session summary: receipt retry review',
      }),
    ]);

    const link = screen.getByRole('link', { name: /Session summary: receipt retry review/ });
    expect(link).toHaveAttribute('href', '/p/MMR/a1');
    expect(within(link).getByText('Session summary')).toHaveClass('text-ink');
    expect(within(link).getByText('receipts')).toHaveClass('bg-well-800');
    expect(within(link).getByText('release-2.4')).toHaveClass('bg-well-800');
    expect(within(link).queryByText('session_summary')).toBeNull();
    // In number order, each record's ID then its title.
    await waitFor(() => {
      expect(onColumn(link)).toHaveTextContent(
        /^On\s*MMR-5 Silent push delivery receipts\s*MMR-25 Fix crash on cold start$/,
      );
    });
    expect(link).toHaveTextContent('08:00');
  });

  it('names two records and how many more when four or more are attached', async () => {
    await renderList([row({ links: ['MMR-3', 'MMR-5', 'MMR-7', 'MMR-11', 'MMR-25'] })]);

    const link = screen.getByRole('link', { name: /^A1/ });
    await waitFor(() => {
      expect(onColumn(link)).toHaveTextContent(
        /^On\s*MMR-3 Wire up the welcome carousel\s*MMR-5 Silent push delivery receipts\s*and 3 more$/,
      );
    });
  });

  it('names the third record whole rather than "and 1 more"', async () => {
    await renderList([row({ links: ['MMR-3', 'MMR-5', 'MMR-7'] })]);

    const link = screen.getByRole('link', { name: /^A1/ });
    await waitFor(() => {
      expect(onColumn(link)).toHaveTextContent(/MMR-7 Land the reviewed export change$/);
    });
    expect(onColumn(link)).not.toHaveTextContent('more');
  });

  it('names a record the tree cannot place by its ID alone', async () => {
    await renderList([row({ links: ['MMR-s13'] })]);

    const link = screen.getByRole('link', { name: /^A1/ });
    expect(onColumn(link)).toHaveTextContent(/^On\s*MMR-s13$/);
  });

  it('shows the title and time alone for an artifact with no kind, tags, or records', async () => {
    await renderList([row({ links: [], tags: [], title: 'Loose note' })]);

    const link = screen.getByRole('link', { name: /^Loose note/ });
    expect(onColumn(link)).toBeNull();
    expect(link).toHaveTextContent(/^Loose note\s*08:00$/);
  });

  it('sets the search, Filter, and a carried tag in one compact toolbar', async () => {
    await renderList([row({ tags: ['release-2.4'] })], '/p/MMR/artifacts?tag=release-2.4');

    const toolbar = document.querySelector('[data-slot="list-toolbar"]') as HTMLElement;
    expect(within(toolbar).getByRole('searchbox', { name: 'Search artifacts' })).toBeVisible();
    expect(within(toolbar).getByRole('button', { name: /^Filter/ })).toBeVisible();
    expect(
      within(toolbar).getByRole('button', { name: 'Remove Tagged release-2.4' }),
    ).toBeVisible();
  });

  it('returns from an opened artifact to the same filtered list of the same project', async () => {
    const { router } = await renderList(
      [row({ tags: ['release-2.4'], title: 'Release plan' })],
      '/p/MMR/artifacts?tag=release-2.4',
    );

    await userEvent.click(screen.getByRole('link', { name: /^Release plan/ }));
    await screen.findByRole('complementary', { name: 'About this artifact' });
    expect(router.state.location.pathname).toBe('/p/MMR/a1');

    router.history.back();
    await screen.findByRole('button', { name: 'Remove Tagged release-2.4' });
    expect(router.state.location.href).toBe('/p/MMR/artifacts?tag=release-2.4');
    expect(screen.getByRole('link', { name: /^Release plan/ })).toBeInTheDocument();
  });

  it('keeps New task as the page outline beside More', async () => {
    await renderList([row({})]);

    await expect(screen.findByRole('button', { name: 'New task' })).resolves.toHaveAttribute(
      'data-variant',
      'pageOutline',
    );
  });

  it('keeps the one-line row and the solid New task below 1024', async () => {
    stubViewport('tablet');
    await renderList([row({ links: ['MMR-3', 'MMR-5'], tags: ['spec', 'receipts'] })]);

    const link = screen.getByRole('link', { name: /^A1/ });
    expect(onColumn(link)).toBeNull();
    expect(link).toHaveTextContent(/Spec\s*On MMR-3, MMR-5/);
    expect(within(link).queryByText('receipts')).toBeNull();
    await expect(screen.findByRole('button', { name: 'New task' })).resolves.toHaveAttribute(
      'data-variant',
      'action',
    );
  });
});

const plan = engineArtifactRecord({
  content: '## Release readiness\n\nThe build goes to review on **19 December**.',
  createdAt: new Date(NOW - 3_600_000),
  id: 'MMR-a8',
  links: ['MMR-25', 'MMR-3', 'MMR-5', 'MMR-7', 'MMR-11'],
  tags: ['plan', 'release-2.4', 'store-submission'],
  title: 'Release readiness plan',
});

/** Open `record`'s page, once its title shows. */
async function openArtifact(record: ArtifactRecord) {
  serveBrowse({ records: { [record.id]: record } });
  serveNodes({ nodes: [] });
  await renderRoute(consoleRoutes, `/p/MMR/a${record.id.slice(5)}`, quietClient());
  await screen.findByRole('heading', { level: 1, name: record.title });
}

/** The page's margin. */
const margin = () => screen.getByRole('complementary', { name: 'About this artifact' });
/** One of the margin's groups, by its head. */
const section = (name: string | RegExp) => within(margin()).getByRole('region', { name });

describe('the desktop artifact page (MMR-979)', () => {
  it('reads as one page: no tabs, the body in reading prose beside the margin', async () => {
    await openArtifact(plan);

    expect(screen.queryByRole('tablist')).toBeNull();
    const article = screen.getByRole('article');
    expect(within(article).getByText('19 December').tagName).toBe('STRONG');
    expect(article).toHaveClass('text-base', 'leading-[1.5625rem]', 'text-pretty');
    expect(
      within(margin())
        .getAllByRole('heading')
        .map((h) => h.textContent),
    ).toStrictEqual(['Attached to 5', 'Details']);
  });

  it('shows four attached records in number order, then the rest behind "1 more record"', async () => {
    await openArtifact(plan);

    const attached = section(/^Attached to/);
    await waitFor(() => {
      expect(within(attached).getAllByRole('link')[0]).toHaveTextContent(
        /Wire up the welcome carousel\s*MMR-3\s*·\s*In progress/,
      );
    });
    const hrefs = () =>
      within(attached)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href'));
    expect(hrefs()).toStrictEqual(['/p/MMR/3', '/p/MMR/5', '/p/MMR/7', '/p/MMR/11']);

    const more = within(attached).getByRole('button', { name: '1 more record' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    expect(hrefs()).toStrictEqual(['/p/MMR/3', '/p/MMR/5', '/p/MMR/7', '/p/MMR/11', '/p/MMR/25']);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(more).toHaveTextContent('Show less');
    await userEvent.click(more);
    expect(hrefs()).toHaveLength(4);
  });

  it('holds the kind, when it froze, and the other tags under Details', async () => {
    await openArtifact(plan);

    const details = section('Details');
    expect(
      within(details)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toStrictEqual(['Kind', 'Frozen', 'Tags']);
    const values = within(details).getAllByRole('definition');
    expect(values[0]).toHaveTextContent('Plan');
    expect(values[2]).toHaveTextContent(/release-2\.4\s*store-submission/);
    // The margin's Facts: the 88 label column.
    expect(within(details).getAllByRole('term')[0]?.parentElement).toHaveClass(
      'grid-cols-[88px_minmax(0,1fr)]',
    );
  });

  it('leaves out Attached to when the artifact is on nothing, and Kind and Tags when it has none', async () => {
    await openArtifact({ ...plan, links: [], tags: [] });

    expect(
      within(margin())
        .getAllByRole('heading')
        .map((h) => h.textContent),
    ).toStrictEqual(['Details']);
    expect(
      within(section('Details'))
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toStrictEqual(['Frozen']);
  });

  it('says so in the reading column when the artifact has no body', async () => {
    await openArtifact({ ...plan, content: '  \n' });

    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByText('No content.')).toBeInTheDocument();
    expect(margin()).toBeInTheDocument();
  });

  it('offers Download .md as a visible outline beside More, which keeps Copy link', async () => {
    await openArtifact(plan);

    const actions = document.querySelector('[data-slot="record-actions"]') as HTMLElement;
    const download = within(actions).getByRole('link', { name: 'Download .md' });
    expect(download).toHaveAttribute('download', 'MMR-a8.md');
    expect(decodeURIComponent(download.getAttribute('href') ?? '')).toContain(
      'The build goes to review on **19 December**.',
    );
    expect(download).toHaveClass('inset-ring-ink-dim');

    await userEvent.click(within(actions).getByRole('button', { name: /^More/ }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toStrictEqual(['Copy link']);
  });

  it('offers no Download .md when the artifact has no body', async () => {
    await openArtifact({ ...plan, content: undefined });

    expect(screen.queryByRole('link', { name: 'Download .md' })).toBeNull();
  });

  it('heads the page with no trail, since the sidebar rings what it reads under (MMR-980)', async () => {
    await openArtifact(plan);

    expect(screen.queryByRole('navigation', { name: 'Ancestors' })).toBeNull();
  });

  it('keeps the tabs and the trail below 1024', async () => {
    stubViewport('tablet');
    await openArtifact(plan);

    expect(screen.getByRole('navigation', { name: 'Ancestors' })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: 'Record views' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Download .md' })).toBeNull();
  });
});
