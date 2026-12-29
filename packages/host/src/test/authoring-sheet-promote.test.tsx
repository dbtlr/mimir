import { MimirError } from '@mimir/contract';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import { seedPromote } from '../api/fns/browse';
import { depend, undepend } from '../api/fns/nodes';
import { create } from '../api/fns/shell';
import {
  cycleRefusal,
  depRows,
  depsBox,
  desktop,
  fill,
  lostResponse,
  promoteReady,
  promotion,
  renderSheet,
  savedTasks,
  sheetFooter,
} from './authoring-sheet-fixtures';
import { serveBrowse } from './browse-fns';
import { serveNodes } from './node-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

beforeEach(() => {
  serveBrowse({ tasks: depRows });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('promote mode (24a, MMR-248)', () => {
  it('locks the type, shows the provenance strip, and swaps the footer', async () => {
    await renderSheet({
      context: <span>Promote seed</span>,
      prefill: { title: 'Tree lens scroll' },
      promote: { kind: 'bug', seedId: 'MMR-s1' },
    });
    await promoteReady();

    // a seed germinates into a task — the type selector is gone, not just hidden
    expect(screen.queryByRole('radio', { name: 'Task' })).not.toBeInTheDocument();
    // DEPENDS ON is present but collapsed by default — the field stays hidden
    // until the disclosure is opened (deps are chained onto the spawned task)
    expect(screen.getByRole('button', { name: /^depends on/i })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /^Tasks/ })).not.toBeInTheDocument();
    // provenance contract, verbatim — and the word "dispose" appears nowhere
    expect(document.body.textContent).toContain(
      'The task links back to MMR-s1; when it settles, the seed surfaces as ready to resolve — your verdict, never auto-closed.',
    );
    expect(document.body.textContent?.toLowerCase()).not.toContain('dispose');
    // the sheet is titled for the promote, and the footer note says what Promote leads to
    expect(screen.getByRole('dialog', { name: 'Promote seed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Promote' })).toHaveAccessibleDescription(
      'The seed stays in the queue as promoted.',
    );
    expect(screen.getByRole('button', { name: 'Promote & open' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Create another')).not.toBeInTheDocument();
  });

  it('submits to the promote endpoint with the edited body, never the create route', async () => {
    const user = userEvent.setup();
    vi.mocked(seedPromote).mockResolvedValue(promotion);
    const { onOpenChange } = await renderSheet({
      context: <span>Promote seed</span>,
      prefill: { description: 'Repro steps.', title: 'Tree lens scroll' },
      promote: { kind: 'bug', seedId: 'MMR-s1' },
    });
    await promoteReady();

    await user.click(screen.getByRole('button', { name: 'Promote' }));
    await waitFor(() => {
      // parent is the suggested standing home (MMR-9 'Polish'), the lone ∞ container
      expect(seedPromote).toHaveBeenCalledWith({
        data: {
          description: 'Repro steps.',
          id: 'MMR-s1',
          parent: 'MMR-9',
          title: 'Tree lens scroll',
        },
      });
    });
    expect(create).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Promoted MMR-s1 → MMR-42');
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('a lost dependency answer after promote shows the promote that saved, Close, and a retry that never promotes again', async () => {
    desktop();
    const user = userEvent.setup();
    vi.mocked(seedPromote).mockResolvedValue(promotion);
    const { onOpenChange } = await renderSheet({
      context: <span>Promote seed</span>,
      prefill: { title: 'Tree lens scroll' },
      promote: { kind: 'bug', seedId: 'MMR-s1' },
    });
    vi.mocked(depend).mockRejectedValueOnce(lostResponse());
    await promoteReady();

    await user.click(screen.getByRole('button', { name: /^depends on/i }));
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Promote' }));

    const retry = await screen.findByRole('button', { name: 'Retry deps' });
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Promoted MMR-s1 → MMR-42, but the host didn't confirm its dependencies.",
    );
    // What saved replaces the promote's description; the dependencies stand unconfirmed.
    expect(retry).toHaveAccessibleDescription(
      "Promoted MMR-s1 to MMR-42. Its dependencies aren't confirmed.",
    );
    expect(depsBox()).toHaveAttribute('aria-invalid', 'true');
    expect(depsBox()).toHaveAccessibleDescription(/^Not confirmed: the host didn't answer/);
    expect(within(sheetFooter()).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(within(sheetFooter()).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();

    serveNodes({ nodes: savedTasks({ 'MMR-42': ['MMR-40'] }) });
    await user.click(retry);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(seedPromote).toHaveBeenCalledOnce();
    expect(depend).toHaveBeenCalledOnce();
  });

  it('Retry deps after promote removes a landed dependency taken off since, and never promotes again (MMR-1043)', async () => {
    const user = userEvent.setup();
    vi.mocked(seedPromote).mockResolvedValue(promotion);
    const { onOpenChange } = await renderSheet({
      prefill: { title: 'Tree lens scroll' },
      promote: { kind: 'bug', seedId: 'MMR-s1' },
    });
    vi.mocked(depend).mockRejectedValueOnce(lostResponse());
    await promoteReady();

    await user.click(screen.getByRole('button', { name: /^depends on/i }));
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Promote' }));
    const retry = await screen.findByRole('button', { name: 'Retry deps' });

    serveNodes({ nodes: savedTasks({ 'MMR-42': ['MMR-40'] }) });
    await user.click(screen.getByRole('button', { name: 'Remove MMR-40' }));
    await user.click(retry);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(undepend).toHaveBeenCalledExactlyOnceWith({ data: { id: 'MMR-42', on: ['MMR-40'] } });
    expect(seedPromote).toHaveBeenCalledOnce();
  });

  it('a refused dependency after promote names the promote that saved and the host’s reason', async () => {
    const user = userEvent.setup();
    vi.mocked(seedPromote).mockResolvedValue(promotion);
    await renderSheet({
      context: <span>Promote seed</span>,
      prefill: { title: 'Tree lens scroll' },
      promote: { kind: 'bug', seedId: 'MMR-s1' },
    });
    vi.mocked(depend).mockRejectedValueOnce(cycleRefusal());
    await promoteReady();

    await user.click(screen.getByRole('button', { name: /^depends on/i }));
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Promote' }));

    const retry = await screen.findByRole('button', { name: 'Retry deps' });
    expect(retry).toHaveAccessibleDescription(
      "Promoted MMR-s1 to MMR-42. Its dependencies didn't attach.",
    );
    expect(depsBox()).toHaveAccessibleDescription(
      'Not added: dependency would create a cycle (MMR-99 → MMR-40).',
    );
    expect(screen.getByRole('link', { name: 'MMR-42' })).toHaveAttribute('href', '/p/MMR/42');
  });

  it('a failed Retry deps after promote says why and keeps the posture; Retry deps & open lands on the spawned task (MMR-946)', async () => {
    const user = userEvent.setup();
    vi.mocked(seedPromote).mockResolvedValue(promotion);
    const { onOpenChange, router } = await renderSheet({
      context: <span>Promote seed</span>,
      prefill: { title: 'Tree lens scroll' },
      promote: { kind: 'bug', seedId: 'MMR-s1' },
    });
    vi.mocked(depend)
      .mockRejectedValueOnce(cycleRefusal())
      .mockRejectedValueOnce(new MimirError('not_found', 'MMR-40 is gone'));
    await promoteReady();

    await user.click(screen.getByRole('button', { name: /^depends on/i }));
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Promote' }));
    await user.click(await screen.findByRole('button', { name: 'Retry deps' }));

    // A failed retry toasts its cause, as New task's Retry deps does, and holds the posture.
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('MMR-40 is gone'));
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Retry deps' })).toBeEnabled();
    expect(onOpenChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Retry deps & open' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/42'));
    expect(depend).toHaveBeenCalledTimes(3);
    expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-42', on: ['MMR-40'] } });
    expect(seedPromote).toHaveBeenCalledOnce();
  });

  it('a failed Retry deps & open after promote stays on the sheet, not the spawned task (MMR-946)', async () => {
    const user = userEvent.setup();
    vi.mocked(seedPromote).mockResolvedValue(promotion);
    const { onOpenChange, router } = await renderSheet({
      context: <span>Promote seed</span>,
      prefill: { title: 'Tree lens scroll' },
      promote: { kind: 'bug', seedId: 'MMR-s1' },
    });
    vi.mocked(depend)
      .mockRejectedValueOnce(cycleRefusal())
      .mockRejectedValueOnce(new MimirError('not_found', 'MMR-40 is gone'));
    await promoteReady();

    await user.click(screen.getByRole('button', { name: /^depends on/i }));
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Promote' }));
    await user.click(await screen.findByRole('button', { name: 'Retry deps & open' }));

    // The retry's own failure toasts, and the sheet holds: no page opens on a
    // task whose dependencies are still missing.
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('MMR-40 is gone'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(router.state.location.pathname).not.toBe('/p/MMR/42');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Retry deps & open' })).toBeEnabled();
    expect(seedPromote).toHaveBeenCalledOnce();
  });

  it('Promote & open with a failing dependency stays on the sheet in the retry posture, not the spawned task (MMR-946)', async () => {
    const user = userEvent.setup();
    vi.mocked(seedPromote).mockResolvedValue(promotion);
    const { onOpenChange, router } = await renderSheet({
      context: <span>Promote seed</span>,
      prefill: { title: 'Tree lens scroll' },
      promote: { kind: 'bug', seedId: 'MMR-s1' },
    });
    vi.mocked(depend).mockRejectedValueOnce(cycleRefusal());
    await promoteReady();

    await user.click(screen.getByRole('button', { name: /^depends on/i }));
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Promote & open' }));

    await screen.findByRole('button', { name: 'Retry deps & open' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(router.state.location.pathname).not.toBe('/p/MMR/42');
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
