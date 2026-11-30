import type { EngineNode } from '@mimir/contract';
import { QueryClient, notifyManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EngineSeedDetail } from '../api/browse-queries';
import { ApiError } from '../api/errors';
import {
  consoleUpstreamTasks,
  getSeed,
  seedPark,
  seedReject,
  seedResolve,
  seedUnpark,
  seedUpdate,
} from '../api/fns/browse';
import { getNode } from '../api/fns/nodes';
import { DESTRUCTIVE_OUTLINE } from '../components/ui/action-button';
import { consoleRoutes } from '../router';
import { seedIn } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

const PROJECTS = [
  engineProject({ id: 'MMR', title: 'Mimir' }),
  engineProject({ id: 'NRN', title: 'Norn' }),
];

const PARKED_AT = new Date('2026-11-24T09:30:00.000Z');
const SETTLED_AT = new Date('2026-11-26T16:05:00.000Z');

const crossBoardBug = seedIn('untriaged', {
  description: 'Reproduced with **norn 0.48.2** over the MCP stdio transport.',
  id: 'NRN-s30',
  kind: 'bug',
  project: 'NRN',
  requester: 'MMR',
  title: 'norn mcp closes the connection silently',
});

// An abandoned task carries no completed_at; it settled when it last changed.
const abandoned = engineTask({
  id: 'MMR-364',
  status: 'abandoned',
  title: 'Shape the session skill router',
  updatedAt: new Date('2026-10-10T12:00:00.000Z'),
});

const shipped = engineTask({ id: 'MMR-675', status: 'done', title: 'Run phase' });
const alsoShipped = engineTask({ id: 'MMR-676', status: 'done', title: 'Staged tasks' });

const readyToResolve = seedIn('ready', {
  id: 'MMR-s23',
  spawned: ['MMR-364'],
  title: 'Shape Mimir as the session skill router',
});

const resolved = seedIn('settled', {
  history: [
    { at: PARKED_AT, from: 'new', reason: 'promoted — spawned MMR-675', to: 'promoted' },
    { at: SETTLED_AT, from: 'promoted', reason: 'The first build shipped.', to: 'resolved' },
  ],
  id: 'MMR-s67',
  lifecycle: 'resolved',
  spawned: ['MMR-675', 'MMR-676'],
  title: 'Support build runs',
});

/**
 * Serve one seed, the tasks naming it upstream, the given nodes at their
 * detail paths, and empty lists elsewhere (beforeEach serves the project list).
 */
function serve(
  record: EngineSeedDetail,
  { nodes = [], upstream = [] }: { nodes?: EngineNode[]; upstream?: EngineNode[] } = {},
) {
  serveBrowse({ seeds: [record], upstream: { [record.id]: upstream } });
  serveNodes({ nodes });
}

/** A time on 26 November, midday UTC, so the hours share one day in any test zone. */
const onSettledDay = (time: string) => new Date(`2026-11-26T${time}:00.000Z`);

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const open = async (path: string) => renderRoute(consoleRoutes, path, quietClient());

/** The labels of the buttons in a card, in order. */
const buttonsIn = (card: HTMLElement) =>
  within(card)
    .getAllByRole('button')
    .map((b) => b.textContent);

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Record views' }))
    .getAllByRole('tab')
    .map((tab) => tab.textContent.replaceAll(/\s+/g, ' ').trim());

const openMore = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /^More actions/ }));
};

/** Open More › Edit and return the sheet. */
const openEdit = async () => {
  await openMore();
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
  return screen.findByRole('dialog', { name: 'Edit seed' });
};

beforeEach(() => {
  serveViews();
  serveShell({ projects: PROJECTS });
  stubViewport('desktop');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('seed page (MMR-451, MMR-814)', () => {
  describe('header', () => {
    it('opens a seed at /p/KEY/sN on the record header: lane, type, and ID', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      await expect(
        screen.findByRole('heading', { level: 1, name: crossBoardBug.title }),
      ).resolves.toBeInTheDocument();
      // The status line leads with the lane, then "Seed" and the ID (MMR-726).
      const lane = screen.getByText('Untriaged');
      expect(lane).toHaveClass('text-ink-bright');
      expect(lane.className).not.toMatch(/status-/);
      expect(screen.getByText('Seed')).toBeInTheDocument();
      expect(screen.getByText('NRN-s30')).toBeInTheDocument();
      expect(getNode).not.toHaveBeenCalled();
    });

    it('trails the project, then its Seeds list', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const trail = await screen.findByRole('navigation', { name: 'Ancestors' });
      await waitFor(() =>
        expect(
          within(trail)
            .getAllByRole('link')
            .map((a) => [a.textContent, a.getAttribute('href')]),
        ).toStrictEqual([
          ['Norn', '/p/NRN'],
          ['Seeds', '/p/NRN/seeds'],
        ]),
      );
    });

    it('chips the kind and, for another board’s seed, where it came from', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      await screen.findByRole('heading', { level: 1, name: crossBoardBug.title });
      expect(screen.getByText('bug')).toBeInTheDocument();
      const from = screen.getByText('MMR', { selector: '.font-mono' });
      expect(from.parentElement).toHaveTextContent('From MMR');
    });

    it('draws no From chip for a seed its own board filed', async () => {
      serve(seedIn('untriaged', { id: 'MMR-s7', requester: null, title: 'Own idea' }));
      await open('/p/MMR/s7');

      await screen.findByRole('heading', { level: 1, name: 'Own idea' });
      expect(screen.queryByText(/^From/)).not.toBeInTheDocument();
    });

    it('leaves the rail: no Record details column, and More holds the rest', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      await screen.findByRole('heading', { level: 1, name: crossBoardBug.title });
      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      await openMore();
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toStrictEqual([
        'Edit',
        'Copy link',
      ]);
    });

    it('offers no edit once the seed is settled', async () => {
      serve(seedIn('settled', { id: 'MMR-s9', lifecycle: 'rejected', title: 'Gone' }));
      await open('/p/MMR/s9');

      await openMore();
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toStrictEqual([
        'Copy link',
      ]);
    });

    it('copies the page link', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText } });
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      await openMore();
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Copy link' }));
      expect(writeText).toHaveBeenCalledWith(`${globalThis.location.origin}/p/NRN/s30`);
    });
  });

  describe('routing', () => {
    it('moves a mixed spelling to the canonical path, keeping every digit of a long seed number', async () => {
      serve(crossBoardBug);
      const { router: testRouter } = await open('/p/nrn/S0123456789012345678901');

      await waitFor(() =>
        expect(testRouter.state.location.pathname).toBe('/p/NRN/s123456789012345678901'),
      );
    });

    it('redirects a bare seed id to its page', async () => {
      serve(crossBoardBug);
      const { router: testRouter } = await open('/nrn-s30');

      await screen.findByRole('heading', { level: 1, name: crossBoardBug.title });
      expect(testRouter.state.location.pathname).toBe('/p/NRN/s30');
    });

    it('owns the not-found state when no seed has the id', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s99');

      await expect(screen.findByText('No record NRN-s99.')).resolves.toBeInTheDocument();
    });

    it('opens on Work, with Details and Timeline beside it', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      await screen.findByRole('heading', { level: 1, name: crossBoardBug.title });
      expect(tabNames()).toStrictEqual(['Work', 'Details', 'Timeline 1']);
      expect(screen.getByRole('tab', { name: 'Work' })).toHaveAttribute('aria-selected', 'true');
    });
  });

  describe('your call', () => {
    it('offers Promote, Reject…, and Park… on an untriaged seed, naming the owning board', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await waitFor(() => expect(card).toHaveTextContent('work on the Norn board'));
      expect(card).toHaveTextContent(/Filed .+ ago/);
      expect(buttonsIn(card)).toStrictEqual(['Promote', 'Reject…', 'Park…']);
    });

    it('offers Promote and Reject… while the seed’s work is under way', async () => {
      serve(seedIn('promoted', { id: 'MMR-s8', spawned: [] }));
      await open('/p/MMR/s8');

      const card = await screen.findByRole('region', { name: 'Your call' });
      expect(buttonsIn(card)).toStrictEqual(['Promote', 'Reject…']);
    });

    it('offers Unpark, then Promote, on a seed parked with no reason', async () => {
      serve({ ...crossBoardBug, lifecycle: 'parked' });
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await waitFor(() => expect(card).toHaveTextContent('set aside'));
      expect(buttonsIn(card)).toStrictEqual(['Unpark', 'Promote']);
      await userEvent.click(within(card).getByRole('button', { name: 'Unpark' }));
      expect(seedUnpark).toHaveBeenCalledWith({ data: { id: 'NRN-s30' } });
    });

    it('turns every verb off while one is running', async () => {
      serve({ ...crossBoardBug, lifecycle: 'parked' });
      // The unpark never lands, so it stays the one verb running.
      vi.mocked(seedUnpark).mockReturnValue(Promise.withResolvers<never>().promise);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Unpark' }));
      await waitFor(() =>
        expect(within(card).getByRole('button', { name: 'Unpark' })).toBeDisabled(),
      );
      expect(within(card).getByRole('button', { name: 'Promote' })).toBeDisabled();
    });

    it('offers Resolve…, then Promote, on a ready seed, in the attention tone', async () => {
      serve(readyToResolve, { nodes: [abandoned] });
      await open('/p/MMR/s23');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await waitFor(() =>
        expect(card).toHaveTextContent(
          'Its only task was abandoned. Resolve the seed, or promote it again.',
        ),
      );
      expect(buttonsIn(card)).toStrictEqual(['Resolve…', 'Promote']);
      expect(card).toHaveClass('border-attention/35');
    });

    it('keeps the neutral edge on a lane that is not ready', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      expect(card).not.toHaveClass('border-attention/35');
    });

    it('rejects through the Reason dialog, which needs a reason', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Reject…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Reject seed' });
      const commit = within(dialog).getByRole('button', { name: 'Reject' });
      expect(commit).toBeDisabled();
      await userEvent.type(within(dialog).getByRole('textbox'), 'Fixed upstream in norn 0.49');
      await userEvent.click(commit);
      expect(seedReject).toHaveBeenCalledWith({
        data: { id: 'NRN-s30', reason: 'Fixed upstream in norn 0.49' },
      });
    });

    it('holds an open Reject dialog once the console goes offline, queueing nothing', async () => {
      serve(crossBoardBug);
      const client = quietClient();
      await renderRoute(consoleRoutes, '/p/NRN/s30', client);

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Reject…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Reject seed' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'Fixed upstream in norn 0.49');
      // An errored read over loaded data is the console's offline signal.
      vi.mocked(getSeed).mockRejectedValue(new ApiError('unreachable', 500));
      await client.invalidateQueries({ queryKey: ['seeds', 'detail', 'NRN-s30'] });

      const commit = within(dialog).getByRole('button', { name: 'Reject' });
      await waitFor(() => expect(commit).toHaveAttribute('aria-disabled', 'true'));
      await userEvent.click(commit);
      expect(seedReject).not.toHaveBeenCalled();
      expect(client.getMutationCache().getAll()).toHaveLength(0);
      expect(within(dialog).getByRole('textbox')).toHaveValue('Fixed upstream in norn 0.49');
    });

    it.each([
      { path: '/p/NRN/s30', record: crossBoardBug, verb: 'Park', write: seedPark },
      { path: '/p/NRN/s30', record: crossBoardBug, verb: 'Reject', write: seedReject },
      { path: '/p/MMR/s23', record: readyToResolve, verb: 'Resolve', write: seedResolve },
    ])(
      'holds an open $verb dialog when the browser goes offline',
      async ({ verb, record, path, write }) => {
        serve(record, { nodes: [abandoned] });
        const client = quietClient();
        await renderRoute(consoleRoutes, path, client);

        const card = await screen.findByRole('region', { name: 'Your call' });
        await userEvent.click(within(card).getByRole('button', { name: `${verb}…` }));
        const dialog = await screen.findByRole('dialog', { name: `${verb} seed` });
        const reason = within(dialog).getByRole('textbox');
        const commit = within(dialog).getByRole('button', { name: verb });
        await userEvent.type(reason, 'Reviewed the seed');

        act(() => {
          globalThis.dispatchEvent(new Event('offline'));
        });
        try {
          expect(commit).toHaveAttribute('aria-disabled', 'true');
          await userEvent.click(commit);
          expect(client.getMutationCache().getAll()).toHaveLength(0);
        } finally {
          act(() => {
            globalThis.dispatchEvent(new Event('online'));
          });
        }

        expect(commit).toBeEnabled();
        expect(commit).not.toHaveAttribute('aria-disabled', 'true');
        expect(reason).toHaveValue('Reviewed the seed');
        expect(client.getMutationCache().getAll()).toHaveLength(0);
        expect(write).not.toHaveBeenCalled();
      },
    );

    it('commits a reject in the destructive outline, as an irreversible confirm', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Reject…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Reject seed' });
      expect(within(dialog).getByRole('button', { name: 'Reject' })).toHaveClass(
        ...DESTRUCTIVE_OUTLINE.split(' '),
      );
    });

    it('parks through the Reason dialog, the reason optional', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Park…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Park seed' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Park' }));
      expect(seedPark).toHaveBeenCalledWith({ data: { id: 'NRN-s30' } });
    });

    it('hands focus to More when parking swaps the card for the Parked banner', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Park…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Park seed' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'After the release');
      // The park lands: the next read is parked with its reason, so the Parked banner
      // takes the Your call card's place and the Park… that opened the dialog is gone.
      serve({
        ...crossBoardBug,
        history: [
          { at: onSettledDay('10:00'), from: 'new', reason: 'After the release', to: 'parked' },
        ],
        lifecycle: 'parked',
      });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Park' }));
      await screen.findByRole('region', { name: 'Parked' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Park seed' })).toBeNull();
      });
      expect(screen.getByRole('button', { name: /^More actions/ })).toHaveFocus();
    });

    it('hands focus to More even when the Parked banner renders after the dialog closes', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Park…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Park seed' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'After the release');
      serve({
        ...crossBoardBug,
        history: [
          { at: onSettledDay('10:00'), from: 'new', reason: 'After the release', to: 'parked' },
        ],
        lifecycle: 'parked',
      });
      // Hold every query notification, so the dialog closes on its write while the page
      // still shows the Your call card; release them once it has, and the banner lands.
      const held: (() => void)[] = [];
      // oxlint-disable-next-line promise/prefer-await-to-callbacks -- TanStack's scheduler takes one
      notifyManager.setScheduler((cb) => held.push(cb));
      try {
        await userEvent.click(within(dialog).getByRole('button', { name: 'Park' }));
        await waitFor(() => {
          expect(screen.queryByRole('dialog', { name: 'Park seed' })).toBeNull();
        });
        expect(screen.getByRole('region', { name: 'Your call' })).toBeInTheDocument();
      } finally {
        // oxlint-disable-next-line promise/prefer-await-to-callbacks -- restores TanStack's default
        notifyManager.setScheduler((cb) => setTimeout(cb, 0));
      }
      await act(async () => {
        for (const notify of held.splice(0)) {
          // oxlint-disable-next-line promise/prefer-await-to-callbacks -- a held TanStack notification
          notify();
        }
        await Promise.resolve();
      });
      await screen.findByRole('region', { name: 'Parked' });
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /^More actions/ })).toHaveFocus();
      });
    });

    it('dismisses a Reject left open when the seed is parked elsewhere', async () => {
      serve(crossBoardBug);
      const client = quietClient();
      await renderRoute(consoleRoutes, '/p/NRN/s30', client);

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Reject…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Reject seed' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'Fixed upstream');
      // Another operator parks it; the page's read refreshes to the Parked lane.
      serve({
        ...crossBoardBug,
        history: [{ at: onSettledDay('10:00'), from: 'new', reason: 'Later', to: 'parked' }],
        lifecycle: 'parked',
      });
      await client.invalidateQueries({ queryKey: ['seeds', 'detail', 'NRN-s30'] });

      await screen.findByRole('region', { name: 'Parked' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Reject seed' })).toBeNull();
      });
      expect(seedReject).not.toHaveBeenCalled();
    });

    it('dismisses a Reject left open when the seed is promoted elsewhere', async () => {
      serve(crossBoardBug);
      const client = quietClient();
      await renderRoute(consoleRoutes, '/p/NRN/s30', client);

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Reject…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Reject seed' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'Fixed upstream');
      // Another operator promotes it: Reject is still a promoted seed's verb, but this draft
      // was a decision about an untriaged seed.
      serve({ ...crossBoardBug, lifecycle: 'promoted', spawned: ['MMR-378'] });
      await client.invalidateQueries({ queryKey: ['seeds', 'detail', 'NRN-s30'] });

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Reject seed' })).toBeNull();
      });
      expect(seedReject).not.toHaveBeenCalled();
    });

    it('resolves through the Reason dialog', async () => {
      serve(readyToResolve, { nodes: [abandoned] });
      await open('/p/MMR/s23');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Resolve…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Resolve seed' });
      await userEvent.type(within(dialog).getByRole('textbox'), 'Folded into MMR-380');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }));
      expect(seedResolve).toHaveBeenCalledWith({
        data: { id: 'MMR-s23', reason: 'Folded into MMR-380' },
      });
    });
  });

  describe('outcome banner', () => {
    it('says how a settled seed ended, with the reason its history recorded', async () => {
      serve(resolved, { nodes: [shipped, alsoShipped] });
      await open('/p/MMR/s67');

      const banner = await screen.findByRole('region', { name: 'Resolved' });
      expect(banner).toHaveTextContent('The first build shipped.');
      expect(banner).toHaveTextContent('26 November');
      expect(within(banner).queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Your call' })).not.toBeInTheDocument();
    });

    it('lists what the seed became, each task a link', async () => {
      serve(resolved, { nodes: [shipped, alsoShipped] });
      await open('/p/MMR/s67');

      const banner = await screen.findByRole('region', { name: 'Resolved' });
      await waitFor(() => expect(banner).toHaveTextContent('2 tasks, all done'));
      expect(
        within(banner)
          .getAllByRole('link')
          .map((a) => [a.textContent, a.getAttribute('href')]),
      ).toStrictEqual([
        ['MMR-675', '/p/MMR/675'],
        ['MMR-676', '/p/MMR/676'],
      ]);
    });

    it('makes each Became link a 44 target on a phone', async () => {
      stubViewport('phone');
      serve(resolved, { nodes: [shipped, alsoShipped] });
      await open('/p/MMR/s67');

      const banner = await screen.findByRole('region', { name: 'Resolved' });
      const links = await within(banner).findAllByRole('link');
      expect(links).toHaveLength(2);
      for (const link of links) {
        expect(link).toHaveClass('min-h-11', 'min-w-11');
      }
    });

    it('names a rejected seed and its reason', async () => {
      serve(
        seedIn('settled', {
          history: [{ at: SETTLED_AT, from: 'new', reason: 'Not a bug.', to: 'rejected' }],
          id: 'MMR-s9',
          lifecycle: 'rejected',
          title: 'Gone',
        }),
      );
      await open('/p/MMR/s9');

      const banner = await screen.findByRole('region', { name: 'Rejected' });
      expect(banner).toHaveTextContent('Not a bug.');
      expect(banner).not.toHaveTextContent('Became');
    });

    it('shows a park’s reason in the Parked banner, which keeps the parked verbs', async () => {
      serve(
        seedIn('parked', {
          history: [{ at: PARKED_AT, from: 'new', reason: 'After v1 ships.', to: 'parked' }],
          id: 'MMR-s12',
        }),
      );
      await open('/p/MMR/s12');

      const banner = await screen.findByRole('region', { name: 'Parked' });
      expect(banner).toHaveTextContent('After v1 ships.');
      expect(buttonsIn(banner)).toStrictEqual(['Unpark', 'Promote']);
      expect(screen.queryByRole('region', { name: 'Your call' })).not.toBeInTheDocument();
    });
  });

  describe('what came of it', () => {
    it('says so when nothing was promoted and nothing waits on the seed', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      await expect(
        screen.findByText(
          'Nothing yet. No task has been promoted from this seed, and none waits on it.',
        ),
      ).resolves.toBeInTheDocument();
    });

    it('does not claim nothing waits on the seed when the upstream read fails', async () => {
      serve(crossBoardBug);
      vi.mocked(consoleUpstreamTasks).mockRejectedValue(new ApiError('unreachable', 500));
      await open('/p/NRN/s30');

      await expect(
        screen.findByText('Couldn’t check which tasks wait on this seed.'),
      ).resolves.toBeInTheDocument();
      expect(screen.queryByText(/none waits on it/)).not.toBeInTheDocument();
    });

    it('lists the spawned tasks, then the tasks naming the seed upstream, as relation rows', async () => {
      const waiting = engineTask({ id: 'MMR-378', status: 'blocked', title: 'Chunk the export' });
      serve(readyToResolve, { nodes: [abandoned], upstream: [waiting] });
      await open('/p/MMR/s23');

      const outcome = await screen.findByRole('region', { name: /What came of it/ });
      await within(outcome).findByRole('link', { name: /Shape the session skill/ });
      const links = within(outcome).getAllByRole('link');
      expect(links.map((a) => a.getAttribute('href'))).toStrictEqual(['/p/MMR/364', '/p/MMR/378']);
      expect(links[0]).toHaveTextContent('Abandoned');
      expect(links[1]).toHaveTextContent('Blocked');
    });

    it('marks a task naming the seed upstream apart from a task it became', async () => {
      const waiting = engineTask({ id: 'MMR-378', status: 'blocked', title: 'Chunk the export' });
      const named = engineTask({ id: 'MMR-379', status: 'done', title: 'Stream the export' });
      serve(readyToResolve, { nodes: [abandoned], upstream: [waiting, named] });
      await open('/p/MMR/s23');

      const outcome = await screen.findByRole('region', { name: /What came of it/ });
      await within(outcome).findByRole('link', { name: /Shape the session skill/ });
      const links = within(outcome).getAllByRole('link');
      expect(links.map((a) => a.getAttribute('href'))).toStrictEqual([
        '/p/MMR/364',
        '/p/MMR/378',
        '/p/MMR/379',
      ]);
      expect(links[0]).not.toHaveTextContent(/waits on it|named it upstream/);
      expect(links[1]).toHaveTextContent('MMR-378·Blocked·waits on it');
      expect(links[2]).toHaveTextContent('MMR-379·Done·named it upstream');
    });
  });

  describe('details', () => {
    it('holds the kind, who asked, the project, and the dates', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30?tab=details');

      await screen.findByText('Requested by');
      const terms = screen.getAllByRole('term').map((dt) => dt.textContent);
      expect(terms).toStrictEqual(['Kind', 'Requested by', 'Project', 'Filed', 'Updated']);
      const values = screen.getAllByRole('definition');
      expect(values[0]).toHaveTextContent('Bug');
      await waitFor(() => expect(values[1]).toHaveTextContent('MMR Mimir'));
      expect(within(values[1]!).getByRole('link')).toHaveAttribute('href', '/p/MMR');
      expect(within(values[2]!).getByRole('link', { name: 'Norn' })).toHaveAttribute(
        'href',
        '/p/NRN',
      );
    });

    it('names you as the requester of a seed its own board filed', async () => {
      serve(seedIn('untriaged', { id: 'MMR-s7', requester: null, title: 'Own idea' }));
      await open('/p/MMR/s7?tab=details');

      await screen.findByText('Requested by');
      expect(screen.getAllByRole('definition')[1]).toHaveTextContent('You');
    });
  });

  describe('timeline', () => {
    it('folds the filing and each lane change with its reason, newest day first, with no composer', async () => {
      serve(resolved, { nodes: [shipped, alsoShipped] });
      await open('/p/MMR/s67?tab=timeline');

      // Only the latest day opens: the resolve, with the reason its history gave.
      const settled = await screen.findByText('Resolved', { selector: 'span.font-medium' });
      expect(settled.parentElement).toHaveTextContent('Resolved — The first build shipped.');
      expect(tabNames()).toContain('Timeline 3');
      expect(screen.queryByText('Promoted', { selector: 'span.font-medium' })).toBeNull();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

      // An older day opens on its fold; the promotion names the task it became.
      await userEvent.click(screen.getByRole('button', { name: /24 November/ }));
      const promoted = await screen.findByText('Promoted', { selector: 'span.font-medium' });
      expect(promoted.parentElement).toHaveTextContent('Promoted MMR-675');
      expect(screen.queryByText(/spawned/)).not.toBeInTheDocument();
    });
  });

  describe('timeline order', () => {
    it('lists the newest change first within one day', async () => {
      serve(
        seedIn('settled', {
          createdAt: onSettledDay('12:00'),
          history: [
            {
              at: onSettledDay('12:20'),
              from: 'new',
              reason: 'promoted — spawned MMR-675',
              to: 'promoted',
            },
            { at: onSettledDay('12:40'), from: 'promoted', reason: 'Shipped.', to: 'resolved' },
          ],
          id: 'MMR-s68',
          lifecycle: 'resolved',
          spawned: ['MMR-675'],
        }),
        { nodes: [shipped] },
      );
      await open('/p/MMR/s68?tab=timeline');

      await screen.findByText('Resolved', { selector: 'span.font-medium' });
      expect(
        screen.getAllByText(/./, { selector: 'span.font-medium' }).map((s) => s.textContent),
      ).toStrictEqual(['Resolved', 'Promoted', 'Filed']);
    });
  });

  describe('edit', () => {
    it('opens the Form sheet on the seed’s title, kind, and description', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const sheet = await openEdit();
      expect(within(sheet).getByRole('textbox', { name: 'Title' })).toHaveValue(
        crossBoardBug.title,
      );
      expect(within(sheet).getByRole('radio', { name: 'Bug' })).toBeChecked();
      expect(within(sheet).getByRole('textbox', { name: /Description/ })).toHaveValue(
        crossBoardBug.description,
      );
    });

    it('saves only what changed: the title and the kind', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const sheet = await openEdit();
      const title = within(sheet).getByRole('textbox', { name: 'Title' });
      await userEvent.clear(title);
      await userEvent.type(title, 'norn mcp drops large responses');
      await userEvent.click(within(sheet).getByRole('radio', { name: 'Feature' }));
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(seedUpdate).toHaveBeenCalledWith({
          data: { id: 'NRN-s30', kind: 'feature', title: 'norn mcp drops large responses' },
        }),
      );
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Edit seed' })).not.toBeInTheDocument(),
      );
    });

    it('clears the description with null when it is emptied', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const sheet = await openEdit();
      await userEvent.clear(within(sheet).getByRole('textbox', { name: /Description/ }));
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(seedUpdate).toHaveBeenCalledWith({ data: { description: null, id: 'NRN-s30' } }),
      );
    });

    it('sends only what changed, so an over-cap older title never blocks an edit', async () => {
      serve({ ...crossBoardBug, title: 'x'.repeat(150) });
      await open('/p/NRN/s30');

      const sheet = await openEdit();
      await userEvent.click(within(sheet).getByRole('radio', { name: 'Idea' }));
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(seedUpdate).toHaveBeenCalledWith({ data: { id: 'NRN-s30', kind: 'idea' } }),
      );
    });

    const storedTitles = [crossBoardBug.title, '  A supported title  '];

    it.each(storedTitles)('closes an untouched edit of title %j without a write', async (title) => {
      serve({ ...crossBoardBug, title });
      await open('/p/NRN/s30');

      const sheet = await openEdit();
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Edit seed' })).not.toBeInTheDocument(),
      );
      expect(seedUpdate).not.toHaveBeenCalled();
    });

    it.each(storedTitles)(
      'sends only the kind after another writer renames the seed from %j',
      async (title) => {
        serve({ ...crossBoardBug, title });
        const client = quietClient();
        await renderRoute(consoleRoutes, '/p/NRN/s30', client);

        const sheet = await openEdit();
        serve({ ...crossBoardBug, title: 'Renamed by an agent' });
        await client.invalidateQueries({ queryKey: ['seeds', 'detail', 'NRN-s30'] });
        await screen.findByRole('heading', { level: 1, name: 'Renamed by an agent' });
        await userEvent.click(within(sheet).getByRole('radio', { name: 'Idea' }));
        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(seedUpdate).toHaveBeenCalledTimes(1));
        expect(seedUpdate).toHaveBeenCalledWith({ data: { id: 'NRN-s30', kind: 'idea' } });
      },
    );

    describe('a stored description with trailing whitespace', () => {
      const padded = { ...crossBoardBug, description: 'Body text.\n' };

      it('writes nothing on an untouched Save', async () => {
        serve(padded);
        await open('/p/NRN/s30');

        const sheet = await openEdit();
        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() =>
          expect(screen.queryByRole('dialog', { name: 'Edit seed' })).not.toBeInTheDocument(),
        );
        expect(seedUpdate).not.toHaveBeenCalled();
      });

      it('sends only the kind when only the kind changed', async () => {
        serve(padded);
        await open('/p/NRN/s30');

        const sheet = await openEdit();
        await userEvent.click(within(sheet).getByRole('radio', { name: 'Idea' }));
        await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(seedUpdate).toHaveBeenCalledTimes(1));
        expect(seedUpdate).toHaveBeenCalledWith({ data: { id: 'NRN-s30', kind: 'idea' } });
      });
    });

    it('holds Save while the title is blank', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const sheet = await openEdit();
      await userEvent.clear(within(sheet).getByRole('textbox', { name: 'Title' }));
      expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('holds Save, keeping the draft, while a failed seed refresh has the page offline', async () => {
      serve(crossBoardBug);
      const client = quietClient();
      await renderRoute(consoleRoutes, '/p/NRN/s30', client);

      const sheet = await openEdit();
      const title = within(sheet).getByRole('textbox', { name: 'Title' });
      await userEvent.clear(title);
      await userEvent.type(title, 'norn mcp drops large responses');
      // An errored read over loaded data is the console's offline signal.
      vi.mocked(getSeed).mockRejectedValue(new ApiError('unreachable', 500));
      await client.invalidateQueries({ queryKey: ['seeds', 'detail', 'NRN-s30'] });

      const save = within(sheet).getByRole('button', { name: 'Save' });
      await waitFor(() => expect(save).toBeDisabled());
      await userEvent.click(save);
      expect(seedUpdate).not.toHaveBeenCalled();
      expect(title).toHaveValue('norn mcp drops large responses');

      serve(crossBoardBug);
      await client.invalidateQueries({ queryKey: ['seeds', 'detail', 'NRN-s30'] });
      await waitFor(() => expect(save).toBeEnabled());
      await userEvent.click(save);
      await waitFor(() =>
        expect(seedUpdate).toHaveBeenCalledWith({
          data: { id: 'NRN-s30', title: 'norn mcp drops large responses' },
        }),
      );
    });
  });
});
