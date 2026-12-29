import type { TaskPickup } from '@mimir/contract';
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
import type { PickupSpec } from './pickup-fixtures';
import { servePickup } from './pickup-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';
import { serveViews } from './views-fns';

/*
 * Starting a task in T3 while its project's workflow is on: the version a
 * launch names, and what each answer leaves the operator to do. What the host
 * does with that version is server/t3-pickup.test.ts's.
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

type Spec = Omit<PickupSpec, 'description' | 'id' | 'title'>;

const THREAD = { environmentId: 'env-1', label: 'Valhalla', threadId: 'thread-1' };
const LAUNCHED: T3LaunchResult = { state: 'launched', ...THREAD };
const NEWER = 'Move a booking up to 45 minutes before it leaves.';
const task = engineTask({
  description: 'Move a booking up to 30 minutes before it leaves.',
  id: 'MMR-7',
  status: 'ready',
  title: 'Move a booking',
});
const edited = (spec: Spec = {}): TaskPickup =>
  pickupOf({ ...task, description: NEWER }, { version: 'v2', ...spec });

/** `now` is the task as the board has it, when the page read it earlier. */
async function open(
  spec: Spec = {},
  answer: T3LaunchResult = LAUNCHED,
  node = task,
  now: Parameters<typeof pickupOf>[0] = node,
) {
  const world = serveNodes({ nodes: [node] });
  const board = servePickup(pickupOf(now, spec), () => edited({ answer: {}, version: 'v3' }));
  serveT3Launch(connectedCatalog([reachableSystem()]), answer);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/7', client);
  await screen.findByRole('region', { name: /pproved/u });
  const refresh = () => act(async () => client.refetchQueries({ queryKey: ['node', 'MMR-7'] }));
  /** Someone else edits the task: the board moves, and this page has not read it yet. */
  const editElsewhere = (next: TaskPickup = edited()) => {
    board.now = next;
    world.nodes = [{ ...task, description: next.agreement.members[0]?.description ?? null }];
  };
  return { board, client, editElsewhere, refresh, router, world };
}

/** Load the console again in the same tab: what it held in memory goes, and the board answers as `spec` says. */
async function reload(spec: Spec = {}, answer: T3LaunchResult = LAUNCHED, node = task) {
  cleanup();
  forgetLaunchAttempts({ stored: false });
  return open(spec, answer, node);
}

async function openMore() {
  await userEvent.click(await screen.findByRole('button', { name: 'More actions for MMR-7' }));
  return screen.findByRole('dialog', { name: 'Move a booking' });
}
const row = async (name: RegExp) => {
  const found = await within(await openMore()).findByRole('button', { name });
  await waitFor(() => {
    expect(found).not.toHaveAttribute('aria-disabled');
  });
  return found;
};
const quick = async () => userEvent.click(await row(/^Start on Valhalla/u));
const launches = () => vi.mocked(launchT3).mock.calls.map(([{ data }]) => data);
const bannerOf = (name: string) => screen.findByRole('region', { name });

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

describe('what a launch approves and names', () => {
  it.each<[string, Spec, string, string]>([
    ['unapproved', {}, 'Approves nothing. Opens a thread to groom the task.', 'to groom'],
    ['approved', { answer: {} }, 'This also lets the task begin,', 'may begin'],
    ['free to begin', { answer: { authorized: true } }, 'The thread may begin.', 'may begin'],
  ])('%s: one click sends the version on screen', async (_name, spec, says, launched) => {
    await open(spec);
    const start = await row(/^Start on Valhalla/u);
    expect(start).toHaveTextContent(says);
    await userEvent.click(start);
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        expect.stringContaining(launched),
        expect.anything(),
      );
    });
    expect(launches()).toEqual([expect.objectContaining({ pickupVersion: 'v1', task: 'MMR-7' })]);
    expect(answerPickup).not.toHaveBeenCalled();
  });

  it('the settings form says the same and sends the version it opened over', async () => {
    const { editElsewhere } = await open();
    await userEvent.click(await row(/^Start in T3…/u));
    const form = await screen.findByRole('dialog', { name: 'Launch in T3' });
    expect(form).toHaveTextContent('Approves nothing. Opens a thread to groom the task.');
    vi.mocked(launchT3).mockResolvedValue({ state: 'changed' });
    editElsewhere();
    await userEvent.click(within(form).getByRole('button', { name: 'Launch' }));
    await screen.findByRole('region', { name: 'The task changed before it launched' });
    expect(launches()).toEqual([expect.objectContaining({ pickupVersion: 'v1' })]);
  });
});

describe('a launch over a version that moved', () => {
  it('stops at the host’s answer, shows what changed, and launches nothing by itself', async () => {
    const { editElsewhere } = await open({}, { state: 'changed' });
    editElsewhere();
    await quick();
    const sheet = await screen.findByRole('dialog', { name: 'Review and approve' });
    const moved = within(sheet).getByRole('region', {
      name: 'The task changed before it launched',
    });
    expect(moved).toHaveTextContent('Nothing was sent to T3');
    expect(within(sheet).getByText('45')).toHaveAttribute('data-mark', 'late');
    expect(launches()).toHaveLength(1);
    expect(answerPickup).not.toHaveBeenCalled();
    // The operator has read it, so the next press is a choice over the new version.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    vi.mocked(launchT3).mockResolvedValue(LAUNCHED);
    await quick();
    await waitFor(() => {
      expect(launches()[1]).toMatchObject({ pickupVersion: 'v2' });
    });
  });

  it('is never sent to T3 when only a background read brought the new version', async () => {
    const { editElsewhere, refresh } = await open();
    editElsewhere();
    await refresh();
    await quick();
    await screen.findByRole('region', { name: 'The task changed before it launched' });
    expect(launches()).toEqual([]);
  });

  it('names the version the menu opened over, whatever arrives while it is open', async () => {
    const { editElsewhere, refresh } = await open();
    const start = await row(/^Start on Valhalla/u);
    editElsewhere(edited({ answer: { authorized: true } }));
    await refresh();
    expect(start).toHaveTextContent('Approves nothing.');
    await userEvent.click(start);
    await screen.findByRole('region', { name: 'The task changed before it launched' });
    expect(launches()).toEqual([]);
  });
});

describe('a page that shows no description, when the board has one', () => {
  it.each(['quick', 'configured'])('a %s launch stops and shows it', async (path) => {
    await open({}, LAUNCHED, { ...task, description: null }, task);
    if (path === 'quick') {
      await quick();
    } else {
      await userEvent.click(await row(/^Start in T3…/u));
      const form = await screen.findByRole('dialog', { name: 'Launch in T3' });
      await userEvent.click(within(form).getByRole('button', { name: 'Launch' }));
    }
    const sheet = await screen.findByRole('dialog', { name: 'Review and approve' });
    within(sheet).getByRole('region', { name: 'The task changed before it launched' });
    expect(within(sheet).getByText(task.description ?? '')).toHaveAttribute('data-mark', 'late');
    expect(launches()).toEqual([]);
  });
});

describe('a launch left to finish', () => {
  it.each<[string, T3LaunchResult, string, string]>([
    ['T3 did not answer', { state: 'unreachable' }, 'T3 didn’t answer', 'Retry'],
    [
      'the board refused the reservation',
      { message: 'MMR-7 is blocked', state: 'not_queued', ...THREAD },
      'The thread opened, but the task isn’t queued',
      'Retry',
    ],
    [
      'the reservation’s reply was lost',
      { state: 'unconfirmed', ...THREAD },
      'The task may already be queued',
      'Retry',
    ],
    [
      'the thread was not told',
      { state: 'untold', ...THREAD },
      'Queued, but the thread wasn’t told',
      'Tell it again',
    ],
  ])('%s: the Retry is the one solid button and repeats it', async (_n, answer, title, again) => {
    await open({ answer: {} }, answer);
    await quick();
    const left = await bannerOf(title);
    await waitFor(() => {
      expect(left).toHaveFocus();
    });
    const known = 'threadId' in answer;
    const link = within(left).queryByRole('link', { name: /Open in T3/u });
    expect(link?.getAttribute('href')).toBe(known ? 't3code://threads/env-1/thread-1' : undefined);
    const solid = screen
      .getAllByRole('button')
      .filter((button) => button.dataset.variant === 'action');
    expect(solid.map((button) => button.textContent)).toEqual([again]);
    // Nothing else can start a second launch meanwhile.
    const more = await openMore();
    expect(within(more).getByRole('button', { name: /^Start on Valhalla/u })).toHaveTextContent(
      'Finish the launch on this page first.',
    );
    await userEvent.click(within(more).getByRole('button', { name: 'Cancel' }));
    expect(launches()).toHaveLength(1);

    vi.mocked(launchT3).mockResolvedValue(LAUNCHED);
    await userEvent.click(within(left).getByRole('button', { name: again }));
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    const [first, second] = launches();
    // Telling the thread asks for nothing else, so it can never queue the task again.
    const tells = again === 'Tell it again' ? { notifyOnly: true } : {};
    expect(second).toEqual({ ...first, ...tells });
  });

  it('a host that never answered keeps the attempt, and nothing sends on reconnect', async () => {
    await open();
    vi.mocked(launchT3).mockRejectedValueOnce(new Error('network'));
    await quick();
    const left = await bannerOf('The host didn’t answer');
    act(() => {
      onlineManager.setOnline(false);
    });
    const retry = within(left).getByRole('button', { name: 'Retry' });
    expect(retry).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(retry);
    await act(async () => {
      onlineManager.setOnline(true);
    });
    expect(launches()).toHaveLength(1);
    await userEvent.click(retry);
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    const [first, second] = launches();
    expect(second).toEqual(first);
  });

  it('a task that moved while T3 started keeps its thread for the version approved next', async () => {
    const { editElsewhere } = await open({}, { state: 'changed', thread: THREAD });
    editElsewhere();
    await quick();
    const left = await bannerOf('The task changed while T3 was starting');
    expect(left).toHaveTextContent('The thread on Valhalla opened and is waiting.');
    expect(launches()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Review and approve' }));
    const sheet = await screen.findByRole('dialog', { name: 'Review and approve' });
    expect(sheet).toHaveTextContent('The task changed while T3 was starting');
    expect(within(sheet).getByText('45')).toHaveAttribute('data-mark', 'late');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Approve for later' }));
    const waiting = await bannerOf('The thread opened, but the task isn’t queued');
    expect(waiting).toHaveTextContent('Once Retry queues it, it may begin.');
    vi.mocked(launchT3).mockResolvedValue(LAUNCHED);
    await userEvent.click(within(waiting).getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(launches()).toHaveLength(2);
    });
    const [first, second] = launches();
    expect(second).toEqual({ ...first, pickupVersion: 'v3' });
  });

  it('a Retry that finds the task changed keeps the attempt, since its thread may exist', async () => {
    const { editElsewhere } = await open({}, { state: 'unreachable' });
    await quick();
    const left = await bannerOf('T3 didn’t answer');
    editElsewhere();
    vi.mocked(launchT3).mockResolvedValue({ state: 'changed' });
    await userEvent.click(within(left).getByRole('button', { name: 'Retry' }));
    const changed = await bannerOf('The task changed while T3 was starting');
    expect(changed).toHaveTextContent('The thread may or may not have opened.');
    vi.mocked(launchT3).mockResolvedValue(LAUNCHED);
    // Pressed again over the page that now says so, it is a new choice with the same attempt.
    await userEvent.click(within(changed).getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(launches()).toHaveLength(3);
    });
    const [first, , third] = launches();
    expect(third).toEqual({ ...first, pickupVersion: 'v2' });
  });

  it('another owner’s claim leaves the thread to open, and nothing to retry', async () => {
    await open(
      { answer: {} },
      { harness: 'codex', host: 'laptop', session: 'rival', state: 'taken', thread: THREAD },
    );
    await quick();
    const left = await bannerOf('Another session took this task');
    expect(within(left).getByRole('link', { name: /Open in T3/u })).toHaveAttribute(
      'href',
      't3code://threads/env-1/thread-1',
    );
    expect(within(left).queryByRole('button', { name: 'Retry' })).toBeNull();
    await userEvent.click(within(left).getByRole('button', { name: 'Dismiss' }));
    expect(left).not.toBeInTheDocument();
  });

  it('outlives the page, and a launch from another tab brings Work forward', async () => {
    const { router } = await open({}, { state: 'unreachable' });
    await userEvent.click(screen.getByRole('tab', { name: /^Timeline/u }));
    await quick();
    await bannerOf('T3 didn’t answer');
    await act(async () => router.navigate({ to: '/' }));
    await act(async () =>
      router.navigate({ params: { key: 'MMR', seq: '7' }, to: '/p/$key/$seq' }),
    );
    await expect(bannerOf('T3 didn’t answer')).resolves.toBeInTheDocument();
    expect(launches()).toHaveLength(1);
  });
});

const stored = () => Object.entries(sessionStorage).flat().join('\n');

const queued = () =>
  engineTask({
    ...task,
    harness: 't3',
    host: THREAD.environmentId,
    lifecycle: 'queued',
    session: THREAD.threadId,
    status: 'queued',
  });
const retry = async (left: HTMLElement, name = 'Retry') =>
  userEvent.click(within(left).getByRole('button', { name }));

describe('a launch left to finish, after the tab reloads', () => {
  it('reloaded during the call, it sends nothing by itself, and Retry repeats that launch', async () => {
    await open({ answer: {} });
    vi.mocked(launchT3).mockReturnValue(Promise.withResolvers<T3LaunchResult>().promise);
    await quick();
    await waitFor(() => {
      expect(launches()).toHaveLength(1);
    });
    await reload({ answer: {} });
    const left = await bannerOf('The host didn’t answer');
    // The page has just loaded, so focus stays where the browser put it.
    expect(left).not.toHaveFocus();
    expect(launches()).toHaveLength(1);
    const more = await openMore();
    expect(within(more).getByRole('button', { name: /^Start on Valhalla/u })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.click(within(more).getByRole('button', { name: 'Cancel' }));
    await retry(left);
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    const [first, second] = launches();
    expect(second).toEqual(first);
    // Settled, so nothing of it comes back.
    await reload({ answer: {} });
    expect(screen.queryByRole('region', { name: /answer/u })).toBeNull();
  });

  it('a Retry after a reload names the version first pressed, never the board’s newer terms', async () => {
    await open({ answer: {} }, { state: 'unreachable' });
    await quick();
    await bannerOf('T3 didn’t answer');
    const newer = { answer: { merge_by: 'agent' }, version: 'v9' } as const;
    await reload(newer, { state: 'changed', thread: THREAD });
    const left = await bannerOf('T3 didn’t answer');
    expect(left).not.toHaveTextContent('it may begin');
    await retry(left);
    const changed = await bannerOf('The task changed while T3 was starting');
    const [first, second] = launches();
    expect(second).toEqual(first);
    // The text it was pressed over is not kept, so the page promises no comparison.
    await reload(newer);
    const again = await bannerOf('The task changed while T3 was starting');
    expect(changed).not.toBeInTheDocument();
    expect(again).toHaveTextContent(
      'Open agreement shows the version there is now. Retry launches that version, which may then begin.',
    );
    expect(within(again).getByRole('link', { name: /Open in T3/u })).toBeInTheDocument();
    await retry(again);
    await waitFor(() => {
      expect(launches()[2]).toEqual({ ...first, pickupVersion: 'v9' });
    });
  });

  it('a thread that was not told can still be told', async () => {
    await open({ answer: {} }, { state: 'untold', ...THREAD });
    await quick();
    await bannerOf('Queued, but the thread wasn’t told');
    await reload({ answer: { authorized: true } }, LAUNCHED, queued());
    const left = await bannerOf('Queued, but the thread wasn’t told');
    await retry(left, 'Tell it again');
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('The thread was told.', expect.anything());
    });
    expect(left).not.toBeInTheDocument();
  });

  it('a call that queued the task before the reload leaves the thread to tell', async () => {
    await open({ answer: {} });
    vi.mocked(launchT3).mockReturnValue(Promise.withResolvers<T3LaunchResult>().promise);
    await quick();
    await reload({ answer: { authorized: true } }, LAUNCHED, queued());
    const left = await bannerOf('The host didn’t answer');
    expect(left).toHaveTextContent('the task may be queued for it');
    // Whichever launch it belongs to, the thread that holds the task is there to open.
    const holder = await bannerOf('Queued for a T3 thread');
    expect(within(holder).getByRole('link', { name: /Open in T3/u })).toHaveAttribute(
      'href',
      't3code://threads/env-1/thread-1',
    );
    await retry(left);
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    const [first, second] = launches();
    expect(second).toEqual({ ...first, notifyOnly: true });
  });

  it('a reservation the board confirms still has its thread to tell', async () => {
    await open({ answer: {} }, { state: 'unconfirmed', ...THREAD });
    await quick();
    await bannerOf('The task may already be queued');
    await reload({ answer: { authorized: true } }, LAUNCHED, queued());
    await expect(bannerOf('Queued, but the thread wasn’t told')).resolves.toBeInTheDocument();
  });

  it('a Retry on its way is not forgotten because the board already shows the task queued', async () => {
    const { client, world } = await open({ answer: {} }, { state: 'unreachable' });
    await quick();
    vi.mocked(launchT3).mockReturnValue(Promise.withResolvers<T3LaunchResult>().promise);
    await retry(await bannerOf('T3 didn’t answer'));
    world.nodes = [queued()];
    await act(async () => client.refetchQueries({ queryKey: ['node', 'MMR-7'] }));
    await bannerOf('Queued for a T3 thread');
    await reload({ answer: { authorized: true } }, LAUNCHED, queued());
    await retry(await bannerOf('The host didn’t answer'));
    await waitFor(() => {
      expect(launches()).toHaveLength(3);
    });
    expect(launches()[2]).toEqual({ ...launches()[0], notifyOnly: true });
  });

  it('keeps the tab only what a Retry needs, and ignores what is not that', async () => {
    await open({ answer: {} }, { message: 'Secret board words', state: 'not_queued', ...THREAD });
    await quick();
    await bannerOf('The thread opened, but the task isn’t queued');
    expect(stored()).toContain(launches()[0]?.attempt);
    expect(stored()).not.toMatch(/Secret|booking|squash/u);
    const key = Object.keys(sessionStorage).find((name) => name.endsWith('MMR-7'))!;
    for (const bad of ['{', '{"stop":"lost"}', stored().replace(THREAD.threadId, '')]) {
      sessionStorage.setItem(key, bad);
      // oxlint-disable-next-line no-await-in-loop -- one load of the page after another
      await reload({ answer: {} });
      expect(screen.queryByRole('region', { name: /queued|answer/u })).toBeNull();
      expect(sessionStorage.getItem(key)).toBeNull();
    }
  });

  it('a tab with no storage still finishes its launch', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await open({ answer: {} }, { state: 'unreachable' });
    await quick();
    const left = await bannerOf('T3 didn’t answer');
    blocked.mockRestore();
    vi.mocked(launchT3).mockResolvedValue(LAUNCHED);
    await retry(left);
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    expect(launches()[1]).toEqual(launches()[0]);
  });

  it('dismissed, or refused before T3 was asked, it does not come back', async () => {
    const rival = { harness: 'codex', host: 'laptop', session: 'rival', state: 'taken' } as const;
    await open({ answer: {} }, { ...rival, thread: THREAD });
    await quick();
    await userEvent.click(
      within(await bannerOf('Another session took this task')).getByRole('button', {
        name: 'Dismiss',
      }),
    );
    await reload({ answer: {} }, { reason: 'expired', state: 'disconnected' });
    expect(screen.queryByRole('region', { name: /took this task/u })).toBeNull();
    await quick();
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled();
    });
    await reload({ answer: {} });
    expect(screen.queryByRole('region', { name: /answer/u })).toBeNull();
  });
});

const parked = engineTask({ ...task, hold: 'parked', status: 'parked' });
const noLaunchLeft = () => {
  expect(screen.queryByRole('region', { name: /answer|queued|told/u })).toBeNull();
  expect(stored()).toBe('');
};

describe('a Retry after the board moved on', () => {
  it('a reservation cancelled elsewhere is not made again by telling its thread', async () => {
    const { refresh } = await open({ answer: {} }, { state: 'untold', ...THREAD });
    await quick();
    const left = await bannerOf('Queued, but the thread wasn’t told');
    // The page still reads the task as it was before the reservation, which settles nothing.
    await refresh();
    expect(left).toBeInTheDocument();
    vi.mocked(launchT3).mockResolvedValue({ released: true, state: 'not_ready' });
    await retry(left, 'Tell it again');
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    expect(launches()[1]).toEqual({ ...launches()[0], notifyOnly: true });
    expect(toast.info).toHaveBeenCalledWith(
      'MMR-7 is no longer queued for that thread, so nothing was sent.',
    );
    noLaunchLeft();
  });

  it.each<[string, T3LaunchResult | 'reload']>([
    ['confirmed by the board after a lost reply', { state: 'unconfirmed', ...THREAD }],
    ['made during a call this tab never heard back from', 'reload'],
  ])('a reservation %s only tells its thread, and goes once cancelled', async (_name, answer) => {
    await open({ answer: {} }, answer === 'reload' ? LAUNCHED : answer);
    if (answer === 'reload') {
      vi.mocked(launchT3).mockReturnValue(Promise.withResolvers<T3LaunchResult>().promise);
    }
    await quick();
    await waitFor(() => {
      expect(launches()).toHaveLength(1);
    });
    const { client, refresh, world } = await reload(
      { answer: { authorized: true } },
      { state: 'unreachable' },
      queued(),
    );
    const left = await bannerOf(
      answer === 'reload' ? 'The host didn’t answer' : 'Queued, but the thread wasn’t told',
    );
    await retry(left, answer === 'reload' ? 'Retry' : 'Tell it again');
    await waitFor(() => {
      expect(launches()[1]).toEqual({ ...launches()[0], notifyOnly: true });
      expect(client.isMutating()).toBe(0);
    });
    // T3 could not be reached, so there is still a thread to tell.
    expect(left).toBeInTheDocument();
    world.nodes = [task];
    await refresh();
    await waitFor(noLaunchLeft);
  });

  it('approved after its thread missed the message, it still names the launch that queued it', async () => {
    const { refresh, world } = await open({}, { state: 'untold', ...THREAD });
    await quick();
    await bannerOf('Queued, but the thread wasn’t told');
    world.nodes = [queued()];
    await refresh();
    await userEvent.click(screen.getByRole('button', { name: 'Review and approve' }));
    const sheet = await screen.findByRole('dialog', { name: 'Review and approve' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Approve and let it begin' }));
    await waitFor(() => {
      expect(answerPickup).toHaveBeenCalledOnce();
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await reload({ answer: { authorized: true }, version: 'v3' }, LAUNCHED, queued());
    await retry(await bannerOf('Queued, but the thread wasn’t told'), 'Tell it again');
    await waitFor(() => {
      expect(launches()).toHaveLength(2);
    });
    expect(launches()[1]).toEqual({ ...launches()[0], notifyOnly: true });
  });

  it('a task parked meanwhile keeps its launch, and sends the same one once resumed', async () => {
    const { refresh, world } = await open({ answer: {} }, { state: 'unreachable' });
    await quick();
    const left = await bannerOf('T3 didn’t answer');
    world.nodes = [parked];
    await refresh();
    vi.mocked(launchT3).mockResolvedValue({ state: 'not_ready' });
    await retry(left);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'MMR-7 can’t be launched now. This launch is kept, so you can retry it later.',
      );
    });
    expect(left).toBeInTheDocument();
    expect(stored()).toContain(launches()[0]?.attempt);
    world.nodes = [task];
    await refresh();
    vi.mocked(launchT3).mockResolvedValue(LAUNCHED);
    await retry(left);
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    expect(launches()).toHaveLength(3);
    expect(launches()[2]).toEqual(launches()[0]);
  });

  it('a reservation made and cancelled before this page saw it leaves nothing to retry', async () => {
    await open({ answer: {} }, { state: 'unconfirmed', ...THREAD });
    await quick();
    const left = await bannerOf('The task may already be queued');
    vi.mocked(launchT3).mockResolvedValue({ released: true, state: 'not_ready' });
    await retry(left);
    await waitFor(() => {
      expect(left).not.toBeInTheDocument();
    });
    noLaunchLeft();
    expect(toast.info).toHaveBeenCalledWith(
      'MMR-7 is no longer queued for that thread, so nothing was sent.',
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a launch refused while the task was parked is kept, though the task can launch again by now', async () => {
    // The board reads as ready throughout: it was parked only as the host checked.
    await open({ answer: {} }, { state: 'unconfirmed', ...THREAD });
    await quick();
    const left = await bannerOf('The task may already be queued');
    vi.mocked(launchT3).mockResolvedValue({ state: 'not_ready' });
    await retry(left);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('This launch is kept'));
    });
    expect(left).toBeInTheDocument();
    expect(stored()).toContain(launches()[0]?.attempt);
    expect(toast.info).not.toHaveBeenCalled();
  });

  it.each<[string, T3LaunchResult, string]>([
    [
      'T3’s options changed',
      { field: 'model', state: 'invalid' },
      'T3’s options changed; check the settings',
    ],
    ['T3 refused it', { state: 'refused' }, 'T3 refused the launch'],
  ])('a Retry turned away because %s keeps the same launch', async (_name, answer, words) => {
    await open({ answer: {} }, { state: 'unreachable' });
    await quick();
    const left = await bannerOf('T3 didn’t answer');
    expect(within(left).queryByRole('button', { name: 'Dismiss' })).toBeNull();
    vi.mocked(launchT3).mockResolvedValue(answer);
    await retry(left);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(words);
    });
    expect(left).toHaveTextContent('Its thread may already exist in T3');
    expect(within(left).getByRole('button', { name: 'Dismiss' })).toBeEnabled();
    // The board has moved on by the reload, and the launch still names its own version.
    await reload({ answer: {}, version: 'v9' }, LAUNCHED);
    const again = await bannerOf('T3 didn’t answer');
    expect(within(again).getByRole('button', { name: 'Dismiss' })).toBeEnabled();
    await retry(again);
    await waitFor(() => {
      expect(again).not.toBeInTheDocument();
    });
    const [first, second, third] = launches();
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    noLaunchLeft();
  });

  it('a launch that T3 keeps turning away can be given up, and the next one is new', async () => {
    await open({ answer: {} }, { state: 'unconfirmed', ...THREAD });
    await quick();
    const left = await bannerOf('The task may already be queued');
    vi.mocked(launchT3).mockResolvedValue({ state: 'refused' });
    await retry(left);
    const dismiss = await within(left).findByRole('button', { name: 'Dismiss' });
    expect(left).toHaveTextContent('Its thread stays open in T3');
    expect(within(left).getByRole('link', { name: /Open in T3/u })).toBeInTheDocument();
    // Another Retry on its way has yet to say what became of the launch.
    const call = Promise.withResolvers<T3LaunchResult>();
    vi.mocked(launchT3).mockReturnValue(call.promise);
    await retry(left);
    await waitFor(() => {
      expect(dismiss).toHaveAttribute('aria-disabled', 'true');
    });
    await userEvent.click(dismiss);
    expect(left).toBeInTheDocument();
    await act(async () => {
      call.resolve({ state: 'refused' });
      await call.promise;
    });
    await waitFor(() => {
      expect(dismiss).not.toHaveAttribute('aria-disabled');
    });
    await userEvent.click(dismiss);
    expect(left).not.toBeInTheDocument();
    noLaunchLeft();
    await reload({ answer: {} }, LAUNCHED);
    noLaunchLeft();
    await quick();
    await waitFor(() => {
      expect(launches()).toHaveLength(4);
    });
    expect(launches()[3]?.attempt).not.toBe(launches()[0]?.attempt);
  });

  it.each<T3LaunchResult>([{ field: 'model', state: 'invalid' }, { state: 'refused' }])(
    'a first press answered $state leaves nothing to finish',
    async (answer) => {
      await open({ answer: {} }, answer);
      await quick();
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledOnce();
      });
      noLaunchLeft();
    },
  );

  it('terms approved in another tab meanwhile are shown as approved, with the go-ahead still to give', async () => {
    const { board } = await open({ answer: {} }, { state: 'changed', thread: THREAD });
    board.now = pickupOf(task, { answer: { method: 'rebase' }, version: 'v2' });
    await quick();
    const left = await bannerOf('The merge terms changed while T3 was starting');
    await userEvent.click(screen.getByRole('button', { name: 'Open agreement' }));
    const sheet = await screen.findByRole('dialog', { name: 'Agreement' });
    const moved = within(sheet).getByRole('region', {
      name: 'The merge terms changed while T3 was starting',
    });
    expect(moved).toHaveTextContent(
      'This launch didn’t queue the task. The version below is approved, and waits for your go-ahead.',
    );
    expect(moved).not.toHaveTextContent('isn’t');
    expect(moved).toHaveTextContent('squash into main');
    expect(moved).toHaveTextContent('rebase into main');
    expect(within(sheet).getByRole('button', { name: 'Let it begin' })).toBeEnabled();
    expect(left).toBeInTheDocument();
    expect(launches()).toHaveLength(1);
    expect(answerPickup).not.toHaveBeenCalled();
  });
});
