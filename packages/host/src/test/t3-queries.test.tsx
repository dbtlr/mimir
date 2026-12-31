import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { launchPieceT3, launchT3 } from '../api/fns/t3';
import {
  T3_LAUNCH_PENDING,
  T3_START_OFFLINE,
  useLaunchPieceT3,
  useLaunchT3,
} from '../api/t3-queries';
import type { NoticeOptions } from '../components/patterns/notice';
import { pendingLaunch } from '../lib/pending-launch';
import type { LaunchChoice } from '../lib/t3-defaults';

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));
vi.mock('../api/fns/t3');
vi.mock('../lib/leave-for');

/*
 * Never queue an offline write. A T3 start (a task's Launch in
 * T3, a brief piece's Start thread) made offline is refused before it is
 * sent, never paused to send on reconnect without a click.
 */

afterEach(() => {
  onlineManager.setOnline(true);
  vi.clearAllMocks();
});

function renderStart<T>(hook: () => T) {
  const client = new QueryClient();
  const { result } = renderHook(hook, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { client, result };
}

/** Let any mutation the start began run, or pause. */
const settle = async () =>
  act(async () => {
    // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for the mutation to run or pause
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

const CHOICE: LaunchChoice & { attempt: string } = {
  attempt: 'attempt-1',
  environmentId: 'env-1',
  interactionMode: 'default',
  model: { instanceId: 'claude', model: 'opus', options: [] },
  projectId: 'proj-1',
  runtimeMode: 'full-access',
  workspace: { type: 'worktree' },
};

const paused = (client: QueryClient) =>
  client
    .getMutationCache()
    .getAll()
    .filter((mutation) => mutation.state.isPaused);

describe('a T3 start made offline', () => {
  it("a task's Launch in T3 is refused with a notice, and nothing sends on reconnect", async () => {
    const { client, result } = renderStart(() => useLaunchT3(() => {}));
    onlineManager.setOnline(false);

    act(() => {
      result.current.mutate({ ...CHOICE, task: 'MMR-9' });
    });
    await settle();

    expect(launchT3).not.toHaveBeenCalled();
    expect(paused(client)).toHaveLength(0);
    expect(toast.error).toHaveBeenCalledWith(T3_START_OFFLINE);
    expect(pendingLaunch('MMR-9')).toBeUndefined();
    onlineManager.setOnline(true);
    await settle();
    expect(launchT3).not.toHaveBeenCalled();
  });

  it("a brief piece's Start thread is refused, and nothing sends on reconnect", async () => {
    const { client, result } = renderStart(() => useLaunchPieceT3());
    onlineManager.setOnline(false);

    await act(async () => {
      await expect(
        result.current.mutateAsync({ ...CHOICE, brief: 'MMR-b2', message: 'Fix it.', piece: 1 }),
      ).rejects.toThrow(T3_START_OFFLINE);
    });

    expect(launchPieceT3).not.toHaveBeenCalled();
    expect(paused(client)).toHaveLength(0);
    onlineManager.setOnline(true);
    await settle();
    expect(launchPieceT3).not.toHaveBeenCalled();
  });
});

test('a lost launch response offers an explicit retry using the same request', async () => {
  const input = { ...CHOICE, task: 'MMR-9' };
  const { result } = renderStart(() => useLaunchT3(() => {}));
  vi.mocked(launchT3)
    .mockRejectedValueOnce(new Error('lost response'))
    .mockResolvedValueOnce({ state: 'not_ready' });
  await act(async () => {
    await expect(result.current.mutateAsync(input)).rejects.toThrow('lost response');
  });
  expect(launchT3).toHaveBeenCalledOnce();
  const options = toast.error.mock.calls[0]?.[1] as NoticeOptions;
  expect(options.action?.label).toBe('Retry');
  await act(async () => {
    options.action?.onClick();
  });
  expect(launchT3).toHaveBeenNthCalledWith(2, { data: input });
});

test('a second start of a task is refused while its first is pending', async () => {
  const { result } = renderStart(() => useLaunchT3(() => {}));
  vi.mocked(launchT3).mockReturnValueOnce(Promise.withResolvers<never>().promise);
  act(() => {
    result.current.mutate({ ...CHOICE, task: 'MMR-9' });
    result.current.mutate({ ...CHOICE, attempt: 'attempt-2', task: 'MMR-9' });
  });
  await settle();
  expect(launchT3).toHaveBeenCalledOnce();
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(T3_LAUNCH_PENDING);
  expect(pendingLaunch('MMR-9')?.attempt).toBe('attempt-1');
});
