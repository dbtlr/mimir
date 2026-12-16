import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, vi } from 'vitest';

import { FINISHED_PAGE_SIZE } from '../api/browse-queries';
import { list } from '../api/fns/browse';
import { getNode } from '../api/fns/nodes';
import { failBrowseReads, serveBrowse, serveListSelecting } from './browse-fns';
import { engineTask } from './node-fixtures';
import { groupHeadings, mockApi, renderTasks, rows, search } from './tasks-page-fixtures';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

beforeEach(() => {
  serveViews();
});

/** The window a brief's strip link carries: just after one page time, through the next. */
const STRIP_FROM = '2025-03-01T03:00:00.001Z';
const STRIP_TO = '2025-03-03T08:00:00.000Z';
const STRIP_BOUNDS = `atOrAfter=${STRIP_FROM}&atOrBefore=${STRIP_TO}`;

/** The task-list reads issued so far, as the `list` inputs they sent. */
const nodeReads = () => vi.mocked(list).mock.calls.map(([{ data }]) => data);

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
