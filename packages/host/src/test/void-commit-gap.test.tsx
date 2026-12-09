import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cancelGroom } from '../api/fns/agent';
import { denyPairing } from '../api/fns/devices';
import { StopRunDialog } from '../components/stop-run-dialog';
import { consoleRoutes } from '../router';
import { serveDevices } from './devices-fns';
import { renderRoute } from './router';
import { serveViews } from './views-fns';

/*
 * A commit that returns nothing starts the caller's mutation, whose pending
 * state renders a task later (TanStack Query notifies in a `setTimeout`). These
 * tests act in that gap: after the click, only microtasks run before the next
 * click, Enter, or Escape.
 */

vi.mock('../api/fns/agent');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/devices');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/views');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ NoticeHost: () => null, toast }));

beforeEach(() => {
  serveViews();
});

afterEach(() => {
  vi.clearAllMocks();
});

/** Runs queued microtasks, and no timer. */
async function microtasks() {
  await act(async () => {
    for (let turn = 0; turn < 20; turn += 1) {
      await Promise.resolve();
    }
  });
}

function withClient(children: ReactNode) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

/** A call that stays in flight until the test settles it. */
function inFlight<T>() {
  return Promise.withResolvers<T>();
}

async function stopRunDialog(onClose = vi.fn()) {
  render(
    withClient(
      <StopRunDialog
        target={{ runId: 'run-1', task: 'MMR-1', usedTokens: 10 }}
        onClose={onClose}
      />,
    ),
  );
  const dialog = await screen.findByRole('alertdialog');
  return { commit: within(dialog).getByRole('button', { name: 'Stop run' }), dialog, onClose };
}

describe('Stop run, before the stop renders as pending', () => {
  it('sends one cancel for a second click, which finds the commit disabled', async () => {
    vi.mocked(cancelGroom).mockReturnValue(inFlight<never>().promise);
    const { commit } = await stopRunDialog();
    fireEvent.click(commit);
    await microtasks();
    expect(commit).toBeDisabled();
    fireEvent.click(commit);
    await microtasks();
    expect(cancelGroom).toHaveBeenCalledOnce();
  });

  it('holds Escape while the cancel is in flight', async () => {
    vi.mocked(cancelGroom).mockReturnValue(inFlight<never>().promise);
    const { commit, onClose } = await stopRunDialog();
    fireEvent.click(commit);
    await microtasks();
    fireEvent.keyDown(commit, { key: 'Escape' });
    await microtasks();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });
});

describe('Deny on /pair, before the deny renders as pending', () => {
  const CODE = 'K7QM-2XRD';

  async function denyDialog() {
    const now = Date.now();
    serveDevices({
      codes: {
        [CODE]: {
          created_at: new Date(now - 60_000).toISOString(),
          device: 'drews-macbook',
          expires_at: new Date(now + 570_000).toISOString(),
          rotates: false,
        },
      },
    });
    await renderRoute(consoleRoutes, `/pair?code=${CODE}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Deny' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Deny drews-macbook?' });
    vi.mocked(denyPairing).mockReturnValue(inFlight<never>().promise);
    return { commit: within(dialog).getByRole('button', { name: 'Deny' }), dialog };
  }

  it('denies once for a second click', async () => {
    const { commit } = await denyDialog();
    fireEvent.click(commit);
    await microtasks();
    expect(commit).toBeDisabled();
    fireEvent.click(commit);
    await microtasks();
    expect(denyPairing).toHaveBeenCalledOnce();
  });

  it('holds Escape while the deny is in flight', async () => {
    const { commit } = await denyDialog();
    fireEvent.click(commit);
    await microtasks();
    fireEvent.keyDown(commit, { key: 'Escape' });
    await microtasks();
    expect(screen.getByRole('alertdialog', { name: 'Deny drews-macbook?' })).toBeInTheDocument();
  });
});
