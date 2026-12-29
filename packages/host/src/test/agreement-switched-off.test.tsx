import type { EngineNode } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { answerPickup } from '../api/fns/pickup';
import { launchT3 } from '../api/fns/t3';
import type { T3LaunchResult } from '../api/fns/t3';
import { toast } from '../components/patterns/notice';
import { forgetLaunchAttempts } from '../lib/launch-attempts';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { pickupOf } from './pickup-fixtures';
import { servePickup } from './pickup-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';
import { serveViews } from './views-fns';

/*
 * A launch in T3 left to finish when its project's workflow is switched off:
 * the thread the task is queued for can still be told, and nothing else about
 * the task differs from any other on such a project. The launches of a project
 * whose workflow stays on are agreement-launch.test.tsx's.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/pickup');
vi.mock('../api/fns/t3');
vi.mock('../components/patterns/notice', async (orig) => ({
  // oxlint-disable-next-line typescript/consistent-type-imports
  ...(await orig<typeof import('../components/patterns/notice')>()),
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

const THREAD = { environmentId: 'env-1', label: 'Valhalla', threadId: 'thread-1' };
const LAUNCHED: T3LaunchResult = { state: 'launched', ...THREAD };
const UNTOLD = 'Queued, but the thread wasn’t told';
const UNHEARD = 'The host didn’t answer';

const task = engineTask({ id: 'MMR-7', status: 'ready', title: 'Move a booking' });
const heldBy = (session: string, more: Partial<EngineNode> = {}) =>
  engineTask({
    ...task,
    harness: 't3',
    host: THREAD.environmentId,
    lifecycle: 'queued',
    session,
    status: 'queued',
    ...more,
  });
const queued = heldBy(THREAD.threadId);

/** Load the task's page, its project's workflow on or off. Loading it again is a reload of the same tab. */
async function open(
  workflow: 'off' | 'on',
  answer: T3LaunchResult | 'never',
  node: EngineNode = task,
) {
  cleanup();
  forgetLaunchAttempts({ stored: false });
  const world = serveNodes({ nodes: [node] });
  const board = servePickup(workflow === 'on' ? pickupOf(node, { answer: {} }) : null);
  serveT3Launch(connectedCatalog([reachableSystem()]));
  answers(answer);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await renderRoute(consoleRoutes, '/p/MMR/7', client);
  await waitFor(() => {
    expect(client.getQueryData(['node', 'MMR-7', 'pickup'])).toBe(board.now);
  });
  const refresh = () => act(async () => client.refetchQueries({ queryKey: ['node', 'MMR-7'] }));
  /** The board moves elsewhere, and this page reads it. */
  const move = async (next: { node?: EngineNode; workflow?: 'off' }) => {
    world.nodes = next.node === undefined ? world.nodes : [next.node];
    board.now = next.workflow === 'off' ? null : board.now;
    await refresh();
  };
  return { client, move };
}

const answers = (answer: T3LaunchResult | 'never') => {
  if (answer === 'never') {
    vi.mocked(launchT3).mockReturnValue(Promise.withResolvers<T3LaunchResult>().promise);
  } else {
    vi.mocked(launchT3).mockResolvedValue(answer);
  }
};
const launches = () => vi.mocked(launchT3).mock.calls.map(([{ data }]) => data);
const bannerOf = (name: string) => screen.findByRole('region', { name });
const press = async (within_: HTMLElement, name: RegExp | string) =>
  userEvent.click(within(within_).getByRole('button', { name }));
const stored = () => Object.entries(sessionStorage).flat().join('\n');

async function start() {
  await userEvent.click(await screen.findByRole('button', { name: 'More actions for MMR-7' }));
  const more = await screen.findByRole('dialog', { name: 'Move a booking' });
  const row = await within(more).findByRole('button', { name: /^Start on Valhalla/u });
  await waitFor(() => {
    expect(row).not.toHaveAttribute('aria-disabled');
  });
  await userEvent.click(row);
}

/** What a project whose workflow is off never shows: an agreement, or a way to answer one. */
const noApproval = () => {
  expect(screen.queryByRole('region', { name: /pproved|agree|go-ahead/u })).toBeNull();
  expect(screen.queryByRole('button', { name: /pprove|agreement|begin/u })).toBeNull();
  expect(document.body).not.toHaveTextContent(/may begin|for grooming|permission/u);
  expect(answerPickup).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  onlineManager.setOnline(true);
  serveBrowse();
  serveViews();
  serveShell({
    trees: { MMR: engineTree({ id: 'MMR', status: 'ready', title: 'Mimir', type: 'project' }) },
  });
});

describe('a queued task whose thread was not told, once the workflow is off', () => {
  /** Queued for its thread, untold, then the workflow goes off: read by the open page, or by a reload. */
  const switchedOff = async (how: 'open' | 'reload') => {
    const page = await open('on', { state: 'untold', ...THREAD });
    await start();
    await bannerOf(UNTOLD);
    if (how === 'reload') {
      return open('off', LAUNCHED, queued);
    }
    await page.move({ node: queued, workflow: 'off' });
    await waitFor(noApproval);
    return page;
  };

  it.each(['open', 'reload'] as const)('is told from the %s tab, and only told', async (how) => {
    await switchedOff(how);
    const left = await bannerOf(UNTOLD);
    noApproval();
    expect(within(left).getByRole('link', { name: /Open in T3/u })).toHaveAttribute(
      'href',
      't3code://threads/env-1/thread-1',
    );
    const solid = screen
      .getAllByRole('button')
      .filter((button) => button.dataset.variant === 'action');
    expect(solid.map((button) => button.textContent)).toEqual(['Tell it again']);
    // A message that misses again leaves it to tell.
    answers({ state: 'untold', ...THREAD });
    await press(left, 'Tell it again');
    await waitFor(() => {
      expect(launches()).toHaveLength(2);
    });
    expect(left).toBeInTheDocument();
    answers(LAUNCHED);
    await press(left, 'Tell it again');
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    const [first, ...tries] = launches();
    expect(tries).toEqual([
      { ...first, notifyOnly: true },
      { ...first, notifyOnly: true },
    ]);
    expect(toast.success).toHaveBeenCalledWith('The thread was told.', expect.anything());
    expect(stored()).toBe('');
    noApproval();
  });

  it('keeps the banner and its focus as the page learns the workflow is off', async () => {
    const { move } = await open('on', { state: 'untold', ...THREAD });
    await start();
    const left = await bannerOf(UNTOLD);
    const again = within(left).getByRole('button', { name: 'Tell it again' });
    again.focus();
    await move({ node: queued, workflow: 'off' });
    await waitFor(noApproval);
    expect(left).toBeInTheDocument();
    expect(again).toHaveFocus();
  });

  it('says the reservation is gone only once the host does', async () => {
    await switchedOff('reload');
    const left = await bannerOf(UNTOLD);
    for (const answer of [{ state: 'not_ready' }, { state: 'unreachable' }] as const) {
      answers(answer);
      // oxlint-disable-next-line no-await-in-loop -- one press after another
      await press(left, 'Tell it again');
      // oxlint-disable-next-line no-await-in-loop -- one press after another
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalled();
      });
      vi.mocked(toast.error).mockClear();
      expect(left).toBeInTheDocument();
    }
    expect(toast.info).not.toHaveBeenCalled();
    answers({ released: true, state: 'not_ready' });
    await press(left, 'Tell it again');
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    expect(toast.info).toHaveBeenCalledWith(
      'MMR-7 is no longer queued for that thread, so nothing was sent.',
    );
    expect(stored()).toBe('');
  });

  it.each<[string, EngineNode]>([
    [
      'its agent starts it',
      heldBy(THREAD.threadId, { lifecycle: 'in_progress', status: 'in_progress' }),
    ],
    ['the board takes the reservation back', task],
  ])('goes once %s', async (_name, node) => {
    const { move } = await switchedOff('open');
    const left = await bannerOf(UNTOLD);
    await move({ node });
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
      expect(stored()).toBe('');
    });
    expect(launches()).toHaveLength(1);
  });

  it('says so when another session takes the task, and offers nothing to send', async () => {
    const { move } = await switchedOff('open');
    await bannerOf(UNTOLD);
    await move({ node: heldBy('rival') });
    const taken = await bannerOf('Another session took this task');
    expect(within(taken).queryByRole('button', { name: /Retry|Tell/u })).toBeNull();
    expect(within(taken).getByRole('link', { name: /Open in T3/u })).toHaveAttribute(
      'href',
      't3code://threads/env-1/thread-1',
    );
    await press(taken, 'Dismiss');
    expect(taken).not.toBeInTheDocument();
    expect(stored()).toBe('');
  });
});

/** Pressed with the workflow on, then the tab reloads before any answer and finds it off. */
async function unheard(node: EngineNode) {
  await open('on', 'never');
  await start();
  await waitFor(() => {
    expect(launches()).toHaveLength(1);
  });
  return open('off', LAUNCHED, node);
}

describe('a launch nobody heard back from, once the workflow is off', () => {
  it('only tells the thread the board shows the task queued for', async () => {
    await unheard(queued);
    const left = await bannerOf(UNHEARD);
    noApproval();
    expect(within(left).getByRole('link', { name: /Open in T3/u })).toHaveAttribute(
      'href',
      't3code://threads/env-1/thread-1',
    );
    // The host does not answer this one either, so it is still to tell.
    vi.mocked(launchT3).mockRejectedValueOnce(new Error('network'));
    await press(left, 'Retry');
    await waitFor(() => {
      expect(launches()).toHaveLength(2);
    });
    expect(left).toBeInTheDocument();
    await press(left, 'Retry');
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    const [first, second, third] = launches();
    expect(second).toEqual({ ...first, notifyOnly: true });
    expect(third).toEqual(second);
  });

  it.each<[string, EngineNode]>([
    ['waits to start', task],
    [
      'is queued for a session that is not T3’s',
      heldBy('rival', { harness: 'codex', host: 'laptop' }),
    ],
  ])('has no thread to tell while the task %s', async (_name, node) => {
    await unheard(node);
    expect(screen.queryByRole('region', { name: UNHEARD })).toBeNull();
    noApproval();
  });

  it('is over once the task is started afresh, which never reads as that launch', async () => {
    const { move } = await unheard(task);
    await start();
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
    });
    const [first, second] = launches();
    expect(second).not.toHaveProperty('pickupVersion');
    expect(second?.attempt).not.toBe(first?.attempt);
    await move({ node: heldBy('thread-2') });
    expect(screen.queryByRole('region', { name: UNHEARD })).toBeNull();
    expect(stored()).toBe('');
  });
});

test('a task queued on a project whose workflow is off shows no launch of its own to finish', async () => {
  await open('off', LAUNCHED, queued);
  expect(screen.queryByRole('region', { name: /queued|told|answer/iu })).toBeNull();
  expect(screen.queryByRole('button', { name: /Retry|Tell it again/u })).toBeNull();
  noApproval();
});
