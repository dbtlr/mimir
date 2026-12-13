import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, onTestFinished, vi } from 'vitest';

import { FINISHED_PAGE_SIZE } from '../api/browse-queries';
import { list } from '../api/fns/browse';
import { getNode } from '../api/fns/nodes';
import { tasksRoute } from '../router';
import { failBrowseReads, serveBrowse, serveListSelecting } from './browse-fns';
import { engineTask } from './node-fixtures';
import { renderRoute } from './router';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

beforeEach(() => {
  serveViews();
});

/** A home facet under project MMR; `open` marks the parent as a standing home. */
function home(parentTitle: string, open = false): NonNullable<EngineNode['home']> {
  return {
    parentId: 'MMR-1',
    parentOpenEnded: open ? true : null,
    parentTitle,
    projectKey: 'MMR',
  };
}

/** Five tasks across two projects, deliberately NOT in activity order. */
const rows: EngineNode[] = [
  engineTask({
    home: home('Wire hardening'),
    id: 'MMR-10',
    lede: 'Make the wire honest.',
    status: 'ready',
    title: 'Doctor the wire',
    updatedAt: new Date('2026-06-11T10:00:00.000Z'),
  }),
  engineTask({
    home: home('Storage cutover', true),
    id: 'MMR-12',
    status: 'done',
    summary: 'The schema landed.',
    title: 'Land the schema',
    updatedAt: new Date('2026-06-10T12:00:00.000Z'),
  }),
  engineTask({
    home: home('Storage cutover', true),
    id: 'MMR-11',
    lede: 'The lede wins.',
    status: 'under_review',
    summary: 'The summary loses.',
    title: 'Review the cutover',
    updatedAt: new Date('2026-06-11T11:00:00.000Z'),
  }),
  engineTask({
    home: home('Wire hardening'),
    id: 'MMR-13',
    status: 'abandoned',
    title: 'Old dead end',
    updatedAt: new Date('2026-06-05T12:00:00.000Z'),
  }),
  engineTask({
    home: { ...home('Layer 4'), projectKey: 'NRN' },
    id: 'NRN-4',
    status: 'ready',
    title: 'Hoist the lookup',
    updatedAt: new Date('2026-06-11T12:00:00.000Z'),
  }),
];

function mockApi() {
  serveBrowse({ tasks: rows });
}

/** The window a brief's strip link carries: just after one page time, through the next. */
const STRIP_FROM = '2025-03-01T03:00:00.001Z';
const STRIP_TO = '2025-03-03T08:00:00.000Z';
const STRIP_BOUNDS = `atOrAfter=${STRIP_FROM}&atOrBefore=${STRIP_TO}`;

async function renderTasks(initial = '/p/MMR/tasks') {
  const { router } = await renderRoute(
    [tasksRoute],
    initial,
    new QueryClient({
      defaultOptions: { queries: { refetchInterval: false, retry: false } },
    }),
  );
  return router;
}

const search = (r: Awaited<ReturnType<typeof renderTasks>>) =>
  r.state.location.search as { status?: string; q?: string; show?: string };

/** The task-list reads issued so far, as the `list` inputs they sent. */
const nodeReads = () => vi.mocked(list).mock.calls.map(([{ data }]) => data);

/** The group headings on the page, in order (e.g. `Ready 2`). */
const groupHeadings = () =>
  screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');

/** The card titles inside one group, top to bottom. */
const titlesIn = (heading: string) =>
  within(screen.getByRole('region', { name: heading }))
    .getAllByRole('button', { expanded: false })
    .map((card) => card.textContent);

/** The chip that opens the Filter sheet. */
const filterChip = () => screen.getByRole('button', { name: /^Filter/ });

/** The chip row's buttons, by name, in order. */
const chipNames = () =>
  within(document.querySelector('[data-slot="list-chips"]') as HTMLElement)
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'));

describe('tasksPage (the Tasks list, MMR-454, MMR-724)', () => {
  it('groups live tasks by status in the stated order, folds the finished ones, and reads the live selection with the lede', async () => {
    mockApi();
    await renderTasks();
    await screen.findByText('Doctor the wire');
    expect(groupHeadings()).toStrictEqual(['Under review 1', 'Ready 2', 'Finished 2']);
    // newest activity first inside a group
    expect(titlesIn('Ready 2')).toStrictEqual(['Hoist the lookup', 'Doctor the wire']);
    expect(screen.getByText('5 live tasks')).toBeDefined();
    expect(nodeReads()).toContainEqual({
      facets: ['home', 'lede', 'abandonReason'],
      project: 'MMR',
      status: 'live',
    });
  });

  it('each card states its status and ID, and opens a preview of its facts and the task’s page, with no reason', async () => {
    mockApi();
    // The preview reads the task's record as it opens (MMR-873); every other read answers as before.
    vi.mocked(getNode).mockImplementation(async ({ data }) => {
      const node = rows.find((row) => row.id === data.id);
      return node === undefined
        ? Promise.withResolvers<never>().promise
        : { ...node, annotations: [] };
    });
    onTestFinished(() => {
      vi.mocked(getNode).mockReset();
    });
    const testRouter = await renderTasks();
    const user = userEvent.setup();
    await screen.findByText('Doctor the wire');

    const card = screen.getByRole('button', { name: 'Review the cutover' });
    expect(card).toHaveAccessibleDescription(/^Under review MMR-11/);
    await user.click(card);
    const preview = await screen.findByRole('dialog', { name: 'Review the cutover' });
    // The status line already gives the status and its age; the lede is the task's About (MMR-873).
    expect(within(preview).queryByText(/Last moved/u)).toBeNull();
    expect(within(preview).queryByText('The lede wins.')).toBeNull();
    const parent = await within(preview).findByText('Parent');
    // A relation reads its ID, then its title (DESIGN.md, Relation row).
    expect(parent.nextElementSibling).toHaveTextContent('MMR-1 Storage cutover');
    const open = within(preview).getByRole('link', { name: 'Open MMR-11' });
    expect(open).toHaveAttribute('href', '/p/MMR/11');
    await user.click(open);
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/MMR/11');
    });
  });

  it('a deep-linked status beyond the live ones shows its own removable chip, and removing it returns to every live task', async () => {
    mockApi();
    const testRouter = await renderTasks('/p/MMR/tasks?status=ready,done');
    const user = userEvent.setup();
    await screen.findByText('Doctor the wire');

    expect(nodeReads().some((p) => JSON.stringify(p.status) === '["ready","done"]')).toBe(true);
    expect(screen.getByText('5 tasks')).toBeDefined();
    expect(filterChip()).toHaveAccessibleName('Filter');

    await user.click(screen.getByRole('button', { name: 'Remove Ready, Done' }));
    await waitFor(() => {
      expect(search(testRouter).status).toBeUndefined();
    });
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
  });

  it('a deep-linked live status narrows every live task under Filter, with no chip of its own', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?status=ready');
    await screen.findByText('Doctor the wire');
    expect(nodeReads().some((p) => p.status === 'ready')).toBe(true);
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    expect(filterChip()).toHaveAccessibleName('Filter, 1 applied');
  });

  it('keeps an old Finished link: ?status=terminal filters, folds by day, and windows', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?status=terminal');
    await screen.findByRole('button', { name: 'Remove Finished' });
    expect(nodeReads()).toContainEqual({
      facets: ['home', 'lede', 'abandonReason'],
      limit: FINISHED_PAGE_SIZE,
      project: 'MMR',
      status: 'terminal',
    });
  });

  it('treats an empty status in the URL as every live task with no removable chip', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?status=');
    await screen.findByText('Doctor the wire');
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    expect(nodeReads().some((p) => p.status === 'live')).toBe(true);
  });

  it('survives a numeric status in the URL', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?status=1');
    // `1` is no status, so no task can match it.
    await screen.findByText('No tasks match.');
    expect(screen.getByRole('region', { name: 'Tasks' })).toBeDefined();
  });

  it('removing the status chip hands keyboard focus to the search box', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?status=terminal');
    const user = userEvent.setup();
    await screen.findByText('Land the schema');
    await user.click(screen.getByRole('button', { name: 'Remove Finished' }));
    expect(screen.getByRole('searchbox', { name: 'Search tasks' })).toHaveFocus();
  });

  it('shows the finish-time bounds a link carries as removable chips after Filter', async () => {
    mockApi();
    const user = userEvent.setup();
    const testRouter = await renderTasks(`/p/MMR/tasks?status=done&${STRIP_BOUNDS}`);
    await screen.findByRole('button', { name: 'Remove Done' });
    expect(chipNames()).toStrictEqual([
      'Remove Done',
      'Filter',
      'Remove Since 28 February 2025',
      'Remove Until 3 March 2025',
    ]);
    expect(nodeReads().at(-1)).toMatchObject({
      filters: [
        { field: 'completed_at', op: 'at-or-after', value: STRIP_FROM },
        { field: 'completed_at', op: 'at-or-before', value: STRIP_TO },
      ],
      status: 'done',
    });

    await user.click(screen.getByRole('button', { name: 'Remove Since 28 February 2025' }));
    await waitFor(() => {
      expect(search(testRouter)).toEqual({ atOrBefore: STRIP_TO, status: 'done' });
    });
    expect(screen.getByRole('searchbox', { name: 'Search tasks' })).toHaveFocus();
  });

  it('removing the status chip drops the finish-time bounds, which only finished tasks meet', async () => {
    mockApi();
    const user = userEvent.setup();
    const testRouter = await renderTasks(`/p/MMR/tasks?status=done&${STRIP_BOUNDS}`);
    await user.click(await screen.findByRole('button', { name: 'Remove Done' }));
    await waitFor(() => {
      expect(search(testRouter)).toEqual({});
    });
    expect(chipNames()).toStrictEqual(['Filter']);
    await screen.findByText('Doctor the wire');
  });

  it('labels a deep-linked union and the all selector', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?status=blocked,all');
    await screen.findByText('Doctor the wire');
    expect(screen.getByRole('button', { name: 'Remove Blocked, All' })).toBeDefined();
    expect(nodeReads().some((p) => JSON.stringify(p.status) === '["blocked","all"]')).toBe(true);
  });

  it('asks for no tasks when a deep-linked status names no selector', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?status=ready,new');
    await expect(screen.findByText('No tasks match.')).resolves.toBeDefined();
    expect(nodeReads()).toStrictEqual([]);
  });

  it('restores a deep-linked search and scopes the read to the project in the path', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?q=cutover');
    await screen.findByText('Doctor the wire');

    expect(screen.getByRole('searchbox')).toHaveProperty('value', 'cutover');
    const read = nodeReads().find((p) => p.q === 'cutover');
    expect(read?.project).toBe('MMR');
  });

  it('typing in the search box updates q after the debounce', async () => {
    mockApi();
    const testRouter = await renderTasks();
    const user = userEvent.setup();
    await screen.findByText('Doctor the wire');

    const box = screen.getByRole('searchbox', { name: 'Search tasks' });
    expect(box).toHaveAttribute('placeholder', 'Search titles and IDs');
    await user.type(box, 'wire');
    await waitFor(() => {
      expect(search(testRouter).q).toBe('wire');
    });
    await waitFor(() => {
      expect(nodeReads().some((p) => p.q === 'wire')).toBe(true);
    });
  });

  it('says so when nothing matches', async () => {
    serveBrowse();
    await renderTasks();
    await expect(screen.findByText('No tasks match.')).resolves.toBeDefined();
  });

  it('unreachable with nothing cached keeps the honest error', async () => {
    failBrowseReads(new Error('down'));
    await renderTasks();
    await expect(
      screen.findByText(/Unreachable — is the Mimir host running\?/),
    ).resolves.toBeDefined();
  });
});

describe('tasksPage presets (MMR-724)', () => {
  // Tuesday 24 November 2026, noon in New York, the tests' browser zone: the
  // last seven days run from Wednesday 18 November through today.
  const NOW = Date.parse('2026-11-24T17:00:00.000Z');

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, Record<string, unknown>]>([
    ['in-flight', { status: ['in_progress', 'under_review', 'staged', 'queued'] }],
    ['ready', { filters: [{ field: 'grooming', op: 'eq', value: 'groomed' }], status: 'ready' }],
    ['going-cold', { status: 'live', verdicts: [{ negate: false, verdict: 'stale' }] }],
    [
      'shipped-week',
      {
        filters: [
          { field: 'completed_at', op: 'at-or-after', value: '2026-11-18' },
          { field: 'completed_at', op: 'at-or-before', value: '2026-11-24' },
        ],
        limit: FINISHED_PAGE_SIZE,
        status: 'done',
        timeZone: 'America/New_York',
      },
    ],
  ])('?show=%s sends its own read', async (show, read) => {
    mockApi();
    await renderTasks(`/p/MMR/tasks?show=${show}`);
    await waitFor(() => {
      expect(nodeReads()).toContainEqual({
        facets: ['home', 'lede', 'abandonReason'],
        project: 'MMR',
        ...read,
      });
    });
  });

  it.each([
    ['in-flight', 'In flight'],
    ['ready', 'Ready to start'],
    ['going-cold', 'Going cold'],
    ['shipped-week', 'Shipped, last 7 days'],
  ])('?show=%s shows its chip, and removing it returns to every live task', async (show, label) => {
    mockApi();
    const testRouter = await renderTasks(`/p/MMR/tasks?show=${show}`);
    const user = userEvent.setup();
    const chip = await screen.findByRole('button', { name: `Remove ${label}` });
    expect(chip).toHaveTextContent(label);

    await user.click(chip);
    await waitFor(() => {
      expect(search(testRouter).show).toBeUndefined();
    });
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    await waitFor(() => {
      expect(nodeReads().at(-1)).toStrictEqual({
        facets: ['home', 'lede', 'abandonReason'],
        project: 'MMR',
        status: 'live',
      });
    });
    expect(screen.getByRole('searchbox', { name: 'Search tasks' })).toHaveFocus();
  });

  it('ignores a show value that names no preset, as every live task', async () => {
    mockApi();
    await renderTasks('/p/MMR/tasks?show=someday');
    await screen.findByText('Doctor the wire');
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
    expect(nodeReads()).toContainEqual({
      facets: ['home', 'lede', 'abandonReason'],
      project: 'MMR',
      status: 'live',
    });
  });

  it('marks each going-cold card stale', async () => {
    serveBrowse({ tasks: [engineTask({ id: 'MMR-42', status: 'ready', title: 'Left alone' })] });
    await renderTasks('/p/MMR/tasks?show=going-cold');
    const card = (await screen.findByRole('button', { name: 'Left alone' })).closest(
      '[data-slot="feed-card"]',
    ) as HTMLElement;
    expect(within(card).getByText('⧗ stale')).toBeVisible();
  });

  it('lists a queued task under in flight, as Home’s Now counts it', async () => {
    serveListSelecting([
      engineTask({ id: 'MMR-40', lifecycle: 'in_progress', status: 'in_progress' }),
      engineTask({ id: 'MMR-43', status: 'queued', title: 'Reserved for a run' }),
      engineTask({ id: 'MMR-44', status: 'ready' }),
    ]);
    await renderTasks('/p/MMR/tasks?show=in-flight');
    await expect(screen.findByText('2 tasks in flight')).resolves.toBeVisible();
    expect(groupHeadings()).toStrictEqual(['In progress 1', 'Queued 1']);
    expect(titlesIn('Queued 1')).toStrictEqual(['Reserved for a run']);
  });

  it('says what the count line counts for each preset', async () => {
    serveBrowse({
      tasks: [
        engineTask({ id: 'MMR-40', lifecycle: 'in_progress', status: 'in_progress' }),
        engineTask({ id: 'MMR-41', status: 'under_review' }),
      ],
    });
    await renderTasks('/p/MMR/tasks?show=in-flight');
    await expect(screen.findByText('2 tasks in flight')).resolves.toBeVisible();
  });
});

describe('tasksPage Sort (MMR-724)', () => {
  /** Four ready tasks, listed out of every order the sorts give. */
  const ready = [
    engineTask({
      id: 'MMR-80',
      priority: 'p1',
      status: 'ready',
      title: 'Older p1',
      updatedAt: new Date('2026-06-11T10:00:00.000Z'),
    }),
    engineTask({
      id: 'MMR-81',
      status: 'ready',
      title: 'No priority',
      updatedAt: new Date('2026-06-11T12:00:00.000Z'),
    }),
    engineTask({
      id: 'MMR-82',
      priority: 'p0',
      status: 'ready',
      title: 'Oldest p0',
      updatedAt: new Date('2026-06-11T09:00:00.000Z'),
    }),
    engineTask({
      id: 'MMR-83',
      priority: 'p1',
      status: 'ready',
      title: 'Newer p1',
      updatedAt: new Date('2026-06-11T11:00:00.000Z'),
    }),
  ];

  it.each([
    ['', ['No priority', 'Newer p1', 'Older p1', 'Oldest p0']],
    ['?sort=oldest', ['Oldest p0', 'Older p1', 'Newer p1', 'No priority']],
    ['?sort=priority', ['Oldest p0', 'Newer p1', 'Older p1', 'No priority']],
  ])('orders a group by the URL’s sort%s', async (query, titles) => {
    serveBrowse({ tasks: ready });
    await renderTasks(`/p/MMR/tasks${query}`);
    await screen.findByText('Oldest p0');
    expect(titlesIn('Ready 4')).toStrictEqual(titles);
  });

  it('applies a sort from the sheet, counted under Filter', async () => {
    serveBrowse({ tasks: ready });
    const testRouter = await renderTasks();
    const user = userEvent.setup();
    await screen.findByText('Oldest p0');
    await user.click(filterChip());
    const sheet = await screen.findByRole('dialog', { name: 'Filter tasks' });
    const sorts = within(sheet).getByRole('radiogroup', { name: 'Sort' });
    await user.click(within(sorts).getByRole('radio', { name: 'Priority' }));
    await user.click(within(sheet).getByRole('button', { name: /^Show / }));
    await waitFor(() => {
      expect(search(testRouter)).toEqual({ sort: 'priority' });
    });
    expect(titlesIn('Ready 4')).toStrictEqual(['Oldest p0', 'Newer p1', 'Older p1', 'No priority']);
    expect(filterChip()).toHaveAccessibleName('Filter, 1 applied');
  });
});

/** One group's rows, each its cells' text in order, as read (hidden names left out). */
const rowsIn = (heading: string) =>
  within(within(screen.getByRole('region', { name: heading })).getByRole('list'))
    .getAllByRole('listitem')
    .map((row) => {
      const read = row.cloneNode(true) as HTMLElement;
      for (const hidden of read.querySelectorAll('[hidden]')) {
        hidden.remove();
      }
      return read.textContent;
    });

describe('tasksPage desktop table (ADR 0050, MMR-971 refinement)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(getNode).mockReset();
  });

  it('lists each status group as aligned rows under one caption row, with no cards', async () => {
    stubViewport('desktop');
    mockApi();
    await renderTasks();
    await screen.findByText('Doctor the wire');
    expect(groupHeadings()).toStrictEqual(['Under review 1', 'Ready 2', 'Finished 2']);
    expect(document.querySelectorAll('[data-slot="feed-card"]')).toHaveLength(0);
    // The captions name the columns once; each row names its own cells.
    const captions = document.querySelectorAll('[data-slot="feed-table-captions"]');
    expect(captions).toHaveLength(1);
    expect(captions[0]).toHaveAttribute('aria-hidden', 'true');
    expect(captions[0]?.textContent).toBe('IDTaskParentStatusUpdated');
    expect(titlesIn('Ready 2')).toStrictEqual(['Hoist the lookup', 'Doctor the wire']);
    expect(rowsIn('Ready 2')[1]).toMatch(
      /^MMR-10Doctor the wireParent Wire hardeningReadyUpdated \S+$/u,
    );
    // The ID and the parent are real links that act on their own.
    const row = screen
      .getByRole('button', { name: 'Doctor the wire' })
      .closest('li') as HTMLElement;
    expect(within(row).getByRole('link', { name: 'Open MMR-10' })).toHaveAttribute(
      'href',
      '/p/MMR/10',
    );
    expect(within(row).getByRole('link', { name: 'Wire hardening' })).toHaveAttribute(
      'href',
      '/p/MMR/1',
    );
    // Finished work keeps its day folds.
    expect(screen.getByRole('region', { name: 'Finished 2' })).toBeVisible();
  });

  it('a row opens the existing preview and holds the selected marker while it is open', async () => {
    stubViewport('desktop');
    mockApi();
    vi.mocked(getNode).mockImplementation(async ({ data }) => {
      const node = rows.find((row) => row.id === data.id);
      return node === undefined
        ? Promise.withResolvers<never>().promise
        : { ...node, annotations: [] };
    });
    await renderTasks();
    const user = userEvent.setup();
    const target = await screen.findByRole('button', { name: 'Review the cutover' });
    expect(target).toHaveAccessibleDescription(/^MMR-11 Under review$/u);
    const row = target.closest('li') as HTMLElement;
    expect(row).not.toHaveAttribute('data-selected');
    await user.click(target);
    const preview = await screen.findByRole('dialog', { name: 'Review the cutover' });
    expect(row).toHaveAttribute('data-selected');
    expect(target).toHaveAttribute('aria-expanded', 'true');
    expect(within(preview).getByRole('link', { name: 'Open MMR-11' })).toHaveAttribute(
      'href',
      '/p/MMR/11',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(row).not.toHaveAttribute('data-selected');
  });

  it('puts the search in one compact toolbar with the chips, while a phone keeps its own row', async () => {
    const resize = stubViewport('desktop');
    serveBrowse({ tasks: rows });
    await renderTasks('/p/MMR/tasks?show=in-flight');
    const toolbar = await waitFor(
      () => document.querySelector('[data-slot="list-toolbar"]') as HTMLElement,
    );
    expect(within(toolbar).getByRole('searchbox', { name: 'Search tasks' })).toBeDefined();
    expect(within(toolbar).getByRole('button', { name: 'Remove In flight' })).toBeDefined();
    expect(within(toolbar).getByRole('button', { name: /^Filter/ })).toBeDefined();

    resize('phone');
    expect(document.querySelector('[data-slot="list-toolbar"]')).toBeNull();
    expect(document.querySelector('[data-slot="feed-table"]')).toBeNull();
    expect(screen.getByRole('searchbox', { name: 'Search tasks' })).toBeDefined();
  });

  it('a phone keeps the card stack and never draws the table', async () => {
    stubViewport('phone');
    mockApi();
    await renderTasks();
    await screen.findByText('Doctor the wire');
    expect(document.querySelector('[data-slot="feed-table"]')).toBeNull();
    expect(document.querySelectorAll('[data-slot="feed-card"]')).toHaveLength(3);
  });

  it('a task without a parent leaves its parent cell empty, and the empty list draws no table', async () => {
    stubViewport('desktop');
    serveBrowse({
      tasks: [engineTask({ home: undefined, id: 'MMR-50', status: 'ready', title: 'Loose task' })],
    });
    await renderTasks();
    await screen.findByText('Loose task');
    expect(rowsIn('Ready 1')[0]).toMatch(/^MMR-50Loose taskReadyUpdated \S+$/u);

    serveBrowse();
    await userEvent.setup().type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'zzz');
    await expect(screen.findByText('No tasks match.')).resolves.toBeVisible();
    expect(document.querySelector('[data-slot="feed-table"]')).toBeNull();
  });
});
