import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useBriefSwitch } from '../api/brief-mutations';
import { updateProject } from '../api/fns/shell';
import { SWITCH_OFFLINE_TEXT } from '../lib/connectivity';

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));
vi.mock('../api/fns/shell');

afterEach(() => {
  onlineManager.setOnline(true);
  vi.clearAllMocks();
});

/** Let any mutation the flip started run, or pause. */
const settle = async () =>
  act(async () => {
    // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for the mutation to run or pause
    await new Promise((resolve) => setTimeout(resolve, 20));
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
