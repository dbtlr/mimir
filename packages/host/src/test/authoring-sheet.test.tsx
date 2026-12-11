import type { EngineTree } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, onTestFinished, vi } from 'vitest';

import { consoleOpenTasks, seedPromote } from '../api/fns/browse';
import { depend } from '../api/fns/nodes';
import { create } from '../api/fns/shell';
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

  it('Cancel and the close back out without a write', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await user.type(screen.getByLabelText('Title'), 'Never mind');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(create).not.toHaveBeenCalled();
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
