import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { artifacts, list, seeds } from '../api/fns/browse';
import { projects } from '../api/fns/shell';
import { SeedCaptureProvider } from '../components/seed-capture';
import { readRememberedProject, rememberProject } from '../lib/current-project';
import { readRecentRecords } from '../lib/recent-records';
import { consoleRoutes } from '../router';
import { taskSet } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute, renderShell } from './router';
import { failShellReads, serveShell } from './shell-fns';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

const MMR = engineProject({ id: 'MMR' });
const NRN = engineProject({ id: 'NRN' });

/** A key that names no project: its browsers' reads and its record are refused as not found. */
function refuseUnknown(project: string) {
  if (project === 'ZZZ') {
    throw new MimirError('not_found', 'project ZZZ not found');
  }
}

/** Serve `active` as the project list and empty reads for everything else. */
function serve(active: EngineNode[]) {
  serveShell({ projects: active });
  serveNodes({ nodes: active });
  serveBrowse();
  vi.mocked(list).mockImplementation(async ({ data }) => {
    refuseUnknown(data.project);
    return taskSet([]);
  });
  vi.mocked(seeds).mockImplementation(async ({ data }) => {
    refuseUnknown(data.project);
    return [];
  });
  vi.mocked(artifacts).mockImplementation(async ({ data }) => {
    refuseUnknown(data.project);
    return { items: [], returned: 0, startsAt: 0, total: 0 };
  });
}

const quietClient = () =>
  new QueryClient({ defaultOptions: { queries: { refetchInterval: false, retry: false } } });

const renderAt = (initial: string) =>
  renderRoute(consoleRoutes, initial, quietClient(), SeedCaptureProvider);

const renderInShell = async (initial: string) => renderShell(initial, quietClient());

/** Wait for the router to settle on `pathname`, then return its location. */
async function settledAt(
  testRouter: Awaited<ReturnType<typeof renderAt>>['router'],
  pathname: string,
) {
  await waitFor(() => {
    expect(testRouter.state.location.pathname).toBe(pathname);
  });
  return testRouter.state.location;
}

beforeEach(() => {
  serveViews();
  localStorage.clear();
  serve([MMR, NRN]);
});

describe('the project browsers are routes under their project (MMR-495)', () => {
  it.each([
    ['tasks', 'Tasks'],
    ['seeds', 'Seeds'],
    ['guidance', 'Guidance'],
    ['artifacts', 'Artifacts'],
  ])('/p/KEY/%s renders its browser as a tab of its project', async (view, tab) => {
    const { router: testRouter } = await renderAt(`/p/NRN/${view}`);
    await expect(
      screen.findByRole('tab', { name: tab, selected: true }),
    ).resolves.toBeInTheDocument();
    await expect(screen.findByRole('region', { name: tab })).resolves.toBeInTheDocument();
    expect(testRouter.state.location.pathname).toBe(`/p/NRN/${view}`);
  });

  it.each(['tasks', 'seeds', 'guidance', 'artifacts'])(
    '/p/mmr/%s moves to the canonical key',
    async (view) => {
      const { router: testRouter } = await renderAt(`/p/mmr/${view}?q=wire`);
      const location = await settledAt(testRouter, `/p/MMR/${view}`);
      expect(location.search).toEqual({ q: 'wire' });
    },
  );

  it('keeps typed filters on the scoped routes', async () => {
    const { router: testRouter } = await renderAt('/p/MMR/tasks?status=blocked&q=wire');
    await screen.findByRole('tab', { name: 'Tasks', selected: true });
    expect(testRouter.state.location.search).toEqual({
      q: 'wire',
      status: 'blocked',
    });
  });

  it('still routes record suffixes to record pages', async () => {
    const { router: testRouter } = await renderAt('/p/MMR/417');
    expect((await settledAt(testRouter, '/p/MMR/417')).pathname).toBe('/p/MMR/417');
    expect(screen.queryByRole('region', { name: 'Tasks' })).toBeNull();
  });
});

describe('a browser under an unknown project (MMR-495)', () => {
  it.each(['tasks', 'seeds', 'artifacts'])(
    '/p/ZZZ/%s shows the project-unavailable page, as /p/ZZZ does',
    async (view) => {
      await renderAt(`/p/ZZZ/${view}`);
      await expect(
        screen.findByRole('heading', { level: 1, name: 'Project unavailable' }),
      ).resolves.toBeInTheDocument();
      expect(screen.queryByText(/Unreachable/)).toBeNull();
      // The server answered, so the page does not read as offline.
      expect(screen.queryByText(/Offline/)).toBeNull();
    },
  );
});

describe('a task id in the project segment', () => {
  it.each(['', '/tasks', '/seeds', '/artifacts'])(
    '/p/MMR-5%s shows the project-unavailable page, not the task as a project',
    async (view) => {
      serveNodes({
        nodes: [
          MMR,
          NRN,
          engineTask({ id: 'MMR-5', status: 'ready', title: 'A task, not a project' }),
        ],
      });
      await renderAt(`/p/MMR-5${view}`);
      await expect(
        screen.findByRole('heading', { level: 1, name: 'Project unavailable' }),
      ).resolves.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'A task, not a project' })).toBeNull();
      // Nor does the jump palette learn the task as a project.
      expect(readRecentRecords()).toStrictEqual([]);
    },
  );
});

// Shell tests: the shell's project-list effect does the remembering, so these mount the full tree.
describe('remembering the current project (MMR-495)', () => {
  it('remembers the project of a page once the list confirms it exists', async () => {
    await renderInShell('/p/NRN/tasks');
    await waitFor(() => {
      expect(readRememberedProject()).toBe('NRN');
    });
  });

  it('does not remember a key that names no project', async () => {
    rememberProject('MMR');
    await renderInShell('/p/ZZZ/tasks');
    await screen.findByRole('heading', { level: 1, name: 'Project unavailable' });
    await waitFor(() => {
      expect(projects).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'active' }) }),
      );
    });
    expect(readRememberedProject()).toBe('MMR');
  });
});

describe('the top-level browsers redirect (MMR-495)', () => {
  it('keeps the other params on /tasks', async () => {
    const { router: testRouter } = await renderAt('/tasks?project=MMR&status=blocked&q=wire');
    const location = await settledAt(testRouter, '/p/MMR/tasks');
    expect(location.search).toEqual({ q: 'wire', status: 'blocked' });
  });

  it('keeps the other params on /seeds', async () => {
    const { router: testRouter } = await renderAt('/seeds?project=MMR&kind=bug&q=flicker');
    const location = await settledAt(testRouter, '/p/MMR/seeds');
    expect(location.search).toEqual({ kind: 'bug', q: 'flicker' });
  });

  it('keeps the other params on /artifacts', async () => {
    const { router: testRouter } = await renderAt(
      '/artifacts?project=MMR&tag=kind:spec&atOrAfter=2026-06-01',
    );
    const location = await settledAt(testRouter, '/p/MMR/artifacts');
    expect(location.search).toEqual({ atOrAfter: '2026-06-01', tag: 'kind:spec' });
  });

  it('accepts a lowercase project key', async () => {
    const { router: testRouter } = await renderAt('/tasks?project=nrn');
    expect((await settledAt(testRouter, '/p/NRN/tasks')).pathname).toBe('/p/NRN/tasks');
  });

  it.each(['tasks', 'seeds', 'artifacts'])(
    '/%s?project=all (any case) is the bare redirect, not a project named ALL',
    async (view) => {
      rememberProject('NRN');
      const { router: testRouter } = await renderAt(`/${view}?project=All`);
      const location = await settledAt(testRouter, `/p/NRN/${view}`);
      expect(location.pathname).toBe(`/p/NRN/${view}`);
      expect(location.search).toEqual({});
    },
  );

  it('treats a project value that is not a key as absent', async () => {
    rememberProject('NRN');
    const { router: testRouter } = await renderAt('/tasks?project=toolong&status=ready');
    const location = await settledAt(testRouter, '/p/NRN/tasks');
    expect(location.search).toEqual({ status: 'ready' });
  });

  it('bare /seeds goes to the remembered project', async () => {
    rememberProject('NRN');
    const { router: testRouter } = await renderAt('/seeds');
    expect((await settledAt(testRouter, '/p/NRN/seeds')).pathname).toBe('/p/NRN/seeds');
  });

  it('bare /tasks keeps its params on the way to the remembered project', async () => {
    rememberProject('NRN');
    const { router: testRouter } = await renderAt('/tasks?status=ready&q=wire');
    const location = await settledAt(testRouter, '/p/NRN/tasks');
    expect(location.search).toEqual({ q: 'wire', status: 'ready' });
  });

  it('bare with no history goes to the first project in switcher order', async () => {
    serve([MMR, { ...NRN, pinned: true }]);
    const { router: testRouter } = await renderAt('/seeds');
    expect((await settledAt(testRouter, '/p/NRN/seeds')).pathname).toBe('/p/NRN/seeds');
  });

  it('bare with a remembered project that is gone goes to the first project', async () => {
    rememberProject('GONE');
    const { router: testRouter } = await renderAt('/artifacts');
    expect((await settledAt(testRouter, '/p/MMR/artifacts')).pathname).toBe('/p/MMR/artifacts');
  });

  it('stays on the URL and says unreachable while the project list fails', async () => {
    failShellReads(new Error('connection refused'));
    const { router: testRouter } = await renderAt('/tasks?status=ready');
    await expect(screen.findByText(/Unreachable/)).resolves.toBeInTheDocument();
    expect(testRouter.state.location.pathname).toBe('/tasks');
    expect(testRouter.state.location.search).toEqual({ status: 'ready' });
  });

  it('with no projects at all, goes to Home', async () => {
    serve([]);
    const { router: testRouter } = await renderAt('/tasks?status=ready');
    const location = await settledAt(testRouter, '/');
    expect(location.search).toEqual({});
  });
});
