import {
  QueryClient,
  QueryClientProvider,
  focusManager,
  onlineManager,
} from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { inboxPage, readInboxEntry } from '../api/fns/attention';
import type { InboxPageRow } from '../api/view-queries';
import { useMarkOpened } from '../lib/use-mark-opened';
import type { OpenedRead, OpenedRecord } from '../lib/use-mark-opened';
import { INBOX_ROWS, serveInbox } from './inbox-fns';
import type { InboxWorld } from './inbox-fns';

vi.mock('../api/fns/attention');

/*
 * When an open record marks its inbox entry read: its content on screen and
 * current, the page visible and online, once per entry. Each view that opens a
 * record proves its own call in opened-views.test.tsx.
 */

let world: InboxWorld;

beforeEach(() => {
  world = serveInbox();
});

afterEach(() => {
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
  vi.clearAllMocks();
});

const rowOf = (kind: string) => INBOX_ROWS.find((row) => row.kind === kind)!;
/** A record whose view shows the words its row of `kind` waits on. */
const shows = (kind: string): OpenedRecord => {
  const { question, reason, subject } = rowOf(kind);
  return { says: { question, reason }, subject };
};
const TASK = shows('blocked');
const NO_ENTRY: OpenedRecord = { says: { reason: 'Not listed' }, subject: 'MMR-99' };

/** A content read that landed now, unless `fields` says otherwise. */
const read = (fields: Partial<OpenedRead> = {}): OpenedRead => ({
  dataUpdatedAt: Date.now(),
  fetchStatus: 'idle',
  isError: false,
  ...fields,
});

type View = { opened: OpenedRecord | undefined; reads: OpenedRead[] };

/** Open a view on `initial`, over a cached inbox when `cached` gives one. */
function open(initial: Partial<View> = {}, cached?: { rows: InboxPageRow[]; updatedAt: number }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5000 } },
  });
  if (cached !== undefined) {
    client.setQueryData(['inbox'], cached.rows, { updatedAt: cached.updatedAt });
  }
  const props: View = { opened: TASK, reads: [read()], ...initial };
  const view = renderHook(({ opened, reads }: View) => useMarkOpened(opened, reads), {
    initialProps: props,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return {
    ...view,
    client,
    /** Read the inbox again, as the poll does. */
    poll: () => act(async () => client.refetchQueries({ queryKey: ['inbox'] })),
    show: (next: Partial<View>) => {
      view.rerender({ ...props, ...next });
    },
  };
}

/** Let reads and marks in flight land. */
const settle = async () =>
  act(async () => {
    // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for the reads and the mark to run
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

const marks = () => vi.mocked(readInboxEntry).mock.calls.map(([{ data }]) => data.id);

describe('what an open record marks', () => {
  it('marks its unread entry once, through its polls, and one already read not at all', async () => {
    const heavy = rowOf('blocked_holding');
    const view = open({ opened: shows('blocked_holding') });
    await waitFor(() => {
      expect(marks()).toStrictEqual([heavy.subject]);
    });
    await view.poll();
    view.show({ opened: shows('blocked_holding'), reads: [read()] });
    await settle();
    // Another view opens the entry, which stays in the inbox, read.
    expect(world.rows.find((row) => row.id === heavy.id)?.read_at).not.toBeNull();
    open({ opened: shows('blocked_holding') });
    await settle();
    expect(marks()).toStrictEqual([heavy.subject]);
  });

  it('sends nothing for a record with no entry, and asks the inbox once, not at each refresh', async () => {
    const opened = NO_ENTRY;
    const view = open({ opened });
    await settle();
    expect(inboxPage).toHaveBeenCalled();
    const asked = vi.mocked(inboxPage).mock.calls.length;
    view.show({ opened, reads: [read({ dataUpdatedAt: Date.now() + 1000 })] });
    await settle();
    expect(inboxPage).toHaveBeenCalledTimes(asked);
    expect(readInboxEntry).not.toHaveBeenCalled();
  });

  it('tells a delivery’s stop from its decisions', async () => {
    const bundle = rowOf('decisions_milestone');
    open({ opened: { says: { reason: null }, subject: bundle.subject } });
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    open({ opened: { decisions: bundle.decisions!, subject: bundle.subject } });
    await waitFor(() => {
      expect(readInboxEntry).toHaveBeenCalledExactlyOnceWith({
        data: { decisions: ['MMR-q1', 'MMR-q2'], id: 'MMR-q1' },
      });
    });
  });

  it('leaves a bundle that holds a decision the view does not show, until it shows it', async () => {
    const bundle = rowOf('decisions_milestone');
    const view = open({ opened: { decisions: ['MMR-q1'], subject: bundle.subject } });
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    view.show({ opened: { decisions: ['MMR-q2', 'MMR-q1'], subject: bundle.subject } });
    await waitFor(() => {
      expect(marks()).toStrictEqual(['MMR-q1']);
    });
  });

  it('names a bundle by a decision it still holds when one the view shows has left it', async () => {
    const bundle = rowOf('decisions');
    open({ opened: { decisions: ['MMR-q0', 'MMR-q3'], subject: bundle.subject } });
    await waitFor(() => {
      expect(marks()).toStrictEqual(['MMR-q3']);
    });
  });

  it('marks a new entry that begins while the record stays open', async () => {
    const view = open();
    await waitFor(() => {
      expect(marks()).toHaveLength(1);
    });
    world.rows = [{ ...rowOf('blocked'), id: 40 }];
    await view.poll();
    await waitFor(() => {
      expect(marks()).toStrictEqual([TASK.subject, TASK.subject]);
    });
  });

  it('waits for the words of an entry that begins under the view, until the view shows them', async () => {
    const view = open();
    await waitFor(() => {
      expect(marks()).toHaveLength(1);
    });
    // The inbox polls first: a new block, then a question, over the block the view still shows.
    world.rows = [{ ...rowOf('blocked'), id: 40, reason: 'A new block' }];
    await view.poll();
    await settle();
    expect(marks()).toHaveLength(1);
    view.show({ opened: { says: { reason: 'A new block ' }, subject: TASK.subject } });
    await waitFor(() => {
      expect(marks()).toHaveLength(2);
    });

    const asks = { ...rowOf('needs_answers'), id: 41, subject: TASK.subject };
    world.rows = [asks];
    await view.poll();
    await settle();
    expect(marks()).toHaveLength(2);
    view.show({ opened: { says: { question: asks.question }, subject: TASK.subject } });
    await waitFor(() => {
      expect(marks()).toHaveLength(3);
    });
  });

  it('marks a wait with no words only where the view shows that wait', async () => {
    world.rows = [{ ...rowOf('blocked'), reason: null }];
    const view = open({ opened: { says: {}, subject: TASK.subject } });
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    view.show({ opened: { says: { reason: null }, subject: TASK.subject } });
    await waitFor(() => {
      expect(marks()).toHaveLength(1);
    });
  });

  it('marks a record that says itself it is unread without asking the inbox', async () => {
    open({ opened: { subject: 'MMR-b9', unread: true } });
    await waitFor(() => {
      expect(marks()).toStrictEqual(['MMR-b9']);
    });
  });

  it('is silent about a failed mark, and the next open sends it again', async () => {
    vi.mocked(readInboxEntry).mockRejectedValueOnce(new Error('unreachable'));
    const view = open();
    await settle();
    await view.poll();
    await settle();
    expect(marks()).toHaveLength(1);
    view.unmount();
    open();
    await waitFor(() => {
      expect(marks()).toHaveLength(2);
    });
  });
});

describe('an inbox the cache holds', () => {
  it('is believed when it is newer than the content, so nothing is read again', async () => {
    const now = Date.now();
    open(
      { opened: NO_ENTRY, reads: [read({ dataUpdatedAt: now - 1000 })] },
      { rows: INBOX_ROWS, updatedAt: now },
    );
    await settle();
    expect(inboxPage).not.toHaveBeenCalled();
    expect(readInboxEntry).not.toHaveBeenCalled();
  });

  it('is read again before a mark, so the next wait’s entry stays unread', async () => {
    const asked = rowOf('needs_answers');
    world.rows = [{ ...asked, id: 40, question: 'Who pays for it?' }];
    open({ opened: shows('needs_answers') }, { rows: INBOX_ROWS, updatedAt: Date.now() });
    await waitFor(() => {
      expect(inboxPage).toHaveBeenCalled();
    });
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    expect(world.rows[0]?.read_at).toBeNull();
  });

  it('is asked again at the next poll when the read before a mark fails', async () => {
    vi.mocked(inboxPage).mockRejectedValueOnce(new Error('unreachable'));
    const view = open({}, { rows: INBOX_ROWS, updatedAt: Date.now() });
    await settle();
    expect(inboxPage).toHaveBeenCalledTimes(1);
    expect(readInboxEntry).not.toHaveBeenCalled();
    await view.poll();
    await waitFor(() => {
      expect(marks()).toStrictEqual([TASK.subject]);
    });
  });

  it('is read again when it is older than the content, even once the view has closed', async () => {
    // Fresh by the client's stale time, and it does not know the entry yet.
    const view = open({}, { rows: [], updatedAt: Date.now() - 1000 });
    view.unmount();
    await waitFor(() => {
      expect(marks()).toStrictEqual([TASK.subject]);
    });
  });
});

describe('when nothing is marked', () => {
  it('waits for content, and for a cached copy to be refreshed', async () => {
    const view = open({ opened: undefined });
    await settle();
    expect(inboxPage).not.toHaveBeenCalled();
    view.show({ opened: TASK, reads: [read({ dataUpdatedAt: 1, fetchStatus: 'fetching' })] });
    await settle();
    view.show({ opened: TASK, reads: [read({ dataUpdatedAt: 1, isError: true })] });
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    view.show({ opened: TASK, reads: [read()] });
    await waitFor(() => {
      expect(marks()).toHaveLength(1);
    });
  });

  it('waits for a background tab to come into view, then marks once', async () => {
    focusManager.setFocused(false);
    open();
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    act(() => {
      focusManager.setFocused(true);
    });
    await settle();
    expect(marks()).toHaveLength(1);
  });

  it('sends nothing offline, nor on reconnect once the view has closed', async () => {
    const answer = Promise.withResolvers<InboxPageRow[]>();
    vi.mocked(inboxPage).mockReturnValue(answer.promise);
    const view = open();
    await settle();
    expect(inboxPage).toHaveBeenCalled();
    onlineManager.setOnline(false);
    view.unmount();
    onlineManager.setOnline(true);
    answer.resolve(INBOX_ROWS);
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
  });
});
