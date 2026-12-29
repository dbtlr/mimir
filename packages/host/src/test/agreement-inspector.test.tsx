import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { start } from '../api/fns/nodes';
import { answerPickup } from '../api/fns/pickup';
import { launchT3 } from '../api/fns/t3';
import type { T3LaunchResult } from '../api/fns/t3';
import { toast } from '../components/patterns/notice';
import { launchAttempt } from '../lib/launch-attempts';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineContainer, engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { pickupOf } from './pickup-fixtures';
import { servePickup } from './pickup-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';
import { home, inspector, quietClient } from './tasks-page-fixtures';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

/*
 * The desktop Tasks inspector on a project whose workflow is on. It answers no
 * agreement: Start and a launch that stops lead to the task's page, which does.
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
const task = engineTask({
  description: 'Read a CSV file.',
  home: home('Imports'),
  id: 'MMR-20',
  status: 'ready',
  title: 'Lone task',
});

async function openPanel(answer: T3LaunchResult) {
  serveBrowse({ tasks: [task] });
  const project = engineContainer({ id: 'MMR', parent: null, status: 'ready', type: 'project' });
  const world = serveNodes({ nodes: [project, task] });
  serveShell({ projects: [project] });
  const board = servePickup(pickupOf(task));
  serveT3Launch(connectedCatalog([reachableSystem()]), answer);
  const client = quietClient();
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/tasks', client);
  await userEvent.click(await screen.findByRole('button', { name: 'Lone task' }));
  const panel = await inspector('Lone task');
  const held = within(panel).getByRole('button', { name: 'Start' });
  await waitFor(() => {
    expect(held).toHaveAttribute('aria-disabled', 'true');
  });
  /** Someone else edits the task, which was never approved. */
  const editElsewhere = () => {
    const edited = { ...task, description: 'Read a JSON file.' };
    board.now = pickupOf(edited, { version: 'v2' });
    world.nodes = [project, edited];
  };
  const refresh = () => act(async () => client.refetchQueries({ queryKey: ['node', 'MMR-20'] }));
  return { editElsewhere, held, panel, refresh, router };
}

async function launch(panel: HTMLElement) {
  await userEvent.click(within(panel).getByRole('button', { name: 'More actions for MMR-20' }));
  const row = await screen.findByRole('menuitem', { name: /^Start on Valhalla/u });
  await waitFor(() => {
    expect(row).not.toHaveAttribute('aria-disabled', 'true');
  });
  expect(row).toHaveTextContent('Approves nothing. Opens a thread to groom the task.');
  await userEvent.click(row);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  stubViewport('desktop');
  serveViews();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test('holds Start, which leads to the page that says why', async () => {
  const { held, router } = await openPanel({ state: 'launched', ...THREAD });
  expect(held).toHaveAccessibleDescription('Start is held: this version isn’t approved.');
  await userEvent.click(held);
  await expect(screen.findByRole('region', { name: 'Not approved yet' })).resolves.toBeVisible();
  await waitFor(() => {
    expect(router.state.location.pathname).toBe('/p/MMR/20');
  });
  expect(start).not.toHaveBeenCalled();
});

test('names the version it showed, and a launch that stops leads to the page that keeps it', async () => {
  const { panel, router } = await openPanel({ state: 'unconfirmed', ...THREAD });
  await launch(panel);
  await waitFor(() => {
    expect(toast.error).toHaveBeenCalledOnce();
  });
  expect(vi.mocked(launchT3).mock.calls[0]?.[0].data).toMatchObject({ pickupVersion: 'v1' });
  const [message, options] = vi.mocked(toast.error).mock.calls[0]!;
  expect(message).toBe('The thread started on Valhalla, but MMR-20 may not be queued.');
  expect(options?.cancel?.label).toBe('Open in T3');
  expect(launchAttempt('MMR-20')).toMatchObject({ stop: 'unsure', thread: THREAD });
  expect(options?.action?.label).toBe('Open task');
  await act(async () => {
    options?.action?.onClick();
  });
  await expect(
    screen.findByRole('region', { name: 'The task may already be queued' }),
  ).resolves.toBeVisible();
  await waitFor(() => {
    expect(router.state.location.pathname).toBe('/p/MMR/20');
  });
});

test.each([
  ['the host', false],
  ['this page', true],
])(
  'a version %s finds stale opens on both texts, with nothing sent before a new choice',
  async (_name, polled) => {
    const { editElsewhere, panel, refresh } = await openPanel({ state: 'changed' });
    editElsewhere();
    if (polled) {
      await refresh();
    }
    await launch(panel);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'MMR-20 changed before it launched. Nothing was sent to T3.',
        expect.anything(),
      );
    });
    const [, options] = vi.mocked(toast.error).mock.calls[0]!;
    await act(async () => {
      options?.action?.onClick();
    });
    const sheet = await screen.findByRole('dialog', { name: 'Review and approve' });
    expect(
      within(sheet).getByRole('region', { name: 'The task changed before it launched' }),
    ).toHaveTextContent('Nothing was sent to T3');
    expect(within(sheet).getByText('CSV')).toHaveAttribute('data-mark', 'removed');
    expect(within(sheet).getByText('JSON')).toHaveAttribute('data-mark', 'late');
    expect(vi.mocked(launchT3)).toHaveBeenCalledTimes(polled ? 0 : 1);
    expect(answerPickup).not.toHaveBeenCalled();
  },
);

test('a launch that stopped is compared once, and only by the press that opens the task', async () => {
  const { editElsewhere, held, panel } = await openPanel({ state: 'changed' });
  editElsewhere();
  await launch(panel);
  await waitFor(() => {
    expect(toast.error).toHaveBeenCalledOnce();
  });
  // Opened another way, the page shows the task as it is and asks nothing.
  await userEvent.click(held);
  await expect(screen.findByRole('region', { name: 'Not approved yet' })).resolves.toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
});
