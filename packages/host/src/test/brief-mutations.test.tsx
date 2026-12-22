import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useBriefSwitch, useMarkBriefRead } from '../api/brief-mutations';
import { markBriefRead } from '../api/fns/briefs';
import { updateProject } from '../api/fns/shell';
import { SWITCH_OFFLINE_TEXT } from '../lib/connectivity';
import { inboxBrief } from './brief-fixtures';
import { serveBriefs } from './briefs-fns';

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));
vi.mock('../api/fns/shell');

/*
 * Skip the read mark offline. A reconnect must never replay it.
 */

beforeEach(() => {
  serveBriefs({ inbox: [inboxBrief('MMR-b31')] });
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.clearAllMocks();
});

function renderMark(offline: boolean) {
  const client = new QueryClient();
  const { result } = renderHook(() => useMarkBriefRead(offline), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { client, mark: result.current };
}

/** Let any mutation the mark started run, or pause. */
const settle = async () =>
  act(async () => {
    // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for the mutation to run or pause
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

describe('the read mark', () => {
  it('names the brief by its id', async () => {
    const { mark } = renderMark(false);
    mark('MMR-b31');
    await waitFor(() => {
      expect(markBriefRead).toHaveBeenCalledExactlyOnceWith({ data: { id: 'MMR-b31' } });
    });
  });

  it('toasts the Engine’s refusal verbatim', async () => {
    vi.mocked(markBriefRead).mockRejectedValueOnce(new Error('MMR is archived'));
    const { mark } = renderMark(false);
    mark('MMR-b31');
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('MMR is archived');
    });
  });

  it('sends nothing and queues nothing while the browser is offline, nor after reconnect', async () => {
    const { client, mark } = renderMark(false);
    onlineManager.setOnline(false);
    mark('MMR-b31');
    await settle();
    expect(markBriefRead).not.toHaveBeenCalled();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    onlineManager.setOnline(true);
    await settle();
    expect(markBriefRead).not.toHaveBeenCalled();
  });

  it('sends nothing on reconnect when the browser drops right after the mark starts', async () => {
    const { client, mark } = renderMark(false);
    mark('MMR-b31');
    onlineManager.setOnline(false);
    await settle();
    expect(
      client
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.isPaused),
    ).toHaveLength(0);
    onlineManager.setOnline(true);
    await settle();
    expect(markBriefRead).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('sends nothing while the page’s host read is offline', async () => {
    const { client, mark } = renderMark(true);
    mark('MMR-b31');
    await settle();
    expect(markBriefRead).not.toHaveBeenCalled();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });
});

describe('the brief switch', () => {
  // A flip made as the browser drops is refused before it is
  // sent, never paused to apply on reconnect without another click.
  it('refuses a flip made offline, and nothing sends on reconnect', async () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useBriefSwitch('MMR'), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    onlineManager.setOnline(false);
    act(() => {
      result.current.mutate(true);
    });
    await waitFor(() => {
      expect(result.current.error?.message).toBe(SWITCH_OFFLINE_TEXT);
    });
    expect(
      client
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.isPaused),
    ).toHaveLength(0);
    onlineManager.setOnline(true);
    await settle();
    expect(updateProject).not.toHaveBeenCalled();
  });
});
