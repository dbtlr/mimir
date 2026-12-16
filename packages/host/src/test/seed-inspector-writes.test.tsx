import { MimirError } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EngineSeedDetail } from '../api/browse-queries';
import { seedPromote, seedUnpark, seedUpdate } from '../api/fns/browse';
import { depend } from '../api/fns/nodes';
import { toast } from '../components/patterns/notice';
import { SeedCaptureProvider } from '../components/seed-capture';
import { seedsRoute } from '../router';
import { seedIn } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveBareRecords, serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { fill } from './user-session';
import { stubViewport } from './viewport';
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
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

const quietClient = () =>
  new QueryClient({ defaultOptions: { queries: { refetchInterval: false, retry: false } } });

const renderSeeds = (initial = '/p/MMR/seeds', client = quietClient()) =>
  renderRoute([seedsRoute], initial, client, SeedCaptureProvider);

afterEach(() => {
  vi.clearAllMocks();
});

/** The desktop inspector, a non-modal region named by its seed. */
const inspector = (title: string) => screen.findByRole('complementary', { name: title });

/** Desktop Seeds over a live world: a write stub changes `world.seeds` before it answers. */
function mockDesktop(items: EngineSeedDetail[]) {
  const projects = [
    engineProject({ id: 'MMR', title: 'Mimir' }),
    engineProject({ id: 'NRN', status: 'ready', title: 'Norn' }),
  ];
  serveShell({ projects });
  // The view heading reads the project's record.
  serveNodes({ nodes: projects });
  return serveBrowse({
    seeds: items.map((seed) => ({ ...seed, description: `Body of ${seed.id}.` })),
  });
}

const seed = (id: number, title: string, lane: Parameters<typeof seedIn>[0] = 'untriaged') =>
  seedIn(lane, { id: `MMR-s${id}`, title });
const more = (panel: HTMLElement) => within(panel).getByRole('button', { name: /More actions/ });
const mockHomes = (id = 'MMR') => {
  const tree = engineTree({ id, status: 'in_progress', title: 'Project', type: 'project' }, [
    engineTree({ id: `${id}-9`, status: 'ready', title: `${id} home`, type: 'initiative' }, []),
  ]);
  serveShell({
    projects: [engineProject({ id: 'MMR' }), engineProject({ id: 'NRN' })],
    trees: { [id]: tree },
  });
};

/** Another session's write lands: the world changes and the seed's detail read refetches. */
const refresh = async (
  client: QueryClient,
  world: { seeds: EngineSeedDetail[] },
  next: EngineSeedDetail,
) => {
  world.seeds = [next];
  await client.invalidateQueries({ queryKey: ['seeds', 'detail', next.id] });
};

/*
 * Writes from the desktop Seeds inspector (MMR-978 review): Edit waits out a
 * write in flight, and Promote keeps its Retry deps posture until the
 * dependencies attach.
 */
describe('the desktop Seeds inspector’s writes', () => {
  beforeEach(() => stubViewport('desktop'));
  afterEach(() => vi.unstubAllGlobals());

  it('holds Edit while a write from the inspector is in flight, so no draft can be lost when it lands', async () => {
    const a = seed(1, 'One', 'parked');
    const b = seed(2, 'Two', 'parked');
    mockDesktop([a, b]);
    const pending = Promise.withResolvers<EngineSeedDetail>();
    vi.mocked(seedUnpark).mockReturnValueOnce(pending.promise);
    const u = userEvent.setup();
    await renderSeeds('/p/MMR/seeds?show=parked');
    await u.click(await screen.findByRole('button', { name: 'One' }));
    const panel = await inspector('One');
    await screen.findByText('Body of MMR-s1.');
    await u.click(within(panel).getByRole('button', { name: 'Unpark' }));
    await waitFor(() => expect(seedUnpark).toHaveBeenCalledExactlyOnceWith({ data: { id: a.id } }));
    await u.click(more(panel));
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveAttribute('aria-disabled', 'true');
    pending.resolve({ ...a, lifecycle: seed(1, 'One').lifecycle });
  });

  it('keeps Promote’s Retry deps on screen when the dependency fails to attach', async () => {
    const a = seed(1, 'One');
    const b = seed(2, 'Two');
    const world = mockDesktop([a, b]);
    mockHomes();
    world.tasks = [engineTask({ id: 'MMR-40', status: 'ready', title: 'auth tokens' })];
    vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));
    vi.mocked(seedPromote).mockImplementationOnce(async ({ data }) => {
      const promoted = seedIn('promoted', { id: data.id, title: 'One' });
      world.seeds = [promoted, b];
      return { created: 'MMR-900', seed: promoted, spawnedId: 'MMR-900' };
    });
    const u = userEvent.setup();
    await renderSeeds('/p/MMR/seeds?show=to-triage');
    await u.click(await screen.findByRole('button', { name: 'One' }));
    await u.click(within(await inspector('One')).getByRole('button', { name: 'Promote' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Promote seed' }));
    await u.click(dialog.getByRole('button', { name: /^Depends on/iu }));
    await fill(u, dialog.getByRole('combobox', { name: /^Tasks/iu }), 'auth');
    await u.click(await screen.findByRole('option', { name: /MMR-40/iu }));
    await u.click(dialog.getByRole('button', { name: 'Promote' }));
    await waitFor(() =>
      expect(depend).toHaveBeenCalledWith({ data: { id: 'MMR-900', on: ['MMR-40'] } }),
    );
    await waitFor(
      () => {
        expect(screen.queryByRole('button', { name: 'Retry deps' })).not.toBeNull();
      },
      { timeout: 250 },
    );
  });

  /*
   * Edit opens on the inspector's cached read; a refresh can land while the
   * sheet is open (MMR-s253). Save guards what each saved field held when Edit
   * opened (MMR-990), so the Engine can refuse an overwrite of the newer text.
   */
  describe('Edit over a seed that changes while the sheet is open', () => {
    it('guards the description it opened on, and keeps the draft when the Engine refuses', async () => {
      const a = seed(1, 'One');
      const world = mockDesktop([a]);
      const client = quietClient();
      const u = userEvent.setup();
      await renderSeeds('/p/MMR/seeds', client);
      await u.click(await screen.findByRole('button', { name: 'One' }));
      const panel = await inspector('One');
      await within(panel).findByText('Body of MMR-s1.');
      await u.click(more(panel));
      await u.click(screen.getByRole('menuitem', { name: 'Edit' }));
      const sheet = await screen.findByRole('dialog', { name: 'Edit seed' });

      await refresh(client, world, {
        ...a,
        description: 'New description saved from another session.',
      });
      await within(panel).findByText('New description saved from another session.');
      const refusal = new MimirError(
        'conflict',
        "MMR-s1's description changed after this edit began, so nothing was saved",
      );
      vi.mocked(seedUpdate).mockRejectedValueOnce(refusal);
      const description = within(sheet).getByRole('textbox', { name: /Description/ });
      await fill(u, description, ' My note.');
      await u.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(seedUpdate).toHaveBeenCalledExactlyOnceWith({
          data: {
            description: 'Body of MMR-s1. My note.',
            expected: { description: 'Body of MMR-s1.' },
            id: 'MMR-s1',
          },
        }),
      );
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusal.message));
      expect(screen.getByRole('dialog', { name: 'Edit seed' })).toBe(sheet);
      expect(description).toHaveValue('Body of MMR-s1. My note.');
      expect(within(panel).getByText('New description saved from another session.')).toBeVisible();
    });

    // The refusal's refetch drops the row from the view; the sheet keeps the draft until it closes.
    it.each([
      {
        change: { kind: 'feature' as const },
        field: 'kind',
        url: '/p/MMR/seeds?kind=bug',
        view: 'a kind filter',
      },
      {
        change: { title: 'Renamed elsewhere' },
        field: 'title',
        url: '/p/MMR/seeds?q=One',
        view: 'a search',
      },
      {
        change: { lifecycle: seedIn('parked', {}).lifecycle },
        field: 'description',
        url: '/p/MMR/seeds',
        view: 'the closed Parked fold',
      },
      {
        change: { lifecycle: 'rejected' as const },
        field: 'description',
        url: '/p/MMR/seeds?show=to-triage',
        view: 'the triage queue on rejection',
      },
    ])(
      'keeps the draft open when the refused seed leaves $view, then hands focus to the toggle',
      async ({ change, field, url }) => {
        const a = seedIn('untriaged', { id: 'MMR-s1', kind: 'bug', title: 'One' });
        const world = mockDesktop([a]);
        const client = quietClient();
        const u = userEvent.setup();
        await renderSeeds(url, client);
        await u.click(await screen.findByRole('button', { name: 'One' }));
        const panel = await inspector('One');
        await within(panel).findByText('Body of MMR-s1.');
        await u.click(more(panel));
        await u.click(screen.getByRole('menuitem', { name: 'Edit' }));
        const sheet = await screen.findByRole('dialog', { name: 'Edit seed' });

        world.seeds = [{ ...a, description: 'Body of MMR-s1.', ...change }];
        const refusal = new MimirError(
          'conflict',
          `MMR-s1's ${field} changed after this edit began, so nothing was saved`,
        );
        vi.mocked(seedUpdate).mockRejectedValueOnce(refusal);
        const description = within(sheet).getByRole('textbox', { name: /Description/ });
        await fill(u, description, ' My draft.');
        await u.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusal.message));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'One' })).toBeNull());
        expect(screen.getByRole('dialog', { name: 'Edit seed' })).toBe(sheet);
        expect(description).toHaveValue('Body of MMR-s1. My draft.');

        await u.click(within(sheet).getByRole('button', { name: 'Cancel' }));
        await waitFor(() =>
          expect(screen.queryByRole('dialog', { name: 'Edit seed' })).not.toBeInTheDocument(),
        );
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        expect(screen.getByRole('button', { name: 'Inspector' })).toHaveFocus();
      },
    );

    it('keeps an unsaved draft through a refresh that settles the seed', async () => {
      const a = seed(1, 'One');
      const world = mockDesktop([a]);
      const client = quietClient();
      const u = userEvent.setup();
      await renderSeeds('/p/MMR/seeds', client);
      await u.click(await screen.findByRole('button', { name: 'One' }));
      const panel = await inspector('One');
      await within(panel).findByText('Body of MMR-s1.');
      await u.click(more(panel));
      await u.click(screen.getByRole('menuitem', { name: 'Edit' }));
      const sheet = await screen.findByRole('dialog', { name: 'Edit seed' });
      const field = within(sheet).getByRole('textbox', { name: /Description/ });
      await fill(u, field, ' My draft.');

      world.seeds = [seed(1, 'One', 'settled')];
      await client.invalidateQueries({ queryKey: ['seeds'] });
      await waitFor(() => expect(screen.queryByRole('button', { name: 'One' })).toBeNull());
      expect(screen.getByRole('dialog', { name: 'Edit seed' })).toBe(sheet);
      expect(field).toHaveValue('Body of MMR-s1. My draft.');
      expect(seedUpdate).not.toHaveBeenCalled();
    });

    it('saves the description when only the title changed elsewhere', async () => {
      const a = seed(1, 'One');
      const world = mockDesktop([a]);
      const client = quietClient();
      const u = userEvent.setup();
      await renderSeeds('/p/MMR/seeds', client);
      await u.click(await screen.findByRole('button', { name: 'One' }));
      const panel = await inspector('One');
      await within(panel).findByText('Body of MMR-s1.');
      await u.click(more(panel));
      await u.click(screen.getByRole('menuitem', { name: 'Edit' }));
      const sheet = await screen.findByRole('dialog', { name: 'Edit seed' });

      await refresh(client, world, {
        ...a,
        description: 'Body of MMR-s1.',
        title: 'Renamed elsewhere',
      });
      expect(client.getQueryData(['seeds', 'detail', 'MMR-s1'])).toMatchObject({
        title: 'Renamed elsewhere',
      });
      await fill(u, within(sheet).getByRole('textbox', { name: /Description/ }), ' My note.');
      await u.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(seedUpdate).toHaveBeenCalledExactlyOnceWith({
          data: {
            description: 'Body of MMR-s1. My note.',
            expected: { description: 'Body of MMR-s1.' },
            id: 'MMR-s1',
          },
        }),
      );
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Edit seed' })).not.toBeInTheDocument(),
      );
    });
  });
});
