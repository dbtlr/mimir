import { MimirError } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getBrief } from '../api/fns/briefs';
import { deliveryJournal, deliveryPage, phaseDeliveries } from '../api/fns/views';
import { withoutTrailingSlash } from '../lib/trailing-slash';
import { engineArtifactRecord, seedIn } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { deliveryPageFixture } from './delivery-fixtures';
import { engineProject, engineTree } from './engine-fixtures';
import { change, check, rule } from './guidance-fixtures';
import { serveGuidance } from './guidance-fns';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderShell } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/briefs');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/guidance');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/views');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

/*
 * A record address with a trailing slash (MMR-915). The router counts
 * `/p/MMR/d3/` and `/p/MMR/d3` as one location, so a canonicalizing redirect
 * between them only reloaded the same slashed location, forever. Each address
 * here now renders its page and moves to its canonical spelling once, by a
 * replace, so the history keeps one entry and the Navigation drawer stays as
 * it was.
 */

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const MIMIR = engineProject({ briefed: true, id: 'MMR', title: 'Mimir' });
const TASK = engineTask({
  id: 'MMR-417',
  parent: 'MMR-2',
  status: 'ready',
  title: 'Add the SQLite dialect',
});
const SEED = seedIn('ready', { id: 'MMR-s23', title: 'Shape Mimir as the session skill router' });
const ARTIFACT = engineArtifactRecord({
  content: 'A note with no record.',
  createdAt: new Date('2026-10-01T09:00:00.000Z'),
  id: 'MMR-a9',
  tags: ['note'],
  title: 'Loose note',
});

/** Waits on a ruling, so its address keeps the walkthrough it asks for. */
const CHANGE = change({ checks: [check()], settled_checks: 1, state: 'awaiting_operator' });

beforeEach(() => {
  stubViewport('desktop');
  serveViews();
  serveShell({
    projects: [MIMIR],
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', type: 'project' }, [
        engineTree({ id: 'MMR-2', parent: 'MMR', status: 'in_progress', type: 'phase' }, [
          engineTree({ id: 'MMR-417', parent: 'MMR-2', status: 'ready', type: 'task' }),
        ]),
      ]),
    },
  });
  serveGuidance({ changes: [CHANGE], rules: [rule()] });
  serveBrowse({ records: { [ARTIFACT.id]: ARTIFACT }, seeds: [SEED] });
  serveNodes({ nodes: [MIMIR, TASK] });
  vi.mocked(deliveryPage).mockResolvedValue(deliveryPageFixture());
  vi.mocked(deliveryJournal).mockRejectedValue(new Error('not served'));
  vi.mocked(phaseDeliveries).mockResolvedValue([]);
  vi.mocked(getBrief).mockRejectedValue(new MimirError('not_found', "MMR-b1 doesn't exist"));
});

/**
 * Render `path` in the shell and wait for `rendered`. Returns the router and
 * every move its memory history makes, from the first load on, in order, as
 * `push` or `replace` and its path. Each case gets its own history and list,
 * so a late move from one case never lands in another's.
 *
 * The moves are recorded by wrapping the history's methods: a subscriber would
 * tell the router a mounted shell loads each move, so a redirect while the
 * router loads, before the shell mounts, would never load.
 */
async function open(path: string, rendered: () => Promise<unknown>) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const moves: string[] = [];
  const push = history.push.bind(history);
  const replace = history.replace.bind(history);
  history.push = (to, ...rest) => {
    moves.push(`push ${to}`);
    push(to, ...rest);
  };
  history.replace = (to, ...rest) => {
    moves.push(`replace ${to}`);
    replace(to, ...rest);
  };
  const { router } = await renderShell(path, quietClient(), history);
  await rendered();
  return { moves, router };
}

describe('a record address with a trailing slash', () => {
  it.each([
    ['delivery', '/p/MMR/d3/', '/p/MMR/d3', 'Deliver the console'],
    ['task', '/p/MMR/417/', '/p/MMR/417', TASK.title],
    ['seed', '/p/MMR/s23/', '/p/MMR/s23', SEED.title],
    ['artifact', '/p/MMR/a9/', '/p/MMR/a9', ARTIFACT.title],
    ['guidance rule', '/p/MMR/g7/', '/p/MMR/g7', 'One board across clients'],
    ['guidance change', '/p/MMR/c1/', '/p/MMR/c1', CHANGE.title],
  ])(
    'renders the %s and replaces its entry with the canonical address once',
    async (_kind, slashed, canonical, title) => {
      const { moves, router } = await open(slashed, async () =>
        screen.findByRole('heading', { level: 1, name: title }),
      );

      await waitFor(() => expect(router.state.location.pathname).toBe(canonical));
      expect(moves).toStrictEqual([`replace ${canonical}`]);
      expect(router.history).toHaveLength(1);
      expect(router.history.location.pathname).toBe(canonical);
    },
  );

  it('renders a brief and replaces its entry with the canonical address once', async () => {
    const { moves, router } = await open('/p/MMR/b1/', async () =>
      screen.findByText(/not found|doesn’t exist|doesn't exist/i),
    );

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/b1'));
    expect(moves).toStrictEqual(['replace /p/MMR/b1']);
    expect(router.history).toHaveLength(1);
  });

  it('keeps the search when it drops the slash', async () => {
    const { moves, router } = await open('/p/MMR/s23/?tab=details', async () =>
      screen.findByRole('heading', { level: 1, name: SEED.title }),
    );

    await waitFor(() => expect(router.state.location.href).toBe('/p/MMR/s23?tab=details'));
    expect(moves).toStrictEqual(['replace /p/MMR/s23?tab=details']);
  });

  it.each([
    ['/p/mmr/G007?tab=history', '/p/MMR/g7?tab=history'],
    ['/p/mmr/C01?mode=review&tab=check', '/p/MMR/c1?mode=review&tab=check'],
    ['/p/MMR/c1?mode=decisions&tab=details', '/p/MMR/c1'],
  ])('settles %s on its canonical address and the search it carries', async (typed, canonical) => {
    const { router } = await open(typed, async () =>
      screen.findByRole('heading', { level: 1, name: /board/u }),
    );
    await waitFor(() => expect(router.state.location.href).toBe(canonical));
  });

  it('moves a non-canonical spelling with a slash in one replace', async () => {
    const { moves, router } = await open('/p/mmr/D003/', async () =>
      screen.findByRole('heading', { level: 1, name: 'Deliver the console' }),
    );

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/d3'));
    expect(moves).toStrictEqual(['replace /p/MMR/d3']);
    expect(router.history).toHaveLength(1);
  });

  it('drops every trailing slash in one replace', async () => {
    const { moves, router } = await open('/p/MMR/d3//', async () =>
      screen.findByRole('heading', { level: 1, name: 'Deliver the console' }),
    );

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/d3'));
    expect(moves).toStrictEqual(['replace /p/MMR/d3']);
    expect(router.history).toHaveLength(1);
  });

  it.each([
    ['the root', '/', 'All projects'],
    ['a canonical record address', '/p/MMR/d3', 'Deliver the console'],
  ])('leaves %s where it is', async (_kind, path, shown) => {
    const { moves, router } = await open(path, async () => screen.findAllByText(shown));

    expect(router.state.location.pathname).toBe(path);
    expect(moves).toStrictEqual([]);
  });

  it('keeps the search and hash when a pushed address has a slash', async () => {
    const { moves, router } = await open('/p/MMR/s23', async () =>
      screen.findByRole('heading', { level: 1, name: SEED.title }),
    );

    act(() => {
      router.history.push('/p/MMR/s23/?tab=details#h');
    });

    await waitFor(() => expect(router.history.location.href).toBe('/p/MMR/s23?tab=details#h'));
    expect(moves).toStrictEqual([
      'push /p/MMR/s23/?tab=details#h',
      'replace /p/MMR/s23?tab=details#h',
    ]);
  });
});

describe('withoutTrailingSlash', () => {
  it.each([
    ['/', '/'],
    ['/a/', '/a'],
    ['//x//', '//x'],
  ])('turns %s into %s', (pathname, expected) => {
    expect(withoutTrailingSlash(pathname)).toBe(expected);
  });
});
