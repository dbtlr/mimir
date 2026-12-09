import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import type { Query } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactNode } from 'react';

import {
  agentActivityQuery,
  BRIEF_START_OFFLINE,
  groomCardQuery,
  IDLE_ACTIVITY_POLL_MS,
  useCancelGroom,
  useStartBrief,
  RUNNING_ACTIVITY_POLL_MS,
  RUNNING_CARD_POLL_MS,
} from '../api/agent-queries';
import { cancelGroom, startBrief } from '../api/fns/agent';
import type { AgentActivity, GroomCard } from '../api/fns/agent';
import { POLL_MS } from '../api/queries';
import { agentRun, readyCard, runningActivity } from './agent-fixtures';
import { serveAgent } from './agent-fns';

const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));
vi.mock('../api/fns/agent');

/** The activity query's polling interval for one answer. */
function activityInterval(data: AgentActivity | undefined) {
  const interval = agentActivityQuery.refetchInterval;
  if (typeof interval !== 'function') {
    throw new TypeError('the activity query polls by its answer');
  }
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- the interval reads only state.data.
  return interval({ state: { data } } as Query<AgentActivity, Error, AgentActivity, string[]>);
}

describe('agent activity polling', () => {
  it('polls fast only while a live run holds the slot', () => {
    expect(activityInterval(runningActivity())).toBe(RUNNING_ACTIVITY_POLL_MS);
  });

  it('polls at the idle rate when nothing runs or the holder went stale', () => {
    expect(activityInterval({ running: null })).toBe(IDLE_ACTIVITY_POLL_MS);
    expect(activityInterval(runningActivity({ stale: true }))).toBe(IDLE_ACTIVITY_POLL_MS);
    expect(activityInterval(undefined)).toBe(IDLE_ACTIVITY_POLL_MS);
  });
});

/** The card query's polling interval for one answer. */
function cardInterval(data: GroomCard | undefined) {
  const interval = groomCardQuery('MMR', 'MMR-640').refetchInterval;
  if (typeof interval !== 'function') {
    throw new TypeError('the card query polls by its answer');
  }
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- the interval reads only state.data.
  return interval({ state: { data } } as Query<GroomCard, Error, GroomCard, string[]>);
}

describe('agent card polling', () => {
  it('refetches every 5s only while a live run holds the slot', () => {
    expect(cardInterval(readyCard({ running: agentRun({ task: 'MMR-612' }) }))).toBe(
      RUNNING_CARD_POLL_MS,
    );
  });

  it('polls at the console’s default interval when the slot is free, the holder went stale, or nothing is read', () => {
    expect(cardInterval(readyCard())).toBe(POLL_MS);
    expect(cardInterval(readyCard({ running: agentRun({ stale: true }) }))).toBe(POLL_MS);
    expect(cardInterval({ state: 'unconfigured' })).toBe(POLL_MS);
    expect(cardInterval(undefined)).toBe(POLL_MS);
  });
});

describe('useCancelGroom', () => {
  it('hands the answer over and invalidates the agent queries', async () => {
    serveAgent({ cancel: { state: 'unknown' } });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const onAnswer = vi.fn();
    const { result } = renderHook(() => useCancelGroom(onAnswer), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    });
    result.current.mutate({ runId: 'run-1' });
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledWith({ state: 'unknown' });
    });
    expect(cancelGroom).toHaveBeenCalledWith({ data: { runId: 'run-1' } });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['agent'] });
  });
});

describe('useStartBrief', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  // ADR 0013 §5, no offline write queue: a Refresh pressed as the browser
  // drops is refused before it is sent, never paused to send on reconnect.
  it('refuses a start made offline, and nothing sends on reconnect', async () => {
    const client = new QueryClient();
    const { result } = renderHook(() => useStartBrief('MMR', () => {}), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    });
    onlineManager.setOnline(false);
    act(() => {
      result.current.mutate();
    });
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(BRIEF_START_OFFLINE);
    });
    expect(
      client
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.isPaused),
    ).toHaveLength(0);
    onlineManager.setOnline(true);
    await act(async () => {
      // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for a paused start to resume
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(startBrief).not.toHaveBeenCalled();
  });
});
