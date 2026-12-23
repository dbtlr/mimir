import type { EngineNode } from '@mimir/contract';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { wakeT3 } from '../api/fns/deliveries';
import type { T3WakeState } from '../api/fns/deliveries';
import { unblock } from '../api/fns/nodes';
import { t3Origin } from '../api/fns/t3';
import type { ReviewReport } from '../api/view-queries';
import { toast } from '../components/patterns/notice';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { blocked, question, report } from './needs-you-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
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
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const REASON = 'Which store should it use?';
const ATTEMPT = expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/u) as string;
const NOT_SENT = 'This block was cleared elsewhere, so your reply was not sent.';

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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
      expect(unblock).toHaveBeenCalledExactlyOnceWith({ data: { attempt: ATTEMPT, id: 'MMR-7' } });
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
        data: { attempt: ATTEMPT, id: 'MMR-7', reason: 'Use SQLite.' },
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

  it('is not offered to a later block that asks something else', async () => {
    const { panel, refetch } = await openPreview();
    await userEvent.type(box(panel), 'SQLite');
    await refetch({ review: report([blocked('MMR-7', 'Which region?')]) });
    await waitFor(() => {
      expect(panel).toHaveTextContent('Which region?');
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
        data: { attempt: ATTEMPT, id: 'MMR-7', reason: 'SQLite' },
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

  it('clears a block on others from More, with the reply optional', async () => {
    await open('/p/MMR/7', { node: waiting({ blockOwner: 'others' }) });
    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Unblock…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Unblock' });
    expect(within(dialog).getByRole('textbox', { name: /^Your reply/u })).toBeVisible();
    await userEvent.click(button(dialog, 'Confirm'));
    await waitFor(() => {
      expect(unblock).toHaveBeenCalledExactlyOnceWith({ data: { attempt: ATTEMPT, id: 'MMR-7' } });
    });
  });
});
