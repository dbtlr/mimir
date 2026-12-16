import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import { FINISHED_PAGE_SIZE } from '../api/browse-queries';
import { getNode } from '../api/fns/nodes';
import { serveBrowse, serveListSelecting } from './browse-fns';
import { engineTask } from './node-fixtures';
import {
  groupHeadings,
  inspector,
  mockApi,
  renderTasks,
  rows,
  search,
} from './tasks-page-fixtures';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

beforeEach(() => {
  serveViews();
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
