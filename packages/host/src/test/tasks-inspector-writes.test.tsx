import type { EngineNode } from '@mimir/contract';
import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, onTestFinished, vi } from 'vitest';

import { done, getNode, returnTask, stage, unblock } from '../api/fns/nodes';
import { serveBrowse, serveListSelecting } from './browse-fns';
import { engineContainer, engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { home, inspector, quietClient, renderTasks, rows } from './tasks-page-fixtures';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

beforeEach(() => {
  serveViews();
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

describe('tasksPage inspector actions', () => {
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

  it('leads a task blocked on you with its reason and sends the reply typed under it', async () => {
    const waiting = {
      blockOwner: 'you' as const,
      hold: 'blocked' as const,
      holdReason: 'Which store?',
      status: 'blocked' as const,
    };
    const user = await openDesktop('desktop', lone(waiting));
    await user.click(await screen.findByRole('button', { name: 'Lone task' }));
    const panel = await inspector('Lone task');

    expect(panel).toHaveTextContent('Blocked on you. Which store?');
    await user.type(within(panel).getByRole('textbox', { name: /^Your reply/u }), 'SQLite');
    await user.click(within(panel).getByRole('button', { name: 'Reply and unblock' }));
    await waitFor(() => {
      expect(unblock).toHaveBeenCalledExactlyOnceWith({
        data: {
          attempt: expect.any(String),
          id: 'MMR-20',
          reason: 'SQLite',
          request: 'Which store?',
        },
      });
    });
  });

  it('keeps a reply its block was cleared without, above the actions the task has now', async () => {
    const waiting = {
      blockOwner: 'you' as const,
      hold: 'blocked' as const,
      holdReason: 'Which store?',
      lifecycle: 'under_review' as const,
      status: 'blocked' as const,
    };
    const client = quietClient();
    const user = await openDesktop('desktop', lone(waiting), client);
    await user.click(await screen.findByRole('button', { name: 'Lone task' }));
    const panel = await inspector('Lone task');
    await user.type(within(panel).getByRole('textbox', { name: /^Your reply/u }), 'SQLite');

    // The block is cleared elsewhere, and the row leaves the list with it.
    serveBrowse({ tasks: [] });
    const after = lone({ lifecycle: 'under_review', status: 'under_review' });
    serveNodes({
      nodes: [
        engineContainer({
          id: 'MMR',
          parent: null,
          status: 'in_progress',
          title: 'Mimir',
          type: 'project',
        }),
        ...after,
      ],
    });
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => {
      expect(footerNames(panel)).toStrictEqual([
        'Discard reply',
        'Stage',
        'Mark done',
        'Send back…',
        'More actions for MMR-20',
      ]);
    });
    expect(within(panel).getByRole('textbox', { name: /^Your reply/u })).toHaveValue('SQLite');

    await user.click(within(panel).getByRole('button', { name: 'Discard reply' }));
    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Lone task' })).toBeNull();
    });
  });

  describe('a reply typed in More', () => {
    const waiting = engineTask({
      blockOwner: 'others',
      hold: 'blocked',
      holdReason: 'Which store?',
      home: home('Wire hardening'),
      id: 'MMR-20',
      status: 'blocked',
      title: 'Lone task',
    });
    const next = engineTask({
      home: home('Wire hardening'),
      id: 'MMR-21',
      status: 'blocked',
      title: 'Next task',
    });

    /** Type a reply in the task's Unblock…, and answer the dialog and a way to refresh without the task. */
    async function typeReply() {
      const client = quietClient();
      const user = await openDesktop('desktop', [waiting, next], client);
      await user.click(await screen.findByRole('button', { name: 'Lone task' }));
      const panel = await inspector('Lone task');
      await user.click(within(panel).getByRole('button', { name: 'More actions for MMR-20' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Unblock…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Unblock' });
      await user.type(within(dialog).getByRole('textbox'), 'SQLite');
      const leaves = () => serveBrowse({ tasks: [next] });
      const refresh = async () => {
        leaves();
        await act(async () => {
          await client.invalidateQueries();
        });
        await waitFor(() => {
          expect(
            document.querySelector('[data-slot="feed-table-row"][data-key="MMR-20"]'),
          ).toBeNull();
        });
      };
      return { dialog, leaves, refresh, user };
    }

    it('keeps its task, and the words, when the task leaves the list, also after a refusal', async () => {
      const { dialog, refresh, user } = await typeReply();
      vi.mocked(unblock).mockRejectedValueOnce(new Error('The host is busy.'));
      await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
      await waitFor(() => {
        expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeEnabled();
      });
      await refresh();
      expect(screen.getByRole('dialog', { name: 'Unblock' })).toBe(dialog);
      expect(within(dialog).getByRole('textbox')).toHaveValue('SQLite');

      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => {
        expect(screen.queryByRole('complementary', { name: 'Lone task' })).toBeNull();
      });
    });

    it('keeps the words when the send is refused because the block had been cleared', async () => {
      const { dialog, leaves, user } = await typeReply();
      // The refusal rereads the board, and its task is gone from the list.
      vi.mocked(unblock).mockImplementationOnce(async () => {
        leaves();
        throw new Error('task is not blocked');
      });
      await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
      await waitFor(() => {
        expect(
          document.querySelector('[data-slot="feed-table-row"][data-key="MMR-20"]'),
        ).toBeNull();
      });
      await waitFor(() => {
        expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeEnabled();
      });
      expect(screen.getByRole('dialog', { name: 'Unblock' })).toBe(dialog);
      expect(within(dialog).getByRole('textbox')).toHaveValue('SQLite');
    });

    it('moves the selection on once it is sent, as any write that takes its task off the list', async () => {
      const { dialog, leaves, user } = await typeReply();
      leaves();
      await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
      await expect(inspector('Next task')).resolves.toBeVisible();
    });
  });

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

describe('tasksPage keeps or advances the selection after an inspector write', () => {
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
