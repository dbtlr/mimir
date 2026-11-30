import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EngineSeed, EngineSeedDetail } from '../api/browse-queries';
import { ApiError } from '../api/errors';
import { getSeed } from '../api/fns/browse';
import { SeedPromoteSheet } from '../components/seed-promote-sheet';
import { seedIn } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { serveShell } from './shell-fns';

vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));
// The sheet's only router touch is useNavigate for "& open"; stub it.
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

afterEach(() => {
  vi.clearAllMocks();
});

/** Projects/tree reads the AuthoringSheet fires; the seed detail read answers `detail`. */
function baseReads(detail: Promise<EngineSeedDetail>) {
  serveShell({
    projects: [engineProject({ id: 'MMR', title: 'Mimir' })],
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
        // A legal home for the promoted task, so Promote is enabled until a read fails.
        engineTree({ id: 'MMR-2', status: 'ready', title: 'Console', type: 'initiative' }),
      ]),
    },
  });
  serveBrowse();
  vi.mocked(getSeed).mockReturnValue(detail);
}

function renderPromote(s: EngineSeed) {
  const onOpenChange = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { refetchInterval: false, retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <SeedPromoteSheet seed={s} open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  );
  return { client, onOpenChange };
}

/** Promote MMR-s1 with its body loaded, then let the next detail read fail with `failure`. */
async function failRefresh(failure: Error) {
  baseReads(
    Promise.resolve(
      seedIn('untriaged', { description: 'Body.', id: 'MMR-s1', title: 'Scroll snaps to top' }),
    ),
  );
  const rendered = renderPromote(
    seedIn('untriaged', { id: 'MMR-s1', title: 'Scroll snaps to top' }),
  );
  await waitFor(() => expect(screen.getByLabelText(/^Description/)).toHaveValue('Body.'));
  const title = screen.getByDisplayValue('Scroll snaps to top');
  await userEvent.clear(title);
  await userEvent.type(title, 'Keep the scroll position');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Promote' })).toBeEnabled());
  vi.mocked(getSeed).mockRejectedValue(failure);
  await act(() => rendered.client.invalidateQueries({ queryKey: ['seeds', 'detail', 'MMR-s1'] }));
  return rendered;
}

describe('seedPromoteSheet (MMR-248 dead-click fix)', () => {
  it('mounts at once with the list-row title and a pending description before the body lands', () => {
    // The detail read is queued but not yet flushed — the synchronous first render
    // must already show the sheet, not hang blank waiting on the body.
    baseReads(
      Promise.resolve(
        seedIn('untriaged', {
          description: 'lands later',
          id: 'MMR-s1',
          title: 'Scroll snaps to top',
        }),
      ),
    );
    const s = seedIn('untriaged', { id: 'MMR-s1', title: 'Scroll snaps to top' });
    renderPromote(s);

    // the list-row title shows immediately, before the detail read resolves
    expect(screen.getByDisplayValue('Scroll snaps to top')).toBeInTheDocument();
    // the description reads as pending rather than silently empty
    expect(screen.getByPlaceholderText('loading the seed body…')).toBeInTheDocument();
    // the Form sheet's context line names the seed being promoted, and its kind
    expect(screen.getByRole('dialog', { name: 'Promote seed' })).toHaveAccessibleDescription(
      `MMR-s1 Scroll snaps to top ${s.kind}`,
    );
  });

  it('folds the body into the description once the (slow) detail read lands', async () => {
    baseReads(
      Promise.resolve(
        seedIn('untriaged', {
          description: 'Repro: scroll to bottom, it snaps back.',
          id: 'MMR-s1',
          title: 'Scroll snaps to top',
        }),
      ),
    );
    const s = seedIn('untriaged', { id: 'MMR-s1', title: 'Scroll snaps to top' });
    renderPromote(s);

    expect(getSeed).toHaveBeenCalledWith({ data: { content: true, id: 'MMR-s1' } });
    await waitFor(() =>
      expect(screen.getByLabelText(/^Description/)).toHaveValue(
        'Repro: scroll to bottom, it snaps back.',
      ),
    );
    expect(screen.queryByPlaceholderText('loading the seed body…')).not.toBeInTheDocument();
  });

  it('toasts and resets the promoting state when the seed is gone', async () => {
    baseReads(Promise.reject(new ApiError('not found', 404)));
    const s = seedIn('untriaged', { id: 'MMR-s1', title: 'Scroll snaps to top' });
    const { onOpenChange } = renderPromote(s);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('MMR-s1')),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps the sheet and its draft through a failed refresh, holding the commit', async () => {
    const { client, onOpenChange } = await failRefresh(new ApiError('unreachable', 500));
    await waitFor(() =>
      expect(client.getQueryState(['seeds', 'detail', 'MMR-s1'])?.status).toBe('error'),
    );

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Promote seed' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByDisplayValue('Keep the scroll position')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Promote' })).toBeDisabled());
  });

  it('closes on a refresh that finds the seed gone', async () => {
    const { onOpenChange } = await failRefresh(new ApiError('not found', 404));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('MMR-s1'));
  });
});
