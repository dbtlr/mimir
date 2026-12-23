import type { EngineNode } from '@mimir/contract';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { inboxPage } from '../api/fns/attention';
import { wakeT3 } from '../api/fns/deliveries';
import type { T3WakeState } from '../api/fns/deliveries';
import { unblock } from '../api/fns/nodes';
import { t3Origin } from '../api/fns/t3';
import { review as reviewRead } from '../api/fns/views';
import type { InboxPageRow, ReviewReport } from '../api/view-queries';
import { toast } from '../components/patterns/notice';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { blocked, question, report } from './needs-you-fixtures';
import { engineTask } from './node-fixtures';
import { failNotes, serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

/*
 * The reply to a task blocked on you (DESIGN.md, Reply): what it sends, what
 * its Notice says, and that typed words are never lost, proved in the Needs
 * you preview and on the task's page. The focus queue and the Tasks inspector
 * each prove their own placement in their page's suite; where the field sits
 * and what holds focus as it moves need a layout (e2e/task-reply.test.ts).
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/deliveries');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  }),
}));

const REASON = 'Which store should it use?';
const ATTEMPT = expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/u) as string;
const NOT_SENT = 'This block was cleared without your reply.';
const WAITS_AGAIN = `${NOT_SENT} Discard it to see what the task waits on now.`;
/** What an unblock of the task sends, beside the words. */
const SENT = { attempt: ATTEMPT, id: 'MMR-7', request: REASON };

/** A task blocked on you, as its own record reads. */
const waiting = (extra: Partial<EngineNode> = {}) =>
  engineTask({
    blockOwner: 'you',
    hold: 'blocked',
    holdReason: REASON,
    id: 'MMR-7',
    parent: 'MMR-2',
    status: 'blocked',
    title: 'Task MMR-7',
    ...extra,
  });

/** The task's entry in the inbox. */
const ENTRY: InboxPageRow = {
  badge: true,
  clearing: 'read',
  id: 1,
  kind: 'blocked',
  project: 'MMR',
  project_name: 'Mimir',
  read_at: null,
  reason: REASON,
  started_at: '2026-11-23T08:00:00.000Z',
  subject: 'MMR-7',
  title: 'Task MMR-7',
};

const BLOCKED = report([blocked('MMR-7', REASON)]);
const CLEARED = report([]);

beforeEach(() => {
  serveBrowse();
  stubViewport('desktop');
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function open(path: string, { review = BLOCKED, node = waiting() } = {}) {
  const views = serveViews({ review });
  serveShell();
  const world = serveNodes({ nodes: [node] });
  // The focus queue waits for a fresh read before it fixes its order.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5_000 } },
  });
  await renderRoute(consoleRoutes, path, client);
  /** Serve what the next reads answer, and make them, as a poll would. */
  const refetch = async (next: { review?: ReviewReport; node?: EngineNode }) => {
    views.review = next.review ?? views.review;
    world.nodes = next.node === undefined ? world.nodes : [next.node];
    await act(async () => {
      await client.invalidateQueries();
    });
  };
  return { refetch };
}

/** The Needs you page with the blocked task's preview open from its card's Reply…. */
async function openPreview(options?: Parameters<typeof open>[1]) {
  const page = await open('/needs-you', options);
  await userEvent.click(await screen.findByRole('button', { name: 'Reply to MMR-7' }));
  return { ...page, panel: await preview('Task MMR-7') };
}

const preview = (name: string) => screen.findByRole('dialog', { name });
const box = (within_: HTMLElement) =>
  within(within_).getByRole('textbox', { name: /^Your reply/u });
const button = (within_: HTMLElement, name: string) =>
  within(within_).getByRole('button', { name });

const waitingBanner = async () => screen.findByRole('region', { name: 'Blocked on you' });

/** The words of the one Notice `kind` showed. */
function noticed(kind: 'success' | 'warning'): string | null {
  expect(toast[kind]).toHaveBeenCalledTimes(1);
  return render(<>{vi.mocked(toast[kind]).mock.calls[0]?.[0]}</>).container.textContent;
}

/** Clear the block, with the host answering `wake`, and wait for its Notice. */
async function clearWith(wake: T3WakeState) {
  const { panel } = await openPreview();
  vi.mocked(unblock).mockResolvedValueOnce({ record: waiting(), wake });
  await userEvent.click(button(panel, 'Unblock'));
  await waitFor(() => {
    expect(
      vi.mocked(toast.success).mock.calls.length + vi.mocked(toast.warning).mock.calls.length,
    ).toBe(1);
  });
}

describe('sending', () => {
  it('clears the block with no reply when the box is empty', async () => {
    const { panel } = await openPreview();
    expect(within(panel).getByText('Clears the block.')).toBeVisible();
    await userEvent.click(button(panel, 'Unblock'));
    await waitFor(() => {
      expect(unblock).toHaveBeenCalledExactlyOnceWith({ data: SENT });
    });
    expect(noticed('success')).toBe('MMR-7 is unblocked.');
  });

  it('saves what is typed with the block it clears, and keeps none of it for the next one', async () => {
    const { panel, refetch } = await openPreview();
    await userEvent.type(box(panel), ' Use SQLite. ');
    expect(within(panel).getByText('Saves your reply and clears the block.')).toBeVisible();
    await userEvent.click(button(panel, 'Reply and unblock'));
    await waitFor(() => {
      expect(unblock).toHaveBeenCalledExactlyOnceWith({
        data: { ...SENT, reason: 'Use SQLite.' },
      });
    });
    // The same request asked again is a new one.
    await refetch({ review: BLOCKED });
    await waitFor(() => {
      expect(box(panel)).toHaveValue('');
    });
  });

  it('says the agent’s T3 thread will be told when one waits on the block', async () => {
    vi.mocked(t3Origin).mockResolvedValueOnce({ origin: 'https://t3.example' });
    const node = waiting({ harness: 't3', host: 'env-1', session: 'thread-1' });
    const { panel } = await openPreview({ node });
    await expect(
      within(panel).findByText('Clears the block and tells the agent’s T3 thread.'),
    ).resolves.toBeVisible();
    await userEvent.type(box(panel), 'SQLite');
    expect(
      within(panel).getByText('Saves your reply and tells the agent’s T3 thread.'),
    ).toBeVisible();
  });

  it('keeps the words when the write is refused, and gives the button back its focus', async () => {
    const { panel } = await openPreview();
    vi.mocked(unblock).mockRejectedValueOnce(new Error('The host is busy.'));
    await userEvent.type(box(panel), 'SQLite');
    await userEvent.click(button(panel, 'Reply and unblock'));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledExactlyOnceWith('The host is busy.');
    });
    expect(box(panel)).toHaveValue('SQLite');
    expect(button(panel, 'Reply and unblock')).toHaveFocus();
  });

  it('holds the button offline, with the box still open to type in', async () => {
    const { panel } = await openPreview();
    act(() => {
      onlineManager.setOnline(false);
    });
    await userEvent.type(box(panel), 'SQLite');
    const send = button(panel, 'Reply and unblock');
    await userEvent.click(send);
    expect(unblock).not.toHaveBeenCalled();
    expect(box(panel)).toHaveValue('SQLite');
  });
});

describe('under a page’s Offline banner, with the browser online', () => {
  const fail = {
    page: failNotes,
    review: () => {
      vi.mocked(reviewRead).mockRejectedValue(new TypeError('fetch failed'));
    },
  };
  it.each([
    ['the task’s page', '/p/MMR/7', fail.page, false],
    ['the focus queue', '/?mode=focus', fail.review, false],
    ['a Needs you preview', '/needs-you', fail.review, true],
    ['Home’s preview', '/', fail.review, true],
    ['an Inbox preview', '/inbox', fail.review, true],
  ])('holds the button on %s', async (_where, path, goOffline, inPreview) => {
    vi.mocked(inboxPage).mockResolvedValue([ENTRY]);
    const { refetch } = await open(path);
    if (inPreview) {
      const opener = path === '/inbox' ? 'Task MMR-7' : 'Reply to MMR-7';
      await userEvent.click(await screen.findByRole('button', { name: opener }));
    }
    const send = await screen.findByRole('button', { name: 'Unblock' });
    goOffline();
    await refetch({});
    await waitFor(() => {
      expect(send).toHaveAttribute('aria-disabled', 'true');
    });
    await userEvent.click(send);
    expect(unblock).not.toHaveBeenCalled();
  });
});

describe('the Notice', () => {
  const RETRY = {
    action: 'unblock',
    attempt: 'attempt-0123456789',
    task: 'MMR-7',
  } as const;

  it('says the agent was told once T3 took the message', async () => {
    await clearWith({ state: 'sent' });
    expect(noticed('success')).toBe('MMR-7 is unblocked, and its agent was told.');
  });

  it('says the task is unblocked and the thread was not told, and Retry sends the same message', async () => {
    await clearWith({ retry: RETRY, state: 'failed' });
    expect(noticed('warning')).toMatch(/^MMR-7 is unblocked\. .*not told/u);
    vi.mocked(wakeT3).mockResolvedValueOnce({ state: 'sent' });
    const retry = vi.mocked(toast.warning).mock.calls[0]?.[1]?.action as { onClick: () => void };
    act(() => {
      retry.onClick();
    });
    await waitFor(() => {
      expect(wakeT3).toHaveBeenCalledExactlyOnceWith({ data: RETRY });
    });
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledTimes(1);
    });
    expect(noticed('success')).toBe('MMR-7 is unblocked, and its agent was told.');
  });
});

describe('an unsent reply', () => {
  it('stays with its task when the preview closes, and shows on no other', async () => {
    const other = blocked('MMR-8', REASON);
    const { panel } = await openPreview({
      node: waiting(),
      review: report([blocked('MMR-7', REASON), other]),
    });
    await userEvent.type(box(panel), 'SQLite');
    await userEvent.click(button(panel, 'Close preview'));
    await userEvent.click(await screen.findByRole('button', { name: 'Reply to MMR-8' }));
    const second = await preview('Task MMR-8');
    expect(box(second)).toHaveValue('');
    await userEvent.click(button(second, 'Close preview'));
    await userEvent.click(await screen.findByRole('button', { name: 'Reply to MMR-7' }));
    expect(box(await preview('Task MMR-7'))).toHaveValue('SQLite');
  });

  it('stays in the preview over what the task waits on next, a new block or a question', async () => {
    const { panel, refetch } = await openPreview();
    await userEvent.type(box(panel), 'SQLite');
    for (const next of [blocked('MMR-7', 'Which region?'), question('MMR-7')]) {
      await refetch({ review: report([next]) });
      await expect(within(panel).findByText(WAITS_AGAIN)).resolves.toBeVisible();
      expect(box(panel)).toHaveValue('SQLite');
      expect(panel).toHaveTextContent(`Was blocked on you. ${REASON}`);
      expect(within(panel).queryByRole('button', { name: 'Answer MMR-7' })).toBeNull();
    }
    await refetch({ review: report([blocked('MMR-7', 'Which region?')]) });
    await userEvent.click(button(panel, 'Discard reply'));
    await waitFor(() => {
      expect(panel).toHaveTextContent('Blocked on you. Which region?');
    });
    expect(box(panel)).toHaveValue('');
  });

  it('keeps the preview open when the block is cleared elsewhere, until it is discarded', async () => {
    const { panel, refetch } = await openPreview();
    await userEvent.type(box(panel), 'SQLite');
    await refetch({ node: waiting({ hold: 'none', status: 'ready' }), review: CLEARED });
    await expect(within(panel).findByText(NOT_SENT)).resolves.toBeVisible();
    expect(box(panel)).toHaveValue('SQLite');
    expect(box(panel)).toHaveAttribute('readonly');
    expect(panel).toHaveTextContent(`Was blocked on you. ${REASON}`);
    await userEvent.click(button(panel, 'Discard reply'));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(unblock).not.toHaveBeenCalled();
  });

  it('selects the card its task comes back with, under the preview that stayed', async () => {
    const { panel, refetch } = await openPreview();
    await userEvent.type(box(panel), 'SQLite');
    await refetch({ node: waiting({ hold: 'none', status: 'ready' }), review: CLEARED });
    await within(panel).findByText(NOT_SENT);
    await refetch({ review: report([blocked('MMR-7', 'Which region?')]) });
    await within(panel).findByText(WAITS_AGAIN);
    const card = document.querySelector('[data-slot="feed-card-target"]');
    expect(card).toHaveTextContent('Task MMR-7');
    expect(card).toHaveAttribute('aria-expanded', 'true');
  });

  it('comes back when its discard is undone', async () => {
    await open('/p/MMR/7');
    await userEvent.type(
      box(await screen.findByRole('region', { name: 'Blocked on you' })),
      'SQLite',
    );
    cleanup();
    await open('/p/MMR/7', { node: waiting({ hold: 'none', status: 'ready' }) });
    const unsent = await screen.findByRole('region', { name: 'Unsent reply' });
    await userEvent.click(button(unsent, 'Discard reply'));
    expect(screen.queryByRole('region', { name: 'Unsent reply' })).toBeNull();
    const undo = vi.mocked(toast).mock.calls[0]?.[1]?.action;
    expect(undo?.label).toBe('Undo');
    act(() => {
      undo?.onClick();
    });
    expect(box(await screen.findByRole('region', { name: 'Unsent reply' }))).toHaveValue('SQLite');
  });

  it('is not put back over words typed since for the same request', async () => {
    const { refetch } = await open('/p/MMR/7');
    await userEvent.type(box(await waitingBanner()), 'old words');
    await refetch({ node: waiting({ hold: 'none', status: 'ready' }) });
    const unsent = await screen.findByRole('region', { name: 'Unsent reply' });
    await userEvent.click(button(unsent, 'Discard reply'));
    await refetch({ node: waiting() });
    fireEvent.change(box(await waitingBanner()), { target: { value: 'new words' } });
    act(() => {
      vi.mocked(toast).mock.calls[0]?.[1]?.action?.onClick();
    });
    expect(box(await waitingBanner())).toHaveValue('new words');
    expect(toast.info).toHaveBeenCalledExactlyOnceWith('Kept the reply you typed since.');
  });

  it('is being sent, not unsent, while the write that cleared its block has yet to answer', async () => {
    const { panel, refetch } = await openPreview();
    const answer = Promise.withResolvers<Awaited<ReturnType<typeof unblock>>>();
    vi.mocked(unblock).mockReturnValueOnce(answer.promise);
    await userEvent.type(box(panel), 'SQLite');
    await userEvent.click(button(panel, 'Reply and unblock'));
    await refetch({ node: waiting({ hold: 'none', status: 'ready' }), review: CLEARED });
    expect(within(panel).queryByText(NOT_SENT)).toBeNull();
    expect(button(panel, 'Reply and unblock')).toHaveAttribute('aria-disabled', 'true');
    await act(async () => {
      answer.resolve({ record: waiting(), wake: { state: 'sent' } });
      await answer.promise;
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('holds nothing open when the box is empty or blank', async () => {
    const { panel, refetch } = await openPreview({
      review: report([blocked('MMR-7', REASON), question('MMR-9')]),
    });
    await userEvent.type(box(panel), '  ');
    await refetch({ review: report([question('MMR-9')]) });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});

describe('the task’s page', () => {
  it('takes the reply in the banner, under the reason', async () => {
    await open('/p/MMR/7');
    const banner = await screen.findByRole('region', { name: 'Blocked on you' });
    await userEvent.type(box(banner), 'SQLite');
    await userEvent.click(button(banner, 'Reply and unblock'));
    await waitFor(() => {
      expect(unblock).toHaveBeenCalledExactlyOnceWith({
        data: { ...SENT, reason: 'SQLite' },
      });
    });
  });

  it('shows an unsent reply above the description once the block is cleared elsewhere', async () => {
    const { refetch } = await open('/p/MMR/7');
    await userEvent.type(
      box(await screen.findByRole('region', { name: 'Blocked on you' })),
      'SQLite',
    );
    await refetch({ node: waiting({ hold: 'none', holdReason: null, status: 'ready' }) });
    const unsent = await screen.findByRole('region', { name: 'Unsent reply' });
    expect(unsent).toHaveTextContent(`Was blocked on you. ${REASON}`);
    expect(unsent).toHaveTextContent(NOT_SENT);
    expect(box(unsent)).toHaveValue('SQLite');
    // The box that held the focus went with its banner.
    expect(unsent).toHaveFocus();
    await userEvent.click(button(unsent, 'Discard reply'));
    expect(screen.queryByRole('region', { name: 'Unsent reply' })).toBeNull();
  });

  it('keeps the words typed for one request beside the next one', async () => {
    const { refetch } = await open('/p/MMR/7');
    const banner = await screen.findByRole('region', { name: 'Blocked on you' });
    await userEvent.type(box(banner), 'SQLite');
    await refetch({ node: waiting({ holdReason: 'Which region?' }) });
    const unsent = await screen.findByRole('region', { name: 'Unsent reply' });
    await userEvent.type(box(screen.getByRole('region', { name: 'Blocked on you' })), 'Oslo');
    expect(box(unsent)).toHaveValue('SQLite');
    expect(box(screen.getByRole('region', { name: 'Blocked on you' }))).toHaveValue('Oslo');
  });

  it('keeps the words typed beside More when More clears the block without them', async () => {
    const { refetch } = await open('/p/MMR/7');
    await userEvent.type(
      box(await screen.findByRole('region', { name: 'Blocked on you' })),
      'SQLite',
    );
    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unblock…' }));
    await userEvent.click(
      button(await screen.findByRole('dialog', { name: 'Unblock' }), 'Confirm'),
    );
    await waitFor(() => {
      expect(unblock).toHaveBeenCalledExactlyOnceWith({ data: SENT });
    });
    await refetch({ node: waiting({ hold: 'none', holdReason: null, status: 'ready' }) });
    const unsent = await screen.findByRole('region', { name: 'Unsent reply' });
    expect(box(unsent)).toHaveValue('SQLite');
  });

  it('clears a block on others from More, with the reply optional', async () => {
    await open('/p/MMR/7', { node: waiting({ blockOwner: 'others' }) });
    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unblock…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unblock' });
    expect(within(dialog).getByRole('textbox', { name: /^Your reply/u })).toBeVisible();
    await userEvent.click(button(dialog, 'Confirm'));
    await waitFor(() => {
      expect(unblock).toHaveBeenCalledExactlyOnceWith({ data: SENT });
    });
  });
});
