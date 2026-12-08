import type { EngineTree } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, onTestFinished, vi } from 'vitest';

import { consoleOpenTasks, seedPromote } from '../api/fns/browse';
import { depend } from '../api/fns/nodes';
import { create, projects, tree } from '../api/fns/shell';
import type { PromotedSeed } from '../api/seed-mutations';
import { AuthoringSheet } from '../components/authoring-sheet';
import type { AuthoringSheetProps } from '../components/authoring-sheet';
import { engineSeed } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderInRouter } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

/** A tree node (homeOptions reads id/title/type/open_ended/children). */
function treeNode(
  id: string,
  title: string,
  type: 'initiative' | 'phase' | 'project',
  children: EngineTree[] = [],
  openEnded = false,
): EngineTree {
  return engineTree(
    { id, status: 'in_progress', title, type, ...(openEnded ? { open_ended: true } : {}) },
    children,
  );
}

const mmrTree = treeNode('MMR', 'Mimir', 'project', [
  treeNode('MMR-1', 'build', 'initiative', [
    treeNode('MMR-7', 'Phase 5 — UI', 'phase'),
    treeNode('MMR-2', 'Phase 0', 'phase'),
  ]),
  treeNode('MMR-9', 'Polish', 'initiative', [], true),
]);
const webTree = treeNode('WEB', 'Website', 'project', [treeNode('WEB-1', 'launch', 'initiative')]);

const depRows = [
  engineTask({ id: 'MMR-40', status: 'ready', title: 'auth tokens' }),
  engineTask({ id: 'MMR-41', lifecycle: 'in_progress', status: 'in_progress', title: 'auth UI' }),
];

// Before each case's own answers, so a case's seed-write mock outlives renderSheet.
beforeEach(() => {
  serveBrowse({ tasks: depRows });
});

/** A promote's echo: the seed, now promoted, and the task it spawned. */
const promotion: PromotedSeed = {
  created: 'MMR-42',
  seed: engineSeed({ id: 'MMR-s1', lifecycle: 'promoted', spawned: ['MMR-42'] }),
  spawnedId: 'MMR-42',
};

/** The node the Engine answers a create with. */
const created = (id: string) => engineTask({ id, status: 'ready' });

function mockReads() {
  serveShell({
    projects: [
      engineProject({ id: 'MMR', title: 'Mimir' }),
      engineProject({ id: 'WEB', title: 'Website' }),
    ],
    trees: { MMR: mmrTree, WEB: webTree },
  });
  serveNodes();
  vi.mocked(create).mockResolvedValue(created('MMR-99'));
}

async function renderSheet(props: Partial<AuthoringSheetProps> = {}) {
  mockReads();
  const onOpenChange = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { refetchInterval: false, retry: false } },
  });
  const sheet = (extra: Partial<AuthoringSheetProps>) => (
    <AuthoringSheet open onOpenChange={onOpenChange} projectKey="MMR" {...props} {...extra} />
  );
  const { rerender: rerenderSheet, router } = await renderInRouter(sheet({}), client);
  const rerender = (extra: Partial<AuthoringSheetProps>) => {
    rerenderSheet(sheet(extra));
  };
  return { client, onOpenChange, rerender, router };
}

/**
 * The dialog focuses the title on the next animation frame after it opens, so
 * a test that clicks another field and types first can see its keystrokes land
 * in the title instead.
 */
async function titleFocused() {
  await waitFor(() => expect(screen.getByLabelText('Title')).toHaveFocus());
}

/** The retry posture's status line, beside the picker's own result announcements. */
const retryStatus = () =>
  screen.getAllByRole('status').find((line) => line.textContent.includes('MMR-99'));

/** The retry posture's status line after a promote, naming the spawned task. */
const promoteRetryStatus = () =>
  screen.getAllByRole('status').find((line) => line.textContent.includes('MMR-42'));

/** The Depends on search box: "Depends on" in New task, "Tasks" under Promote's Depends on fold. */
const depsBox = () => screen.getByRole('combobox', { name: /^(Depends on|Tasks)/ });

/** The Parent picker's button, named by its label and the parent it shows. */
const homeButton = () => screen.getByRole('button', { name: /^Parent/ });

/** The sheet is interactable once the tree resolved into Home and the title took focus. */
async function sheetReady() {
  await waitFor(() => expect(homeButton()).toHaveAccessibleName(/build/));
  await titleFocused();
}

/** Promote submit is enabled once the tree resolved a legal (effective) home and the title took focus. */
async function promoteReady() {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Promote' })).toBeEnabled());
  await titleFocused();
}

describe('authoringSheet', () => {
  it('waits until the sheet opens to read projects and the home tree', async () => {
    const { rerender } = await renderSheet({ open: false });
    expect(projects).not.toHaveBeenCalled();
    expect(tree).not.toHaveBeenCalled();

    rerender({ open: true });
    await sheetReady();
    expect(projects).toHaveBeenCalled();
    expect(tree).toHaveBeenCalledWith({ data: { id: 'MMR' } });
  });

  it('renders the 19a form in the Form sheet: type, autofocused title, HOME, description, deps, signals, commits', async () => {
    await renderSheet();
    await sheetReady();

    // The Form sheet names itself for the type; its close stands in for the old esc hint.
    const sheet = screen.getByRole('dialog', { name: 'New task' });
    expect(sheet).toHaveAttribute('data-size', 'form');
    expect(within(sheet).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Task' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Phase' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Initiative' })).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveFocus();
    // Opened in a project, the sheet names it in its context line and offers no Project field.
    expect(sheet).toHaveTextContent('MMR Mimir');
    expect(screen.queryByRole('button', { name: /^Project/ })).not.toBeInTheDocument();
    expect(homeButton()).toHaveAccessibleName(/MMR-1 — build/);
    expect(screen.getByLabelText(/^Description/)).toBeInTheDocument();
    expect(screen.getByText('markdown ok')).toBeInTheDocument();
    // Depends on is a form field: no placeholder, its help in sentence case.
    expect(depsBox()).not.toHaveAttribute('placeholder');
    expect(depsBox()).toHaveAccessibleDescription(
      "This task won't read ready until these are done.",
    );
    expect(screen.getByRole('button', { expanded: false, name: /^Signals/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Create another')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create & open' })).toBeInTheDocument();
    // Invariant 1 / ADR 0019 §5: nodes are born `new`; no status field, ever.
    expect(screen.queryByText(/status/i)).not.toBeInTheDocument();
  });

  // parent-options.test.ts owns the table of node homes; the phase switch proves the sheet passes
  // its type. An initiative's project rows are the sheet's own branch, outside that table.
  it('type governs legal homes: a phase offers initiatives only, an initiative bare projects', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.click(screen.getByRole('radio', { name: 'Phase' }));
    await user.click(homeButton());
    await expect(screen.findByRole('option', { name: /build/ })).resolves.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Polish/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Phase 0/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /build/ }));

    // An initiative's parent is the project itself, so Parent leaves.
    await user.click(screen.getByRole('radio', { name: 'Initiative' }));
    expect(screen.queryByRole('button', { name: /^Parent/ })).not.toBeInTheDocument();
  });

  // A task never moves to another project; only an opening with no project scope (the jump
  // palette outside any project) chooses one, from every project.
  it('offers a Project field only when opened with no project, for choosing where the task goes', async () => {
    const user = userEvent.setup();
    await renderSheet({ projectKey: undefined });
    await sheetReady();
    await user.click(screen.getByRole('button', { name: /^Project/ }));
    await expect(screen.findByRole('option', { name: /Mimir/ })).resolves.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Website/ })).toBeInTheDocument();
  });

  it('with no project scope, choosing another project resets Parent and creates there (MMR-846)', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet({ projectKey: undefined });
    await sheetReady();
    // A parent other than the default, then a switch away and back: the pick does not survive.
    await user.click(homeButton());
    await user.click(await screen.findByRole('option', { name: /Polish/ }));
    await waitFor(() => {
      expect(homeButton()).toHaveAccessibleName(/MMR-9/);
    });
    const pickProject = async (name: RegExp) => {
      await user.click(screen.getByRole('button', { name: /^Project/ }));
      await user.click(await screen.findByRole('option', { name }));
    };
    await pickProject(/Website/);
    await waitFor(() => {
      expect(homeButton()).toHaveAccessibleName(/WEB-1/);
    });
    await pickProject(/Mimir/);
    await waitFor(() => {
      expect(homeButton()).toHaveAccessibleName(/MMR-1/);
    });
    await pickProject(/Website/);
    await waitFor(() => {
      expect(homeButton()).toHaveAccessibleName(/WEB-1/);
    });
    await user.type(screen.getByLabelText('Title'), 'Landing copy');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ parent: 'WEB-1' }) }),
      );
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('takes a project that arrives after the sheet opened, not the first listed (MMR-846)', async () => {
    const { rerender } = await renderSheet({ projectKey: undefined });
    await sheetReady();
    rerender({ projectKey: 'WEB' });
    const sheet = screen.getByRole('dialog', { name: 'New task' });
    await waitFor(() => {
      expect(sheet).toHaveTextContent('WEB Website');
    });
    expect(screen.queryByRole('button', { name: /^Project/ })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(homeButton()).toHaveAccessibleName(/WEB-1/);
    });
  });

  it('leaves a chosen dependency out of the list, so the other matches stay reachable (MMR-846)', async () => {
    // Nine matches against a list of eight: choosing one frees its slot for the ninth.
    const nine = Array.from({ length: 9 }, (_, i) =>
      engineTask({ id: `MMR-${String(60 + i)}`, status: 'ready', title: `auth step ${String(i)}` }),
    );
    serveBrowse({ tasks: nine });
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();
    await user.type(depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-60/ }));
    await user.type(depsBox(), 'auth');
    await expect(screen.findByRole('option', { name: /MMR-68/ })).resolves.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /MMR-60/ })).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(8);
  });

  it('hides the last search rows while the next one runs, so none can be picked stale (MMR-846)', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();
    await user.type(depsBox(), 'auth');
    await screen.findByRole('option', { name: /MMR-40/ });
    await user.type(depsBox(), 'x');
    expect(screen.queryByRole('option', { name: /MMR-40/ })).toBeNull();
    expect(screen.getByText('Searching…')).toBeInTheDocument();
  });

  it('keeps the rows shown while their own search refetches in the background (MMR-846)', async () => {
    const user = userEvent.setup();
    const { client } = await renderSheet();
    await sheetReady();
    await user.type(depsBox(), 'auth');
    await screen.findByRole('option', { name: /MMR-40/ });
    // The same search reads again (a focus or reconnect refetch) and has not answered yet.
    vi.mocked(consoleOpenTasks).mockReturnValue(
      // oxlint-disable-next-line promise/avoid-new -- a read that never answers
      new Promise(() => undefined),
    );
    act(() => {
      void client.refetchQueries({ type: 'active' });
    });
    await waitFor(() => {
      expect(client.isFetching()).toBeGreaterThan(0);
    });
    // Let the refetch's observer update reach React while the read is still pending.
    await act(async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 0);
      await promise;
    });
    expect(client.isFetching()).toBeGreaterThan(0);
    expect(screen.getByRole('option', { name: /MMR-40/ })).toBeInTheDocument();
  });

  it('says a Depends on search waits for the connection, not that it is searching, while offline (MMR-846)', async () => {
    const user = userEvent.setup();
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });
    await renderSheet();
    await sheetReady();
    act(() => {
      onlineManager.setOnline(false);
    });
    await user.type(depsBox(), 'auth');
    await expect(
      screen.findByText("You're offline, so tasks can't be searched."),
    ).resolves.toBeInTheDocument();
    expect(screen.queryByText('Searching…')).toBeNull();
  });

  it('creates a task, then applies DEPENDS-ON via /depend, and closes', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    // Picking appends a chip; its remove is a real button.
    expect(screen.getByRole('button', { name: 'Remove MMR-40' })).toBeInTheDocument();
    // The picker asks the host for every board's open tasks matching the text.
    expect(consoleOpenTasks).toHaveBeenCalledWith({ data: { q: 'auth' } });

    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        data: { parent: 'MMR-1', title: 'Wire auth', type: 'task' },
      });
      expect(depend).toHaveBeenCalledWith({ data: { id: 'MMR-99', on: ['MMR-40'] } });
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('a connection that drops mid-create sends no dependency write on reconnect (MMR-845)', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();
    const { promise: pending, resolve: finishCreate } =
      Promise.withResolvers<ReturnType<typeof created>>();
    vi.mocked(create).mockReturnValueOnce(pending);
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });

    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());

    act(() => {
      onlineManager.setOnline(false);
    });
    finishCreate(created('MMR-99'));

    // The sheet reports the partial create and frees its commits to retry.
    await screen.findByRole('button', { name: 'Retry deps' });
    expect(retryStatus()).toHaveTextContent(
      "Created MMR-99, but you're offline, so its dependencies weren't added. Retry deps once you're back online.",
    );
    expect(toast.error).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();

    act(() => {
      onlineManager.setOnline(true);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(depend).not.toHaveBeenCalled();
    // Back online, the status no longer says offline: Retry deps can run now.
    expect(retryStatus()).toHaveTextContent(
      "Created MMR-99, but its dependencies weren't added while you were offline. Retry deps to add them.",
    );
  });

  // MMR-846: a chip removed mid-Create left the POST attaching it; Home switched mid-Create
  // left Retry deps validating against a project with no legal parent.
  it('holds Parent, Depends on, and Tags while a Create commit runs, as the rest of the form holds', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();
    const { promise: pending, resolve: finishCreate } =
      Promise.withResolvers<ReturnType<typeof created>>();
    vi.mocked(create).mockReturnValueOnce(pending);

    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(screen.getByRole('combobox', { name: /^Depends on/ }), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: /^Signals/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());

    expect(screen.getByRole('button', { name: /^Parent/ })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: /^Tags/ })).toHaveAttribute('data-disabled');
    expect(screen.getByRole('combobox', { name: /^Depends on/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Remove .*MMR-40$/ })).toBeDisabled();

    finishCreate(created('MMR-99'));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(depend).toHaveBeenCalledExactlyOnceWith({ data: { id: 'MMR-99', on: ['MMR-40'] } });
  });

  it('Retry deps sends against the saved task even when the form’s Parent no longer resolves', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();
    vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));
    // The create's refetch finds no legal home left in the project.
    vi.mocked(tree).mockResolvedValue(treeNode('MMR', 'Mimir', 'project'));

    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(screen.getByRole('combobox', { name: /^Depends on/ }), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    const retry = await screen.findByRole('button', { name: 'Retry deps' });
    // The Home the form shows went with the refetch.
    await waitFor(() => expect(homeButton()).not.toHaveAccessibleName(/build/));

    expect(retry).toBeEnabled();
    await user.click(retry);
    await waitFor(() =>
      expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-99', on: ['MMR-40'] } }),
    );
    expect(create).toHaveBeenCalledOnce();
  });

  it('Create another focuses Title after a successful Retry deps (the retry left its fieldset disabled)', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();
    vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));

    await user.click(screen.getByLabelText('Create another'));
    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await user.click(await screen.findByRole('button', { name: 'Retry deps' }));

    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue(''));
    expect(screen.getByLabelText('Title')).toHaveFocus();
  });

  it('a removed dep chip is not applied', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Solo');
    await user.type(depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Remove MMR-40' }));

    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ title: 'Solo' }) });
    expect(depend).not.toHaveBeenCalled();
  });

  it('a depend failure keeps the sheet open on a retry posture: the created node surfaces, fields freeze', async () => {
    const user = userEvent.setup();
    const { onOpenChange, router } = await renderSheet();
    vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('would create a cycle'));
    // Create mode has no other narrator for this failure — the hook's toast
    // is the only one (MMR-273: exactly one toast per outcome).
    expect(toast.error).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();

    // The created node stays visible + linked so the user can retry the dep.
    await screen.findByRole('button', { name: 'Retry deps' });
    expect(retryStatus()).toHaveTextContent('MMR-99 created — dependencies not yet attached.');
    // Fields the created node can no longer absorb are frozen…
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.getByLabelText(/^Description/)).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Phase' })).toBeDisabled();
    expect(homeButton()).toBeDisabled();
    // …while the dep chips stay editable for the retry.
    expect(depsBox()).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Remove MMR-40' })).toBeEnabled();

    // "open it" links to the created node's page without any further write.
    const openIt = screen.getByRole('link', { name: 'open it' });
    expect(openIt).toHaveAttribute('href', '/p/MMR/99');
    // A modified click is left to the browser (a new tab) and leaves the retry
    // posture alone. jsdom cannot open a tab, so a global listener records that
    // the link did not cancel the click, then cancels jsdom's navigation.
    let leftToBrowser = false;
    const cancelNavigation = (event: MouseEvent) => {
      leftToBrowser = !event.defaultPrevented;
      event.preventDefault();
    };
    globalThis.addEventListener('click', cancelNavigation);
    onTestFinished(() => {
      globalThis.removeEventListener('click', cancelNavigation);
    });
    await user.keyboard('{Meta>}');
    await user.click(openIt);
    await user.keyboard('{/Meta}');
    globalThis.removeEventListener('click', cancelNavigation);
    expect(leftToBrowser).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Retry deps' })).toBeDefined();
    await user.click(openIt);
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/99'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('retrying after a depend failure re-attaches to the created node — never a duplicate create', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await user.click(await screen.findByRole('button', { name: 'Retry deps' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

    // Exactly one node was ever created; the depend was attempted twice.
    expect(create).toHaveBeenCalledTimes(1);
    expect(depend).toHaveBeenCalledTimes(2);
    expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-99', on: ['MMR-40'] } });
  });

  it('Escape closes the Parent picker first, not the sheet', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Precious typing');
    await user.click(homeButton());
    await expect(screen.findByRole('listbox')).resolves.toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Title')).toHaveValue('Precious typing');

    // With no popup open, Escape dismisses the sheet itself.
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('esc closes the open DEPENDS-ON results list before the sheet', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.type(depsBox(), 'auth');
    await screen.findByRole('option', { name: /MMR-40/ });

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('option', { name: /MMR-40/ })).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('names the sheet for the type it creates', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.click(screen.getByRole('radio', { name: 'Phase' }));
    expect(screen.getByRole('dialog', { name: 'New phase' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Initiative' }));
    expect(screen.getByRole('dialog', { name: 'New initiative' })).toBeInTheDocument();
  });

  it('Cancel and the close back out without a write', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Never mind');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('starts with an empty title when reopened after Cancel', async () => {
    stubViewport('desktop');
    const user = userEvent.setup();
    const { onOpenChange, rerender } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Discard this draft');
    expect(screen.getByLabelText('Title')).toHaveValue('Discard this draft');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    rerender({ open: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    rerender({ open: true });
    await titleFocused();
    expect(screen.getByLabelText('Title')).toHaveValue('');
  });

  it('type segments follow the radiogroup pattern: arrows move selection, one tab stop', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    const taskSegment = screen.getByRole('radio', { name: 'Task' });
    expect(taskSegment).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'Phase' })).toHaveAttribute('tabindex', '-1');

    taskSegment.focus();
    await user.keyboard('{ArrowRight}');
    const phase = screen.getByRole('radio', { name: 'Phase' });
    expect(phase).toBeChecked();
    expect(phase).toHaveFocus();
    expect(screen.getByRole('radio', { name: 'Task' })).toHaveAttribute('tabindex', '-1');

    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('radio', { name: 'Task' })).toBeChecked();
  });

  it('exposes the arrow-highlighted dep option to AT via aria-activedescendant', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    const box = depsBox();
    expect(box).not.toHaveAttribute('aria-activedescendant');
    await user.type(box, 'auth');
    const first = await screen.findByRole('option', { name: /MMR-40/ });
    await waitFor(() => expect(box).toHaveAttribute('aria-activedescendant', first.id));

    await user.keyboard('{ArrowDown}');
    expect(box).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: /MMR-41/ }).id,
    );
  });

  it('Create another clears the title, keeps Type and Parent, and stays open with Title focused', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.click(screen.getByRole('radio', { name: 'Phase' }));
    await user.click(homeButton());
    await user.click(await screen.findByRole('option', { name: /Polish/ }));
    await user.click(screen.getByLabelText('Create another'));
    await user.type(screen.getByLabelText('Title'), 'First of many');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue(''));
    expect(screen.getByLabelText('Title')).toHaveFocus();
    expect(screen.getByRole('radio', { name: 'Phase' })).toBeChecked();
    expect(homeButton()).toHaveAccessibleName(/Polish/);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("create & open lands on the fresh node's page and closes", async () => {
    const user = userEvent.setup();
    const { onOpenChange, router } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Open me');
    await user.click(screen.getByRole('button', { name: 'Create & open' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/99'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('creates a phase with type=phase and no task-only signal fields', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.click(screen.getByRole('radio', { name: 'Phase' }));
    // Depends on is task-level, hidden for containers.
    expect(screen.queryByRole('combobox', { name: /^Depends on/ })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Title'), 'Hardening');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        data: { parent: 'MMR-1', title: 'Hardening', type: 'phase' },
      });
    });
  });

  it('creates an initiative homed on the bare project KEY', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.click(screen.getByRole('radio', { name: 'Initiative' }));
    await user.type(screen.getByLabelText('Title'), 'Meridian');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        data: { parent: 'MMR', title: 'Meridian', type: 'initiative' },
      });
    });
  });

  it('signals expand to size, priority, and tags; the picks ride the POST', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Signal-rich');
    await user.click(screen.getByRole('button', { name: /^Signals/ }));
    await user.click(screen.getByRole('radio', { name: 'p1' }));
    await user.click(screen.getByRole('radio', { name: 'Small' }));
    await user.type(screen.getByRole('textbox', { name: /^Tags/ }), 'ui, meridian');
    await user.keyboard('{Enter}');

    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        data: {
          parent: 'MMR-1',
          priority: 'p1',
          size: 'small',
          tags: ['ui', 'meridian'],
          title: 'Signal-rich',
          type: 'task',
        },
      });
    });
  });

  // MMR-795: the sheet sets size and priority with the edit sheet's Segmented Control.
  it('size and priority are the edit sheet’s field Segmented Controls, None picked first', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.click(screen.getByRole('button', { name: /^Signals/ }));
    const size = screen.getByRole('radiogroup', { name: 'Size' });
    const priority = screen.getByRole('radiogroup', { name: 'Priority' });
    expect(
      within(size)
        .getAllByRole('radio')
        .map((segment) => segment.textContent),
    ).toEqual(['None', 'Small', 'Medium', 'Large']);
    expect(
      within(priority)
        .getAllByRole('radio')
        .map((segment) => segment.textContent),
    ).toEqual(['None', 'p0', 'p1', 'p2', 'p3']);
    expect(within(size).getByRole('radio', { name: 'None' })).toBeChecked();
    expect(within(priority).getByRole('radio', { name: 'None' })).toBeChecked();
    // The field track spans the field at the control height, as every form control does.
    expect(size).toHaveClass('w-full', 'min-h-[50px]');
    // Priorities are machine vocabulary in mono; None stays sans.
    expect(within(priority).getByRole('radio', { name: 'p0' })).toHaveClass('font-mono');
    expect(within(priority).getByRole('radio', { name: 'None' })).not.toHaveClass('font-mono');
  });

  // ADR 0019 MMR-743: a form's Segmented Control selects with the accent, never a status hue.
  it('a picked priority takes the selection wash, never a status hue', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.click(screen.getByRole('button', { name: /^Signals/ }));
    for (const priority of ['p0', 'p1', 'p2', 'p3']) {
      const segment = screen.getByRole('radio', { name: priority });
      await user.click(segment);
      expect(segment).toBeChecked();
      expect(segment.className).not.toMatch(/status-/);
      expect(segment.className.split(/\s+/)).toEqual(
        expect.arrayContaining(['bg-accent/12', 'text-accent-foreground']),
      );
    }
  });

  it('None takes a picked size and priority back off the create', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Plain');
    await user.click(screen.getByRole('button', { name: /^Signals/ }));
    const size = screen.getByRole('radiogroup', { name: 'Size' });
    const priority = screen.getByRole('radiogroup', { name: 'Priority' });
    await user.click(within(size).getByRole('radio', { name: 'Large' }));
    await user.click(within(priority).getByRole('radio', { name: 'p2' }));
    await user.click(within(size).getByRole('radio', { name: 'None' }));
    await user.click(within(priority).getByRole('radio', { name: 'None' }));

    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({
        data: { parent: 'MMR-1', title: 'Plain', type: 'task' },
      });
    });
  });

  it('blocks create while the title is empty or the page is offline', async () => {
    const user = userEvent.setup();
    const { rerender } = await renderSheet();
    await sheetReady();
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();

    await user.type(screen.getByLabelText('Title'), 'Solo');
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Create & open' })).toBeEnabled();

    rerender({ offline: true });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
    });
    expect(screen.getByRole('button', { name: 'Create & open' })).toBeDisabled();
  });

  it('pre-fills title, description, and home for the promote seam (MMR-248)', async () => {
    await renderSheet({
      context: <span>Promote seed</span>,
      prefill: { description: 'From a seed.', home: 'MMR-7', title: 'Promoted' },
    });
    await waitFor(() => expect(homeButton()).toHaveAccessibleName(/Phase 5 — UI/));
    expect(screen.getByLabelText('Title')).toHaveValue('Promoted');
    expect(screen.getByLabelText(/^Description/)).toHaveValue('From a seed.');
    // The caller's context line describes the sheet, under its title.
    expect(screen.getByRole('dialog', { name: 'New task' })).toHaveAccessibleDescription(
      'Promote seed',
    );
  });

  describe('promote mode (24a, MMR-248)', () => {
    it('locks the type, shows the provenance strip, and swaps the footer', async () => {
      await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      await promoteReady();

      // a seed germinates into a task — the type selector is gone, not just hidden
      expect(screen.queryByRole('radio', { name: 'Task' })).not.toBeInTheDocument();
      // DEPENDS ON is present but collapsed by default — the field stays hidden
      // until the disclosure is opened (deps are chained onto the spawned task)
      expect(screen.getByRole('button', { name: /^depends on/i })).toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: /^Tasks/ })).not.toBeInTheDocument();
      // provenance contract, verbatim — and the word "dispose" appears nowhere
      expect(document.body.textContent).toContain(
        'The task links back to MMR-s1; when it settles, the seed surfaces as ready to resolve — your verdict, never auto-closed.',
      );
      expect(document.body.textContent?.toLowerCase()).not.toContain('dispose');
      // the sheet is titled for the promote, and the footer note says what Promote leads to
      expect(screen.getByRole('dialog', { name: 'Promote seed' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Promote' })).toHaveAccessibleDescription(
        'The seed stays in the queue as promoted.',
      );
      expect(screen.getByRole('button', { name: 'Promote & open' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Create another')).not.toBeInTheDocument();
    });

    it('submits to the promote endpoint with the edited body, never the create route', async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      const { onOpenChange } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { description: 'Repro steps.', title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      await promoteReady();

      await user.click(screen.getByRole('button', { name: 'Promote' }));
      await waitFor(() => {
        // parent is the suggested standing home (MMR-9 'Polish'), the lone ∞ container
        expect(seedPromote).toHaveBeenCalledWith({
          data: {
            description: 'Repro steps.',
            id: 'MMR-s1',
            parent: 'MMR-9',
            title: 'Tree lens scroll',
          },
        });
      });
      expect(create).not.toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledExactlyOnceWith('Promoted MMR-s1 → MMR-42');
      expect(toast.error).not.toHaveBeenCalled();
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });

    it("promote & open lands on the spawned task's page and closes", async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      const { onOpenChange, router } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      await promoteReady();

      await user.click(screen.getByRole('button', { name: 'Promote & open' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/42'));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('suggests the lone standing home for a bug and labels it', async () => {
      await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'x' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      await promoteReady();
      // MMR-9 'Polish' is the only open-ended container → the suggested home
      expect(homeButton()).toHaveAccessibleName(/Polish/);
      expect(homeButton()).toHaveAccessibleDescription(
        'Suggested for a bug: the project’s one standing container.',
      );
    });

    it('offers no suggestion for a non-bug kind — silent first-home fallback', async () => {
      await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'x' },
        promote: { kind: 'idea', seedId: 'MMR-s2' },
      });
      await promoteReady();
      expect(screen.queryByText(/^Suggested/)).not.toBeInTheDocument();
      // the picker falls back to the first legal home, silently
      expect(homeButton()).toHaveAccessibleName(/build/);
    });

    it('offers no suggestion when the project has no standing home, even for a bug', async () => {
      await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'x' },
        projectKey: 'WEB',
        promote: { kind: 'bug', seedId: 'WEB-s1' },
      });
      await promoteReady();
      expect(screen.queryByText(/^Suggested/)).not.toBeInTheDocument();
      expect(homeButton()).toHaveAccessibleName(/launch/);
    });

    it('expands DEPENDS ON and chains /depend onto the spawned task after promote', async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      const { onOpenChange } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      await promoteReady();

      // the field is collapsed by default — open the disclosure, then pick a dep
      await user.click(screen.getByRole('button', { name: /^depends on/i }));
      await user.type(depsBox(), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));

      await user.click(screen.getByRole('button', { name: 'Promote' }));
      await waitFor(() => {
        // the promote carries no deps…
        expect(seedPromote).toHaveBeenCalledWith({
          data: { id: 'MMR-s1', parent: 'MMR-9', title: 'Tree lens scroll' },
        });
        // …they are chained onto the echoed spawned id
        expect(depend).toHaveBeenCalledWith({ data: { id: 'MMR-42', on: ['MMR-40'] } });
      });
      expect(toast.success).toHaveBeenCalledWith('Promoted MMR-s1 → MMR-42');
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });

    it('folds Depends on back after opening it, as a collapsible heading does (MMR-846)', async () => {
      const user = userEvent.setup();
      await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      await promoteReady();
      const fold = screen.getByRole('button', { name: /^depends on/i });
      await user.click(fold);
      expect(fold).toHaveAttribute('aria-expanded', 'true');
      expect(depsBox()).toBeVisible();
      await user.click(fold);
      expect(fold).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('combobox', { name: /^Tasks/ })).toBeNull();
    });

    it('the retry posture opens a folded Depends on, so Retry deps writes nothing out of sight (MMR-946)', async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));
      await promoteReady();

      // Choose a dependency, then fold the group again before promoting.
      const fold = screen.getByRole('button', { name: /^depends on/i });
      await user.click(fold);
      await user.type(depsBox(), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
      await user.click(fold);
      expect(fold).toHaveAttribute('aria-expanded', 'false');
      await user.click(screen.getByRole('button', { name: 'Promote' }));

      await screen.findByRole('button', { name: 'Retry deps' });
      expect(fold).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('button', { name: 'Remove MMR-40' })).toBeVisible();
    });

    it('a connection that drops mid-promote holds the sheet, and Retry deps attaches on reconnect without promoting again (MMR-845, MMR-946)', async () => {
      const user = userEvent.setup();
      const { promise: pending, resolve: finishPromote } =
        Promise.withResolvers<typeof promotion>();
      vi.mocked(seedPromote).mockReturnValueOnce(pending);
      onTestFinished(() => {
        onlineManager.setOnline(true);
      });
      const { onOpenChange } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      await promoteReady();

      await user.click(screen.getByRole('button', { name: /^depends on/i }));
      await user.type(depsBox(), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
      await user.click(screen.getByRole('button', { name: 'Promote' }));
      await waitFor(() => expect(seedPromote).toHaveBeenCalledOnce());

      act(() => {
        onlineManager.setOnline(false);
      });
      finishPromote(promotion);

      // The sheet reports the partial promote and holds the dependencies for a retry.
      await screen.findByRole('button', { name: 'Retry deps' });
      expect(promoteRetryStatus()).toHaveTextContent(
        "Created MMR-42, but you're offline, so its dependencies weren't added. Retry deps once you're back online.",
      );
      // Offline, the recap leaves the cause off: the status line carries it.
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(
        "Promoted MMR-s1 → MMR-42, but its dependencies didn't attach.",
      );
      expect(onOpenChange).not.toHaveBeenCalled();

      act(() => {
        onlineManager.setOnline(true);
      });
      await act(async () => {
        await Promise.resolve();
      });
      // Reconnecting sends nothing on its own; Retry deps does.
      expect(depend).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Retry deps' }));
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(depend).toHaveBeenCalledExactlyOnceWith({ data: { id: 'MMR-42', on: ['MMR-40'] } });
      expect(seedPromote).toHaveBeenCalledOnce();
    });

    it('a depend failure after promote keeps the sheet open on Retry deps, which attaches them to the spawned task without promoting again (MMR-946)', async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      const { onOpenChange } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));
      await promoteReady();

      await user.click(screen.getByRole('button', { name: /^depends on/i }));
      await user.type(depsBox(), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
      await user.click(screen.getByRole('button', { name: 'Promote' }));

      // The task exists: the recap names the spawned id and the cause, and it is
      // the only toast (MMR-273: the hook's raw-cause toast is silenced in promote mode).
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledExactlyOnceWith(
          "Promoted MMR-s1 → MMR-42, but its dependencies didn't attach: would create a cycle.",
        ),
      );
      expect(toast.success).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();

      // The retry posture: the spawned task named and linked, the chosen
      // dependencies still there and editable, the rest frozen.
      const retry = await screen.findByRole('button', { name: 'Retry deps' });
      expect(screen.getByRole('button', { name: 'Retry deps & open' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Promote' })).toBeNull();
      expect(promoteRetryStatus()).toHaveTextContent(
        'MMR-42 created — dependencies not yet attached.',
      );
      expect(screen.getByRole('link', { name: 'open it' })).toHaveAttribute('href', '/p/MMR/42');
      expect(screen.getByRole('button', { name: 'Remove MMR-40' })).toBeEnabled();
      expect(depsBox()).toBeEnabled();
      expect(screen.getByLabelText('Title')).toBeDisabled();
      expect(homeButton()).toBeDisabled();

      await user.click(retry);
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-42', on: ['MMR-40'] } });
      expect(depend).toHaveBeenCalledTimes(2);
      // The seed spawned one task: the retry never promotes again.
      expect(seedPromote).toHaveBeenCalledOnce();
    });

    it('a failed Retry deps after promote says why and keeps the posture; Retry deps & open lands on the spawned task (MMR-946)', async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      const { onOpenChange, router } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      vi.mocked(depend)
        .mockRejectedValueOnce(new Error('would create a cycle'))
        .mockRejectedValueOnce(new Error('MMR-40 is gone'));
      await promoteReady();

      await user.click(screen.getByRole('button', { name: /^depends on/i }));
      await user.type(depsBox(), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
      await user.click(screen.getByRole('button', { name: 'Promote' }));
      await user.click(await screen.findByRole('button', { name: 'Retry deps' }));

      // A failed retry toasts its cause, as New task's Retry deps does, and holds the posture.
      await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('MMR-40 is gone'));
      expect(toast.error).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('button', { name: 'Retry deps' })).toBeEnabled();
      expect(onOpenChange).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Retry deps & open' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/42'));
      expect(depend).toHaveBeenCalledTimes(3);
      expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-42', on: ['MMR-40'] } });
      expect(seedPromote).toHaveBeenCalledOnce();
    });

    it('a failed Retry deps & open after promote stays on the sheet, not the spawned task (MMR-946)', async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      const { onOpenChange, router } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      vi.mocked(depend)
        .mockRejectedValueOnce(new Error('would create a cycle'))
        .mockRejectedValueOnce(new Error('MMR-40 is gone'));
      await promoteReady();

      await user.click(screen.getByRole('button', { name: /^depends on/i }));
      await user.type(depsBox(), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
      await user.click(screen.getByRole('button', { name: 'Promote' }));
      await user.click(await screen.findByRole('button', { name: 'Retry deps & open' }));

      // The retry's own failure toasts, and the sheet holds: no page opens on a
      // task whose dependencies are still missing.
      await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('MMR-40 is gone'));
      await act(async () => {
        await Promise.resolve();
      });
      expect(router.state.location.pathname).not.toBe('/p/MMR/42');
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Retry deps & open' })).toBeEnabled();
      expect(seedPromote).toHaveBeenCalledOnce();
    });

    it('Promote & open with a failing dependency stays on the sheet in the retry posture, not the spawned task (MMR-946)', async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      const { onOpenChange, router } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));
      await promoteReady();

      await user.click(screen.getByRole('button', { name: /^depends on/i }));
      await user.type(depsBox(), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
      await user.click(screen.getByRole('button', { name: 'Promote & open' }));

      await screen.findByRole('button', { name: 'Retry deps & open' });
      await act(async () => {
        await Promise.resolve();
      });
      expect(router.state.location.pathname).not.toBe('/p/MMR/42');
      expect(onOpenChange).not.toHaveBeenCalled();
    });
  });
});
