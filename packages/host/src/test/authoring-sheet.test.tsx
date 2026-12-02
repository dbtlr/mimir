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
  return { onOpenChange, rerender, router };
}

/**
 * The dialog focuses the title on the next animation frame after it opens, so
 * a test that clicks another field and types first can see its keystrokes land
 * in the title instead.
 */
async function titleFocused() {
  await waitFor(() => expect(screen.getByLabelText('Title')).toHaveFocus());
}

/** The sheet is interactable once the tree resolved into the HOME row and the title took focus. */
async function sheetReady() {
  await screen.findByText('build');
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
    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Description/)).toBeInTheDocument();
    expect(screen.getByText('markdown ok')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('search tasks…')).toBeInTheDocument();
    expect(
      screen.getByText(
        "this task won't read ready until its prerequisites are done — inherited by any children",
      ),
    ).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { expanded: false, name: /home/i }));
    await expect(screen.findByRole('option', { name: /build/ })).resolves.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Polish/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Phase 0/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /build/ }));

    await user.click(screen.getByRole('radio', { name: 'Initiative' }));
    await user.click(screen.getByRole('button', { expanded: false, name: /home/i }));
    expect(screen.getByRole('option', { name: /Mimir/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Website/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /build/ })).not.toBeInTheDocument();
  });

  it('creates a task, then applies DEPENDS-ON via /depend, and closes', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(screen.getByRole('combobox'), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    // picking appends a chip; the remove control is a real button
    expect(screen.getByLabelText('Remove dependency MMR-40')).toBeInTheDocument();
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
    await user.type(screen.getByRole('combobox'), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());

    act(() => {
      onlineManager.setOnline(false);
    });
    finishCreate(created('MMR-99'));

    // The sheet reports the partial create and frees its commits to retry.
    await screen.findByRole('button', { name: 'Retry deps' });
    expect(screen.getByRole('status')).toHaveTextContent(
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
    expect(screen.getByRole('status')).toHaveTextContent(
      "Created MMR-99, but its dependencies weren't added while you were offline. Retry deps to add them.",
    );
  });

  it('Create another focuses Title after a successful Retry deps (the retry left its fieldset disabled)', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();
    vi.mocked(depend).mockRejectedValueOnce(new Error('would create a cycle'));

    await user.click(screen.getByLabelText('Create another'));
    await user.type(screen.getByLabelText('Title'), 'Wire auth');
    await user.type(screen.getByRole('combobox'), 'auth');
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
    await user.type(screen.getByRole('combobox'), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByLabelText('Remove dependency MMR-40'));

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
    await user.type(screen.getByRole('combobox'), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('would create a cycle'));
    // Create mode has no other narrator for this failure — the hook's toast
    // is the only one (MMR-273: exactly one toast per outcome).
    expect(toast.error).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();

    // The created node stays visible + linked so the user can retry the dep.
    await screen.findByRole('button', { name: 'Retry deps' });
    expect(screen.getByRole('status')).toHaveTextContent(
      'MMR-99 created — dependencies not yet attached.',
    );
    // Fields the created node can no longer absorb are frozen…
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.getByLabelText(/^Description/)).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Phase' })).toBeDisabled();
    // …while the dep chips stay editable for the retry.
    expect(screen.getByLabelText('Remove dependency MMR-40')).toBeEnabled();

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
    await user.type(screen.getByRole('combobox'), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await user.click(await screen.findByRole('button', { name: 'Retry deps' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

    // Exactly one node was ever created; the depend was attempted twice.
    expect(create).toHaveBeenCalledTimes(1);
    expect(depend).toHaveBeenCalledTimes(2);
    expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-99', on: ['MMR-40'] } });
  });

  it('esc closes the innermost popup first — the HOME dropdown — not the sheet', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Precious typing');
    await user.click(screen.getByRole('button', { expanded: false, name: /home/i }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Title')).toHaveValue('Precious typing');

    // With no popup open, esc dismisses the sheet itself.
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('links the HOME trigger to its listbox via aria-controls', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    const trigger = screen.getByRole('button', { expanded: false, name: /home/i });
    expect(trigger).toHaveAttribute('aria-controls', 'authoring-home-options');

    await user.click(trigger);
    expect(screen.getByRole('listbox')).toHaveAttribute('id', 'authoring-home-options');
  });

  it('esc closes the open DEPENDS-ON results list before the sheet', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByRole('combobox'), 'auth');
    await screen.findByRole('option', { name: /MMR-40/ });

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('option', { name: /MMR-40/ })).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it.each([
    ['Home', 'Close'],
    ['Home', 'Cancel'],
    ['Matching tasks', 'Create & open'],
    ['Matching tasks', 'Create'],
  ])('Escape closes %s before the sheet when %s has focus', async (popup, button) => {
    stubViewport('desktop');
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();
    const sheet = screen.getByRole('dialog', { name: 'New task' });
    const title = within(sheet).getByLabelText('Title');
    await user.type(title, 'Keep this draft');

    if (popup === 'Home') {
      await user.click(within(sheet).getByRole('button', { name: 'Home' }));
    } else {
      await user.type(within(sheet).getByRole('combobox', { name: 'Depends on' }), 'auth');
      await within(sheet).findByRole('option', { name: /MMR-40/ });
    }
    expect(within(sheet).getByRole('listbox', { name: popup })).toBeInTheDocument();
    const control = within(sheet).getByRole('button', { name: button });
    act(() => control.focus());
    expect(control).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(within(sheet).queryByRole('listbox', { name: popup })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'New task' })).toBe(sheet);
    expect(title).toHaveValue('Keep this draft');

    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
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

    const box = screen.getByRole('combobox');
    expect(box).not.toHaveAttribute('aria-activedescendant');
    await user.type(box, 'auth');
    await screen.findByRole('option', { name: /MMR-40/ });
    expect(box).toHaveAttribute('aria-activedescendant', 'authoring-dep-option-MMR-40');

    await user.keyboard('{ArrowDown}');
    expect(box).toHaveAttribute('aria-activedescendant', 'authoring-dep-option-MMR-41');
    expect(screen.getByRole('option', { name: /MMR-41/ })).toHaveAttribute(
      'id',
      'authoring-dep-option-MMR-41',
    );
  });

  it('Create another clears the title, keeps Type and Home, and stays open with Title focused', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.click(screen.getByRole('radio', { name: 'Phase' }));
    const home = screen.getByRole('button', { name: 'Home' });
    await user.click(home);
    await user.click(screen.getByRole('option', { name: /Polish/ }));
    await user.click(screen.getByLabelText('Create another'));
    await user.type(screen.getByLabelText('Title'), 'First of many');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue(''));
    expect(screen.getByLabelText('Title')).toHaveFocus();
    expect(screen.getByRole('radio', { name: 'Phase' })).toBeChecked();
    expect(home).toHaveTextContent('Polish');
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
    // DEPENDS ON is task-level — hidden for containers
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: '+ tag' }));
    await user.type(screen.getByLabelText('Tags'), 'ui, meridian');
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
    await screen.findByText('Phase 5 — UI');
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
      expect(screen.getByRole('button', { name: /depends on · optional/i })).toBeInTheDocument();
      expect(screen.queryByPlaceholderText('search tasks…')).not.toBeInTheDocument();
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
      expect(screen.getByText('suggested — bug → standing home')).toBeInTheDocument();
      expect(screen.getByText('Polish')).toBeInTheDocument();
    });

    it('offers no suggestion for a non-bug kind — silent first-home fallback', async () => {
      await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'x' },
        promote: { kind: 'idea', seedId: 'MMR-s2' },
      });
      await promoteReady();
      expect(screen.queryByText('suggested — bug → standing home')).not.toBeInTheDocument();
      // the picker falls back to the first legal home, silently
      expect(screen.getByText('build')).toBeInTheDocument();
    });

    it('offers no suggestion when the project has no standing home, even for a bug', async () => {
      await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'x' },
        projectKey: 'WEB',
        promote: { kind: 'bug', seedId: 'WEB-s1' },
      });
      await promoteReady();
      expect(screen.queryByText('suggested — bug → standing home')).not.toBeInTheDocument();
      expect(screen.getByText('launch')).toBeInTheDocument();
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
      await user.click(screen.getByRole('button', { name: /depends on · optional/i }));
      await user.type(screen.getByRole('combobox'), 'auth');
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

    it('a connection that drops mid-promote sends no dependency write on reconnect (MMR-845)', async () => {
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

      await user.click(screen.getByRole('button', { name: /depends on · optional/i }));
      await user.type(screen.getByRole('combobox'), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
      await user.click(screen.getByRole('button', { name: 'Promote' }));
      await waitFor(() => expect(seedPromote).toHaveBeenCalledOnce());

      act(() => {
        onlineManager.setOnline(false);
      });
      finishPromote(promotion);

      // Promote keeps its documented close-and-recap contract (MMR-248, MMR-273).
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Promoted MMR-s1 → MMR-42, but its dependencies didn't attach — add them on the task.",
        ),
      );
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

      act(() => {
        onlineManager.setOnline(true);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(depend).not.toHaveBeenCalled();
    });

    it('surfaces a partial failure honestly when the deps chain fails after promote', async () => {
      const user = userEvent.setup();
      vi.mocked(seedPromote).mockResolvedValue(promotion);
      const { onOpenChange } = await renderSheet({
        context: <span>Promote seed</span>,
        prefill: { title: 'Tree lens scroll' },
        promote: { kind: 'bug', seedId: 'MMR-s1' },
      });
      vi.mocked(depend).mockRejectedValue(new Error('would create a cycle'));
      await promoteReady();

      await user.click(screen.getByRole('button', { name: /depends on · optional/i }));
      await user.type(screen.getByRole('combobox'), 'auth');
      await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
      await user.click(screen.getByRole('button', { name: 'Promote' }));

      // the task exists — the honest recap names the spawned id, not a success
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('MMR-42')),
      );
      // MMR-273: the hook's raw-cause toast is silenced in promote mode — the
      // recap above is the only toast for this outcome, never both.
      expect(toast.error).toHaveBeenCalledOnce();
      expect(toast.success).not.toHaveBeenCalled();
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });
  });
});
