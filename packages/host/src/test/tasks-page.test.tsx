import type { EngineNode } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, onTestFinished, vi } from 'vitest';

import { FINISHED_PAGE_SIZE } from '../api/browse-queries';
import { list } from '../api/fns/browse';
import { done, getNode, returnTask, stage } from '../api/fns/nodes';
import { create, tree } from '../api/fns/shell';
import { tasksRoute } from '../router';
import { failBrowseReads, serveBrowse, serveListSelecting } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineContainer, engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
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

const quietClient = () =>
  new QueryClient({
    defaultOptions: { queries: { refetchInterval: false, retry: false } },
  });

async function renderTasks(initial = '/p/MMR/tasks', client = quietClient()) {
  const { router } = await renderRoute([tasksRoute], initial, client);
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
    expect(within(card).getByText('Stale')).toBeVisible();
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

describe('tasksPage Sort (MMR-724, MMR-944)', () => {
  /** Four ready tasks, listed in rank order as the read lists them, out of every order the other sorts give. */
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
    ['?sort=next', ['Older p1', 'No priority', 'Oldest p0', 'Newer p1']],
    ['?show=ready', ['Older p1', 'No priority', 'Oldest p0', 'Newer p1']],
    ['?show=ready&sort=recent', ['No priority', 'Newer p1', 'Older p1', 'Oldest p0']],
  ])('orders a group by the URL’s sort%s', async (query, titles) => {
    serveBrowse({ tasks: ready });
    await renderTasks(`/p/MMR/tasks${query}`);
    await screen.findByText('Oldest p0');
    expect(titlesIn('Ready 4')).toStrictEqual(titles);
  });

  it('keeps a group with no rank in Recent’s order under Up next', async () => {
    serveBrowse({
      tasks: [
        engineTask({
          id: 'MMR-90',
          status: 'under_review',
          title: 'Older review',
          updatedAt: new Date('2026-06-11T09:00:00.000Z'),
        }),
        engineTask({
          id: 'MMR-91',
          status: 'under_review',
          title: 'Newer review',
          updatedAt: new Date('2026-06-11T12:00:00.000Z'),
        }),
        ...ready,
      ],
    });
    await renderTasks('/p/MMR/tasks?sort=next');
    await screen.findByText('Older review');
    expect(titlesIn('Under review 2')).toStrictEqual(['Newer review', 'Older review']);
    expect(titlesIn('Ready 4')).toStrictEqual(['Older p1', 'No priority', 'Oldest p0', 'Newer p1']);
  });

  it('offers Up next, Recent, Priority, and Oldest, opening Ready to start on Up next and leaving its default out of the URL', async () => {
    serveBrowse({ tasks: ready });
    const testRouter = await renderTasks('/p/MMR/tasks?show=ready');
    const user = userEvent.setup();
    await screen.findByText('Oldest p0');
    await user.click(filterChip());
    const sheet = await screen.findByRole('dialog', { name: 'Filter tasks' });
    const sorts = within(sheet).getByRole('radiogroup', { name: 'Sort' });
    expect(
      within(sorts)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toStrictEqual(['Up next', 'Recent', 'Priority', 'Oldest']);
    expect(within(sorts).getByRole('radio', { name: 'Up next' })).toBeChecked();
    expect(filterChip()).toHaveAccessibleName('Filter');

    await user.click(within(sorts).getByRole('radio', { name: 'Recent' }));
    await user.click(within(sheet).getByRole('button', { name: /^Show / }));
    await waitFor(() => {
      expect(search(testRouter)).toEqual({ show: 'ready', sort: 'recent' });
    });
    expect(filterChip()).toHaveAccessibleName('Filter, 1 applied');
  });

  it('writes Up next to the URL on a view that defaults to Recent', async () => {
    serveBrowse({ tasks: ready });
    const testRouter = await renderTasks();
    const user = userEvent.setup();
    await screen.findByText('Oldest p0');
    await user.click(filterChip());
    const sheet = await screen.findByRole('dialog', { name: 'Filter tasks' });
    const sorts = within(sheet).getByRole('radiogroup', { name: 'Sort' });
    await user.click(within(sorts).getByRole('radio', { name: 'Up next' }));
    await user.click(within(sheet).getByRole('button', { name: /^Show / }));
    await waitFor(() => {
      expect(search(testRouter)).toEqual({ sort: 'next' });
    });
    expect(titlesIn('Ready 4')).toStrictEqual(['Older p1', 'No priority', 'Oldest p0', 'Newer p1']);
  });

  it('moves a sort left at its view’s default to the new view’s default when Show changes', async () => {
    serveBrowse({ tasks: ready });
    const testRouter = await renderTasks('/p/MMR/tasks?show=ready');
    const user = userEvent.setup();
    await screen.findByText('Oldest p0');
    await user.click(filterChip());
    const sheet = await screen.findByRole('dialog', { name: 'Filter tasks' });
    await user.click(within(sheet).getByRole('radio', { name: 'Every live task' }));
    expect(
      within(within(sheet).getByRole('radiogroup', { name: 'Sort' })).getByRole('radio', {
        name: 'Recent',
      }),
    ).toBeChecked();
    await user.click(within(sheet).getByRole('button', { name: /^Show / }));
    await waitFor(() => {
      expect(search(testRouter)).toEqual({});
    });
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

/** The desktop table's rows, each its cells' text in order, as read (hidden names left out). */
const tableRows = () =>
  within(document.querySelector('[data-slot="feed-table"]') as HTMLElement)
    .getAllByRole('listitem')
    .map((row) => {
      const read = row.cloneNode(true) as HTMLElement;
      for (const hidden of read.querySelectorAll('[hidden]')) {
        hidden.remove();
      }
      return read.textContent;
    });

/** The row whose title button is named `title`. */
const rowOf = (title: string) =>
  screen.getByRole('button', { name: title }).closest('li') as HTMLElement;

/** The desktop inspector, a non-modal region named by its task. */
const inspector = (title: string) => screen.findByRole('complementary', { name: title });

/** Serve each task's record reads (the node and its notes), by ID, from `rows`, held until its ID is released. */
function holdRecordReads() {
  const held = new Map<string, PromiseWithResolvers<void>>();
  const gate = (id: string) => {
    const known = held.get(id) ?? Promise.withResolvers<void>();
    held.set(id, known);
    return known;
  };
  vi.mocked(getNode).mockImplementation(async ({ data }) => {
    const node = rows.find((row) => row.id === data.id);
    if (node === undefined) {
      return Promise.withResolvers<never>().promise;
    }
    await gate(data.id).promise;
    return { ...node, annotations: [], summary: `Summary of ${node.id}` };
  });
  return (id: string) => {
    gate(id).resolve();
  };
}

describe('tasksPage desktop table and inspector (ADR 0050, MMR-971 and MMR-972 refinements)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(getNode).mockReset();
  });

  it('lists live tasks as one table in status order with captions once, and keeps the finished folds', async () => {
    stubViewport('desktop');
    mockApi();
    await renderTasks();
    await screen.findByText('Doctor the wire');
    // One table, no status headings over its rows: the Status column says it.
    expect(groupHeadings()).toStrictEqual(['Finished 2']);
    expect(document.querySelectorAll('[data-slot="feed-table"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-slot="feed-card"]')).toHaveLength(0);
    const captions = document.querySelectorAll('[data-slot="feed-table-captions"]');
    expect(captions).toHaveLength(1);
    expect(captions[0]).toHaveAttribute('aria-hidden', 'true');
    expect(captions[0]?.textContent).toBe('IDTaskParentStatusUpdated');
    // Status order first (Under review before Ready), the sort within it (most recent first).
    const read = tableRows();
    expect(read).toHaveLength(3);
    expect(read[0]).toMatch(/^MMR-11Review the cutover/u);
    expect(read[1]).toMatch(/^NRN-4Hoist the lookup/u);
    expect(read[2]).toMatch(/^MMR-10Doctor the wireParent Wire hardeningReadyUpdated \S+$/u);
    const row = rowOf('Doctor the wire');
    expect(within(row).getByRole('link', { name: 'Open MMR-10' })).toHaveAttribute(
      'href',
      '/p/MMR/10',
    );
    expect(within(row).getByRole('link', { name: 'Wire hardening' })).toHaveAttribute(
      'href',
      '/p/MMR/1',
    );
    expect(screen.getByRole('region', { name: 'Finished 2' })).toBeVisible();
  });

  it('a row inspects its task beside the list without a dialog, and another row switches it in place', async () => {
    stubViewport('desktop');
    mockApi();
    const release = holdRecordReads();
    await renderTasks();
    const user = userEvent.setup();
    const target = await screen.findByRole('button', { name: 'Review the cutover' });
    expect(target).toHaveAccessibleDescription(/^MMR-11 Under review$/u);
    await user.click(target);
    const panel = await inspector('Review the cutover');
    expect(screen.queryByRole('dialog')).toBeNull();
    // Non-modal: nothing on the page goes inert, and focus stays on the row.
    expect(document.querySelector('[inert]')).toBeNull();
    expect(target).toHaveFocus();
    expect(rowOf('Review the cutover')).toHaveAttribute('data-selected');
    expect(target).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel).getByRole('link', { name: 'Open task MMR-11' })).toHaveAttribute(
      'href',
      '/p/MMR/11',
    );
    expect(within(panel).getByText('In Storage cutover')).toBeDefined();
    expect(within(panel).getByRole('status')).toHaveTextContent('Loading this task’s details.');
    release('MMR-11');
    await within(panel).findByText('Summary of MMR-11');

    await user.click(screen.getByRole('button', { name: 'Doctor the wire' }));
    await inspector('Doctor the wire');
    expect(screen.queryByRole('complementary', { name: 'Review the cutover' })).toBeNull();
    expect(rowOf('Review the cutover')).not.toHaveAttribute('data-selected');
    expect(rowOf('Doctor the wire')).toHaveAttribute('data-selected');
  });

  it('only the last selection shows when record reads return out of order', async () => {
    stubViewport('desktop');
    mockApi();
    const release = holdRecordReads();
    await renderTasks();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Review the cutover' }));
    await user.click(screen.getByRole('button', { name: 'Hoist the lookup' }));
    await user.click(screen.getByRole('button', { name: 'Doctor the wire' }));
    const panel = await inspector('Doctor the wire');
    release('MMR-10');
    await within(panel).findByText('Summary of MMR-10');
    release('MMR-11');
    release('NRN-4');
    // Each selection read its node and its notes.
    await waitFor(() => {
      expect(vi.mocked(getNode).mock.calls.length).toBeGreaterThanOrEqual(6);
    });
    expect(screen.getAllByRole('complementary')).toHaveLength(1);
    expect(within(panel).queryByText(/Summary of (MMR-11|NRN-4)/u)).toBeNull();
    expect(within(panel).getByRole('heading', { name: 'Doctor the wire' })).toBeDefined();
  });

  it('Escape and Close put the inspector away, keep the selection, and return focus to its row', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks('/p/MMR/tasks?q=the&sort=oldest');
    const user = userEvent.setup();
    const target = await screen.findByRole('button', { name: 'Doctor the wire' });
    await user.click(target);
    const panel = await inspector('Doctor the wire');
    await user.click(within(panel).getByRole('button', { name: 'Close inspector' }));
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    expect(target).toHaveFocus();
    expect(rowOf('Doctor the wire')).toHaveAttribute('data-selected');
    expect(target).toHaveAttribute('aria-current', 'true');
    expect(target).toHaveAttribute('aria-expanded', 'false');
    expect(search(router)).toEqual({ q: 'the', sort: 'oldest' });

    // The toggle shows the same task again; Escape from inside the panel closes it.
    const toggle = screen.getByRole('button', { name: 'Inspector' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    const again = await inspector('Doctor the wire');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    within(again).getByRole('link', { name: 'Open task MMR-10' }).focus();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    expect(target).toHaveFocus();
    expect(rowOf('Doctor the wire')).toHaveAttribute('data-selected');
  });

  it('the toggle inspects the first task when nothing is selected, and hides the inspector again', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    await renderTasks();
    const user = userEvent.setup();
    await screen.findByText('Doctor the wire');
    const toggle = screen.getByRole('button', { name: 'Inspector' });
    await user.click(toggle);
    await inspector('Review the cutover');
    expect(rowOf('Review the cutover')).toHaveAttribute('data-selected');
    await user.click(toggle);
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    expect(rowOf('Review the cutover')).toHaveAttribute('data-selected');
  });

  it('a plain click on the ID inspects; a modified click leaves it to the link', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks();
    const user = userEvent.setup();
    const id = await screen.findByRole('link', { name: 'Open MMR-10' });
    // Check that the app leaves the click to the browser before stopping jsdom's navigation.
    let leftToBrowser = false;
    const cancelNavigation = (event: MouseEvent) => {
      leftToBrowser = !event.defaultPrevented;
      event.preventDefault();
    };
    await user.keyboard('{Control>}');
    globalThis.addEventListener('click', cancelNavigation);
    try {
      await user.click(id);
    } finally {
      globalThis.removeEventListener('click', cancelNavigation);
    }
    await user.keyboard('{/Control}');
    expect(leftToBrowser).toBe(true);
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(router.state.location.pathname).toBe('/p/MMR/tasks');
    await user.click(id);
    await inspector('Doctor the wire');
    expect(router.state.location.pathname).toBe('/p/MMR/tasks');
    // The parent is its own link: it navigates and does not inspect.
    await user.click(
      within(rowOf('Review the cutover')).getByRole('link', { name: 'Storage cutover' }),
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/1');
    });
  });

  it('the Sort control offers the list’s sorts and applies one at once', async () => {
    stubViewport('desktop');
    mockApi();
    const router = await renderTasks();
    const user = userEvent.setup();
    await screen.findByText('Doctor the wire');
    await user.click(screen.getByRole('button', { name: 'Sort: Recent' }));
    const oldest = await screen.findByRole('menuitemradio', { name: 'Oldest' });
    expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toStrictEqual([
      'Up next',
      'Recent',
      'Priority',
      'Oldest',
    ]);
    expect(screen.getByRole('menuitemradio', { name: 'Recent' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.click(oldest);
    await waitFor(() => {
      expect(search(router)).toEqual({ sort: 'oldest' });
    });
    expect(tableRows()[1]).toMatch(/^MMR-10Doctor the wire/u);
  });

  it('the Sort control opens with the highlight on the checked sort, by pointer or keyboard', async () => {
    stubViewport('desktop');
    mockApi();
    await renderTasks('/p/MMR/tasks?sort=priority');
    const user = userEvent.setup();
    await screen.findByText('Doctor the wire');
    const trigger = screen.getByRole('button', { name: 'Sort: Priority' });
    await user.click(trigger);
    const priority = await screen.findByRole('menuitemradio', { name: 'Priority' });
    await waitFor(() => {
      expect(priority).toHaveFocus();
    });
    expect(priority).toHaveAttribute('data-highlighted');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(trigger).toHaveFocus();
    });

    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(screen.getByRole('menuitemradio', { name: 'Priority' })).toHaveFocus();
    });
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitemradio', { name: 'Oldest' })).toHaveFocus();
  });

  it('the Sort control opens on Ready to start’s Up next, and choosing Recent there writes it', async () => {
    stubViewport('desktop');
    mockApi();
    const router = await renderTasks('/p/MMR/tasks?show=ready');
    const user = userEvent.setup();
    await screen.findByText('Doctor the wire');
    await user.click(screen.getByRole('button', { name: 'Sort: Up next' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Recent' }));
    await waitFor(() => {
      expect(search(router)).toEqual({ show: 'ready', sort: 'recent' });
    });
  });

  it('puts the search, chips, Sort and the inspector toggle in one toolbar, while a phone keeps its own rows', async () => {
    const resize = stubViewport('desktop');
    serveBrowse({ tasks: rows });
    await renderTasks('/p/MMR/tasks?show=in-flight');
    const toolbar = await waitFor(
      () => document.querySelector('[data-slot="list-toolbar"]') as HTMLElement,
    );
    expect(within(toolbar).getByRole('searchbox', { name: 'Search tasks' })).toBeDefined();
    expect(within(toolbar).getByRole('button', { name: 'Remove In flight' })).toBeDefined();
    expect(within(toolbar).getByRole('button', { name: /^Filter/ })).toBeDefined();
    expect(within(toolbar).getByRole('button', { name: /^Sort/ })).toBeDefined();
    expect(within(toolbar).getByRole('button', { name: 'Inspector' })).toBeDefined();

    resize('phone');
    expect(document.querySelector('[data-slot="list-toolbar"]')).toBeNull();
    expect(document.querySelector('[data-slot="feed-table"]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Inspector' })).toBeNull();
    expect(screen.getByRole('searchbox', { name: 'Search tasks' })).toBeDefined();
  });

  it('a phone keeps the card stack, its status groups and the preview sheet', async () => {
    stubViewport('phone');
    mockApi();
    holdRecordReads();
    await renderTasks();
    await screen.findByText('Doctor the wire');
    expect(document.querySelector('[data-slot="feed-table"]')).toBeNull();
    expect(document.querySelectorAll('[data-slot="feed-card"]')).toHaveLength(3);
    expect(groupHeadings()).toStrictEqual(['Under review 1', 'Ready 2', 'Finished 2']);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Doctor the wire' }));
    await expect(screen.findByRole('dialog', { name: 'Doctor the wire' })).resolves.toBeDefined();
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('a task without a parent leaves its parent cell empty, and the empty list draws no table', async () => {
    stubViewport('desktop');
    serveBrowse({
      tasks: [engineTask({ home: undefined, id: 'MMR-50', status: 'ready', title: 'Loose task' })],
    });
    await renderTasks();
    await screen.findByText('Loose task');
    expect(tableRows()[0]).toMatch(/^MMR-50Loose taskReadyUpdated \S+$/u);

    serveBrowse();
    await userEvent.setup().type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'zzz');
    await expect(screen.findByText('No tasks match.')).resolves.toBeVisible();
    expect(document.querySelector('[data-slot="feed-table"]')).toBeNull();
  });
});

/** The history entries the router has, and where it is among them. */
const entries = (r: Awaited<ReturnType<typeof renderTasks>>) => ({
  at: (r.history.location.state as { __TSR_index: number }).__TSR_index,
  length: r.history.length,
});

async function hideInspectedTask() {
  stubViewport('desktop');
  mockApi();
  holdRecordReads();
  const router = await renderTasks();
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Hoist the lookup' }));
  await inspector('Hoist the lookup');
  serveBrowse({ tasks: rows.filter((row) => row.title.includes('r')) });
  await user.type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'r');
  await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
  await screen.findByRole('button', { name: 'Doctor the wire' });
  return { router, user };
}

describe('tasksPage desktop record navigation (ADR 0050, MMR-973 refinement)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(getNode).mockReset();
  });

  it('↑ and ↓ move the selection by task and update an open inspector, without history or a closed panel opening', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks('/p/MMR/tasks?q=o');
    const user = userEvent.setup();
    const first = await screen.findByRole('button', { name: 'Review the cutover' });
    const before = entries(router);
    await user.click(first);
    await inspector('Review the cutover');
    await user.keyboard('{ArrowDown}');
    await inspector('Hoist the lookup');
    expect(screen.getByRole('button', { name: 'Hoist the lookup' })).toHaveFocus();
    expect(rowOf('Hoist the lookup')).toHaveAttribute('data-selected');
    expect(rowOf('Review the cutover')).not.toHaveAttribute('data-selected');
    await user.keyboard('{ArrowDown}');
    await inspector('Doctor the wire');
    // The last row keeps the selection; the first row's ↑ too.
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Doctor the wire' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    await inspector('Hoist the lookup');

    // Closed, the panel stays closed while the selection moves.
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('button', { name: 'Review the cutover' })).toHaveFocus();
    expect(rowOf('Review the cutover')).toHaveAttribute('data-selected');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('button', { name: 'Review the cutover' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(entries(router)).toStrictEqual(before);
    expect(router.state.location.href).toBe('/p/MMR/tasks?q=o');
  });

  it('moving away from a filtered-out task keeps the inspector closed', async () => {
    const { user } = await hideInspectedTask();
    screen.getByRole('button', { name: 'Review the cutover' }).focus();
    await user.keyboard('{ArrowDown}');
    expect(rowOf('Doctor the wire')).toHaveAttribute('data-selected');
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('Back after double-clicking another task keeps a hidden inspector closed', async () => {
    const { router, user } = await hideInspectedTask();
    await user.dblClick(screen.getByRole('button', { name: 'Doctor the wire' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/10'));
    router.history.back();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Doctor the wire' })).toHaveFocus(),
    );
    expect(rowOf('Doctor the wire')).toHaveAttribute('data-selected');
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('arrows in the search, on a parent link or with a modifier leave the selection alone', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    await renderTasks();
    const user = userEvent.setup();
    const first = await screen.findByRole('button', { name: 'Review the cutover' });
    await user.click(first);
    await inspector('Review the cutover');
    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(rowOf('Review the cutover')).toHaveAttribute('data-selected');
    const parent = within(rowOf('Review the cutover')).getByRole('link', {
      name: 'Storage cutover',
    });
    parent.focus();
    await user.keyboard('{ArrowDown}');
    expect(parent).toHaveFocus();
    const searchbox = screen.getByRole('searchbox', { name: 'Search tasks' });
    searchbox.focus();
    await user.keyboard('{ArrowDown}');
    expect(searchbox).toHaveFocus();
    expect(rowOf('Review the cutover')).toHaveAttribute('data-selected');
    expect(screen.getByRole('complementary', { name: 'Review the cutover' })).toBeDefined();
  });

  it('Enter on a row opens its record once, and Back restores the selection, the closed panel and focus', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks('/p/MMR/tasks?sort=oldest');
    const user = userEvent.setup();
    const target = await screen.findByRole('button', { name: 'Hoist the lookup' });
    await user.click(target);
    await inspector('Hoist the lookup');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    const before = entries(router);
    // Opening from the already selected row with the panel closed.
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/NRN/4');
    });
    expect(entries(router)).toStrictEqual({ at: before.at + 1, length: before.length + 1 });

    router.history.back();
    const again = await screen.findByRole('button', { name: 'Hoist the lookup' });
    expect(router.state.location.href).toBe('/p/MMR/tasks?sort=oldest');
    expect(rowOf('Hoist the lookup')).toHaveAttribute('data-selected');
    expect(screen.queryByRole('complementary')).toBeNull();
    await waitFor(() => {
      expect(again).toHaveFocus();
    });
    // The selection is live again: ↑ moves it on (it is last, oldest first) without opening the panel.
    await user.keyboard('{ArrowUp}');
    expect(rowOf('Doctor the wire')).toHaveAttribute('data-selected');
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('a double-click on a row or its ID opens one record, and Back keeps the panel as the double-click found it', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks();
    const user = userEvent.setup();
    const target = await screen.findByRole('button', { name: 'Doctor the wire' });
    const before = entries(router);
    // From a closed panel: its first press inspects, and Back comes back closed.
    await user.dblClick(target);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/10');
    });
    expect(entries(router)).toStrictEqual({ at: before.at + 1, length: before.length + 1 });
    router.history.back();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Doctor the wire' })).toHaveFocus();
    });
    expect(rowOf('Doctor the wire')).toHaveAttribute('data-selected');
    expect(screen.queryByRole('complementary')).toBeNull();

    // From an open panel on another row: Back shows the opened row there.
    await user.click(screen.getByRole('button', { name: 'Hoist the lookup' }));
    await inspector('Hoist the lookup');
    const id = within(rowOf('Review the cutover')).getByRole('link', { name: 'Open MMR-11' });
    await user.dblClick(id);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/11');
    });
    expect(entries(router)).toStrictEqual({ at: before.at + 1, length: before.length + 1 });
    router.history.back();
    await inspector('Review the cutover');
    await waitFor(() => {
      expect(
        within(rowOf('Review the cutover')).getByRole('link', { name: 'Open MMR-11' }),
      ).toHaveFocus();
    });
  });

  it('Open task, Enter on the ID and the parent link each keep the list for Back', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks('/p/MMR/tasks?q=the');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Doctor the wire' }));
    const panel = await inspector('Doctor the wire');
    await user.click(within(panel).getByRole('link', { name: 'Open task MMR-10' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/10');
    });
    router.history.back();
    const again = await inspector('Doctor the wire');
    await waitFor(() => {
      expect(within(again).getByRole('link', { name: 'Open task MMR-10' })).toHaveFocus();
    });

    // The ID from the keyboard follows its link.
    within(rowOf('Review the cutover')).getByRole('link', { name: 'Open MMR-11' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/11');
    });
    router.history.back();
    await inspector('Doctor the wire');
    await waitFor(() => {
      expect(
        within(rowOf('Review the cutover')).getByRole('link', { name: 'Open MMR-11' }),
      ).toHaveFocus();
    });

    await user.click(
      within(rowOf('Doctor the wire')).getByRole('link', { name: 'Wire hardening' }),
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/1');
    });
    router.history.back();
    await inspector('Doctor the wire');
    expect(router.state.location.href).toBe('/p/MMR/tasks?q=the');
  });

  it('a finished row keeps the list for Back: the inspection, the folds it opened and focus (MMR-1017)', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks('/p/MMR/tasks?status=all');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Hoist the lookup' }));
    await inspector('Hoist the lookup');
    // The older day starts closed; open it and leave by its row.
    const older = screen.getByRole('button', { name: /5 June/ });
    expect(older).toHaveAttribute('aria-expanded', 'false');
    await user.click(older);
    await user.click(screen.getByRole('link', { name: /Old dead end/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/13');
    });

    router.history.back();
    await inspector('Hoist the lookup');
    expect(screen.getByRole('button', { name: /5 June/ })).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => {
      expect(screen.getByRole('link', { name: /Old dead end/ })).toHaveFocus();
    });

    // Changing filters must also discard the restored folds, even on this same route.
    await act(() => router.navigate({ href: '/p/MMR/tasks?status=ready', replace: true }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /5 June/ })).toBeNull());
    await act(() => router.navigate({ href: '/p/MMR/tasks?status=all', replace: true }));
    const freshDay = await screen.findByRole('button', { name: /5 June/ });
    expect(freshDay).toHaveAttribute('aria-expanded', 'false');

    // The entry consumed what it kept: leaving another way and coming Back starts clean,
    // nothing inspected and only the newest day open.
    await act(() => router.navigate({ href: '/p/MMR/settings' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Hoist the lookup' })).toBeNull();
    });
    router.history.back();
    await screen.findByRole('button', { name: 'Hoist the lookup' });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('button', { name: /5 June/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('a finished row past the first window keeps the loaded windows and its day’s Show more for Back (MMR-1017)', async () => {
    stubViewport('desktop');
    const day = Date.parse('2026-06-09T12:00:00.000Z');
    const finished = Array.from({ length: FINISHED_PAGE_SIZE + 1 }, (_, i) =>
      engineTask({
        completedAt: new Date(day - i * 60_000),
        id: `MMR-${String(100 + i)}`,
        status: 'done',
        title: `Finished task ${String(i + 1)}`,
        updatedAt: new Date(day - i * 60_000),
      }),
    );
    serveBrowse({ tasks: finished });
    serveListSelecting(finished);
    const router = await renderTasks('/p/MMR/tasks?status=done');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Show \d+ more finished tasks$/ }));
    await user.click(
      await screen.findByRole('button', { name: `Show ${String(FINISHED_PAGE_SIZE - 4)} more` }),
    );
    const last = `Finished task ${String(FINISHED_PAGE_SIZE + 1)}`;
    await user.click(screen.getByRole('link', { name: new RegExp(last) }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/p/MMR/${String(100 + FINISHED_PAGE_SIZE)}`);
    });

    router.history.back();
    await waitFor(() => {
      expect(screen.getByRole('link', { name: new RegExp(last) })).toHaveFocus();
    });
    expect(screen.queryByRole('button', { name: /^Show \d+ more/ })).toBeNull();
  });

  it('Ctrl- or Cmd-click on a row opens its record in one new tab and leaves the list as it was', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks();
    const user = userEvent.setup();
    const target = await screen.findByRole('button', { name: 'Doctor the wire' });
    // The press goes on to the row's ID link with its modifier, which the app leaves to the browser.
    const pressed: string[] = [];
    const leftToBrowser = (event: MouseEvent) => {
      const link = (event.target as Element).closest('a');
      if (link !== null && !event.defaultPrevented) {
        pressed.push(
          `${event.ctrlKey ? 'Ctrl' : ''}${event.metaKey ? 'Cmd' : ''} ${link.getAttribute('href') ?? ''}`,
        );
      }
      event.preventDefault();
    };
    globalThis.addEventListener('click', leftToBrowser);
    try {
      await user.keyboard('{Control>}');
      await user.click(target);
      await user.keyboard('{/Control}');
      await user.keyboard('{Meta>}');
      await user.click(screen.getByRole('button', { name: 'Review the cutover' }));
      await user.keyboard('{/Meta}');
    } finally {
      globalThis.removeEventListener('click', leftToBrowser);
    }
    expect(pressed).toStrictEqual(['Ctrl /p/MMR/10', 'Cmd /p/MMR/11']);
    expect(router.state.location.pathname).toBe('/p/MMR/tasks');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.querySelector('[data-slot="feed-table-row"][data-selected]')).toBeNull();
  });

  it('a fresh visit to the list, even at the same address, starts with nothing selected', async () => {
    stubViewport('desktop');
    mockApi();
    holdRecordReads();
    const router = await renderTasks();
    const user = userEvent.setup();
    await user.dblClick(await screen.findByRole('button', { name: 'Doctor the wire' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/10');
    });
    await router.navigate({ params: { key: 'MMR' }, to: '/p/$key/tasks' });
    await screen.findByRole('button', { name: 'Doctor the wire' });
    expect(document.querySelector('[data-slot="feed-table-row"][data-selected]')).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});

/** The inspector footer's controls, by name, in reading order. */
const footerNames = (panel: HTMLElement) =>
  within(panel.querySelector('[data-slot="inspector-actions"]') as HTMLElement)
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);

/** A task in `state` under project MMR, alone in the list. */
const lone = (state: Partial<EngineNode> & Pick<EngineNode, 'status'>) => [
  engineTask({ home: home('Wire hardening'), id: 'MMR-20', title: 'Lone task', ...state }),
];

/** Serve the list and each task's record, and open the desktop list. */
async function openDesktop(
  viewport: 'desktop' | 'tablet' = 'desktop',
  tasks = rows,
  client = quietClient(),
) {
  stubViewport(viewport);
  serveBrowse({ tasks });
  serveNodes({
    nodes: [
      engineContainer({
        id: 'MMR',
        parent: null,
        status: 'in_progress',
        title: 'Mimir',
        type: 'project',
      }),
      ...tasks,
    ],
  });
  await renderTasks('/p/MMR/tasks', client);
  return userEvent.setup();
}

describe('tasksPage inspector actions (ADR 0050, MMR-974 refinement)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('under review pins Stage, Mark done, Send back… and More below the content, Stage the one solid action', async () => {
    const user = await openDesktop();
    await user.click(await screen.findByRole('button', { name: 'Review the cutover' }));
    const panel = await inspector('Review the cutover');

    expect(footerNames(panel)).toStrictEqual([
      'Stage',
      'Mark done',
      'Send back…',
      'More actions for MMR-11',
    ]);
    const solid = within(panel)
      .getAllByRole('button')
      .filter((button) => button.dataset.variant === 'action')
      .map((button) => button.textContent);
    expect(solid).toStrictEqual(['Stage']);
    // Open task and Close stay in the header.
    expect(within(panel).getByRole('link', { name: 'Open task MMR-11' })).toBeDefined();
    expect(within(panel).getByRole('button', { name: 'Close inspector' })).toBeDefined();
  });

  it('Stage writes to the inspected task and holds its actions while pending, also after a return to it', async () => {
    const user = await openDesktop();
    const write = Promise.withResolvers<EngineNode>();
    vi.mocked(stage).mockImplementationOnce(async () => write.promise);
    await user.click(await screen.findByRole('button', { name: 'Review the cutover' }));
    let panel = await inspector('Review the cutover');
    await user.click(within(panel).getByRole('button', { name: 'Stage' }));
    expect(stage).toHaveBeenCalledWith({ data: { id: 'MMR-11' } });
    await waitFor(() => {
      expect(within(panel).getByRole('button', { name: 'Mark done' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    // Another task's actions are its own.
    await user.click(screen.getByRole('button', { name: 'Doctor the wire' }));
    const other = await inspector('Doctor the wire');
    expect(footerNames(other)).toStrictEqual(['Start', 'More actions for MMR-10']);
    expect(within(other).getByRole('button', { name: 'Start' })).not.toHaveAttribute(
      'aria-disabled',
    );

    // Back on the first task, its write still holds every action.
    await user.click(screen.getByRole('button', { name: 'Review the cutover' }));
    panel = await inspector('Review the cutover');
    for (const name of ['Stage', 'Mark done', 'Send back…']) {
      expect(within(panel).getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    }
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));
    expect(done).not.toHaveBeenCalled();
    expect(stage).toHaveBeenCalledTimes(1);
    write.resolve(engineTask({ id: 'MMR-11', status: 'staged' }));
  });

  it('a reason belongs to the task it was opened for: Cancel writes nothing, and the next task starts empty', async () => {
    const user = await openDesktop();
    await user.click(await screen.findByRole('button', { name: 'Review the cutover' }));
    const panel = await inspector('Review the cutover');

    await user.click(within(panel).getByRole('button', { name: 'Send back…' }));
    let dialog = await screen.findByRole('dialog', { name: 'Send back' });
    await user.type(within(dialog).getByRole('textbox'), 'Cover the empty case');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(returnTask).not.toHaveBeenCalled();
    // The inspector stays on its task after the dialog.
    expect(screen.getByRole('complementary', { name: 'Review the cutover' })).toBe(panel);

    await user.click(within(panel).getByRole('button', { name: 'Send back…' }));
    dialog = await screen.findByRole('dialog', { name: 'Send back' });
    expect(within(dialog).getByRole('textbox')).toHaveValue('');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(returnTask).toHaveBeenCalledWith({ data: { id: 'MMR-11' } });
    });
  });

  it('offline disables the inspector’s actions', async () => {
    const user = await openDesktop();
    await user.click(await screen.findByRole('button', { name: 'Review the cutover' }));
    const panel = await inspector('Review the cutover');
    act(() => {
      onlineManager.setOnline(false);
    });
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });

    for (const name of ['Stage', 'Mark done', 'Send back…']) {
      expect(within(panel).getByRole('button', { name })).toBeDisabled();
    }
    await user.click(within(panel).getByRole('button', { name: 'Stage' }));
    expect(stage).not.toHaveBeenCalled();
  });

  it('a failed project refresh over a cached project holds every write, even a reason already open', async () => {
    const client = quietClient();
    const user = await openDesktop('desktop', rows, client);
    await user.click(await screen.findByRole('button', { name: 'Review the cutover' }));
    const panel = await inspector('Review the cutover');
    await user.click(within(panel).getByRole('button', { name: 'Send back…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send back' });

    // The task list stays healthy; only the project's own read fails.
    const served = vi.mocked(getNode).getMockImplementation();
    vi.mocked(getNode).mockImplementation(async (options) => {
      if (options.data.id === 'MMR') {
        throw new Error('down');
      }
      return served?.(options) as Promise<EngineNode>;
    });
    await act(() => client.refetchQueries({ queryKey: ['project', 'MMR'] }));
    await screen.findByText(/Offline — last synced/);

    const confirm = within(dialog).getByRole('button', { name: 'Confirm' });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    await user.click(confirm);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    for (const name of ['Stage', 'Mark done', 'Send back…']) {
      expect(within(panel).getByRole('button', { name })).toBeDisabled();
    }
    await user.click(within(panel).getByRole('button', { name: 'More actions for MMR-11' }));
    const menu = await screen.findByRole('menu');
    for (const name of ['Edit', 'Abandon…']) {
      expect(within(menu).getByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true');
    }
    expect(returnTask).not.toHaveBeenCalled();
    expect(stage).not.toHaveBeenCalled();
  });

  it('More keeps the record’s groups, Edit first, and repeats no direct action', async () => {
    const user = await openDesktop();
    await user.click(await screen.findByRole('button', { name: 'Review the cutover' }));
    const panel = await inspector('Review the cutover');

    const more = within(panel).getByRole('button', { name: 'More actions for MMR-11' });
    expect(more).toHaveTextContent('More');
    await user.click(more);
    const menu = await screen.findByRole('menu');
    expect(
      [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((el) =>
        el.getAttribute('role') === 'separator' ? '—' : el.textContent,
      ),
    ).toStrictEqual(['Edit', '—', 'Park for later…', 'Mark blocked…', '—', 'Abandon…']);
  });

  it.each(['tablet', 'desktop'] as const)(
    'New task steps back to an outline while the inspector offers Stage, as the same button (%s)',
    async (viewport) => {
      const user = await openDesktop(viewport);
      const newTask = await screen.findByRole('button', { name: 'New task' });
      expect(newTask.dataset.variant).toBe('action');

      await user.click(await screen.findByRole('button', { name: 'Review the cutover' }));
      await inspector('Review the cutover');
      expect(screen.getByRole('button', { name: 'New task' })).toBe(newTask);
      expect(newTask.dataset.variant).toBe('pageOutline');

      await user.click(screen.getByRole('button', { name: 'Close inspector' }));
      await waitFor(() => {
        expect(newTask.dataset.variant).toBe('action');
      });
      expect(screen.getByRole('button', { name: 'New task' })).toBe(newTask);
    },
  );

  it.each([
    ['ready', { status: 'ready' as const }, ['Start'], 'pageOutline'],
    [
      'blocked on you over a review',
      {
        blockOwner: 'you' as const,
        hold: 'blocked' as const,
        lifecycle: 'under_review' as const,
        status: 'blocked' as const,
      },
      ['Unblock'],
      'pageOutline',
    ],
    [
      'blocked on others',
      { blockOwner: 'others' as const, hold: 'blocked' as const, status: 'blocked' as const },
      [],
      'action',
    ],
    [
      'parked over a review',
      { hold: 'parked' as const, lifecycle: 'under_review' as const, status: 'parked' as const },
      [],
      'action',
    ],
    ['staged', { lifecycle: 'staged' as const, status: 'staged' as const }, [], 'action'],
    [
      'in progress',
      { lifecycle: 'in_progress' as const, status: 'in_progress' as const },
      [],
      'action',
    ],
  ])(
    'offers the record’s direct action for %s, and New task steps back only beside one',
    async (_name, state, direct, newTask) => {
      const user = await openDesktop('desktop', lone(state));
      await user.click(await screen.findByRole('button', { name: 'Lone task' }));
      const panel = await inspector('Lone task');

      expect(footerNames(panel)).toStrictEqual([...direct, 'More actions for MMR-20']);
      expect(screen.getByRole('button', { name: 'New task' }).dataset.variant).toBe(newTask);
    },
  );

  it('a staged task keeps Mark done and Send back… in More, which sits alone in the second column', async () => {
    const user = await openDesktop('desktop', lone({ lifecycle: 'staged', status: 'staged' }));
    await user.click(await screen.findByRole('button', { name: 'Lone task' }));
    const panel = await inspector('Lone task');
    const more = within(panel).getByRole('button', { name: 'More actions for MMR-20' });
    expect(more.parentElement).toHaveClass('col-start-2');

    await user.click(more);
    const menu = await screen.findByRole('menu');
    const items = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(items).toContain('Mark done');
    expect(items).toContain('Send back…');
    expect(items).not.toContain('Stage');
  });
});

/** A phase under Wire hardening. */
const scopePhase = (id: string, title: string) =>
  engineTree({ id, parent: 'MMR-1', status: 'ready', title, type: 'phase' });

/** MMR: Wire hardening (phases Onboarding flow, Billing), then Storage cutover; NRN: Layer 4. */
function serveScopes() {
  serveShell({
    projects: [
      engineProject({ id: 'MMR', title: 'Mimir' }),
      engineProject({ id: 'NRN', title: 'Norn' }),
    ],
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
        engineTree(
          {
            id: 'MMR-1',
            parent: 'MMR',
            status: 'in_progress',
            title: 'Wire hardening',
            type: 'initiative',
          },
          [scopePhase('MMR-2', 'Onboarding flow'), scopePhase('MMR-3', 'Billing')],
        ),
        engineTree({
          id: 'MMR-4',
          parent: 'MMR',
          status: 'ready',
          title: 'Storage cutover',
          type: 'initiative',
        }),
      ]),
      NRN: engineTree({ id: 'NRN', status: 'ready', title: 'Norn', type: 'project' }, [
        engineTree({
          id: 'NRN-1',
          parent: 'NRN',
          status: 'ready',
          title: 'Layer 4',
          type: 'initiative',
        }),
      ]),
    },
  });
  serveBrowse({ tasks: rows });
  serveNodes({
    nodes: [
      engineContainer({
        id: 'MMR',
        parent: null,
        status: 'in_progress',
        title: 'Mimir',
        type: 'project',
      }),
      engineContainer({ id: 'NRN', parent: null, status: 'ready', title: 'Norn', type: 'project' }),
    ],
  });
}

/** The sheet's Parent picker button, named by its label and the parent it shows. */
const parentButton = () => screen.getByRole('button', { name: /^Parent/ });

/** Open New task from the page header and wait for the sheet's tree to fill Parent in. */
async function openNewTask(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'New task' }));
  await screen.findByRole('dialog');
  await waitFor(() => {
    expect(parentButton()).toHaveAccessibleName(/^Parent \S+-\d+/);
  });
}

async function closeSheet(user: ReturnType<typeof userEvent.setup>) {
  await user.keyboard('{Escape}');
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
}

async function createTitled(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.type(screen.getByLabelText('Title'), title);
  await user.click(screen.getByRole('button', { name: 'Create' }));
}

/** The create call a task filed under `parent` makes. */
const taskUnder = (parent: string) =>
  expect.objectContaining({ data: expect.objectContaining({ parent, type: 'task' }) });

describe('tasksPage New task scope (MMR-975)', () => {
  it.each(['phone', 'desktop'] as const)(
    'a list narrowed to a phase suggests that phase, and the task is created there (%s)',
    async (viewport) => {
      stubViewport(viewport);
      serveScopes();
      await renderTasks('/p/MMR/tasks?in=MMR-2&show=in-flight');
      const user = userEvent.setup();
      await openNewTask(user);
      expect(parentButton()).toHaveAccessibleName(/MMR-2/);
      await createTitled(user, 'Welcome screen');
      await waitFor(() => {
        expect(create).toHaveBeenCalledWith(taskUnder('MMR-2'));
      });
    },
  );

  it('New task opened from a direct link before the tree lands still files under the narrowed phase', async () => {
    serveScopes();
    const served = vi.mocked(tree).getMockImplementation();
    const landed = Promise.withResolvers<void>();
    vi.mocked(tree).mockImplementation(async (input) => {
      await landed.promise;
      return served!(input);
    });
    await renderTasks('/p/MMR/tasks?in=MMR-2&show=in-flight');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    await screen.findByRole('dialog');
    landed.resolve();
    await waitFor(() => {
      expect(parentButton()).toHaveAccessibleName(/MMR-2/);
    });
    await createTitled(user, 'Welcome screen');
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(taskUnder('MMR-2'));
    });
  });

  it.each([
    ['opened before the tree landed', '/p/MMR/tasks?in=MMR-2', true, /MMR-2/],
    ['opened on an unnarrowed list', '/p/MMR/tasks', false, /MMR-1/],
  ])(
    'an open sheet %s keeps its parent when the narrowing changes under it',
    async (_, start, gated, parent) => {
      serveScopes();
      const landed = Promise.withResolvers<void>();
      if (gated) {
        const served = vi.mocked(tree).getMockImplementation();
        vi.mocked(tree).mockImplementation(async (input) => {
          await landed.promise;
          return served!(input);
        });
      }
      const router = await renderTasks(start);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'New task' }));
      await screen.findByRole('dialog');
      landed.resolve();
      await waitFor(() => {
        expect(parentButton()).toHaveAccessibleName(parent);
      });

      await act(() =>
        router.navigate({ params: { key: 'MMR' }, search: { in: 'MMR-4' }, to: '/p/$key/tasks' }),
      );
      await screen.findByText(/In Storage cutover/);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(parentButton()).toHaveAccessibleName(parent);
    },
  );

  it('a list narrowed to an initiative suggests that initiative', async () => {
    serveScopes();
    await renderTasks('/p/MMR/tasks?in=MMR-4');
    await openNewTask(userEvent.setup());
    expect(parentButton()).toHaveAccessibleName(/MMR-4/);
  });

  it('the suggested parent stays editable, and the pick wins', async () => {
    serveScopes();
    await renderTasks('/p/MMR/tasks?in=MMR-2');
    const user = userEvent.setup();
    await openNewTask(user);
    await user.click(parentButton());
    await user.click(await screen.findByRole('option', { name: /Billing/ }));
    await waitFor(() => {
      expect(parentButton()).toHaveAccessibleName(/MMR-3/);
    });
    await createTitled(user, 'Invoices');
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(taskUnder('MMR-3'));
    });
  });

  it('an unnarrowed list keeps the first parent as its default', async () => {
    serveScopes();
    await renderTasks('/p/MMR/tasks');
    await openNewTask(userEvent.setup());
    expect(parentButton()).toHaveAccessibleName(/MMR-1/);
  });

  it.each([
    ['names no record', 'MMR-99'],
    ['names a task', 'MMR-10'],
    ['names another project’s container', 'NRN-1'],
  ])('a narrowing that %s suggests nothing, and the sheet stays in the project', async (_, id) => {
    serveScopes();
    await renderTasks(`/p/MMR/tasks?in=${id}`);
    const user = userEvent.setup();
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/MMR-1/);
    await createTitled(user, 'Still here');
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(taskUnder('MMR-1'));
    });
  });

  it('clearing the narrowing leaves no earlier scope behind', async () => {
    serveScopes();
    const router = await renderTasks('/p/MMR/tasks?in=MMR-2');
    const user = userEvent.setup();
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/MMR-2/);
    await closeSheet(user);

    await act(() => router.navigate({ params: { key: 'MMR' }, search: {}, to: '/p/$key/tasks' }));
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/MMR-1/);
  });

  it('switching projects straight from a narrowed list leaves the earlier scope behind', async () => {
    serveScopes();
    const router = await renderTasks('/p/MMR/tasks?in=MMR-2');
    const user = userEvent.setup();
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/MMR-2/);
    await closeSheet(user);

    await act(() => router.navigate({ params: { key: 'NRN' }, search: {}, to: '/p/$key/tasks' }));
    await openNewTask(user);
    expect(parentButton()).toHaveAccessibleName(/NRN-1/);
    await createTitled(user, 'Lookup cache');
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(taskUnder('NRN-1'));
    });
  });
});

/** Four tasks under review, newest first, so the default sort lists them R1 to R4. */
const review = (n: number, extra: Partial<EngineNode> = {}) =>
  engineTask({
    home: home('Wire hardening'),
    id: `MMR-${30 + n}`,
    status: 'under_review',
    title: `Review ${n}`,
    updatedAt: new Date(`2026-06-1${9 - n}T10:00:00.000Z`),
    ...extra,
  });

/** Change a task on the board as the write that `stub` stands for would. */
const writes = (board: EngineNode[], id: string, change: Partial<EngineNode>) => {
  const at = board.findIndex((task) => task.id === id);
  board[at] = { ...board[at], ...change } as EngineNode;
};

/** A write stub that applies `change` to `id` and answers once `gate` (if any) opens. */
const landing =
  (board: EngineNode[], change: Partial<EngineNode>, gate?: Promise<void>) =>
  async ({ data }: { data: { id: string } }) => {
    await gate;
    writes(board, data.id, change);
    return board.find((task) => task.id === data.id) as EngineNode;
  };

/** A task's row title, by its title. */
const titleTarget = (title: string) => screen.getByRole('button', { name: title });
/** The titles of the selected rows. */
const selectedTitles = () =>
  [...document.querySelectorAll('[aria-current="true"]')].map((el) => el.textContent);

/**
 * Desktop Tasks over a live board the Engine filters as it selects. A write
 * stub changes `board` before it answers, so the refetch it waits for sees it.
 */
async function openQueue(
  path = '/p/MMR/tasks?status=under_review',
  { count = 4, client = quietClient() } = {},
) {
  const board: EngineNode[] = [1, 2, 3, 4].slice(0, count).map((n) => review(n));
  stubViewport('desktop');
  serveListSelecting(board);
  serveNodes({
    nodes: [
      engineContainer({
        id: 'MMR',
        parent: null,
        status: 'in_progress',
        title: 'Mimir',
        type: 'project',
      }),
      ...board,
    ],
  });
  const router = await renderTasks(path, client);
  const user = userEvent.setup();
  await screen.findByRole('button', { name: 'Review 1' });
  return { board, router, user };
}

describe('tasksPage keeps or advances the selection after an inspector write (ADR 0050, MMR-976 refinement)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('a task that stays keeps the selection and the inspector', async () => {
    const { board, user } = await openQueue('/p/MMR/tasks');
    vi.mocked(stage).mockImplementation(landing(board, { status: 'staged' }));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Stage' }));

    await waitFor(() => {
      expect(within(panel).queryByRole('button', { name: 'Stage' })).toBeNull();
    });
    await expect(inspector('Review 2')).resolves.toBeInTheDocument();
    expect(selectedTitles()).toStrictEqual(['Review 2']);
    expect(stage).toHaveBeenCalledTimes(1);
  });

  it('a task that leaves hands the inspector to the row that followed it, focusing that row', async () => {
    const { board, user } = await openQueue();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));

    await expect(inspector('Review 3')).resolves.toBeInTheDocument();
    expect(selectedTitles()).toStrictEqual(['Review 3']);
    expect(titleTarget('Review 3')).toHaveFocus();
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith({ data: { id: 'MMR-32' } });
  });

  it('the last row that leaves hands the inspector to the row above it', async () => {
    const { board, user } = await openQueue();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }));
    await user.click(titleTarget('Review 4'));
    const panel = await inspector('Review 4');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));

    await expect(inspector('Review 3')).resolves.toBeInTheDocument();
    expect(titleTarget('Review 3')).toHaveFocus();
  });

  it('the last match that leaves closes the inspector, selects nothing and shows the empty list', async () => {
    const { board, user } = await openQueue(undefined, { count: 1 });
    await user.click(titleTarget('Review 1'));
    const panel = await inspector('Review 1');
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }));
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));

    await expect(screen.findByText('No tasks match.')).resolves.toBeInTheDocument();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(selectedTitles()).toStrictEqual([]);
    expect(screen.getByRole('button', { name: 'Inspector' })).toHaveFocus();
  });

  it('a Send back confirmed in its Reason advances once the task leaves', async () => {
    const { board, user } = await openQueue();
    vi.mocked(returnTask).mockImplementation(landing(board, { status: 'in_progress' }));
    await user.click(titleTarget('Review 1'));
    const panel = await inspector('Review 1');
    await user.click(within(panel).getByRole('button', { name: 'Send back…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send back' });
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await expect(inspector('Review 2')).resolves.toBeInTheDocument();
    await waitFor(() => {
      expect(titleTarget('Review 2')).toHaveFocus();
    });
    expect(returnTask).toHaveBeenCalledTimes(1);
  });

  it('a failed write keeps the task, its inspector and focus, and writes nothing else', async () => {
    const { user } = await openQueue();
    vi.mocked(done).mockRejectedValue(new Error('Land its delivery first.'));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    const markDone = within(panel).getByRole('button', { name: 'Mark done' });
    await user.click(markDone);

    await waitFor(() => {
      expect(markDone).not.toHaveAttribute('aria-disabled');
    });
    await expect(inspector('Review 2')).resolves.toBe(panel);
    expect(selectedTitles()).toStrictEqual(['Review 2']);
    expect(markDone).toHaveFocus();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('a second press while the write is pending sends nothing, to this task or the next', async () => {
    const { board, user } = await openQueue();
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }, gate.promise));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    const markDone = within(panel).getByRole('button', { name: 'Mark done' });
    await user.click(markDone);
    await user.click(markDone);
    await user.keyboard('{Enter}');
    gate.resolve();

    await expect(inspector('Review 3')).resolves.toBeInTheDocument();
    await user.keyboard('{Enter}{Enter}');
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith({ data: { id: 'MMR-32' } });
  });

  it('a reorder while the write is pending still moves to the row that followed it at the press', async () => {
    const { board, user } = await openQueue();
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }, gate.promise));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));
    // Another session touches Review 4, which now sorts first, ahead of Review 3.
    writes(board, 'MMR-34', { updatedAt: new Date('2026-06-20T10:00:00.000Z') });
    gate.resolve();

    await expect(inspector('Review 3')).resolves.toBeInTheDocument();
    expect(selectedTitles()).toStrictEqual(['Review 3']);
  });

  it('keeps showing the task while its write is pending, even after a read shows it gone', async () => {
    const client = quietClient();
    const { board, user } = await openQueue(undefined, { client });
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(async ({ data }) => {
      // The list reads the change before the write's answer arrives.
      writes(board, data.id, { status: 'done' });
      await gate.promise;
      return board.find((task) => task.id === data.id) as EngineNode;
    });
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    const markDone = within(panel).getByRole('button', { name: 'Mark done' });
    await user.click(markDone);
    await act(() => client.refetchQueries({ queryKey: ['nodes', 'tasks-browser'] }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Review 2' })).toBeNull();
    });
    expect(screen.getByRole('complementary', { name: 'Review 2' })).toBe(panel);
    expect(markDone).toHaveFocus();
    gate.resolve();

    await expect(inspector('Review 3')).resolves.toBeInTheDocument();
    await waitFor(() => {
      expect(titleTarget('Review 3')).toHaveFocus();
    });
  });

  it('a late answer after the operator selected another task leaves the selection where they put it', async () => {
    const { board, user } = await openQueue();
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }, gate.promise));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));
    await user.click(titleTarget('Review 4'));
    await inspector('Review 4');
    gate.resolve();

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Review 2' })).toBeNull();
    });
    await expect(inspector('Review 4')).resolves.toBeInTheDocument();
    expect(selectedTitles()).toStrictEqual(['Review 4']);
    expect(titleTarget('Review 4')).toHaveFocus();
  });

  it('a closed inspector stays closed while the selection still moves on', async () => {
    const { board, user } = await openQueue();
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }, gate.promise));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    expect(titleTarget('Review 2')).toHaveFocus();
    gate.resolve();

    await waitFor(() => {
      expect(selectedTitles()).toStrictEqual(['Review 3']);
    });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(titleTarget('Review 3')).toHaveFocus();
  });

  it('focus the operator moved elsewhere stays there when the selection moves on', async () => {
    const { board, user } = await openQueue();
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }, gate.promise));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));
    const sort = screen.getByRole('button', { name: /^Sort/ });
    sort.focus();
    gate.resolve();

    await expect(inspector('Review 3')).resolves.toBeInTheDocument();
    expect(sort).toHaveFocus();
  });

  it('a search changed while the write is pending cancels the advance', async () => {
    const { board, router, user } = await openQueue();
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }, gate.promise));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));
    await act(() =>
      router.navigate({ replace: true, search: (prev) => ({ ...prev, q: 'Review' }), to: '.' }),
    );
    gate.resolve();

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Review 2' })).toBeNull();
    });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(selectedTitles()).toStrictEqual([]);
  });

  it('a search changed and changed back while the write is pending still cancels the advance', async () => {
    const { board, router, user } = await openQueue();
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }, gate.promise));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));
    await act(() =>
      router.navigate({ replace: true, search: (prev) => ({ ...prev, q: 'Review' }), to: '.' }),
    );
    await act(() =>
      router.navigate({ replace: true, search: (prev) => ({ ...prev, q: undefined }), to: '.' }),
    );
    gate.resolve();

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Review 2' })).toBeNull();
    });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(selectedTitles()).toStrictEqual([]);
  });

  it('selecting another task and back while the write is pending still cancels the advance', async () => {
    const { board, user } = await openQueue();
    const gate = Promise.withResolvers<void>();
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }, gate.promise));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));
    await user.click(titleTarget('Review 4'));
    await inspector('Review 4');
    await user.click(titleTarget('Review 2'));
    await inspector('Review 2');
    gate.resolve();

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Review 2' })).toBeNull();
    });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(selectedTitles()).toStrictEqual([]);
  });

  it('a task finished in a list that still shows finished work leaves the table and advances', async () => {
    const { board, user } = await openQueue('/p/MMR/tasks?status=all');
    vi.mocked(done).mockImplementation(landing(board, { status: 'done' }));
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    await user.click(within(panel).getByRole('button', { name: 'Mark done' }));

    await expect(inspector('Review 3')).resolves.toBeInTheDocument();
    expect(selectedTitles()).toStrictEqual(['Review 3']);
  });

  it('a removal that no write from the inspector caused closes it without moving on', async () => {
    const client = quietClient();
    const { board } = await openQueue(undefined, { client });
    const user = userEvent.setup();
    await user.click(titleTarget('Review 2'));
    const panel = await inspector('Review 2');
    within(panel).getByRole('button', { name: 'Mark done' }).focus();
    // Another session finishes it.
    writes(board, 'MMR-32', { status: 'done' });
    await act(() => client.refetchQueries({ queryKey: ['nodes'] }));

    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    expect(selectedTitles()).toStrictEqual([]);
    expect(screen.getByRole('button', { name: 'Inspector' })).toHaveFocus();
    expect(done).not.toHaveBeenCalled();
  });
});
