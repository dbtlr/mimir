import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dismissInboxEntry, readInboxEntry } from '../api/fns/attention';
import { useMarkInboxEntry } from '../api/inbox-mutations';
import { INBOX_ROWS, serveInbox } from './inbox-fns';
import type { InboxWorld } from './inbox-fns';

vi.mock('../api/fns/attention');

let world: InboxWorld;

beforeEach(() => {
  world = serveInbox();
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.clearAllMocks();
});

const rowOf = (kind: string) => INBOX_ROWS.find((row) => row.kind === kind)!;

function renderMark(offline = false) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const { result } = renderHook(() => useMarkInboxEntry(offline), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { client, invalidate, mark: result.current };
}

/** Let any mutation the mark started run, or pause. */
const settle = async () =>
  act(async () => {
    // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for the mutation to run or pause
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

describe('an inbox mark', () => {
  it('reads a bundle by one of its decisions, passing all the row shows', async () => {
    const settled = vi.fn();
    const { mark } = renderMark();
    mark('read', rowOf('decisions'), settled);
    await waitFor(() => {
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ state: 'marked' }));
    });
    expect(readInboxEntry).toHaveBeenCalledExactlyOnceWith({
      data: { decisions: ['MMR-q3'], id: 'MMR-q3' },
    });
  });

  it('dismisses a task by its own id and refreshes only the reads that show marks', async () => {
    const { invalidate, mark } = renderMark();
    mark('dismiss', rowOf('blocked'));
    await settle();
    expect(dismissInboxEntry).toHaveBeenCalledExactlyOnceWith({
      data: { decisions: undefined, id: 'MMR-4' },
    });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toStrictEqual([
      ['inbox'],
      ['badge-count'],
      ['briefs'],
    ]);
  });

  it('sends nothing on reconnect when the browser drops right after the mark starts', async () => {
    const { client, mark } = renderMark();
    mark('read', rowOf('blocked'));
    onlineManager.setOnline(false);
    await settle();
    expect(
      client
        .getMutationCache()
        .getAll()
        .filter((each) => each.state.isPaused),
    ).toHaveLength(0);
    onlineManager.setOnline(true);
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
  });

  it('tells a withheld mark from a landed one', async () => {
    const shown = rowOf('decisions_milestone');
    world.rows = [{ ...shown, decisions: ['MMR-q1', 'MMR-q2', 'MMR-q9'] }];
    const settled = vi.fn();
    const { mark } = renderMark();
    mark('dismiss', shown, settled);
    await waitFor(() => {
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ state: 'withheld' }));
    });
  });

  it('reports a mark that landed on another bundle, where the first decision moved, as withheld', async () => {
    const shown = rowOf('decisions');
    const moved = rowOf('decisions_milestone');
    world.rows = [
      { ...moved, decisions: ['MMR-q3'] },
      { ...shown, decisions: ['MMR-q4'] },
    ];
    const settled = vi.fn();
    const { mark } = renderMark();
    mark('dismiss', { ...shown, decisions: ['MMR-q3', 'MMR-q4'] }, settled);
    await waitFor(() => {
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ state: 'withheld' }));
    });
  });

  it('never marks a delivery’s stop for a bundle whose last decision was settled as it was read', async () => {
    const settled = vi.fn();
    const { mark } = renderMark();
    mark('dismiss', { decisions: [], subject: 'MMR-d1' }, settled);
    await waitFor(() => {
      expect(settled).toHaveBeenCalledWith(expect.objectContaining({ state: 'failed' }));
    });
    expect(world.rows.map((row) => row.subject)).toContain('MMR-d1');
  });

  it('gives each of several marks its own outcome, a refusal and a gone record included', async () => {
    vi.mocked(dismissInboxEntry).mockRejectedValueOnce(new Error('MMR is archived'));
    const refused = vi.fn();
    const gone = vi.fn();
    const { mark } = renderMark();
    mark('dismiss', rowOf('blocked'), refused);
    mark('read', { subject: 'MMR-99' }, gone);
    await waitFor(() => {
      expect(refused).toHaveBeenCalledWith({
        error: new Error('MMR is archived'),
        state: 'failed',
      });
    });
    expect(gone).toHaveBeenCalledWith({ state: 'gone' });
  });

  it('sends nothing and queues nothing while offline, nor after reconnect', async () => {
    const { client, mark } = renderMark();
    onlineManager.setOnline(false);
    expect(mark('read', rowOf('blocked'))).toBe(false);
    onlineManager.setOnline(true);
    expect(renderMark(true).mark('dismiss', rowOf('blocked'))).toBe(false);
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    expect(dismissInboxEntry).not.toHaveBeenCalled();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });
});
