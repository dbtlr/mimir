import { MimirError } from '@mimir/contract';
import { onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, onTestFinished, vi } from 'vitest';

import { consoleOpenTasks } from '../api/fns/browse';
import { depend } from '../api/fns/nodes';
import { create } from '../api/fns/shell';
import {
  created,
  cycleRefusal,
  depRows,
  depsBox,
  desktop,
  fill,
  homeButton,
  lostResponse,
  renderSheet,
  savedTasks,
  sheetFooter,
  sheetReady,
} from './authoring-sheet-fixtures';
import { serveBrowse } from './browse-fns';
import { serveNodes } from './node-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

beforeEach(() => {
  serveBrowse({ tasks: depRows });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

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
    await fill(user, screen.getByLabelText('Title'), 'Landing copy');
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

    await fill(user, screen.getByLabelText('Title'), 'Wire auth');
    await fill(user, depsBox(), 'auth');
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

  it('a refused depend keeps the sheet open on the partial-save rule: footer, field error, fields freeze', async () => {
    const user = userEvent.setup();
    const { onOpenChange, router } = await renderSheet();
    vi.mocked(depend).mockRejectedValueOnce(cycleRefusal());
    await sheetReady();

    await fill(user, screen.getByLabelText('Title'), 'Wire auth');
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('dependency would create a cycle (MMR-99 → MMR-40)'),
    );
    // attachDeps sends the only toast for this failure (MMR-273).
    expect(toast.error).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();

    // The footer note names what saved and what didn't, in the danger ink, and
    // describes the retry; Depends on takes the invalid edge and the host's reason.
    const retry = await screen.findByRole('button', { name: 'Retry deps' });
    expect(retry).toHaveAccessibleDescription("Created MMR-99. Its dependencies didn't attach.");
    expect(document.querySelector('[data-slot="form-sheet-footer"] p')).toHaveClass(
      'text-state-red',
    );
    expect(depsBox()).toHaveAttribute('aria-invalid', 'true');
    expect(depsBox()).toHaveAccessibleDescription(
      'Not added: dependency would create a cycle (MMR-99 → MMR-40).',
    );
    // The old status box in the body is gone: the footer note is the one account.
    expect(screen.queryByText(/not yet attached/)).not.toBeInTheDocument();
    // Fields the created node can no longer absorb are frozen…
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.getByLabelText(/^Description/)).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Phase' })).toBeDisabled();
    expect(homeButton()).toBeDisabled();
    // …while the dep chips stay editable for the retry.
    expect(depsBox()).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Remove MMR-40' })).toBeEnabled();

    // The saved task's ID in the footer links to its page without any further write.
    const openIt = screen.getByRole('link', { name: 'MMR-99' });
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
    vi.mocked(depend).mockRejectedValueOnce(cycleRefusal());
    await sheetReady();

    await fill(user, screen.getByLabelText('Title'), 'Wire auth');
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await user.click(await screen.findByRole('button', { name: 'Retry deps' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

    // Exactly one node was ever created; the depend was attempted twice.
    expect(create).toHaveBeenCalledTimes(1);
    expect(depend).toHaveBeenCalledTimes(2);
    expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-99', on: ['MMR-40'] } });
  });

  it('on desktop, a partial create relabels Cancel to Close, since the task stays saved', async () => {
    desktop();
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    vi.mocked(depend).mockRejectedValueOnce(cycleRefusal());
    await sheetReady();
    expect(within(sheetFooter()).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    await fill(user, screen.getByLabelText('Title'), 'Wire auth');
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await screen.findByRole('button', { name: 'Retry deps' });
    expect(within(sheetFooter()).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    await user.click(within(sheetFooter()).getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(create).toHaveBeenCalledOnce();
  });

  it('a lost depend answer reads as unconfirmed, and Retry deps sends only what the task lacks', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    // The write landed for MMR-40, but its answer never reached the page.
    vi.mocked(depend).mockRejectedValueOnce(lostResponse());
    await sheetReady();

    await fill(user, screen.getByLabelText('Title'), 'Wire auth');
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    // Not "didn't attach": nothing says the write failed, only that it wasn't confirmed.
    const retry = await screen.findByRole('button', { name: 'Retry deps' });
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "The host didn't confirm MMR-99's dependencies.",
    );
    expect(retry).toHaveAccessibleDescription("Created MMR-99. Its dependencies aren't confirmed.");
    expect(depsBox()).toHaveAttribute('aria-invalid', 'true');
    expect(depsBox()).toHaveAccessibleDescription(
      "Not confirmed: the host didn't answer, so they may have been added. Retry deps to check and add any that are missing.",
    );

    // The host holds MMR-40; another dependency joins before the retry.
    serveNodes({ nodes: savedTasks({ 'MMR-99': ['MMR-40'] }) });
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-41/ }));
    await user.click(retry);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

    // The retry wrote only the missing edge, to the task already saved.
    expect(create).toHaveBeenCalledOnce();
    expect(depend).toHaveBeenCalledTimes(2);
    expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-99', on: ['MMR-41'] } });
  });

  it('reports the confirmed dependency when the host refuses the remaining one', async () => {
    const user = userEvent.setup();
    await renderSheet();
    vi.mocked(depend)
      .mockRejectedValueOnce(lostResponse())
      .mockRejectedValueOnce(
        new MimirError('validation', 'dependency would create a cycle (MMR-99 → MMR-41)'),
      );
    await sheetReady();
    await fill(user, screen.getByLabelText('Title'), 'Wire auth');
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    const retry = await screen.findByRole('button', { name: 'Retry deps' });
    serveNodes({ nodes: savedTasks({ 'MMR-99': ['MMR-40'] }) });
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-41/ }));
    await user.click(retry);
    await waitFor(() => {
      expect(retry).toHaveAccessibleDescription('Created MMR-99. 1 of 2 dependencies attached.');
    });
    expect(depend).toHaveBeenLastCalledWith({ data: { id: 'MMR-99', on: ['MMR-41'] } });
    expect(create).toHaveBeenCalledOnce();
  });

  it('a lost depend answer whose edges all landed closes on Retry deps without writing again', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    vi.mocked(depend).mockRejectedValueOnce(lostResponse());
    await sheetReady();

    await fill(user, screen.getByLabelText('Title'), 'Wire auth');
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    const retry = await screen.findByRole('button', { name: 'Retry deps' });

    serveNodes({ nodes: savedTasks({ 'MMR-99': ['MMR-40'] }) });
    await user.click(retry);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(create).toHaveBeenCalledOnce();
    expect(depend).toHaveBeenCalledOnce();
  });

  it('a depend refused offline says so on Depends on, then drops "offline" once Retry deps can run', async () => {
    const user = userEvent.setup();
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });
    await renderSheet();
    // The connection drops while the create is in flight, so the depend refuses before sending.
    vi.mocked(create).mockImplementationOnce(async () => {
      onlineManager.setOnline(false);
      return created('MMR-99');
    });
    await sheetReady();

    await fill(user, screen.getByLabelText('Title'), 'Wire auth');
    await fill(user, depsBox(), 'auth');
    await user.click(await screen.findByRole('option', { name: /MMR-40/ }));
    await user.click(screen.getByRole('button', { name: 'Create' }));

    const retry = await screen.findByRole('button', { name: 'Retry deps' });
    expect(retry).toHaveAccessibleDescription("Created MMR-99. Its dependencies didn't attach.");
    expect(depsBox()).toHaveAccessibleDescription(
      "Not added: you're offline. Retry deps once you're back online.",
    );
    expect(depend).not.toHaveBeenCalled();

    act(() => {
      onlineManager.setOnline(true);
    });
    expect(depsBox()).toHaveAccessibleDescription(
      'Not added while you were offline. Retry deps to add them.',
    );
  });

  it('Cancel and the close back out without a write', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = await renderSheet();
    await sheetReady();

    await fill(user, screen.getByLabelText('Title'), 'Never mind');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('signals expand to size, priority, and tags; the picks ride the POST', async () => {
    const user = userEvent.setup();
    await renderSheet();
    await sheetReady();

    await fill(user, screen.getByLabelText('Title'), 'Signal-rich');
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

    await fill(user, screen.getByLabelText('Title'), 'Solo');
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Create & open' })).toBeEnabled();

    rerender({ offline: true });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
    });
    expect(screen.getByRole('button', { name: 'Create & open' })).toBeDisabled();
  });
});
