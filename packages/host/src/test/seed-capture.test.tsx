import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import { seedCreate } from '../api/fns/browse';
import { projects as fetchProjects } from '../api/fns/shell';
import { projectsQuery } from '../api/shell-queries';
import { SeedCaptureProvider } from '../components/seed-capture';
import { projectRoute, reviewRoute, seedsRoute } from '../router';
import { engineSeed } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { serveBareRecords } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { fill, setupUser } from './user-session';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

// The project gate and the task pages these cases open read the record by server function.
beforeEach(() => {
  serveViews();
  serveBareRecords();
});
const { toast } = vi.hoisted(() => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock('../components/patterns/notice', () => ({ NoticeHost: () => null, toast }));

afterEach(() => {
  vi.clearAllMocks();
});

function mockApi() {
  serveShell({
    projects: [
      engineProject({ id: 'MMR', title: 'Mimir' }),
      engineProject({ id: 'NRN', status: 'ready', title: 'Norn' }),
    ],
  });
  serveBrowse();
}

const SEED_ROUTES = [seedsRoute, projectRoute, reviewRoute] as const;

const renderApp = async (
  initial = '/p/MMR/seeds',
  client = new QueryClient({
    defaultOptions: { queries: { refetchInterval: false, retry: false } },
  }),
) => (await renderRoute(SEED_ROUTES, initial, client, SeedCaptureProvider)).router;

describe('seed form (12c, MMR-247; the Form sheet, MMR-743)', () => {
  it('files the right body (project/title/kind, no requester) and resets on success', async () => {
    mockApi();
    vi.mocked(seedCreate).mockResolvedValue(engineSeed({ id: 'MMR-s7' }));
    await renderApp();
    const user = setupUser();

    await user.click(await screen.findByRole('button', { name: 'File a seed' }));
    // the form is up
    await screen.findByLabelText('Seed');

    await user.click(screen.getByRole('radio', { name: 'Bug' }));
    await fill(user, screen.getByLabelText('Seed'), 'Tree lens loses scroll');
    await user.click(screen.getByRole('button', { name: 'File seed' }));

    await waitFor(() => {
      expect(seedCreate).toHaveBeenCalledWith({
        data: { kind: 'bug', project: 'MMR', title: 'Tree lens loses scroll' },
      });
    });
    // never carries requester — a console-filed seed is self-filed
    expect(vi.mocked(seedCreate).mock.calls[0]?.[0].data).not.toHaveProperty('requester');
    // success toasts and the form closes (fields reset behind it)
    expect(toast.success).toHaveBeenCalledWith('Filed MMR-s7');
    await waitFor(() => {
      expect(screen.queryByLabelText('Seed')).toBeNull();
    });
  });

  // ADR 0019 §1 (MMR-626): seed kind is a category, so the picked kind never wears a status hue.
  // The Form sheet (MMR-743) draws Kind as a Segmented Control, whose pick is the accent
  // selection wash every Choice shares, where the pills drew it in ink.
  it('a picked kind takes the selection wash, never a status hue', async () => {
    mockApi();
    await renderApp();
    const user = setupUser();

    await user.click(await screen.findByRole('button', { name: 'File a seed' }));
    await screen.findByLabelText('Seed');
    for (const kind of ['Bug', 'Idea', 'Feature']) {
      const segment = screen.getByRole('radio', { name: kind });
      await user.click(segment);
      expect(segment).toBeChecked();
      expect(segment.className).not.toMatch(/status-/);
      expect(segment.className.split(/\s+/)).toEqual(
        expect.arrayContaining(['bg-accent/12', 'text-accent-foreground']),
      );
    }
  });

  it('enter files; Shift+Enter adds a body line — the whole blob rides `title` (MMR-263)', async () => {
    mockApi();
    await renderApp();
    const user = setupUser();

    await user.click(await screen.findByRole('button', { name: 'File a seed' }));
    const field = await screen.findByLabelText('Seed');
    await user.click(screen.getByRole('radio', { name: 'Bug' }));

    await user.type(field, 'title line');
    // Shift+Enter inserts a newline — it must NOT file.
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    await user.type(field, 'body line');
    expect(seedCreate).not.toHaveBeenCalled();

    // A bare Enter files the whole capture blob as `title` (the Engine splits it).
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(seedCreate).toHaveBeenCalledWith({
        data: { kind: 'bug', project: 'MMR', title: 'title line\nbody line' },
      });
    });
  });

  it('enter on an empty seed field files nothing', async () => {
    mockApi();
    await renderApp();
    const user = setupUser();
    await user.click(await screen.findByRole('button', { name: 'File a seed' }));
    const field = await screen.findByLabelText('Seed');
    await user.click(field);
    await user.keyboard('{Enter}');
    expect(seedCreate).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Seed')).toBeInTheDocument();
  });

  it('locks the seed draft while filing and restores its fields after refusal', async () => {
    mockApi();
    const held = Promise.withResolvers<Awaited<ReturnType<typeof seedCreate>>>();
    vi.mocked(seedCreate).mockReturnValueOnce(held.promise);
    await renderApp();
    const user = setupUser();
    await user.click(await screen.findByRole('button', { name: 'File a seed' }));
    const field = await screen.findByLabelText('Seed');
    const bug = screen.getByRole('radio', { name: 'Bug' });
    const project = screen.getByRole('button', { name: /Project MMR/ });
    await user.type(field, 'Keep this seed{Enter}');

    expect(field).toHaveAttribute('readonly');
    expect(field).toHaveFocus();
    expect(bug).toHaveAttribute('aria-disabled', 'true');
    expect(project).toBeDisabled();
    await user.keyboard(' lost edit');
    await user.click(bug);
    expect(field).toHaveValue('Keep this seed');
    expect(screen.getByRole('radio', { name: 'Idea' })).toBeChecked();

    await act(async () => {
      held.reject(new Error('Write refused'));
    });
    expect(field).not.toHaveAttribute('readonly');
    expect(bug).not.toHaveAttribute('aria-disabled', 'true');
    expect(project).toBeEnabled();
    await fill(user, field, ' and revise it');
    expect(field).toHaveValue('Keep this seed and revise it');
  });

  it('on a project the picker does not offer (archived), chooses none and holds File seed', async () => {
    serveShell({
      archived: [engineProject({ id: 'OLD', status: 'done', title: 'Old project' })],
      projects: [
        engineProject({ id: 'MMR', title: 'Mimir' }),
        engineProject({ id: 'NRN', status: 'ready', title: 'Norn' }),
      ],
    });
    serveBrowse();
    await renderApp('/p/OLD');
    const user = setupUser();
    await screen.findByText(/Old project/);
    await user.keyboard('s');
    const field = await screen.findByLabelText('Seed');
    await fill(user, field, 'Filed where it shows');
    // The picker shows no project, so the form files to none rather than one it hides.
    expect(screen.getByRole('button', { name: 'Project Choose a project…' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'File seed' })).toBeDisabled();
    await user.keyboard('{Enter}');
    expect(seedCreate).not.toHaveBeenCalled();
  });

  it('keeps an offered choice on refresh and requires a new choice when it disappears', async () => {
    const mimir = engineProject({ id: 'MMR', title: 'Mimir' });
    const norn = engineProject({ id: 'NRN', status: 'ready', title: 'Norn' });
    serveShell({ projects: [mimir, norn] });
    serveBrowse();
    vi.mocked(seedCreate).mockResolvedValue(engineSeed({ id: 'MMR-s7' }));
    const client = new QueryClient({ defaultOptions: { queries: { refetchInterval: false } } });
    await renderApp('/p/MMR/seeds', client);
    const user = setupUser();
    await user.click(await screen.findByRole('button', { name: 'File a seed' }));
    const field = await screen.findByLabelText('Seed');
    await fill(user, field, 'Keep this draft');
    const choose = async (name: RegExp) => {
      await user.click(screen.getByRole('button', { name: /^Project / }));
      await user.click(await screen.findByRole('option', { name }));
    };
    await choose(/Norn/);
    const file = screen.getByRole('button', { name: 'File seed' });
    const refresh = async (projects: (typeof mimir)[]) => {
      await act(async () => {
        client.setQueryData(projectsQuery.queryKey, projects);
      });
    };

    await refresh([mimir, { ...norn, title: 'Norn renamed' }]);
    await expect(
      screen.findByRole('button', { name: /Project NRN.*Norn renamed/ }),
    ).resolves.toBeVisible();
    expect(file).toBeEnabled();

    await refresh([mimir]);
    await expect(
      screen.findByRole('button', { name: 'Project Choose a project…' }),
    ).resolves.toBeVisible();
    expect(file).toBeDisabled();
    await user.click(field);
    await user.keyboard('{Enter}');
    expect(seedCreate).not.toHaveBeenCalled();

    await refresh([mimir, norn]);
    expect(file).toBeDisabled();
    await choose(/Mimir/);
    await user.click(file);
    await waitFor(() => {
      expect(seedCreate).toHaveBeenCalledWith({
        data: { kind: 'idea', project: 'MMR', title: 'Keep this draft' },
      });
    });
  });

  it.each([true, false])(
    'pins the unscoped default until it disappears (available at opening: %s)',
    async (availableAtOpening) => {
      const mimir = engineProject({ id: 'MMR', title: 'Mimir' });
      const first = engineProject({ id: 'AAA', title: 'First' });
      serveShell({ projects: availableAtOpening ? [mimir] : [] });
      serveBrowse();
      const client = new QueryClient({ defaultOptions: { queries: { refetchInterval: false } } });
      await renderApp('/', client);
      const user = setupUser();
      await user.keyboard('s');
      await fill(user, await screen.findByLabelText('Seed'), 'Keep my destination');
      const refresh = async (projects: (typeof mimir)[]) => {
        vi.mocked(fetchProjects).mockResolvedValue(projects);
        await act(async () => {
          client.setQueryData(projectsQuery.queryKey, projects);
        });
      };
      if (!availableAtOpening) {
        await refresh([mimir]);
      }
      await expect(
        screen.findByRole('button', { name: /Project MMR.*Mimir/ }),
      ).resolves.toBeVisible();

      await refresh([first, { ...mimir, title: 'Mimir refreshed' }]);
      await expect(
        screen.findByRole('button', { name: /Project MMR.*Mimir refreshed/ }),
      ).resolves.toBeVisible();
      const file = screen.getByRole('button', { name: 'File seed' });
      expect(file).toBeEnabled();

      await refresh([first]);
      await expect(
        screen.findByRole('button', { name: 'Project Choose a project…' }),
      ).resolves.toBeVisible();
      expect(file).toBeDisabled();
      expect(screen.getByLabelText('Seed')).toHaveValue('Keep my destination');

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByLabelText('Seed')).toBeNull());
      await user.keyboard('s');
      await expect(
        screen.findByRole('button', { name: /Project AAA.*First/ }),
      ).resolves.toBeVisible();
    },
  );

  it('reopens fresh after Escape abandons its edits: Idea and an empty seed', async () => {
    mockApi();
    await renderApp();
    const user = setupUser();
    const opener = await screen.findByRole('button', { name: 'File a seed' });

    await user.click(opener);
    await user.click(await screen.findByRole('radio', { name: 'Bug' }));
    await fill(user, screen.getByLabelText('Seed'), 'Abandoned thought');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByLabelText('Seed')).toBeNull();
    });

    await user.click(opener);
    await expect(screen.findByLabelText('Seed')).resolves.toHaveValue('');
    expect(screen.getByRole('radio', { name: 'Idea' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Bug' })).not.toBeChecked();
  });

  it('opens on the global `s` hotkey', async () => {
    mockApi();
    await renderApp();
    const user = setupUser();
    await screen.findByRole('region', { name: 'Seeds' });

    await user.keyboard('s');
    await expect(screen.findByLabelText('Seed')).resolves.toBeDefined();
  });
});
