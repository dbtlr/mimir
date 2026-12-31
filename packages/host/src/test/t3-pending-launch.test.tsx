import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { launchT3, t3Catalog, t3Origin } from '../api/fns/t3';
import type { T3LaunchResult } from '../api/fns/t3';
import { ActionMenu } from '../components/patterns/action-menu';
import { toast } from '../components/patterns/notice';
import type { NoticeOptions } from '../components/patterns/notice';
import {
  canLaunchOnT3,
  T3LaunchSettingsHost,
  useT3LaunchEntries,
} from '../components/t3-launch-control';
import { forgetPendingLaunches } from '../lib/pending-launch';
import { T3_ATTEMPT_PATTERN } from '../server/t3-states';
import { engineTask } from './node-fixtures';
import { renderInRouter } from './router';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';
import { stubViewport } from './viewport';

/*
 * A task's launch that has not settled: what More offers for it, here and
 * after the tab reloads. How the host finds the same thread again from the
 * same request is server/t3-launch.test.ts's.
 */

vi.mock('../api/fns/t3');
vi.mock('../lib/leave-for');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

const task = engineTask({ id: 'MMR-9', status: 'ready', title: 'Launch from the console' });
/** The same task once the host has committed the launch's queue. */
const queued = engineTask({ ...task, status: 'queued' });
const NOT_QUEUED: T3LaunchResult = {
  environmentId: 'env-1',
  label: 'Valhalla',
  message: 'The task is held.',
  state: 'not_queued',
  threadId: 'thread-1',
};
const NOT_SENT: T3LaunchResult = {
  environmentId: 'env-1',
  label: 'Valhalla',
  state: 'not_sent',
  threadId: 'thread-1',
};

const RETRY = /^Retry T3 launch/;
const DISMISS = /^Dismiss T3 launch/;
const START = /^Start on/;
const START_ROWS = ['Start on Valhalla', 'Start in T3…'];
const PENDING_ROWS = [expect.stringMatching(RETRY), expect.stringMatching(DISMISS)];

beforeEach(() => {
  localStorage.clear();
  stubViewport('desktop');
  serveT3Launch(connectedCatalog([reachableSystem()]));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function LaunchMenu({ node, offline }: { node: EngineNode; offline: boolean }) {
  return (
    <ActionMenu
      title="Launch from the console"
      trigger={<button type="button">More</button>}
      entries={useT3LaunchEntries(node, offline)}
    />
  );
}

const open = (offline = false, node = task) =>
  renderInRouter(
    <T3LaunchSettingsHost eligible={canLaunchOnT3(node)}>
      <LaunchMenu node={node} offline={offline} />
    </T3LaunchSettingsHost>,
    new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );

/** Load the console again in the same tab: what it held in memory goes, the tab's storage stays. */
async function reload(offline = false, node = task) {
  cleanup();
  forgetPendingLaunches({ stored: false });
  await open(offline, node);
}

/** Open More and find its row named `name`. */
async function moreRow(name: RegExp) {
  await userEvent.click(await screen.findByRole('button', { name: 'More' }));
  return screen.findByRole('menuitem', { name });
}

/** Every row of More once it has `name`; More is closed again. */
async function rowsWith(name: RegExp) {
  await moreRow(name);
  const rows = screen.getAllByRole('menuitem').map((row) => row.textContent);
  await userEvent.keyboard('{Escape}');
  await waitFor(() => {
    expect(screen.queryByRole('menu')).toBeNull();
  });
  return rows;
}

/** More holds no T3 row at all. */
async function expectNoRows() {
  await userEvent.click(await screen.findByRole('button', { name: 'More' }));
  await waitFor(() => {
    expect(screen.queryByRole('menuitem')).toBeNull();
  });
  await userEvent.keyboard('{Escape}');
}

/** Press the row named `name`, and wait for its request to leave. */
async function send(name: RegExp) {
  const sent = launches().length;
  await userEvent.click(await moreRow(name));
  await waitFor(() => {
    expect(launchT3).toHaveBeenCalledTimes(sent + 1);
  });
}

/** Start the task, lose the reply, and load the console again to find the task queued. */
async function loseReply() {
  vi.mocked(launchT3).mockRejectedValueOnce(new Error('lost'));
  await open();
  await send(START);
  await reload(false, queued);
}

const launches = () => vi.mocked(launchT3).mock.calls.map(([options]) => options.data);

describe('a launch still pending', () => {
  it.each<[string, () => Promise<T3LaunchResult>]>([
    ['during the call', () => Promise.withResolvers<T3LaunchResult>().promise],
    ['after a lost reply', () => Promise.reject(new Error('lost'))],
    ['after T3 did not answer', async () => ({ state: 'unreachable' })],
    ['after the task was not queued', async () => NOT_QUEUED],
    ['after its first message was not confirmed', async () => NOT_SENT],
  ])('reloaded %s, sends nothing by itself, and Retry repeats it', async (_when, answer) => {
    vi.mocked(launchT3).mockImplementationOnce(answer);
    await open();
    await send(START);

    await reload();
    await expect(rowsWith(RETRY)).resolves.toEqual(PENDING_ROWS);
    expect(launchT3).toHaveBeenCalledOnce();

    await send(RETRY);
    const [first, second] = launches();
    expect(second).toEqual(first);

    // It launched, so nothing of it is left, here or after another reload.
    await expect(rowsWith(START)).resolves.toEqual(START_ROWS);
    await reload();
    await expect(rowsWith(START)).resolves.toEqual(START_ROWS);
  });

  it('dismissed, allows a fresh start, and its old notice can no longer send', async () => {
    vi.mocked(launchT3).mockResolvedValue({ state: 'unreachable' });
    await open();
    await send(START);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledOnce();
    });
    const notice = vi.mocked(toast.error).mock.calls[0]?.[1] as NoticeOptions;
    await userEvent.click(await moreRow(DISMISS));
    await act(async () => {
      notice.action?.onClick();
    });
    expect(launchT3).toHaveBeenCalledOnce();

    await reload();
    await send(START);
    const [first, second] = launches();
    expect(second).toEqual({ ...first, attempt: expect.stringMatching(T3_ATTEMPT_PATTERN) });
    expect(second?.attempt).not.toBe(first?.attempt);
  });

  it('is settled by a refusal of its first request, never by a refused Retry', async () => {
    vi.mocked(launchT3).mockResolvedValue({ state: 'refused' });
    await open();
    await send(START);
    await expect(rowsWith(START)).resolves.toEqual(START_ROWS);

    vi.mocked(launchT3).mockResolvedValueOnce({ state: 'unreachable' });
    await send(START);
    await send(RETRY);
    // The unanswered request may have opened a thread, which this refusal does not rule out.
    await expect(rowsWith(RETRY)).resolves.toEqual(PENDING_ROWS);
  });

  it('offline, holds Retry and still offers Dismiss', async () => {
    vi.mocked(launchT3).mockResolvedValue({ state: 'unreachable' });
    await open();
    await send(START);
    await reload(true);
    await expect(moreRow(RETRY)).resolves.toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: DISMISS })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('keeps Reconnect T3 in reach when the connection has ended', async () => {
    vi.mocked(launchT3).mockResolvedValue({ state: 'unreachable' });
    await open();
    await send(START);
    vi.mocked(t3Catalog).mockResolvedValue({ reason: 'expired', state: 'disconnected' });
    await reload();
    await expect(rowsWith(/^Reconnect T3/)).resolves.toEqual([...PENDING_ROWS, 'Reconnect T3']);
  });

  it('without storage, still launches, and offers Retry until the page goes', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.mocked(launchT3).mockResolvedValue({ state: 'unreachable' });
    await open();
    await send(START);
    await expect(rowsWith(RETRY)).resolves.toEqual(PENDING_ROWS);
  });

  it('is never taken from an entry that names another task', async () => {
    vi.mocked(launchT3).mockResolvedValue({ state: 'unreachable' });
    await open();
    await send(START);
    const key = sessionStorage.key(0) ?? '';
    const held = sessionStorage.getItem(key) ?? '';
    expect(held).toContain('MMR-9');
    sessionStorage.setItem(key, held.replace('MMR-9', 'MMR-8'));
    await reload();
    await expect(rowsWith(START)).resolves.toEqual(START_ROWS);
  });
});

// The host queues the task before it answers, so a lost reply leaves a task that takes no
// fresh launch, with its own request still to settle.
describe('a launch still pending once its task is queued', () => {
  it('offers only Retry and Dismiss, and Retry sends the same request', async () => {
    await loseReply();
    await expect(rowsWith(RETRY)).resolves.toEqual(PENDING_ROWS);
    expect(launchT3).toHaveBeenCalledOnce();

    await send(RETRY);
    const [first, second] = launches();
    expect(second).toEqual(first);
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Launched on Valhalla. MMR-9 is queued.', {
        action: expect.objectContaining({ label: 'Open in T3' }),
      });
    });
    await expectNoRows();
  });

  it('offline, before the T3 origin is read, can still be dismissed', async () => {
    await loseReply();
    vi.mocked(t3Origin).mockReturnValue(Promise.withResolvers<never>().promise);
    await reload(true, queued);
    await expect(moreRow(RETRY)).resolves.toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('menuitem', { name: DISMISS }));
    await expectNoRows();
    await reload(true, queued);
    await expectNoRows();
    expect(launchT3).toHaveBeenCalledOnce();
  });

  it('offers Reconnect T3 when the connection has ended', async () => {
    vi.mocked(t3Catalog).mockResolvedValueOnce(connectedCatalog([reachableSystem()]));
    vi.mocked(t3Catalog).mockResolvedValue({ reason: 'expired', state: 'disconnected' });
    await loseReply();
    await expect(rowsWith(/^Reconnect T3/)).resolves.toEqual([...PENDING_ROWS, 'Reconnect T3']);
  });

  it('says what a Retry answered when T3 is no longer set up', async () => {
    await loseReply();
    cleanup();
    vi.mocked(t3Origin).mockResolvedValue({ origin: null });
    vi.mocked(launchT3).mockResolvedValue({ state: 'unconfigured' });
    await open(false, queued);
    await send(RETRY);
    await waitFor(() => {
      expect(toast.error).toHaveBeenLastCalledWith('T3 is not configured.');
    });
    await expect(rowsWith(RETRY)).resolves.toEqual(PENDING_ROWS);
  });

  it('whose first message T3 did not confirm, says so with Retry and Open in T3', async () => {
    vi.mocked(launchT3).mockResolvedValueOnce(NOT_SENT);
    await open();
    await send(START);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'MMR-9 is queued for its thread on Valhalla, but T3 did not confirm the first message.',
        {
          action: expect.objectContaining({ label: 'Retry' }),
          cancel: expect.objectContaining({ label: 'Open in T3' }),
        },
      );
    });
    const notice = vi.mocked(toast.error).mock.calls[0]?.[1] as NoticeOptions;
    await act(async () => {
      notice.action?.onClick();
    });
    await waitFor(() => {
      expect(launchT3).toHaveBeenCalledTimes(2);
    });
    const [first, second] = launches();
    expect(second).toEqual(first);
  });
});
