import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  annotate,
  done,
  getNode,
  park,
  returnTask,
  stage,
  scratchList,
  start,
  unqueue,
} from '../api/fns/nodes';
import { nodeWork } from '../api/fns/views';
import { toast } from '../components/patterns/notice';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { engineContainer, engineNote, engineTask } from './node-fixtures';
import type { ScratchpadRow } from './node-fixtures';
import { failNotes, serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { fillField } from './user-session';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../components/patterns/notice', async (orig) => ({
  // oxlint-disable-next-line typescript/consistent-type-imports
  ...(await orig<typeof import('../components/patterns/notice')>()),
  toast: { error: vi.fn(), success: vi.fn() },
}));

const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree(
    { id: 'MMR-1', status: 'ready', title: 'Hosted and external backends', type: 'initiative' },
    [
      engineTree(
        {
          id: 'MMR-2',
          parent: 'MMR-1',
          status: 'ready',
          title: 'SQLite replaces Norn',
          type: 'phase',
        },
        [engineTree({ id: 'MMR-417', parent: 'MMR-2', status: 'ready', type: 'task' })],
      ),
    ],
  ),
]);

/** What a case adds to the world beyond the node itself. */
type Extra = { notes?: ReturnType<typeof engineNote>[]; scratchpads?: ScratchpadRow[] };

/** Serve `node` and its notes, the MMR tree, and the Scratchpads. */
function serve(node: EngineNode, extra: Extra = {}) {
  serveShell({ trees: { MMR: TREE } });
  return serveNodes({
    nodes: [node],
    notes: { [node.id]: extra.notes ?? [] },
    scratchpads: extra.scratchpads ?? [],
  });
}

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const sqlite = engineTask({
  description: 'SQLite dialect over `bun:sqlite`.',
  id: 'MMR-417',
  parent: 'MMR-2',
  status: 'ready',
  title: 'Add the SQLite dialect',
});

beforeEach(() => {
  serveBrowse();
  serveViews();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Open the record header's More, which is a bottom sheet below md, and return it. */
async function openMore() {
  await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
  return screen.findByRole('dialog');
}

/** Choose the row named `name` from More. */
async function chooseMore(name: string) {
  const sheet = await openMore();
  await userEvent.click(within(sheet).getByRole('button', { name }));
}

/** More's rows, in order, with its separators as `—`; the sheet's Cancel and the separator before it left off. */
async function moreRows() {
  const sheet = await openMore();
  return [...sheet.querySelectorAll('button, [data-slot="separator"], [role="separator"]')]
    .map((el) => (el.tagName === 'BUTTON' ? (el.textContent ?? '') : '—'))
    .filter((row) => row !== 'Cancel')
    .slice(0, -1);
}

/** The names of a header's actions, leaving out its trail's "…". */
const actionsOf = (head: HTMLElement) =>
  within(head)
    .getAllByRole('button')
    .filter((button) => button.closest('nav') === null)
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);

/** The classes of the open More sheet's row named `name`. */
const rowClasses = (name: string) =>
  within(screen.getByRole('dialog')).getByRole('button', { name }).classList;

/** The page's tab names, in order. */
const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent);

/** The record header of the page. */
async function header() {
  const title = await screen.findByRole('heading', { level: 1 });
  return title.closest('header') as HTMLElement;
}

/** Render the task page for `node`, on `tab` when one is given, and return the open tab's panel. */
async function openTask(node: EngineNode, extra: Extra = {}, tab?: string) {
  serve(node, extra);
  const search = tab === undefined ? '' : `?tab=${tab}`;
  const rendered = await renderRoute(
    consoleRoutes,
    `/p/MMR/${node.id.replace('MMR-', '')}${search}`,
    quietClient(),
  );
  await screen.findByRole('heading', { level: 1 });
  return { panel: await screen.findByRole('tabpanel'), router: rendered.router };
}

describe('task page (MMR-449)', () => {
  it('opens a task directly at its URL, and appends a note to it', async () => {
    serve(sqlite);
    await renderRoute(consoleRoutes, '/p/MMR/417', quietClient());

    await expect(
      screen.findByRole('heading', { level: 1, name: 'Add the SQLite dialect' }),
    ).resolves.toBeDefined();
    expect(screen.getByText('bun:sqlite')).toBeDefined();
    // The server function mocks ignore facets, so the request is checked here.
    expect(getNode).toHaveBeenCalledWith({
      data: expect.objectContaining({
        facets: expect.arrayContaining(['deps', 'lastRun']),
        id: 'MMR-417',
      }),
    });
    await waitFor(() => {
      expect(scratchList).toHaveBeenCalledWith({ data: { project: 'MMR' } });
    });

    fireEvent.click(screen.getByRole('tab', { name: /Timeline/ }));
    await fillField(await screen.findByRole('textbox', { name: /note/i }), 'next steps');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => {
      expect(annotate).toHaveBeenCalledWith({ data: { content: 'next steps', id: 'MMR-417' } });
    });
  });

  it('heads the page with its trail, title, status line, summary, grooming chip, then its actions', async () => {
    serve({
      ...sqlite,
      grooming: 'groomed',
      lifecycle: 'todo',
      summary: 'One dialect, two stores.',
    });
    await renderRoute(consoleRoutes, '/p/MMR/417', quietClient());

    const head = await header();
    const parts = [
      within(head).getByRole('navigation', { name: 'Ancestors' }),
      within(head).getByRole('heading', { level: 1, name: 'Add the SQLite dialect' }),
      within(head).getByText('Task'),
      within(head).getByText('One dialect, two stores.'),
      within(head).getByText('Groomed'),
      within(head).getByRole('button', { name: 'Start' }),
      within(head).getByRole('button', { name: /^More actions for / }),
    ];
    for (const [before, after] of parts.slice(0, -1).map((part, i) => [part, parts[i + 1]!])) {
      // oxlint-disable-next-line no-bitwise -- DOM position flags are a bit mask
      expect(
        before!.compareDocumentPosition(after!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    // The status, a hairline, then the type and the ID, in that order.
    expect(head.textContent?.replaceAll(/\s+/g, ' ')).toContain('Ready Task MMR-417');
  });

  it('trails its project and parent, folding the ancestors between them into "…" on a phone', async () => {
    serve(sqlite);
    await renderRoute(consoleRoutes, '/p/MMR/417', quietClient());

    const trail = await screen.findByRole('navigation', { name: 'Ancestors' });
    await within(trail).findByRole('link', { name: 'SQLite replaces Norn' });
    expect(
      within(trail)
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toStrictEqual(['/p/MMR', '/p/MMR/2']);
    // No arrow of any kind: the trail is the way up.
    expect(trail.textContent).not.toMatch(/[↑←]/);
    await userEvent.click(within(trail).getByRole('button', { name: 'Show 1 more ancestor' }));
    expect(
      within(trail)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toStrictEqual(['Mimir', 'Hosted and external backends', 'SQLite replaces Norn']);
  });

  it('shows every ancestor from 768, where the trail has room', async () => {
    // From 1024 the sidebar stands in for the trail (MMR-980), so 768 to 1023 holds it.
    stubViewport('tablet');
    serve(sqlite);
    await renderRoute(consoleRoutes, '/p/MMR/417', quietClient());

    const trail = await screen.findByRole('navigation', { name: 'Ancestors' });
    await within(trail).findByRole('link', { name: 'SQLite replaces Norn' });
    expect(within(trail).getAllByRole('link')).toHaveLength(3);
    expect(within(trail).queryByRole('button')).toBeNull();
  });

  it('links the project when no container holds the task', async () => {
    const loose = engineTask({
      id: 'MMR-9',
      parent: 'MMR',
      status: 'ready',
      title: 'A loose task',
    });
    serve(loose);
    serveShell({
      trees: {
        MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
          engineTree({
            id: 'MMR-9',
            parent: 'MMR',
            status: 'ready',
            title: 'A loose task',
            type: 'task',
          }),
        ]),
      },
    });
    await renderRoute(consoleRoutes, '/p/MMR/9', quietClient());

    // The brand is also named Mimir, but it sits in the top bar, outside the page.
    await screen.findByRole('heading', { level: 1 });
    const parent = within(screen.getByRole('main')).getByRole('link', { name: 'Mimir' });
    expect(parent.getAttribute('href')).toBe('/p/MMR');
  });

  it('redirects a bare id, in any case, to the record page', async () => {
    serve(sqlite);
    const { router: testRouter } = await renderRoute(consoleRoutes, '/mmr-417', quietClient());

    await expect(
      screen.findByRole('heading', { level: 1, name: 'Add the SQLite dialect' }),
    ).resolves.toBeDefined();
    expect(testRouter.state.location.pathname).toBe('/p/MMR/417');
  });

  it('redirects a bare project key to the project page', async () => {
    serve(sqlite);
    const { router: testRouter } = await renderRoute(consoleRoutes, '/MMR', quietClient());

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/MMR');
    });
  });

  it('shows its own not-found state when no record has the id', async () => {
    serveShell({ trees: { MMR: TREE } });
    serveNodes({ nodes: [] });
    await renderRoute(consoleRoutes, '/p/MMR/999', quietClient());

    await expect(screen.findByText(/no record MMR-999/i)).resolves.toBeDefined();
    expect(screen.queryByText(/offline — last synced/i)).toBeNull();
  });

  it('names no node for a suffix that is not a node id, without a lookup', async () => {
    serve(sqlite);
    await renderRoute(consoleRoutes, '/p/MMR/x41', quietClient());

    await expect(screen.findByText(/no record at \/p\/MMR\/x41/i)).resolves.toBeDefined();
    expect(getNode).not.toHaveBeenCalled();
  });

  it('heads the review banner Submitted for review, with Approve and Send back… in the header alone', async () => {
    serve({ ...sqlite, externalRef: 'https://github.com/x/pull/360', status: 'under_review' });
    await renderRoute(consoleRoutes, '/p/MMR/417', quietClient());

    await expect(
      screen.findByRole('region', { name: 'Submitted for review' }),
    ).resolves.toBeDefined();
    expect(screen.queryByText(/needs your verdict/i)).toBeNull();
    const head = await header();
    expect(actionsOf(head)).toStrictEqual(['Approve', 'Send back…', 'More actions for MMR-417']);
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Send back…' })).toHaveLength(1);
  });

  it.each([
    ['ready', { status: 'ready' as const }, ['Start', 'More actions for MMR-417']],
    [
      'in progress, an agent at work',
      { lifecycle: 'in_progress' as const, status: 'in_progress' as const },
      ['More actions for MMR-417'],
    ],
    ['awaiting what it depends on', { status: 'awaiting' as const }, ['More actions for MMR-417']],
    [
      'blocked on others',
      { blockOwner: 'others' as const, hold: 'blocked' as const, status: 'blocked' as const },
      ['More actions for MMR-417'],
    ],
    [
      'blocked on you',
      { blockOwner: 'you' as const, hold: 'blocked' as const, status: 'blocked' as const },
      // Its reply's button is in the reason's banner.
      ['More actions for MMR-417'],
    ],
    ['done', { lifecycle: 'done' as const, status: 'done' as const }, ['More actions for MMR-417']],
  ])('offers the main action its state calls for: %s', async (_name, state, buttons) => {
    serve({ ...sqlite, ...state });
    await renderRoute(consoleRoutes, '/p/MMR/417', quietClient());

    const head = await header();
    expect(actionsOf(head)).toStrictEqual(buttons);
  });

  it('groups More as Edit, then status changes, then holds, then Abandon… alone and in red', async () => {
    serve(sqlite);
    await renderRoute(consoleRoutes, '/p/MMR/417', quietClient());

    await expect(moreRows()).resolves.toStrictEqual([
      'Edit',
      '—',
      'Park for later…',
      'Mark blocked…',
      '—',
      'Abandon…',
    ]);
    // The red label as a class of its own, not inside a state selector every row carries.
    expect(rowClasses('Abandon…')).toContain('text-state-red');
    expect(rowClasses('Park for later…')).not.toContain('text-state-red');
  });

  it('lists the status changes the main action leaves, before the holds', async () => {
    serve({ ...sqlite, lifecycle: 'in_progress', status: 'in_progress' });
    await renderRoute(consoleRoutes, '/p/MMR/417', quietClient());

    await expect(moreRows()).resolves.toStrictEqual([
      'Edit',
      '—',
      'Submit for review',
      'Mark done',
      '—',
      'Park for later…',
      'Mark blocked…',
      '—',
      'Abandon…',
    ]);
  });

  it('offers a container no verdict and no task actions, whatever its rollup reads', async () => {
    serve({
      ...engineContainer({
        id: 'MMR-2',
        parent: 'MMR-1',
        status: 'under_review',
        title: 'SQLite replaces Norn',
        type: 'phase',
      }),
    });
    await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

    await expect(
      screen.findByRole('heading', { level: 1, name: 'SQLite replaces Norn' }),
    ).resolves.toBeDefined();
    expect(screen.queryByText(/needs your verdict/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /park/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions' })).toBeNull();
  });

  it('lists what the task depends on and what it blocks on Work, each a link to its page', async () => {
    const { panel } = await openTask({
      ...sqlite,
      deps: {
        awaitingOn: [],
        blocking: [{ id: 'MMR-418', status: 'awaiting', title: 'Remove the Norn backend' }],
        dependsOn: [{ id: 'MMR-416', status: 'done', title: 'Extract a dialect seam' }],
      },
    });

    const depends = within(panel).getByRole('region', { name: 'Depends on 1' });
    const row = within(depends).getByRole('link', { name: /Extract a dialect seam/ });
    expect(row).toHaveAttribute('href', '/p/MMR/416');
    expect(within(row).getByText('MMR-416').className).toContain('font-mono');
    expect(within(row).getByText('Done').className).toContain('text-ink-bright');
    const blocks = within(panel).getByRole('region', { name: 'Blocks 1' });
    expect(within(blocks).getByRole('link', { name: /Remove the Norn backend/ })).toHaveAttribute(
      'href',
      '/p/MMR/418',
    );
  });

  it('lists a dependent that waits on the task’s phase under Blocks, like a direct one', async () => {
    const { panel } = await openTask({
      ...sqlite,
      deps: {
        awaitingOn: [],
        blocking: [{ id: 'MMR-420', status: 'awaiting', title: 'Second phase', via: 'MMR-419' }],
        dependsOn: [],
      },
    });

    const blocks = within(panel).getByRole('region', { name: 'Blocks 1' });
    expect(within(blocks).getByRole('link', { name: /Second phase/ })).toHaveAttribute(
      'href',
      '/p/MMR/420',
    );
  });

  it('holds no rail and no chips: the task page is the one column under its tabs', async () => {
    await openTask({ ...sqlite, harness: 'claude-code', status: 'in_progress' });

    expect(screen.queryByRole('complementary', { name: 'Record details' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Record details' })).toBeNull();
    for (const chip of [/^Links/, /^Agent$/]) {
      expect(screen.queryByRole('button', { name: chip })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
    expect(screen.getByTestId('record-scroll')).toContainElement(screen.getByRole('tablist'));
  });

  it('shows the sessions and links the reason on the transition that settled the task', async () => {
    await openTask(
      {
        ...sqlite,
        history: [
          {
            at: new Date('2026-06-04T09:00:00.000Z'),
            caller: null,
            from: 'in_progress',
            handles: {
              harness: 'codex',
              session: 'conversation',
              worker_harness: 'claude',
              worker_session: 'build-session',
            },
            kind: 'lifecycle',
            reason: 'Shipped in https://example.com/pull/9.',
            to: 'done',
          },
        ],
        status: 'done',
      },
      {},
      'timeline',
    );

    // Each handle is its own part of the line (MMR-718), so match the handles' whole text.
    await expect(
      screen.findByText(
        (_, el) =>
          el?.tagName === 'SPAN' &&
          el.textContent?.replaceAll('\u00a0', ' ').trim() ===
            'Main codex/conversation · Worker claude/build-session',
      ),
    ).resolves.toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'https://example.com/pull/9' });
    // A handle's role word is sans ink-dim and its handle mono (MMR-926).
    const line = link.closest('p') ?? document.body;
    for (const [role, handle] of [
      ['Main', 'codex/conversation'],
      ['Worker', 'claude/build-session'],
    ] as const) {
      expect(within(line).getByText(role)).toHaveClass('text-ink-dim');
      expect(within(line).getByText(role)).not.toHaveClass('font-mono');
      expect(within(line).getByText(handle)).toHaveClass('font-mono');
    }
    expect(link.getAttribute('href')).toBe('https://example.com/pull/9');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.closest('p')?.textContent).toContain(' — Shipped in https://example.com/pull/9.');
  });
});

/** The start of the quiet sentence an empty Work tab reads (MMR-727). */
const QUIET = /^Nothing is running, ready to start, or waiting on you\./;
/** The Work tab's quiet sentence, which shows its body has rendered. */
const workShown = () => screen.findByText(QUIET);

describe('container page (MMR-450)', () => {
  const phase: EngineNode = engineContainer({
    description: 'Swap the **store** under the board.',
    id: 'MMR-2',
    next: 'Land the dialect first.\n\nThen remove the Norn backend.',
    parent: 'MMR-1',
    status: 'ready',
    title: 'SQLite replaces Norn',
    type: 'phase',
  });

  it('holds its direction in full in Details, rewritten from More rather than in place', async () => {
    serve(phase);
    await renderRoute(consoleRoutes, '/p/MMR/2?tab=details', quietClient());

    const panel = await screen.findByRole('tabpanel');
    await within(panel).findByText('Land the dialect first.');
    expect(within(panel).getByText('Then remove the Norn backend.')).toBeDefined();
    expect(within(panel).getByText('store').tagName).toBe('STRONG');
    expect(within(panel).queryByRole('button', { name: /Edit/ })).toBeNull();
  });

  it('says so in a quiet line at the body size when no direction is set', async () => {
    serve({ ...phase, next: undefined });
    await renderRoute(consoleRoutes, '/p/MMR/2?tab=details', quietClient());

    const quiet = await within(await screen.findByRole('tabpanel')).findByText('No direction set.');
    expect(quiet.classList).toContain('text-body');
    expect(quiet.classList).toContain('text-ink');
  });

  it('opens as the work page, with its path, its scoped Work, and no task actions', async () => {
    serve(phase);
    await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

    await expect(
      screen.findByRole('heading', { level: 1, name: 'SQLite replaces Norn' }),
    ).resolves.toBeDefined();
    // The status line's ID is mono inside a sans line (MMR-718), so match the line's whole text.
    expect((await header()).textContent?.replaceAll(/\s+/g, ' ')).toContain('Ready Phase MMR-2');
    expect(
      screen.getByRole('link', { name: /Hosted and external backends/ }).getAttribute('href'),
    ).toBe('/p/MMR/1');
    // An empty work read leaves the quiet sentence on Work.
    await expect(workShown()).resolves.toBeDefined();
    expect(screen.queryByRole('region', { name: /contents/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('asks for the work of its own subtree', async () => {
    serve(phase);
    await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

    await workShown();
    expect(nodeWork).toHaveBeenCalledWith({ data: { id: 'MMR-2', timeZone: 'America/New_York' } });
  });

  it('an initiative opens as the work page too, its parent the project', async () => {
    serve({
      ...phase,
      id: 'MMR-1',
      parent: null,
      title: 'Hosted and external backends',
      type: 'initiative',
    });
    await renderRoute(consoleRoutes, '/p/MMR/1', quietClient());

    await screen.findByRole('heading', { level: 1 });
    const parent = within(screen.getByRole('main')).getByRole('link', { name: 'Mimir' });
    expect(parent.getAttribute('href')).toBe('/p/MMR');
    await expect(workShown()).resolves.toBeDefined();
  });

  it('retires the rail and its Direction, About, and Artifacts chips', async () => {
    serve(phase);
    await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('complementary', { name: 'Record details' })).toBeNull();
    for (const chip of ['Direction', 'About', 'Artifacts']) {
      expect(screen.queryByRole('button', { name: chip })).toBeNull();
    }
  });

  it('makes New task its main action, filing into itself, with Edit and Edit direction… in More', async () => {
    serve(phase);
    await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

    const head = await header();
    expect(actionsOf(head)).toStrictEqual(['New task', 'More actions for MMR-2']);
    await expect(moreRows()).resolves.toStrictEqual(['Edit', 'Edit direction…']);
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Edit direction…' }),
    );
    await expect(screen.findByRole('textbox', { name: 'Direction' })).resolves.toHaveValue(
      'Land the dialect first.\n\nThen remove the Norn backend.',
    );
  });

  it('disables New task, Edit, and Edit direction… while offline', async () => {
    serve(phase);
    failNotes();
    await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

    await screen.findByText(/Offline/);
    expect(within(await header()).getByRole('button', { name: 'New task' })).toBeDisabled();
    const sheet = await openMore();
    expect(within(sheet).getByRole('button', { name: 'Edit' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(sheet).getByRole('button', { name: 'Edit direction…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('returns focus to More when Edit direction… closes', async () => {
    serve(phase);
    await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

    await chooseMore('Edit direction…');
    await screen.findByRole('textbox', { name: 'Direction' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^More actions for / })).toHaveFocus();
    });
  });

  it('lists what it depends on and what it blocks in Details, each status a dot and a bright word', async () => {
    serve({
      ...phase,
      deps: {
        awaitingOn: [],
        blocking: [{ id: 'MMR-758', status: 'awaiting', title: 'Daily briefing' }],
        dependsOn: [{ id: 'MMR-702', status: 'done', title: 'The decisions walkthrough' }],
      },
      target: '2026-11-30',
    });
    await renderRoute(consoleRoutes, '/p/MMR/2?tab=details', quietClient());

    const depends = await screen.findByRole('region', { name: 'Depends on 1' });
    const row = within(depends).getByRole('link', { name: /MMR-702/ });
    expect(row.getAttribute('href')).toBe('/p/MMR/702');
    expect(within(row).getByText('Done').className).toContain('text-ink-bright');
    expect(within(row).getByText('MMR-702').className).toContain('font-mono');
    expect(
      within(screen.getByRole('region', { name: 'Blocking 1' })).getByRole('link', {
        name: /MMR-758/,
      }),
    ).toBeDefined();
    const facts = screen.getByRole('region', { name: 'Facts' });
    expect(within(facts).getByText('Target')).toBeDefined();
    expect(within(facts).getByText('2026-11-30')).toBeDefined();
  });

  describe('tabs', () => {
    const withNote = { notes: [engineNote('Settled the dialect seam')] };

    it('opens on Work, with Details and the Timeline a tab away, and hides an empty Artifacts', async () => {
      serve(phase, withNote);
      await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

      await expect(
        screen.findByRole('tab', { name: 'Work', selected: true }),
      ).resolves.toBeDefined();
      expect(tabNames()).toStrictEqual(['Work ', 'Details ', 'Timeline 2']);
      await expect(workShown()).resolves.toBeDefined();
      expect(screen.queryByText('Settled the dialect seam')).toBeNull();
    });

    it('shows Artifacts with its count once one is attached, listing them', async () => {
      serve(
        {
          ...phase,
          artifacts: [{ createdAt: new Date(), id: 'MMR-a3', tags: [], title: 'Dialect spec' }],
        },
        withNote,
      );
      await renderRoute(consoleRoutes, '/p/MMR/2?tab=artifacts', quietClient());

      await expect(
        screen.findByRole('tab', { name: 'Artifacts 1', selected: true }),
      ).resolves.toBeDefined();
      expect(screen.getByRole('link', { name: /Dialect spec/ })).toHaveAttribute(
        'href',
        '/p/MMR/a3',
      );
    });

    it('Timeline puts ?tab=timeline in the URL and shows the notes and the composer', async () => {
      serve(phase, withNote);
      const { router: testRouter } = await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

      fireEvent.click(await screen.findByRole('tab', { name: /Timeline/ }));

      await expect(screen.findByText('Settled the dialect seam')).resolves.toBeDefined();
      expect(testRouter.state.location.searchStr).toBe('?tab=timeline');
      expect(screen.getByRole('textbox', { name: /note/i })).toBeDefined();
      expect(screen.getByRole('tab', { name: /Timeline/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(screen.queryByText(QUIET)).toBeNull();
      // The composer sits above the days, so a hairline closes it off (MMR-847).
      expect(screen.getByRole('tabpanel').querySelectorAll('.border-t.border-line')).toHaveLength(
        1,
      );
    });

    it('opens on the tab its URL names, as on a reload, and Work takes the parameter back out', async () => {
      serve(phase, withNote);
      const { router: testRouter } = await renderRoute(
        consoleRoutes,
        '/p/MMR/2?tab=timeline',
        quietClient(),
      );

      await expect(screen.findByText('Settled the dialect seam')).resolves.toBeDefined();
      fireEvent.click(screen.getByRole('tab', { name: 'Work' }));

      await expect(workShown()).resolves.toBeDefined();
      expect(testRouter.state.location.searchStr).toBe('');
    });

    it('drops a tab value it does not know', async () => {
      serve(phase, withNote);
      const { router: testRouter } = await renderRoute(
        consoleRoutes,
        '/p/MMR/2?tab=sections',
        quietClient(),
      );

      await expect(workShown()).resolves.toBeDefined();
      expect(testRouter.state.location.searchStr).toBe('');
    });

    it('opens on the first tab with something in it when the one asked for is empty', async () => {
      serve({ ...phase, distribution: {} }, withNote);
      await renderRoute(consoleRoutes, '/p/MMR/2?tab=artifacts', quietClient());

      await expect(
        screen.findByRole('tab', { name: 'Details', selected: true }),
      ).resolves.toBeDefined();
      // A container with no task under it has no Work tab.
      expect(tabNames()).toStrictEqual(['Details ', 'Timeline 2']);
    });

    it('replaces a URL that names a hidden tab with the tab it shows, so the page stays on it', async () => {
      serve({ ...phase, distribution: {} }, withNote);
      const { router: testRouter } = await renderRoute(
        consoleRoutes,
        '/p/MMR/2?tab=artifacts',
        quietClient(),
      );

      await screen.findByRole('tab', { name: 'Details', selected: true });
      await waitFor(() => {
        expect(testRouter.state.location.searchStr).toBe('?tab=details');
      });
      // Replaced, not pushed: Back leaves the page rather than returning to the hidden tab.
      expect(testRouter.history).toHaveLength(1);
    });

    it('keeps ?tab=artifacts while its cached record predates the artifact, and opens it once read', async () => {
      const attached = {
        ...phase,
        artifacts: [{ createdAt: new Date(), id: 'MMR-a3', tags: [], title: 'Dialect spec' }],
      };
      serve(attached, withNote);
      const served = vi.mocked(getNode).getMockImplementation();
      const held = Promise.withResolvers<void>();
      vi.mocked(getNode).mockImplementation(async (options) => {
        if (options.data.id === 'MMR-2' && options.data.facets?.length !== 1) {
          await held.promise;
        }
        return served!(options);
      });
      const client = quietClient();
      client.setQueryData(['node', 'MMR-2'], phase, { updatedAt: Date.now() - 60_000 });
      const { router: testRouter } = await renderRoute(
        consoleRoutes,
        '/p/MMR/2?tab=artifacts',
        client,
      );

      // The cached record shows the first tab with something in it at once.
      await screen.findByRole('tab', { name: 'Work', selected: true });
      held.resolve();

      await screen.findByRole('tab', { name: 'Artifacts 1', selected: true });
      expect(testRouter.state.location.searchStr).toBe('?tab=artifacts');
    });

    it('arrow keys move between the tabs', async () => {
      serve(phase, withNote);
      await renderRoute(consoleRoutes, '/p/MMR/2', quietClient());

      const work = await screen.findByRole('tab', { name: 'Work' });
      work.focus();
      await userEvent.keyboard('{ArrowRight}{ArrowRight}');

      await expect(screen.findByText('Settled the dialect seam')).resolves.toBeDefined();
      expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Timeline/ }));
    });

    it('folds its Timeline by day as a task page does, the composer on top', async () => {
      serve(phase, { notes: THREE_NOTES });
      await renderRoute(consoleRoutes, '/p/MMR/2?tab=timeline', quietClient());

      const panel = await screen.findByRole('tabpanel');
      await within(panel).findByText('Afternoon note');
      expect(foldsOf(panel)).toStrictEqual([
        ['Wednesday, 3 June 2', 'true'],
        ['Monday, 1 June 2', 'false'],
      ]);
      expect(within(panel).getByRole('button', { name: 'Add note' })).toBeDisabled();
    });
  });
});

/** Three notes over two days: one on Monday 1 June, two on Wednesday 3 June (New York). */
const THREE_NOTES = [
  engineNote('Older day note', '2026-06-01T15:00:00.000Z'),
  engineNote('Morning note', '2026-06-03T14:00:00.000Z'),
  engineNote('Afternoon note', '2026-06-03T18:00:00.000Z'),
];

/** Each day fold's trigger in `panel`: its text, and whether it is open. */
const foldsOf = (panel: HTMLElement) =>
  within(panel)
    .getAllByRole('button')
    .filter((button) => button.hasAttribute('aria-expanded'))
    .map((button) => [button.textContent, button.getAttribute('aria-expanded')]);

describe('task page verbs (MMR-453)', () => {
  it('a plain verb fires immediately', async () => {
    await openTask(engineTask({ id: 'MMR-51', status: 'ready' }));

    await userEvent.click(within(await header()).getByRole('button', { name: 'Start' }));

    expect(start).toHaveBeenCalledWith({ data: { id: 'MMR-51' } });
  });

  it('a verb that needs a reason asks for it first, then fires with it', async () => {
    await openTask(engineTask({ id: 'MMR-51', status: 'ready' }));

    await chooseMore('Park for later…');
    expect(park).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    await fillField(within(dialog).getByRole('textbox'), 'later');
    await userEvent.click(screen.getByRole('button', { name: /confirm/i }));

    expect(park).toHaveBeenCalledWith({ data: { id: 'MMR-51', reason: 'later' } });
  });

  it('cancels a queued task only after a reason is supplied', async () => {
    await openTask(engineTask({ id: 'MMR-417', lifecycle: 'queued', status: 'queued' }));

    await chooseMore('Cancel reservation…');
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Confirm' });
    expect(confirm).toBeDisabled();
    await fillField(within(dialog).getByRole('textbox'), 'run cancelled');
    await userEvent.click(confirm);

    await waitFor(() => {
      expect(unqueue).toHaveBeenCalledWith({ data: { id: 'MMR-417', reason: 'run cancelled' } });
    });
  });

  it('Stage on a task under review fires stage, and a staged task offers done and return', async () => {
    await openTask(engineTask({ id: 'MMR-70', lifecycle: 'under_review', status: 'under_review' }));

    await chooseMore('Stage');

    expect(stage).toHaveBeenCalledWith({ data: { id: 'MMR-70' } });
  });

  it('offers a staged task done and return but not stage', async () => {
    await openTask(engineTask({ id: 'MMR-71', lifecycle: 'staged', status: 'staged' }));

    const rows = await moreRows();
    expect(rows).toContain('Mark done');
    expect(rows).toContain('Send back…');
    expect(rows).not.toContain('Stage');
  });

  it('Approve in the header fires done', async () => {
    await openTask(
      engineTask({
        externalRef: 'https://example.test/pr/41',
        id: 'MMR-70',
        status: 'under_review',
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));

    expect(done).toHaveBeenCalledWith({ data: { id: 'MMR-70' } });
  });

  it('Send back… in the header fires return with the reason entered', async () => {
    await openTask(
      engineTask({
        externalRef: 'https://example.test/pr/41',
        id: 'MMR-70',
        status: 'under_review',
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Send back…' }));
    expect(returnTask).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: 'Send back' });
    await fillField(within(dialog).getByRole('textbox'), 'Cover the empty case');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(returnTask).toHaveBeenCalledWith({
        data: { id: 'MMR-70', reason: 'Cover the empty case' },
      });
    });
  });

  it('Send back… with no reason fires return without a reason field', async () => {
    await openTask(
      engineTask({
        externalRef: 'https://example.test/pr/41',
        id: 'MMR-70',
        status: 'under_review',
      }),
    );

    await userEvent.click(await screen.findByRole('button', { name: 'Send back…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send back' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(returnTask).toHaveBeenCalledTimes(1);
    });
    const [options] = vi.mocked(returnTask).mock.calls[0]!;
    expect(options.data).toEqual({ id: 'MMR-70' });
    expect(options.data).not.toHaveProperty('reason');
  });

  it('offline disables Edit and the verbs', async () => {
    const node = engineTask({ grooming: 'groomed', id: 'MMR-51', status: 'ready' });
    serve(node);
    // An errored read over loaded data is the console's offline signal.
    failNotes();
    await renderRoute(consoleRoutes, '/p/MMR/51', quietClient());

    await waitFor(async () => {
      expect(within(await header()).getByRole('button', { name: 'Start' })).toBeDisabled();
    });
    const sheet = await openMore();
    for (const name of ['Edit', 'Park for later…', 'Abandon…']) {
      expect(within(sheet).getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    }
  });
});

/** The open desktop More menu's rows, in order, with its separators as `—`. */
async function menuRows() {
  const menu = await screen.findByRole('menu');
  return [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((el) =>
    el.getAttribute('role') === 'separator' ? '—' : (el.textContent ?? ''),
  );
}

describe('desktop task actions', () => {
  const review = engineTask({
    externalRef: 'https://example.test/pr/41',
    id: 'MMR-70',
    lifecycle: 'under_review',
    status: 'under_review',
  });

  it('under review offers Stage, Mark done and Send back… before More, with Stage the one solid action', async () => {
    stubViewport('desktop');
    await openTask(review);

    const head = await header();
    expect(actionsOf(head)).toStrictEqual([
      'Stage',
      'Mark done',
      'Send back…',
      'More actions for MMR-70',
    ]);
    const solid = within(head)
      .getAllByRole('button')
      .filter((button) => button.dataset.variant === 'action')
      .map((button) => button.textContent);
    expect(solid).toStrictEqual(['Stage']);
  });

  it.each([
    ['Stage', stage],
    ['Mark done', done],
  ])('%s in the header writes to the task on the page', async (name, verb) => {
    stubViewport('desktop');
    await openTask(review);

    await userEvent.click(within(await header()).getByRole('button', { name }));

    await waitFor(() => {
      expect(verb).toHaveBeenCalledWith({ data: { id: 'MMR-70' } });
    });
  });

  it('Send back… asks for an optional reason and returns the task, and Cancel writes nothing', async () => {
    stubViewport('desktop');
    await openTask(review);
    const sendBack = within(await header()).getByRole('button', { name: 'Send back…' });

    await userEvent.click(sendBack);
    let dialog = await screen.findByRole('dialog', { name: 'Send back' });
    await fillField(within(dialog).getByRole('textbox'), 'Not this');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(returnTask).not.toHaveBeenCalled();

    await userEvent.click(sendBack);
    dialog = await screen.findByRole('dialog', { name: 'Send back' });
    expect(within(dialog).getByRole('textbox')).toHaveValue('');
    await fillField(within(dialog).getByRole('textbox'), 'Cover the empty case');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(returnTask).toHaveBeenCalledWith({
        data: { id: 'MMR-70', reason: 'Cover the empty case' },
      });
    });
    expect(returnTask).toHaveBeenCalledTimes(1);
  });

  it('Send back…’s reason keeps its visible label, and the name it gives, while you type (MMR-1023)', async () => {
    stubViewport('desktop');
    await openTask(review);
    await userEvent.click(within(await header()).getByRole('button', { name: 'Send back…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send back' });
    const field = within(dialog).getByRole('textbox', { name: 'Reason optional' });
    // The label carries the field (DESIGN.md, Color roles): no placeholder stands in for it.
    expect(field).not.toHaveAttribute('placeholder');

    await fillField(field, 'Cover the empty case');

    const label = within(dialog).getByText('Reason');
    expect(label).toBeVisible();
    expect(label).not.toHaveClass('sr-only');
    expect(within(dialog).getByText('optional')).toBeVisible();
    expect(within(dialog).getByRole('textbox', { name: 'Reason optional' })).toBe(field);
  });

  it('More keeps the record’s groups and repeats no direct action', async () => {
    stubViewport('desktop');
    await openTask(review);

    await userEvent.click(
      within(await header()).getByRole('button', { name: 'More actions for MMR-70' }),
    );
    await expect(menuRows()).resolves.toStrictEqual([
      'Edit',
      '—',
      'Park for later…',
      'Mark blocked…',
      '—',
      'Abandon…',
    ]);
  });

  it.each([
    ['ready', { lifecycle: 'todo' as const, status: 'ready' as const }, ['Start']],
    [
      'blocked on you, over a review',
      {
        blockOwner: 'you' as const,
        hold: 'blocked' as const,
        lifecycle: 'under_review' as const,
        status: 'blocked' as const,
      },
      [],
    ],
    [
      'parked over a review',
      { hold: 'parked' as const, lifecycle: 'under_review' as const, status: 'parked' as const },
      [],
    ],
    ['staged', { lifecycle: 'staged' as const, status: 'staged' as const }, []],
    ['in progress', { lifecycle: 'in_progress' as const, status: 'in_progress' as const }, []],
  ])('keeps the direct action its state calls for: %s', async (_name, state, direct) => {
    stubViewport('desktop');
    await openTask(engineTask({ id: 'MMR-70', ...state }));

    expect(actionsOf(await header())).toStrictEqual([...direct, 'More actions for MMR-70']);
  });

  it('holds every write while one is pending, so a second press sends nothing', async () => {
    stubViewport('desktop');
    await openTask(review);
    const write = Promise.withResolvers<EngineNode>();
    vi.mocked(stage).mockImplementationOnce(async () => write.promise);
    const head = await header();

    const held = (name: string) =>
      expect(within(head).getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(within(head).getByRole('button', { name: 'Stage' }));
    await waitFor(() => {
      held('Stage');
    });
    held('Mark done');
    held('Send back…');
    // The hold keeps focus on the pressed action.
    expect(within(head).getByRole('button', { name: 'Stage' })).toHaveFocus();
    await userEvent.click(within(head).getByRole('button', { name: 'Stage' }));
    await userEvent.click(within(head).getByRole('button', { name: 'Send back…' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(within(head).getByRole('button', { name: 'More actions for MMR-70' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Park for later…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.keyboard('{Escape}');
    expect(stage).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();

    write.resolve(engineTask({ id: 'MMR-70', lifecycle: 'staged', status: 'staged' }));
    await waitFor(() => {
      expect(within(head).getByRole('button', { name: 'Stage' })).not.toHaveAttribute(
        'aria-disabled',
      );
    });
  });

  it('shows a refusal and keeps the page, its actions free for another try', async () => {
    stubViewport('desktop');
    vi.mocked(stage).mockRejectedValueOnce(
      new MimirError('invariant', 'MMR-70 is in a delivery that has not landed'),
    );
    await openTask(review);
    const head = await header();

    await userEvent.click(within(head).getByRole('button', { name: 'Stage' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('MMR-70 is in a delivery that has not landed');
    });
    await waitFor(() => {
      expect(within(head).getByRole('button', { name: 'Stage' })).not.toHaveAttribute(
        'aria-disabled',
      );
    });
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('a refused Send back keeps its dialog and the reason for another try', async () => {
    stubViewport('desktop');
    vi.mocked(returnTask).mockRejectedValueOnce(new MimirError('conflict', 'MMR-70 moved on'));
    await openTask(review);

    await userEvent.click(within(await header()).getByRole('button', { name: 'Send back…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send back' });
    await fillField(within(dialog).getByRole('textbox'), 'Cover the empty case');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('MMR-70 moved on');
    });
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeEnabled();
    });
    expect(screen.getByRole('dialog', { name: 'Send back' })).toBe(dialog);
    expect(within(dialog).getByRole('textbox')).toHaveValue('Cover the empty case');
  });

  it('offline in the browser disables the actions and sends nothing', async () => {
    stubViewport('desktop');
    await openTask(review);
    const head = await header();

    act(() => {
      onlineManager.setOnline(false);
    });
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });

    for (const name of ['Stage', 'Mark done', 'Send back…']) {
      expect(within(head).getByRole('button', { name })).toBeDisabled();
    }
    await userEvent.click(within(head).getByRole('button', { name: 'More actions for MMR-70' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Abandon…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(stage).not.toHaveBeenCalled();
  });

  it('a staged task keeps Mark done and Send back… in More', async () => {
    stubViewport('desktop');
    await openTask(engineTask({ id: 'MMR-71', lifecycle: 'staged', status: 'staged' }));

    await userEvent.click(
      within(await header()).getByRole('button', { name: 'More actions for MMR-71' }),
    );
    const rows = await menuRows();
    expect(rows.slice(0, 5)).toStrictEqual(['Edit', '—', 'Mark done', 'Send back…', '—']);
    expect(rows).not.toContain('Stage');
  });
});
