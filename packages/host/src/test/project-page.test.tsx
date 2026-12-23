import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import { getBrief } from '../api/fns/briefs';
import { list, seeds } from '../api/fns/browse';
import { getNode } from '../api/fns/nodes';
import { updateProject } from '../api/fns/shell';
import { projectQuery } from '../api/node-queries';
import { SeedCaptureProvider } from '../components/seed-capture';
import { consoleRoutes } from '../router';
import { unreadBrief } from './brief-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { failShellReads, serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

beforeEach(() => {
  serveBrowse();
  serveViews();
});

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe('project page archived-404 (MMR-230)', () => {
  it('a 404ing project renders the unavailable notice, not a false Offline banner', async () => {
    // Archived-404 semantics: every project-scoped read answers 404, while
    // portfolio reads (shell strips, picker) stay healthy.
    serveShell({ projects: [engineProject({ id: 'MMR', title: 'Mimir' })] });
    serveNodes({ nodes: [engineProject({ id: 'MMR', title: 'Mimir' })] });
    await renderRoute(consoleRoutes, '/p/SR', quietClient());

    await expect(screen.findByText(/archived or no longer exists/i)).resolves.toBeDefined();
    // The server answered — the surface must not read as offline.
    expect(screen.queryByText(/offline — last synced/i)).toBeNull();
    expect(screen.getByRole('link', { name: /back to Home/i })).toBeDefined();
  });

  it('an unreachable server still reads as offline, not as not-found', async () => {
    failShellReads(new TypeError('fetch failed'));
    serveNodes();
    vi.mocked(getNode).mockRejectedValue(new TypeError('fetch failed'));
    await renderRoute(consoleRoutes, '/p/SR', quietClient());

    await expect(screen.findByText(/offline — last synced/i)).resolves.toBeDefined();
    expect(screen.queryByText(/archived or no longer exists/i)).toBeNull();
  });
});

/** Serve the MMR project with direction, a description, and two top-level children. */
function serveProject(extra: Partial<EngineNode> = {}) {
  serveShell({
    projects: [engineProject({ id: 'MMR', title: 'Mimir' })],
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
        engineTree({
          id: 'MMR-1',
          parent: 'MMR',
          status: 'in_progress',
          title: 'Hosted backends',
          type: 'initiative',
        }),
        engineTree({
          id: 'MMR-9',
          parent: 'MMR',
          status: 'ready',
          title: 'A loose task',
          type: 'task',
        }),
      ]),
    },
  });
  serveNodes({
    nodes: [
      engineProject({
        description: 'The **work** tool.',
        distribution: { in_progress: 1, ready: 1 },
        id: 'MMR',
        leafCounts: { ready: 1 },
        next: 'Ship record pages.\n\nThen the work page.',
        title: 'Mimir',
        ...extra,
      }),
    ],
  });
}

/** The project page's tab names, in order. */
const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Record views' }))
    .getAllByRole('tab')
    .map((tab) => tab.textContent);

describe('project page (MMR-450, MMR-470, MMR-726)', () => {
  it('opens at /p/KEY under its header: title, status line, its description as the summary, Work selected', async () => {
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    const title = await screen.findByRole('heading', { level: 1, name: 'Mimir' });
    const header = title.closest('header') as HTMLElement;
    // Status first, then the type, then the ID; a project heads its own trail, so it has none.
    expect(header.textContent?.replaceAll(/\s+/g, ' ')).toContain('In progress Project MMR');
    expect(within(header).queryByRole('navigation', { name: 'Ancestors' })).toBeNull();
    expect(within(header).getByText('The **work** tool.')).toBeDefined();
    expect(screen.getByRole('tab', { name: 'Work', selected: true })).toBeDefined();
    await expect(
      screen.findByText(/^Nothing is running, ready to start, or waiting on you\./),
    ).resolves.toBeDefined();
    // The server function mocks ignore facets, so the request is checked here.
    expect(getNode).toHaveBeenCalledWith({
      data: expect.objectContaining({ facets: expect.arrayContaining(['children']), id: 'MMR' }),
    });
  });

  it('retires the rail and its chips: no Direction, About, or Artifacts chip, and no board view', async () => {
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    await screen.findByRole('heading', { level: 1, name: 'Mimir' });
    expect(screen.queryByRole('complementary', { name: 'Record details' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Record details' })).toBeNull();
    for (const chip of ['Direction', 'About', 'Artifacts']) {
      expect(screen.queryByRole('button', { name: chip })).toBeNull();
    }
    expect(screen.queryByRole('link', { name: /board/i })).toBeNull();
  });

  it('tabs Work, Brief, Tasks, Guidance, and Details, hiding Seeds and Artifacts while it has none', async () => {
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    await screen.findByRole('tablist', { name: 'Record views' });
    expect(tabNames()).toStrictEqual(['Work ', 'Brief ', 'Tasks ', 'Guidance ', 'Details ']);
  });

  // The rollup tallies the project's roots, not its tasks: an empty initiative counts there,
  // and an idle open-ended phase holding tasks drops out of it (MMR-204).
  it.each([
    ['hides Tasks while its only root is an empty initiative', { ready: 1 }, {}, false],
    ['shows Tasks for tasks under an idle open-ended phase', {}, { parked: 2 }, true],
  ])('%s', async (_name, distribution, leafCounts, shown) => {
    serveProject({ distribution, leafCounts });
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    await screen.findByRole('tablist', { name: 'Record views' });
    expect(tabNames().includes('Tasks ')).toBe(shown);
  });

  it('counts open seeds and frozen artifacts on their tabs, in their order', async () => {
    serveProject({
      artifacts: [{ createdAt: new Date(), id: 'MMR-a1', tags: [], title: 'A spec' }],
      seedCounts: { open: 1, total: 2 },
    });
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    await screen.findByRole('tab', { name: /Seeds/ });
    expect(tabNames()).toStrictEqual([
      'Work ',
      'Brief ',
      'Tasks ',
      'Seeds 1',
      'Guidance ',
      'Artifacts 1',
      'Details ',
    ]);
  });

  it('shows Seeds with no count while every seed is settled', async () => {
    serveProject({ seedCounts: { open: 0, total: 1 } });
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    await screen.findByRole('tab', { name: /Seeds/ });
    expect(tabNames()).toStrictEqual([
      'Work ',
      'Brief ',
      'Tasks ',
      'Seeds ',
      'Guidance ',
      'Details ',
    ]);
  });

  // The tab row reads the project's seed tally; the seed list loads only on the Seeds tab (MMR-787).
  it.each(['/p/MMR', '/p/MMR/tasks', '/p/MMR/artifacts'])(
    'draws the Seeds tab at %s from the seed tally, never the seed list',
    async (path) => {
      serveProject({ seedCounts: { open: 2, total: 3 } });
      await renderRoute(consoleRoutes, path, quietClient());

      await screen.findByRole('tab', { name: /Seeds/ });
      expect(tabNames()).toContain('Seeds 2');
      expect(getNode).toHaveBeenCalledWith({
        data: expect.objectContaining({
          facets: expect.arrayContaining(['seedCounts']),
          id: 'MMR',
        }),
      });
      expect(seeds).not.toHaveBeenCalled();
    },
  );

  it('moves focus along its tabs with the arrow keys without opening the browsers', async () => {
    serveProject();
    const { router: testRouter } = await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    const work = await screen.findByRole('tab', { name: 'Work' });
    work.focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');

    expect(screen.getByRole('tab', { name: 'Tasks' })).toHaveFocus();
    expect(testRouter.state.location.pathname).toBe('/p/MMR');
    expect(screen.getByRole('tab', { name: 'Work', selected: true })).toBeDefined();
  });

  it('opens Details at ?tab=details, from a reload too, with the Direction and the description in full', async () => {
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR?tab=details', quietClient());

    await expect(
      screen.findByRole('tab', { name: 'Details', selected: true }),
    ).resolves.toBeDefined();
    // The tab being shown is there before the record, so wait for the record's text.
    await expect(screen.findByText('Ship record pages.')).resolves.toBeDefined();
    expect(screen.getByText('Then the work page.')).toBeDefined();
    expect(screen.getByText('work').tagName).toBe('STRONG');
    expect(screen.queryByRole('region', { name: 'Now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit direction' })).toBeNull();
  });

  it('puts the tab in the URL: Details adds ?tab=details, Work takes it out, Tasks opens the browser', async () => {
    serveProject();
    const { router: testRouter } = await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    fireEvent.click(await screen.findByRole('tab', { name: 'Details' }));
    await waitFor(() => {
      expect(testRouter.state.location.searchStr).toBe('?tab=details');
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Work' }));
    await waitFor(() => {
      expect(testRouter.state.location.searchStr).toBe('');
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Tasks' }));
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/MMR/tasks');
    });
    await expect(
      screen.findByRole('tab', { name: 'Tasks', selected: true }),
    ).resolves.toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'Mimir' })).toBeDefined();
  });

  it('drops a tab value it does not know, and opens on Work', async () => {
    serveProject();
    const { router: testRouter } = await renderRoute(
      consoleRoutes,
      '/p/MMR?tab=timeline',
      quietClient(),
    );

    await expect(screen.findByRole('tab', { name: 'Work', selected: true })).resolves.toBeDefined();
    expect(testRouter.state.location.searchStr).toBe('');
  });

  it('an old /board link reads as no record rather than a board (MMR-487)', async () => {
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR/board', quietClient());

    await expect(screen.findByText('No record at /p/MMR/board.')).resolves.toBeDefined();
  });

  it('makes New task its main action, filing into the project', async () => {
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    const title = await screen.findByRole('heading', { level: 1, name: 'Mimir' });
    const header = title.closest('header') as HTMLElement;
    fireEvent.click(within(header).getByRole('button', { name: 'New task' }));
    await expect(screen.findByRole('dialog', { name: 'New task' })).resolves.toBeDefined();
  });

  it('opens the edit sheet from Edit in More, then Edit direction…, then Archive project', async () => {
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    const more = await screen.findByRole('dialog', { name: 'Mimir' });
    expect(
      within(more)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toStrictEqual(['Edit', 'Edit direction…', 'Archive project', 'Cancel']);
    await userEvent.click(within(more).getByRole('button', { name: 'Edit' }));
    const sheet = await screen.findByRole('dialog', { name: 'Edit project' });
    expect(within(sheet).getByRole('textbox', { name: 'Title' })).toHaveValue('Mimir');
  });

  it('disables Edit, Edit direction…, Archive project, and New task in its header while offline', async () => {
    serveProject();
    vi.mocked(list).mockRejectedValue(new TypeError('fetch failed'));
    await renderRoute(consoleRoutes, '/p/MMR/tasks', quietClient());

    await screen.findByText(/Offline/);
    const title = await screen.findByRole('heading', { level: 1, name: 'Mimir' });
    const header = title.closest('header') as HTMLElement;
    expect(within(header).getByRole('button', { name: 'New task' })).toBeDisabled();
    await userEvent.click(within(header).getByRole('button', { name: /^More actions for / }));
    const more = await screen.findByRole('dialog', { name: 'Mimir' });
    expect(within(more).getByRole('button', { name: 'Edit' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(more).getByRole('button', { name: 'Edit direction…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(more).getByRole('button', { name: 'Archive project' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it.each([
    ['/p/mmr', '/p/MMR', ''],
    ['/p/mmr/417?tab=timeline', '/p/MMR/417', '?tab=timeline'],
  ])('moves %s to its canonical spelling', async (url, pathname, search) => {
    serveProject();
    const { router: testRouter } = await renderRoute(consoleRoutes, url, quietClient());

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe(pathname);
    });
    expect(testRouter.state.location.searchStr).toBe(search);
  });
});

describe('a project change closes what its header opened (MMR-726)', () => {
  const mimir = engineProject({ id: 'MMR', next: 'Keep Mimir direction.', title: 'Mimir' });
  const norn = engineProject({ id: 'NRN', next: 'Keep Norn direction.', title: 'Norn' });

  /** Open Norn then Mimir, both cached, so Back shows Norn at once in the same frame. */
  async function onMimirAfterNorn() {
    serveShell({ projects: [mimir, norn] });
    serveNodes({ nodes: [mimir, norn] });
    const client = quietClient();
    client.setQueryData(projectQuery('MMR').queryKey, mimir);
    client.setQueryData(projectQuery('NRN').queryKey, norn);
    const { router: testRouter } = await renderRoute(consoleRoutes, '/p/NRN?tab=details', client);
    await act(async () => {
      await testRouter.navigate({
        params: { key: 'MMR' },
        search: { tab: 'details' },
        to: '/p/$key',
      });
    });
    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    return testRouter;
  }

  async function goBackToNorn(testRouter: Awaited<ReturnType<typeof onMimirAfterNorn>>) {
    act(() => {
      testRouter.history.back();
    });
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/NRN');
    });
  }

  it('closes the Direction editor, so a Mimir draft never saves to Norn', async () => {
    const testRouter = await onMimirAfterNorn();
    const more = await screen.findByRole('dialog', { name: 'Mimir' });
    await userEvent.click(within(more).getByRole('button', { name: 'Edit direction…' }));
    const draft = await screen.findByRole('textbox', { name: 'Direction' });
    await userEvent.clear(draft);
    await userEvent.type(draft, 'New Mimir direction.');

    await goBackToNorn(testRouter);

    expect(screen.queryByRole('textbox', { name: 'Direction' })).toBeNull();
    expect(updateProject).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: 'Norn' })).toBeDefined();
  });

  it('closes the edit sheet opened for Mimir', async () => {
    const testRouter = await onMimirAfterNorn();
    const more = await screen.findByRole('dialog', { name: 'Mimir' });
    await userEvent.click(within(more).getByRole('button', { name: 'Edit' }));
    await screen.findByRole('dialog', { name: 'Edit project' });

    await goBackToNorn(testRouter);

    expect(screen.queryByRole('dialog', { name: 'Edit project' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Norn' })).toBeDefined();
  });

  it('closes the edit sheet under a desktop view heading too (MMR-970)', async () => {
    stubViewport('desktop');
    try {
      const testRouter = await onMimirAfterNorn();
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
      await screen.findByRole('dialog', { name: 'Edit project' });

      await goBackToNorn(testRouter);

      expect(screen.queryByRole('dialog', { name: 'Edit project' })).toBeNull();
      expect(screen.getByRole('button', { name: 'More actions for NRN' })).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/*
 * From 1024 the sidebar holds the project's views, so a view opens under a heading that
 * names it, with New task
 * and More, in place of the project's header and tab strip.
 */
describe('desktop project views (MMR-970)', () => {
  beforeEach(() => {
    stubViewport('desktop');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['/p/MMR', 'Work', 'New task'],
    ['/p/MMR?tab=brief', 'Brief', 'New task'],
    ['/p/MMR?tab=details', 'Details', 'New task'],
    ['/p/MMR/tasks', 'Tasks', 'New task'],
    // Seeds leads with File a seed, and New task moves to More (MMR-978).
    ['/p/MMR/seeds', 'Seeds', 'File a seed'],
    ['/p/MMR/artifacts', 'Artifacts', 'New task'],
    // A saved brief reads under Brief's heading.
    ['/p/MMR/b3', 'Brief', 'New task'],
  ])(
    'opens %s under the heading %s, with no project title or tab strip',
    async (url, view, main) => {
      serveProject();
      vi.mocked(getBrief).mockResolvedValue(unreadBrief('MMR-b3'));
      await renderRoute(consoleRoutes, url, quietClient(), SeedCaptureProvider);

      const mainAction = await screen.findByRole('button', { name: main });
      expect(mainAction).toBeEnabled();
      const header = mainAction.closest('header') as HTMLElement;
      expect(within(header).getByRole('heading', { level: 1 })).toHaveAccessibleName(view);
      expect(within(header).getByRole('button', { name: 'More actions for MMR' })).toBeDefined();
      expect(screen.queryByRole('heading', { level: 1, name: 'Mimir' })).toBeNull();
      expect(screen.queryByRole('tablist', { name: 'Record views' })).toBeNull();
    },
  );

  it('keeps Edit, Edit direction…, and Archive project in More', async () => {
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR/tasks', quietClient());

    await userEvent.click(await screen.findByRole('button', { name: 'More actions for MMR' }));
    for (const name of ['Edit', 'Edit direction…', 'Archive project']) {
      await expect(screen.findByRole('menuitem', { name })).resolves.toBeEnabled();
    }
  });

  it('names the view while the project loads', async () => {
    serveProject();
    vi.mocked(getNode).mockReturnValue(Promise.withResolvers<never>().promise);
    await renderRoute(consoleRoutes, '/p/MMR/tasks', quietClient());

    await expect(
      screen.findByRole('heading', { level: 1, name: 'Tasks' }),
    ).resolves.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New task' })).toBeNull();
  });

  it('carries no rollup on Work, and shows it with the description on Details', async () => {
    serveProject();
    const { router: testRouter } = await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    const work = (await screen.findByRole('button', { name: 'New task' })).closest(
      'header',
    ) as HTMLElement;
    expect(within(work).getByRole('heading', { level: 1 })).toHaveAccessibleName('Work');
    expect(work.textContent).not.toContain('In progress');
    await act(async () => {
      await testRouter.navigate({
        params: { key: 'MMR' },
        search: { tab: 'details' },
        to: '/p/$key',
      });
    });
    await screen.findByRole('heading', { level: 1, name: 'Details' });
    const status = screen.getByRole('region', { name: 'Status' });
    expect(status.textContent?.replaceAll(/\s+/g, ' ')).toContain('In progress Project MMR');
    const description = screen.getByRole('region', { name: 'Description' });
    expect(within(description).getByText('work')).toBeDefined();
    expect(description.querySelector('[class~="max-w-[70ch]"]')).not.toBeNull();
  });

  it('keeps an unsaved task when the sidebar moves into the drawer and back', async () => {
    const resize = stubViewport(1024);
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR/tasks', quietClient());
    await userEvent.click(await screen.findByRole('button', { name: 'New task' }));
    const title = await screen.findByLabelText('Title');
    fireEvent.change(title, { target: { value: 'Unfinished draft' } });

    for (const width of [1023, 1024]) {
      resize(width);
      expect(screen.getByLabelText('Title')).toHaveValue('Unfinished draft');
    }
  });

  it('keeps unapplied filters when the project destinations move to the sidebar', async () => {
    const resize = stubViewport(1023);
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR/seeds', quietClient(), SeedCaptureProvider);
    await userEvent.click(await screen.findByRole('button', { name: /^Filter/ }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Bug' }));

    resize(1024);
    expect(screen.getByRole('checkbox', { name: 'Bug' })).toBeChecked();
  });

  it('keeps the header and tabs below 1024', async () => {
    stubViewport(1023);
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR/tasks', quietClient());

    await expect(
      screen.findByRole('heading', { level: 1, name: 'Mimir' }),
    ).resolves.toBeInTheDocument();
    expect(tabNames().map((name) => name.trim())).toStrictEqual([
      'Work',
      'Brief',
      'Tasks',
      'Guidance',
      'Details',
    ]);
  });

  it('makes the content the selected tab’s panel only while the tab row shows', async () => {
    const resize = stubViewport(1023);
    serveProject();
    await renderRoute(consoleRoutes, '/p/MMR/tasks', quietClient());

    const panel = await screen.findByRole('tabpanel', { name: 'Tasks' });
    const tab = screen.getByRole('tab', { name: 'Tasks', selected: true });
    expect(tab).toHaveAttribute('aria-controls', panel.id);
    expect(panel).toHaveAttribute('aria-labelledby', tab.id);
    resize(1024);
    expect(screen.queryByRole('tabpanel')).toBeNull();
    expect(panel).not.toHaveAttribute('tabindex');
  });
});
