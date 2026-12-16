import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, vi } from 'vitest';

import { create, tree } from '../api/fns/shell';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineContainer } from './node-fixtures';
import { serveNodes } from './node-fns';
import { serveShell } from './shell-fns';
import { renderTasks, rows } from './tasks-page-fixtures';
import { fill } from './user-session';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

beforeEach(() => {
  serveViews();
});

/** A phase under Wire hardening. */
const scopePhase = (id: string, title: string) =>
  engineTree({ id, parent: 'MMR-1', status: 'ready', title, type: 'phase' });

/** MMR: Wire hardening (phases Onboarding flow, Billing), then Storage cutover; NRN: Layer 4. */
function serveScopes() {
  serveShell({
    projects: [
      engineProject({ id: 'MMR', title: 'Mimir' }),
      engineProject({ id: 'NRN', title: 'Norn' }),
    ],
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
        engineTree(
          {
            id: 'MMR-1',
            parent: 'MMR',
            status: 'in_progress',
            title: 'Wire hardening',
            type: 'initiative',
          },
          [scopePhase('MMR-2', 'Onboarding flow'), scopePhase('MMR-3', 'Billing')],
        ),
        engineTree({
          id: 'MMR-4',
          parent: 'MMR',
          status: 'ready',
          title: 'Storage cutover',
          type: 'initiative',
        }),
      ]),
      NRN: engineTree({ id: 'NRN', status: 'ready', title: 'Norn', type: 'project' }, [
        engineTree({
          id: 'NRN-1',
          parent: 'NRN',
          status: 'ready',
          title: 'Layer 4',
          type: 'initiative',
        }),
      ]),
    },
  });
  serveBrowse({ tasks: rows });
  serveNodes({
    nodes: [
      engineContainer({
        id: 'MMR',
        parent: null,
        status: 'in_progress',
        title: 'Mimir',
        type: 'project',
      }),
      engineContainer({ id: 'NRN', parent: null, status: 'ready', title: 'Norn', type: 'project' }),
    ],
  });
}

/** The sheet's Parent picker button, named by its label and the parent it shows. */
const parentButton = () => screen.getByRole('button', { name: /^Parent/ });

/** Open New task from the page header and wait for the sheet's tree to fill Parent in. */
async function openNewTask(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'New task' }));
  await screen.findByRole('dialog');
  await waitFor(() => {
    expect(parentButton()).toHaveAccessibleName(/^Parent \S+-\d+/);
  });
}

async function closeSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('{Escape}');
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
}

async function createTitled(user: ReturnType<typeof userEvent.setup>, title: string) {
  await fill(user, screen.getByLabelText('Title'), title);
  await user.click(screen.getByRole('button', { name: 'Create' }));
}

/** The create call a task filed under `parent` makes. */
const taskUnder = (parent: string) =>
  expect.objectContaining({ data: expect.objectContaining({ parent, type: 'task' }) });

describe('tasksPage New task scope (MMR-975)', () => {
  it.each(['phone', 'desktop'] as const)(
    'a list narrowed to a phase suggests that phase, and the task is created there (%s)',
    async (viewport) => {
      stubViewport(viewport);
      serveScopes();
      await renderTasks('/p/MMR/tasks?in=MMR-2&show=in-flight');
      const user = userEvent.setup();
      await openNewTask(user);
      expect(parentButton()).toHaveAccessibleName(/MMR-2/);
      await createTitled(user, 'Welcome screen');
      await waitFor(() => {
        expect(create).toHaveBeenCalledWith(taskUnder('MMR-2'));
      });
    },
  );

  it('New task opened from a direct link before the tree lands still files under the narrowed phase', async () => {
    serveScopes();
    const served = vi.mocked(tree).getMockImplementation();
    const landed = Promise.withResolvers<void>();
    vi.mocked(tree).mockImplementation(async (input) => {
      await landed.promise;
      return served!(input);
    });
    await renderTasks('/p/MMR/tasks?in=MMR-2&show=in-flight');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    await screen.findByRole('dialog');
    landed.resolve();
    await waitFor(() => {
      expect(parentButton()).toHaveAccessibleName(/MMR-2/);
    });
    await createTitled(user, 'Welcome screen');
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(taskUnder('MMR-2'));
    });
  });

  it.each([
    ['opened before the tree landed', '/p/MMR/tasks?in=MMR-2', true, /MMR-2/],
    ['opened on an unnarrowed list', '/p/MMR/tasks', false, /MMR-1/],
  ])(
    'an open sheet %s keeps its parent when the narrowing changes under it',
    async (_, start, gated, parent) => {
      serveScopes();
      const landed = Promise.withResolvers<void>();
      if (gated) {
        const served = vi.mocked(tree).getMockImplementation();
        vi.mocked(tree).mockImplementation(async (input) => {
          await landed.promise;
          return served!(input);
        });
      }
      const router = await renderTasks(start);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'New task' }));
      await screen.findByRole('dialog');
      landed.resolve();
      await waitFor(() => {
        expect(parentButton()).toHaveAccessibleName(parent);
      });

      await act(() =>
        router.navigate({ params: { key: 'MMR' }, search: { in: 'MMR-4' }, to: '/p/$key/tasks' }),
      );
      await screen.findByText(/In Storage cutover/);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(parentButton()).toHaveAccessibleName(parent);
    },
  );

  it('a list narrowed to an initiative suggests that initiative', async () => {
    serveScopes();
    await renderTasks('/p/MMR/tasks?in=MMR-4');
    await openNewTask(userEvent.setup());
    expect(parentButton()).toHaveAccessibleName(/MMR-4/);
  });

  it('the suggested parent stays editable, and the pick wins', async () => {
    serveScopes();
    await renderTasks('/p/MMR/tasks?in=MMR-2');
    const user = userEvent.setup();
    await openNewTask(user);
    await user.click(parentButton());
    await user.click(await screen.findByRole('option', { name: /Billing/ }));
    await waitFor(() => {
      expect(parentButton()).toHaveAccessibleName(/MMR-3/);
    });
    await createTitled(user, 'Invoices');
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(taskUnder('MMR-3'));
    });
  });

  it('an unnarrowed list keeps the first parent as its default', async () => {
    serveScopes();
    await renderTasks('/p/MMR/tasks');
    await openNewTask(userEvent.setup());
    expect(parentButton()).toHaveAccessibleName(/MMR-1/);
  });

  it.each([
    ['names no record', 'MMR-99'],
    ['names a task', 'MMR-10'],
    ['names another project’s container', 'NRN-1'],
  ])('a narrowing that %s suggests nothing, and the sheet stays in the project', async (_, id) => {
    serveScopes();
    await renderTasks(`/p/MMR/tasks?in=${id}`);
    const user = userEvent.setup();
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/MMR-1/);
    await createTitled(user, 'Still here');
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(taskUnder('MMR-1'));
    });
  });

  it('clearing the narrowing leaves no earlier scope behind', async () => {
    serveScopes();
    const router = await renderTasks('/p/MMR/tasks?in=MMR-2');
    const user = userEvent.setup();
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/MMR-2/);
    await closeSheet(user);

    await act(() => router.navigate({ params: { key: 'MMR' }, search: {}, to: '/p/$key/tasks' }));
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/MMR-1/);
  });

  it('switching projects straight from a narrowed list leaves the earlier scope behind', async () => {
    serveScopes();
    const router = await renderTasks('/p/MMR/tasks?in=MMR-2');
    const user = userEvent.setup();
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/MMR-2/);
    await closeSheet(user);

    await act(() => router.navigate({ params: { key: 'NRN' }, search: {}, to: '/p/$key/tasks' }));
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/NRN-1/);
    await createTitled(user, 'Lookup cache');
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(taskUnder('NRN-1'));
    });
  });
});
