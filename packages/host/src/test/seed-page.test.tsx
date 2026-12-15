import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EngineSeedDetail } from '../api/browse-queries';
import { ApiError } from '../api/errors';
import {
  getSeed,
  seedPark,
  seedReject,
  seedResolve,
  seedUnpark,
  seedUpdate,
} from '../api/fns/browse';
import { toast } from '../components/patterns/notice';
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

const readyToResolve = seedIn('ready', {
  id: 'MMR-s23',
  spawned: ['MMR-364'],
  title: 'Shape Mimir as the session skill router',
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

    it('opens on Work, with Details and Timeline beside it below 1024', async () => {
      stubViewport('tablet');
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

    it('parks through the Reason dialog, the reason optional', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');

      const card = await screen.findByRole('region', { name: 'Your call' });
      await userEvent.click(within(card).getByRole('button', { name: 'Park…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Park seed' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Park' }));
      expect(seedPark).toHaveBeenCalledWith({ data: { id: 'NRN-s30' } });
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
          data: {
            expected: { kind: 'bug', title: crossBoardBug.title },
            id: 'NRN-s30',
            kind: 'feature',
            title: 'norn mcp drops large responses',
          },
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
        expect(seedUpdate).toHaveBeenCalledWith({
          data: {
            description: null,
            expected: { description: crossBoardBug.description },
            id: 'NRN-s30',
          },
        }),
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
        expect(seedUpdate).toHaveBeenCalledWith({
          data: { expected: { kind: 'bug' }, id: 'NRN-s30', kind: 'idea' },
        });
      },
    );

    it('guards a description that was empty when Edit opened with null', async () => {
      serve({ ...crossBoardBug, description: null });
      await open('/p/NRN/s30');

      const sheet = await openEdit();
      await userEvent.type(within(sheet).getByRole('textbox', { name: /Description/ }), 'A body.');
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(seedUpdate).toHaveBeenCalledWith({
          data: { description: 'A body.', expected: { description: null }, id: 'NRN-s30' },
        }),
      );
    });

    it('guards the description Edit opened on, not the newer one a refresh brings in', async () => {
      serve(crossBoardBug);
      const client = quietClient();
      await renderRoute(consoleRoutes, '/p/NRN/s30', client);

      const sheet = await openEdit();
      serve({ ...crossBoardBug, description: 'New description saved from another session.' });
      await client.invalidateQueries({ queryKey: ['seeds', 'detail', 'NRN-s30'] });
      await screen.findByText('New description saved from another session.');
      const description = within(sheet).getByRole('textbox', { name: /Description/ });
      await userEvent.type(description, ' My note.');
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() =>
        expect(seedUpdate).toHaveBeenCalledWith({
          data: {
            description: `${crossBoardBug.description ?? ''} My note.`,
            expected: { description: crossBoardBug.description },
            id: 'NRN-s30',
          },
        }),
      );
    });

    it('keeps the sheet on the draft and says why when the Engine refuses a changed field', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');
      const refusal = new MimirError(
        'conflict',
        "NRN-s30's title and description changed after this edit began, so nothing was saved",
        'read the seed again, then make the edit over its current text',
      );
      vi.mocked(seedUpdate).mockRejectedValueOnce(refusal);

      const sheet = await openEdit();
      const title = within(sheet).getByRole('textbox', { name: 'Title' });
      await userEvent.clear(title);
      await userEvent.type(title, 'norn mcp drops large responses');
      const description = within(sheet).getByRole('textbox', { name: /Description/ });
      await userEvent.type(description, ' My note.');
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusal.message));
      expect(screen.getByRole('dialog', { name: 'Edit seed' })).toBe(sheet);
      expect(title).toHaveValue('norn mcp drops large responses');
      expect(description).toHaveValue(`${crossBoardBug.description ?? ''} My note.`);
      expect(within(sheet).getByRole('button', { name: 'Save' })).toBeEnabled();
    });

    it('keeps the draft when the refresh after a conflict finds the seed rejected', async () => {
      serve(crossBoardBug);
      await open('/p/NRN/s30');
      const sheet = await openEdit();
      const draft = within(sheet).getByRole('textbox', { name: /Description/ });
      await userEvent.type(draft, ' My draft.');
      vi.mocked(getSeed).mockResolvedValue({
        ...crossBoardBug,
        description: 'Saved elsewhere.',
        lifecycle: 'rejected',
      });
      vi.mocked(seedUpdate).mockRejectedValueOnce(
        new MimirError('conflict', 'Description changed.'),
      );
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
      await screen.findByText('Saved elsewhere.', { selector: 'article p' });
      expect(screen.getByRole('dialog', { name: 'Edit seed' })).toBe(sheet);
      expect(draft).toHaveValue(`${crossBoardBug.description ?? ''} My draft.`);
      await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
      await openMore();
      expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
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
          data: {
            expected: { title: crossBoardBug.title },
            id: 'NRN-s30',
            title: 'norn mcp drops large responses',
          },
        }),
      );
    });
  });
});
