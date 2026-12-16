import { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { start } from '../api/fns/nodes';
import { consoleRoutes } from '../router';
import { serveAgent } from './agent-fns';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { engineWork, frontierRow } from './views-fixtures';
import { serveViews } from './views-fns';

vi.mock('../api/fns/agent');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

/*
 * A feed card's ways to its record from 1024 (ADR 0019, MMR-980 refinement,
 * after ADR 0050's MMR-972 and MMR-973 for a table row): a press on the card
 * or its ID previews; a double press, or Enter on the card, opens the record;
 * Space previews; Enter on the ID follows its link. Below 1024 the card keeps
 * its press to preview and the ID its link.
 */

const TITLE = 'Show each clone’s last sync';

const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-640', status: 'ready', title: TITLE, type: 'task' }),
]);

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** Open Work with one Up next card, MMR-640, and return the router and the card's target. */
async function openWork() {
  serveBrowse();
  const project = engineProject({ id: 'MMR', title: 'Mimir' });
  serveShell({ projects: [project], trees: { MMR: TREE } });
  const task = engineTask({ id: 'MMR-640', parent: 'MMR', status: 'ready', title: TITLE });
  serveNodes({ nodes: [project, task], notes: { MMR: [], 'MMR-640': [] } });
  const work = engineWork({
    frontier: {
      ...engineWork().frontier,
      runnable: [
        frontierRow({ grooming: 'groomed', id: 'MMR-640', status: 'ready', title: TITLE }),
      ],
    },
  });
  serveViews({ projects: { MMR: work } });
  serveAgent();
  const { router } = await renderRoute(consoleRoutes, '/p/MMR', quietClient());
  const target = await screen.findByRole('button', { name: TITLE });
  return { router, target };
}

const path = (router: Awaited<ReturnType<typeof openWork>>['router']) =>
  router.state.location.pathname;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a desktop Work card (MMR-980)', () => {
  beforeEach(() => {
    stubViewport('desktop');
  });

  it('previews on a press, and stays on Work', async () => {
    const { router, target } = await openWork();

    await userEvent.click(target);

    await expect(screen.findByRole('dialog')).resolves.toBeInTheDocument();
    expect(path(router)).toBe('/p/MMR');
  });

  it('opens the record on Enter, and previews on Space', async () => {
    const { router, target } = await openWork();

    target.focus();
    await userEvent.keyboard(' ');
    await expect(screen.findByRole('dialog')).resolves.toBeInTheDocument();
    expect(path(router)).toBe('/p/MMR');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    target.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(path(router)).toBe('/p/MMR/640');
    });
  });

  it('opens the record on a double press, even with the preview its first press opened', async () => {
    const { router, target } = await openWork();

    await userEvent.click(target);
    await expect(screen.findByRole('dialog')).resolves.toBeInTheDocument();
    // The second press lands on the preview's backdrop, which only the document hears. The
    // backdrop takes its pointerdown and a browser sends no click or dblclick after it (Needs
    // you, MMR-980 review), so a pointerdown at the first press's place is the second press.
    fireEvent.pointerDown(document.body, { button: 0, clientX: 0, clientY: 0 });

    await waitFor(() => {
      expect(path(router)).toBe('/p/MMR/640');
    });
  });

  it('opens the record, and starts nothing, when the second press lands on the preview’s Start', async () => {
    const { router, target } = await openWork();

    await userEvent.click(target);
    const preview = await screen.findByRole('dialog');
    const startButton = await within(preview).findByRole('button', { name: /^Start/u });
    // The preview opened under the pointer, so the double click's second press lands on its
    // Start, which hears the pointerdown, then its click (MMR-1028).
    fireEvent.pointerDown(startButton, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.click(startButton, { button: 0, detail: 2 });

    await waitFor(() => {
      expect(path(router)).toBe('/p/MMR/640');
    });
    expect(vi.mocked(start)).not.toHaveBeenCalled();
  });

  it('previews on a plain press on the ID, which stays a link for a key', async () => {
    const { router, target } = await openWork();
    const card = target.closest('[data-slot="feed-card"]') as HTMLElement;
    const id = within(card).getByRole('link', { name: /MMR-640/ });

    await userEvent.click(id);
    await expect(screen.findByRole('dialog')).resolves.toBeInTheDocument();
    expect(path(router)).toBe('/p/MMR');
    expect(id).toHaveAttribute('href', '/p/MMR/640');
  });
});

describe('a Work card below 1024', () => {
  it('previews on Enter, as a button does, and its ID opens the record', async () => {
    stubViewport('tablet');
    const { router, target } = await openWork();

    target.focus();
    await userEvent.keyboard('{Enter}');
    await expect(screen.findByRole('dialog')).resolves.toBeInTheDocument();
    expect(path(router)).toBe('/p/MMR');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    const card = target.closest('[data-slot="feed-card"]') as HTMLElement;
    await userEvent.click(within(card).getByRole('link', { name: /MMR-640/ }));
    await waitFor(() => {
      expect(path(router)).toBe('/p/MMR/640');
    });
  });
});
