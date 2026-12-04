import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMarkBriefRead } from '../api/brief-mutations';
import { markBriefRead } from '../api/fns/briefs';
import { inboxBrief } from './brief-fixtures';
import { serveBriefs } from './briefs-fns';

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

/*
 * The brief's read mark (ADR 0048) and ADR 0013 §5: no offline write queue,
 * ever. Offline, the mark is skipped, not held for reconnect.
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

  it('sends nothing while the page’s host read is offline', async () => {
    const { client, mark } = renderMark(true);
    mark('MMR-b31');
    await settle();
    expect(markBriefRead).not.toHaveBeenCalled();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });
});
