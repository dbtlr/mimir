import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { serveViews } from './views-fns';

/*
 * Why a task was sent back or reopened, on its page (MMR-1177): which banners
 * show, and their words. Where they sit is e2e/task-acceptance.test.ts's.
 */

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

beforeEach(() => {
  serveBrowse();
  serveViews();
  serveShell({
    trees: { MMR: engineTree({ id: 'MMR', status: 'ready', title: 'Mimir', type: 'project' }) },
  });
});

const at = new Date();

/** Opens a task in progress and answers the banners on Work, in order. */
async function bannersOf(node: Partial<EngineNode>) {
  serveNodes({
    nodes: [
      engineTask({ id: 'MMR-417', lifecycle: 'in_progress', status: 'in_progress', ...node }),
    ],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await renderRoute(consoleRoutes, '/p/MMR/417', client);
  await screen.findByRole('heading', { level: 1 });
  return within(await screen.findByRole('tabpanel')).queryAllByRole('region');
}
const titles = (banners: HTMLElement[]) =>
  banners.map((banner) => within(banner).getByRole('heading').textContent);

test('a returned task gives the reason as Markdown under Agent at work', async () => {
  const banners = await bannersOf({
    sentBack: { action: 'return', at, reason: '1. Cover the empty case\n2. Run `mimir list`' },
    session: 's-1',
  });
  expect(titles(banners)).toStrictEqual(['Agent at work', 'Sent back']);
  const reason = within(banners[1]!);
  expect(reason.getAllByRole('listitem')).toHaveLength(2);
  expect(reason.getByText('mimir list').tagName).toBe('CODE');
});

test('a block keeps its own banner and words, over the ones the task was sent back with', async () => {
  const banners = await bannersOf({
    blockOwner: 'others',
    hold: 'blocked',
    holdReason: 'Which zone?',
    sentBack: { action: 'return', at, reason: 'Cover the empty case' },
    status: 'blocked',
  });
  expect(titles(banners)).toStrictEqual(['Blocked on others', 'Sent back']);
  expect(within(banners[0]!).queryByText('Cover the empty case')).toBeNull();
});

test('a reopened task with no session shows its banner alone, and with no reason only its head', async () => {
  const [banner, ...rest] = await bannersOf({ sentBack: { action: 'reopen', at, reason: null } });
  expect(rest).toHaveLength(0);
  expect(banner).toHaveTextContent(/^Reopened(just now|now|\d+s ago)$/u);
});
