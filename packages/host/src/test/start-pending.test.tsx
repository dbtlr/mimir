import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { start } from '../api/fns/nodes';
import { projectRoute, tasksRoute } from '../router';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { engineWork, frontierRow } from './views-fixtures';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

/*
 * One Start per task while it is in flight, wherever it was pressed (MMR-1018):
 * Up next's card and the task inspector hold the same task's pending write.
 */

const HOME = {
  parentId: 'MMR-1',
  parentOpenEnded: null,
  parentTitle: 'Dialects',
  projectKey: 'MMR',
};

const TITLES = { 'MMR-20': 'Add the SQLite dialect', 'MMR-21': 'Add the Postgres dialect' };
type Id = keyof typeof TITLES;
const IDS = Object.keys(TITLES) as Id[];

const task = (id: Id, status: EngineNode['status'] = 'ready') =>
  engineTask({ home: HOME, id, status, title: TITLES[id] });

/** The project's work read, its Up next offering `ids`. */
const upNext = (ids: Id[]) =>
  engineWork({
    frontier: {
      ...engineWork().frontier,
      runnable: ids.map((id) =>
        frontierRow({ grooming: 'groomed', id, status: 'ready', title: TITLES[id] }),
      ),
    },
  });

/** Serve a project whose Up next offers both tasks, and the Tasks list and records behind them. */
function serveBoard() {
  stubViewport('desktop');
  serveShell({
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
        engineTree({ id: 'MMR-20', status: 'ready', title: TITLES['MMR-20'], type: 'task' }),
        engineTree({ id: 'MMR-21', status: 'ready', title: TITLES['MMR-21'], type: 'task' }),
      ]),
    },
  });
  const nodes = serveNodes({
    nodes: [engineProject({ id: 'MMR', title: 'Mimir' }), ...IDS.map((id) => task(id))],
  });
  const browse = serveBrowse({ tasks: IDS.map((id) => task(id)) });
  const views = serveViews({ projects: { MMR: upNext(IDS) } });
  /** The board once `id` has started: in progress everywhere, gone from Up next. */
  const started = (id: Id) => {
    nodes.nodes = nodes.nodes.map((n) => (n.id === id ? task(id, 'in_progress') : n));
    browse.tasks = browse.tasks.map((n) => (n.id === id ? task(id, 'in_progress') : n));
    views.projects.MMR = upNext(IDS.filter((other) => other !== id));
  };
  return { started };
}

const quietClient = () =>
  new QueryClient({ defaultOptions: { queries: { refetchInterval: false, retry: false } } });

const section = (name: string) => screen.findByRole('region', { name: new RegExp(`^${name}`) });
const inspector = (title: string) => screen.findByRole('complementary', { name: title });
/** A task's row in the desktop table, which replaces the cards the list first draws. */
const tableRow = (title: string) =>
  waitFor(() => {
    const row = screen.getByRole('button', { name: title });
    expect(row).toHaveAttribute('data-slot', 'feed-table-target');
    return row;
  });
const startsOf = (id: Id) =>
  vi.mocked(start).mock.calls.filter(([{ data }]) => data.id === id).length;

/** Press Start on MMR-20 in Up next with its answer held, then open it in the Tasks list's inspector. */
async function startFromUpNextThenInspect() {
  const board = serveBoard();
  const answer = Promise.withResolvers<EngineNode>();
  vi.mocked(start).mockImplementationOnce(async () => answer.promise);
  const { router } = await renderRoute([projectRoute, tasksRoute], '/p/MMR', quietClient());
  const user = userEvent.setup();

  const next = await section('Up next');
  await user.click(within(next).getByRole('button', { name: 'Start MMR-20' }));
  expect(startsOf('MMR-20')).toBe(1);
  await user.click(within(next).getByRole('link', { name: 'See all in Up next' }));
  await waitFor(() => {
    expect(router.state.location.pathname).toBe('/p/MMR/tasks');
  });
  await user.click(await tableRow(TITLES['MMR-20']));
  const panel = await inspector(TITLES['MMR-20']);
  return { answer, board, panel, router, user };
}

describe('start pending across Up next and the task inspector (MMR-1018)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('holds the inspector’s Start while Up next’s Start is in flight, and sends no second request', async () => {
    const { answer, panel, user } = await startFromUpNextThenInspect();

    const again = within(panel).getByRole('button', { name: 'Start' });
    await waitFor(() => {
      expect(again).toHaveAttribute('aria-disabled', 'true');
    });
    await user.click(again);
    expect(startsOf('MMR-20')).toBe(1);

    // Another task's Start is its own.
    await user.click(await tableRow(TITLES['MMR-21']));
    const other = await inspector(TITLES['MMR-21']);
    const otherStart = within(other).getByRole('button', { name: 'Start' });
    expect(otherStart).not.toHaveAttribute('aria-disabled');
    await user.click(otherStart);
    expect(startsOf('MMR-21')).toBe(1);
    expect(startsOf('MMR-20')).toBe(1);

    answer.reject(new Error('MMR-20 is already started.'));
  });

  it('frees the inspector’s Start once Up next’s Start is refused, and the next press sends', async () => {
    const { answer, panel, user } = await startFromUpNextThenInspect();
    const again = within(panel).getByRole('button', { name: 'Start' });
    await waitFor(() => {
      expect(again).toHaveAttribute('aria-disabled', 'true');
    });

    answer.reject(new Error('Land MMR-11 first.'));
    await waitFor(() => {
      expect(within(panel).getByRole('button', { name: 'Start' })).not.toHaveAttribute(
        'aria-disabled',
      );
    });
    await user.click(within(panel).getByRole('button', { name: 'Start' }));
    expect(startsOf('MMR-20')).toBe(2);
  });

  it('shows the started task once Up next’s Start lands, with one request sent', async () => {
    const { answer, board, panel } = await startFromUpNextThenInspect();
    await waitFor(() => {
      expect(within(panel).getByRole('button', { name: 'Start' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    board.started('MMR-20');
    answer.resolve(task('MMR-20', 'in_progress'));
    await waitFor(() => {
      expect(within(panel).queryByRole('button', { name: 'Start' })).toBeNull();
    });
    expect(startsOf('MMR-20')).toBe(1);
  });

  it('holds Up next’s Start while the inspector’s Start is in flight, leaving another task’s card live', async () => {
    serveBoard();
    const answer = Promise.withResolvers<EngineNode>();
    vi.mocked(start).mockImplementationOnce(async () => answer.promise);
    const { router } = await renderRoute(
      [projectRoute, tasksRoute],
      '/p/MMR/tasks?show=ready',
      quietClient(),
    );
    const user = userEvent.setup();
    await user.click(await tableRow(TITLES['MMR-20']));
    const panel = await inspector(TITLES['MMR-20']);
    await user.click(within(panel).getByRole('button', { name: 'Start' }));
    expect(startsOf('MMR-20')).toBe(1);

    await router.navigate({ params: { key: 'MMR' }, to: '/p/$key' });
    const next = await section('Up next');
    const card = within(next).getByRole('button', { name: 'Start MMR-20' });
    expect(card).toHaveAttribute('aria-disabled', 'true');
    await user.click(card);
    expect(startsOf('MMR-20')).toBe(1);

    const other = within(next).getByRole('button', { name: 'Start MMR-21' });
    expect(other).not.toHaveAttribute('aria-disabled');
    await user.click(other);
    expect(startsOf('MMR-21')).toBe(1);

    answer.reject(new Error('Land MMR-11 first.'));
    await waitFor(() => {
      expect(within(next).getByRole('button', { name: 'Start MMR-20' })).not.toHaveAttribute(
        'aria-disabled',
      );
    });
  });
});
