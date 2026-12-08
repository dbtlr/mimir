import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient, defaultScheduler, notifyManager, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getNode, groom, move, start, tag, untag, update } from '../api/fns/nodes';
import { tree } from '../api/fns/shell';
import { createQueryClient } from '../api/query-client';
import { toast } from '../components/patterns/notice';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { engineTag, engineTask } from './node-fixtures';
import { failNotes, serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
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

/*
 * The task edit sheet (ADR 0019, MMR-731), driven from the task page's More:
 * one Form sheet for every field, whose Save sends only what changed, each
 * through its own write, and keeps the sheet open on a write that failed.
 * Typing into the tag box needs a browser (see token-input.test.tsx); a tag
 * added there reaches the same diff as a removed chip (task-edit.test.ts).
 */

const stamp = '2026-06-01T00:00:00.000Z';

const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-1', status: 'ready', title: 'Backends', type: 'initiative' }, [
    engineTree({ id: 'MMR-2', parent: 'MMR-1', status: 'ready', title: 'SQLite', type: 'phase' }),
  ]),
  engineTree({ id: 'MMR-3', status: 'ready', title: 'Console', type: 'initiative' }),
]);

const todo = (overrides: Partial<EngineNode> = {}) =>
  engineTask({
    description: 'Old prose.',
    grooming: 'not_groomed',
    id: 'MMR-417',
    parent: 'MMR-2',
    status: 'ready',
    summary: 'A short lede.',
    tags: [engineTag('ui', stamp), engineTag('feed', stamp)],
    title: 'Add the SQLite dialect',
    ...overrides,
  });

beforeEach(() => {
  serveBrowse();
  serveViews();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Render the task page for `node`. */
async function openTask(
  node: EngineNode,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  serveShell({ trees: { MMR: TREE } });
  const world = serveNodes({ nodes: [node], notes: { [node.id]: [] } });
  await renderRoute(consoleRoutes, `/p/MMR/${node.id.replace('MMR-', '')}`, client);
  await screen.findByRole('heading', { level: 1 });
  return world;
}

/** More's rows, in order, separators as `—`; Cancel and the separator before it left off. */
async function moreRows() {
  await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
  const menu = await screen.findByRole('dialog');
  return [...menu.querySelectorAll('button, [data-slot="separator"], [role="separator"]')]
    .map((el) => (el.tagName === 'BUTTON' ? (el.textContent ?? '') : '—'))
    .filter((row) => row !== 'Cancel')
    .slice(0, -1);
}

/** Open the task page for `node`, then its edit sheet, and return the sheet. */
async function openSheet(node: EngineNode) {
  await openTask(node);
  return openEdit();
}

/** Open the task page's More and return its Edit row. */
async function editRow() {
  await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
  return screen.findByText('Edit', { selector: 'button, [role="menuitem"]' });
}

/** Open the edit sheet from the open task page's More, and return the sheet. */
async function openEdit() {
  await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
  // More is a bottom sheet of buttons on a phone and an anchored menu on desktop.
  await userEvent.click(await screen.findByText('Edit', { selector: 'button, [role="menuitem"]' }));
  return screen.findByRole('dialog', { name: 'Edit task' });
}

/**
 * Open the edit sheet on `node`, whose content updates land in the served
 * world, with every node read after the first update held until `release`.
 */
async function openHeldSheet(node: EngineNode) {
  const world = await openTask(node);
  const served = vi.mocked(getNode).getMockImplementation()!;
  const hold = Promise.withResolvers<void>();
  let wrote = false;
  vi.mocked(getNode).mockImplementation(async (options) => {
    if (wrote) {
      await hold.promise;
    }
    return served(options);
  });
  vi.mocked(update).mockImplementation(async ({ data }) => {
    const { id, ...fields } = data;
    world.nodes = world.nodes.map((n) => (n.id === id ? ({ ...n, ...fields } as EngineNode) : n));
    wrote = true;
    return world.nodes.find((n) => n.id === id)!;
  });
  return { release: hold.resolve, sheet: await openEdit() };
}

/** Let pending promises and the query client's batched notifications run, a few task turns deep. */
async function settle() {
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 0);
      // oxlint-disable-next-line no-await-in-loop -- each turn waits for the one before it
      await promise;
    }
  });
}

/** Save `sheet`, check it stays open and busy on the held refetch, then let the refetch land. */
async function saveThroughRefetch(sheet: HTMLElement, release: () => void) {
  await save(sheet);
  await waitFor(() => {
    expect(update).toHaveBeenCalled();
  });
  await settle();
  expect(screen.getByRole('dialog', { name: 'Edit task' })).toBe(sheet);
  expect(within(sheet).getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true');
  release();
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
  });
}

const save = (sheet: HTMLElement) =>
  userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

/** Every write of one kind, by its payload. */
const sent = (fn: typeof update | typeof tag | typeof untag | typeof move | typeof groom) =>
  vi.mocked(fn).mock.calls.map(([options]) => options.data);

describe('task edit sheet: Summary', () => {
  it('joins a pasted line-break run as the one space the Engine stores', async () => {
    const sheet = await openSheet(todo());
    const summary = within(sheet).getByRole('textbox', { name: /Summary/ });
    fireEvent.change(summary, { target: { value: 'One line\r\n\r\nand the next' } });
    expect(summary).toHaveValue('One line and the next');
  });

  it('takes a long run of spaces in linear time', async () => {
    const sheet = await openSheet(todo());
    const summary = within(sheet).getByRole('textbox', { name: /Summary/ });
    const started = performance.now();
    fireEvent.change(summary, { target: { value: `${' '.repeat(60_000)}x` } });
    // A backtracking pattern over the run takes seconds here; a linear one, milliseconds.
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('task edit sheet: opening and closing', () => {
  it('is More’s one editing row: Move… and Set grooming… are gone', async () => {
    await openTask(todo());
    expect((await moreRows()).slice(0, 2)).toStrictEqual(['Edit', '—']);
  });

  it('heads the sheet Edit task with the ID and saved title, and focuses Title', async () => {
    const sheet = await openSheet(todo());

    expect(within(sheet).getByText('MMR-417')).toHaveClass('font-mono');
    expect(sheet).toHaveAccessibleDescription('MMR-417 Add the SQLite dialect');
    await waitFor(() => {
      expect(within(sheet).getByRole('textbox', { name: 'Title' })).toHaveFocus();
    });
  });

  it('returns focus to More when it closes', async () => {
    const sheet = await openSheet(todo());
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^More actions for / })).toHaveFocus();
    });
  });

  it('marks the optional fields, and not Title, Parent, or the choices that always hold a value', async () => {
    const sheet = await openSheet(todo());
    const optional = [...sheet.querySelectorAll('label, span')]
      .filter((el) => el.lastElementChild?.textContent === 'optional')
      .map((el) => el.firstChild?.textContent);
    expect(optional).toStrictEqual(['Summary', 'Description', 'Tags', 'External ref']);
  });
});

describe('task edit sheet: Save sends only what changed', () => {
  it('saves nothing and closes when nothing changed', async () => {
    const sheet = await openSheet(todo());
    await save(sheet);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    expect(update).not.toHaveBeenCalled();
    expect(tag).not.toHaveBeenCalled();
    expect(untag).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
    expect(groom).not.toHaveBeenCalled();
  });

  it('sends the changed content fields in one update, and none of the rest', async () => {
    const sheet = await openSheet(todo({ priority: 'p2', size: 'small' }));
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'Add the SQLite store');
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Large' }));
    await userEvent.type(within(sheet).getByRole('textbox', { name: /External ref/ }), 'GH-7');
    await save(sheet);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    expect(sent(update)).toStrictEqual([
      { externalRef: 'GH-7', id: 'MMR-417', size: 'large', title: 'Add the SQLite store' },
    ]);
    expect(tag).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
  });

  it('clears a priority with None and an emptied summary and description with null', async () => {
    const sheet = await openSheet(todo({ priority: 'p1' }));
    const priority = within(sheet).getByRole('radiogroup', { name: 'Priority' });
    await userEvent.click(within(priority).getByRole('radio', { name: 'None' }));
    await userEvent.clear(within(sheet).getByRole('textbox', { name: /Summary/ }));
    await userEvent.clear(within(sheet).getByRole('textbox', { name: /Description/ }));
    await save(sheet);

    await waitFor(() => {
      expect(sent(update)).toStrictEqual([
        { description: null, id: 'MMR-417', priority: null, summary: null },
      ]);
    });
  });

  it('untags a removed chip and leaves the kept tag alone', async () => {
    const sheet = await openSheet(todo());
    // A chip's remove is a pointer target; the keyboard deletes a chip as text.
    await userEvent.click(sheet.querySelector('[aria-label="Remove feed"]')!);
    await save(sheet);

    await waitFor(() => {
      expect(sent(untag)).toStrictEqual([{ ids: ['MMR-417'], tags: ['feed'] }]);
    });
    expect(tag).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('moves the task to the parent chosen in the picker, listed initiatives then phases', async () => {
    const sheet = await openSheet(todo());
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    const groups = await screen.findAllByRole('group');
    expect(groups.map((group) => group.firstElementChild?.textContent)).toStrictEqual([
      'Initiatives',
      'Phases',
    ]);
    await userEvent.click(screen.getByRole('option', { name: /Console/ }));
    await save(sheet);

    await waitFor(() => {
      expect(sent(move)).toStrictEqual([{ id: 'MMR-417', to: 'MMR-3' }]);
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('holds Save on a summary past 256 characters, with the cap under Summary', async () => {
    const sheet = await openSheet(todo());
    const summary = within(sheet).getByRole('textbox', { name: /Summary/ });
    await userEvent.clear(summary);
    await userEvent.click(summary);
    await userEvent.paste('x'.repeat(257));

    expect(summary).toHaveAttribute('aria-invalid', 'true');
    expect(summary).toHaveAccessibleDescription('Summary must be 256 characters or fewer');
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(summary, '{Backspace}');
    expect(summary).not.toHaveAttribute('aria-invalid');
    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('holds Save, keeping the draft, while a failed read has the page offline', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await openTask(todo(), client);
    const sheet = await openEdit();
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'SQLite store');
    // An errored read over loaded data is the console's offline signal.
    failNotes();
    await client.invalidateQueries({ queryKey: ['node', 'MMR-417', 'annotations'] });
    await screen.findByText(/Offline — last synced/i);

    const commit = within(sheet).getByRole('button', { name: 'Save' });
    await waitFor(() => {
      expect(commit).toBeDisabled();
    });
    await userEvent.click(commit);
    expect(update).not.toHaveBeenCalled();
    expect(title).toHaveValue('SQLite store');
  });

  it('shows the description rendered on Preview, as the task page does', async () => {
    const sheet = await openSheet(todo({ description: 'Uses **bun:sqlite**.' }));
    await userEvent.click(within(sheet).getByRole('tab', { name: 'Preview' }));

    const preview = within(sheet).getByRole('tabpanel');
    expect(within(preview).getByText('bun:sqlite').tagName).toBe('STRONG');
  });

  it('shows an empty description on Preview as the task page shows it', async () => {
    const sheet = await openSheet(todo({ description: '' }));
    const onPage = screen.getAllByText('No description.').find((line) => !sheet.contains(line));
    await userEvent.click(within(sheet).getByRole('tab', { name: 'Preview' }));

    const inSheet = within(within(sheet).getByRole('tabpanel')).getByText('No description.');
    expect(onPage).toBeDefined();
    expect(inSheet.className).toBe(onPage?.className);
  });
});

describe('task edit sheet: grooming', () => {
  it('offers no Grooming once the task has started', async () => {
    const sheet = await openSheet(todo({ lifecycle: 'in_progress', status: 'in_progress' }));

    expect(within(sheet).queryByRole('radiogroup', { name: 'Grooming' })).toBeNull();
    expect(within(sheet).getByRole('radiogroup', { name: 'Size' })).toBeVisible();
  });

  it('sets a grooming state with no note', async () => {
    const sheet = await openSheet(todo());
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Groomed' }));
    expect(within(sheet).queryByRole('textbox', { name: /Open questions/ })).toBeNull();
    await save(sheet);

    await waitFor(() => {
      expect(sent(groom)).toStrictEqual([{ ids: ['MMR-417'], state: 'groomed' }]);
    });
  });

  it('asks for the open questions on Needs answers, holding Save until they are written, and sends them as the note', async () => {
    const sheet = await openSheet(todo());
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Needs answers' }));
    const questions = within(sheet).getByRole('textbox', { name: /Open questions/ });
    expect(questions).toHaveAccessibleDescription(
      'Required for Needs answers. Saved as a note on the task.',
    );
    const commit = within(sheet).getByRole('button', { name: 'Save' });
    expect(commit).toBeDisabled();
    await userEvent.type(questions, '   ');
    expect(commit).toBeDisabled();
    await userEvent.type(questions, 'Which store wins?');
    expect(commit).toBeEnabled();
    await save(sheet);

    await waitFor(() => {
      expect(sent(groom)).toStrictEqual([
        { ids: ['MMR-417'], note: 'Which store wins?', state: 'needs_answers' },
      ]);
    });
  });

  it('opens a task that already needs answers with no Open questions until grooming changes away and back', async () => {
    const sheet = await openSheet(todo({ grooming: 'needs_answers' }));
    const needs = within(sheet).getByRole('radio', { name: 'Needs answers' });
    expect(needs).toBeChecked();
    expect(within(sheet).queryByRole('textbox', { name: /Open questions/ })).toBeNull();

    await userEvent.click(within(sheet).getByRole('radio', { name: 'Groomed' }));
    await userEvent.click(needs);
    expect(within(sheet).getByRole('textbox', { name: /Open questions/ })).toBeVisible();
  });
});

describe('task edit sheet: a Save closes on the saved record', () => {
  it('reopens on the saved title, so changing it back is sent', async () => {
    stubViewport('desktop');
    const { sheet, release } = await openHeldSheet(todo());
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'First save');
    await saveThroughRefetch(sheet, release);

    const again = await openEdit();
    const reopened = within(again).getByRole('textbox', { name: 'Title' });
    expect(reopened).toHaveValue('First save');
    await userEvent.clear(reopened);
    await userEvent.type(reopened, 'Add the SQLite dialect');
    await save(again);

    await waitFor(() => {
      expect(sent(update).at(-1)).toStrictEqual({ id: 'MMR-417', title: 'Add the SQLite dialect' });
    });
  });

  it('reopens on the saved description, so a further edit builds on it', async () => {
    stubViewport('desktop');
    const { sheet, release } = await openHeldSheet(todo());
    const description = within(sheet).getByRole('textbox', { name: /Description/ });
    await userEvent.clear(description);
    await userEvent.type(description, 'New prose.');
    await saveThroughRefetch(sheet, release);

    const again = await openEdit();
    await userEvent.type(within(again).getByRole('textbox', { name: /Description/ }), ' More.');
    await save(again);

    await waitFor(() => {
      expect(sent(update).at(-1)).toStrictEqual({ description: 'New prose. More.', id: 'MMR-417' });
    });
  });
});

describe('task edit sheet: a Save that partly fails', () => {
  it('stays open on the failed field, names what saved, reads Close, and sends only what failed again', async () => {
    stubViewport('desktop');
    const sheet = await openSheet(todo({ size: 'small' }));
    vi.mocked(move).mockRejectedValueOnce(new Error("the host didn't answer"));
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Medium' }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    await save(sheet);

    const parent = await within(sheet).findByRole('button', { name: /^Parent/ });
    expect(parent).toHaveAccessibleDescription(
      "Not moved: the host didn't answer. Save again to move it.",
    );
    expect(parent).toHaveAttribute('aria-invalid', 'true');
    expect(within(sheet).getByText("Size saved. The move didn't.")).toBeVisible();
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    expect(within(footer).getByRole('button', { name: 'Close' })).toBeVisible();
    expect(within(footer).queryByRole('button', { name: 'Cancel' })).toBeNull();

    vi.mocked(update).mockClear();
    vi.mocked(move).mockClear();
    await save(sheet);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    expect(sent(move)).toStrictEqual([{ id: 'MMR-417', to: 'MMR-3' }]);
    expect(update).not.toHaveBeenCalled();
  });

  it("clears a failed field's error once its value changes, and keeps the others", async () => {
    stubViewport('desktop');
    const sheet = await openSheet(todo({ size: 'small' }));
    vi.mocked(move).mockRejectedValueOnce(new Error("the host didn't answer"));
    vi.mocked(update).mockRejectedValueOnce(new Error("the host didn't answer"));
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Medium' }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    await save(sheet);
    const parent = await within(sheet).findByRole('button', { name: /^Parent/ });
    await waitFor(() => {
      expect(parent).toHaveAttribute('aria-invalid', 'true');
    });

    await userEvent.click(parent);
    await userEvent.click(await screen.findByRole('option', { name: /SQLite/ }));

    expect(within(sheet).getByRole('button', { name: /^Parent/ })).not.toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(within(sheet).getByRole('radiogroup', { name: 'Size' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('keeps Close after a later Save that saved nothing', async () => {
    stubViewport('desktop');
    const sheet = await openSheet(todo({ size: 'small' }));
    vi.mocked(move)
      .mockRejectedValueOnce(new Error("the host didn't answer"))
      .mockRejectedValueOnce(new Error("the host didn't answer"));
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Medium' }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    await save(sheet);
    await within(sheet).findByText("Size saved. The move didn't.");

    await save(sheet);
    await within(sheet).findByText('Nothing saved.');
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    expect(within(footer).getByRole('button', { name: 'Close' })).toBeVisible();
  });

  it('sends a saved Needs answers and its note once, when another write failed beside it', async () => {
    const sheet = await openSheet(todo());
    vi.mocked(move).mockRejectedValueOnce(new Error("the host didn't answer"));
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Needs answers' }));
    await userEvent.type(within(sheet).getByRole('textbox', { name: /Open questions/ }), 'Which?');
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    await save(sheet);
    await within(sheet).findByText("Grooming saved. The move didn't.");
    expect(within(sheet).queryByRole('textbox', { name: /Open questions/ })).toBeNull();

    vi.mocked(groom).mockClear();
    await save(sheet);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    expect(groom).not.toHaveBeenCalled();
  });

  it('sends its writes one after another, each after the last settles, and still tries every one', async () => {
    const sheet = await openSheet(todo());
    const pending = Promise.withResolvers<never>();
    vi.mocked(update).mockReturnValueOnce(pending.promise);
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Title' }), '!');
    await userEvent.click(sheet.querySelector('[aria-label="Remove ui"]')!);
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    await save(sheet);

    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    expect(untag).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
    pending.reject(new Error("the host didn't answer"));
    await within(sheet).findByText("Tags and the move saved. The title didn't.");
    expect(sent(untag)).toStrictEqual([{ ids: ['MMR-417'], tags: ['ui'] }]);
    expect(sent(move)).toStrictEqual([{ id: 'MMR-417', to: 'MMR-3' }]);
  });

  it('raises no toast beside the error it shows on the field', async () => {
    const sheet = await openSheet(todo());
    vi.mocked(update).mockRejectedValueOnce(new Error("the host didn't answer"));
    vi.mocked(untag).mockRejectedValueOnce(new Error("the host didn't answer"));
    vi.mocked(move).mockRejectedValueOnce(new Error("the host didn't answer"));
    vi.mocked(groom).mockRejectedValueOnce(new Error("the host didn't answer"));
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Title' }), '!');
    await userEvent.click(sheet.querySelector('[aria-label="Remove ui"]')!);
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Groomed' }));
    await save(sheet);

    await within(sheet).findByText('Nothing saved.');
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('task edit sheet: the connection drops mid-Save (MMR-796)', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it('leaves no unhandled rejection when a read paused offline fails on reconnect', async () => {
    stubViewport('desktop');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const world = await openTask(todo(), client);
    const read = vi.mocked(getNode).getMockImplementation()!;
    const next = todo({ title: 'Acknowledged title' });
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (input.data.facets?.length !== 1 && world.nodes[0] === next) {
        throw new TypeError('fetch failed on reconnect');
      }
      return read(input);
    });
    vi.mocked(update).mockImplementation(async () => {
      world.nodes = [next];
      onlineManager.setOnline(false);
      return next;
    });

    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: next.title },
    });
    await save(sheet);
    await within(sheet).findByText(/Saved, but the page didn't refresh/);
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    await userEvent.click(within(footer).getByRole('button', { name: 'Close' }));
    act(() => {
      onlineManager.setOnline(true);
    });
    await waitFor(() => {
      expect(client.getQueryState(['node', 'MMR-417'])?.status).toBe('error');
    });
  });

  it('sends no write once the browser is offline, names what landed, and sends nothing on reconnect', async () => {
    stubViewport('desktop');
    const sheet = await openSheet(todo());
    const landing = Promise.withResolvers<Awaited<ReturnType<typeof update>>>();
    vi.mocked(update).mockReturnValueOnce(landing.promise);
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Title' }), '!');
    await userEvent.click(sheet.querySelector('[aria-label="Remove ui"]')!);
    await save(sheet);
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });

    act(() => {
      onlineManager.setOnline(false);
    });
    landing.resolve(todo({ title: 'Add the SQLite dialect!' }));

    await within(sheet).findByText("Title saved. The tag changes didn't.");
    expect(
      within(sheet).getByText("Tags not changed: you're offline. Save again to change them."),
    ).toBeVisible();
    expect(within(sheet).getByRole('button', { name: 'Save' })).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
    act(() => {
      onlineManager.setOnline(true);
    });
    await settle();
    expect(untag).not.toHaveBeenCalled();
  });

  it('stays open until the saved record is read back, so a reopen starts from what saved', async () => {
    stubViewport('desktop');
    const world = await openTask(todo());
    vi.mocked(update).mockImplementation(async ({ data }) => {
      const { id, ...fields } = data;
      world.nodes = world.nodes.map((n) => (n.id === id ? ({ ...n, ...fields } as EngineNode) : n));
      // The browser goes offline as the write lands, so the refetch after it pauses.
      onlineManager.setOnline(false);
      return world.nodes.find((n) => n.id === id)!;
    });
    const sheet = await openEdit();
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'First save');
    await save(sheet);

    await within(sheet).findByText("Saved, but the page didn't refresh. Save again to refresh it.");
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    expect(within(footer).getByRole('button', { name: 'Close' })).toBeVisible();

    act(() => {
      onlineManager.setOnline(true);
    });
    vi.mocked(update).mockClear();
    await save(sheet);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    expect(update).not.toHaveBeenCalled();
    const again = await openEdit();
    expect(within(again).getByRole('textbox', { name: 'Title' })).toHaveValue('First save');
  });

  it('stays open when the read after a landed write fails', async () => {
    stubViewport('desktop');
    const sheet = await openSheet(todo());
    vi.mocked(update).mockImplementation(async ({ data }) => {
      vi.mocked(getNode).mockRejectedValue(new TypeError('fetch failed'));
      return todo({ title: data.title });
    });
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Title' }), '!');
    await save(sheet);

    await within(sheet).findByText("Saved, but the page didn't refresh. Save again to refresh it.");
    expect(screen.getByRole('dialog', { name: 'Edit task' })).toBe(sheet);
  });

  it('clears a failed Size’s error once the saved size is chosen again', async () => {
    stubViewport('desktop');
    const sheet = await openSheet(todo({ size: 'small' }));
    vi.mocked(update).mockRejectedValueOnce(new Error("the host didn't answer"));
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Medium' }));
    await save(sheet);
    const size = within(sheet).getByRole('radiogroup', { name: 'Size' });
    await waitFor(() => {
      expect(size).toHaveAttribute('aria-invalid', 'true');
    });

    await userEvent.click(within(sheet).getByRole('radio', { name: 'Small' }));

    expect(size).not.toHaveAttribute('aria-invalid', 'true');
    expect(within(sheet).queryByText(/Not saved: the host didn't answer/)).toBeNull();
  });

  it('turns Edit off while the browser is offline', async () => {
    stubViewport('desktop');
    await openTask(todo());
    act(() => {
      onlineManager.setOnline(false);
    });

    const edit = await editRow();
    expect(edit).toHaveAttribute('aria-disabled', 'true');
  });

  it('keeps Edit off until a save the sheet could not read back has, so a reopen starts from it', async () => {
    stubViewport('desktop');
    const world = await openTask(todo());
    const served = vi.mocked(getNode).getMockImplementation()!;
    const hold = Promise.withResolvers<void>();
    const saved = todo({ title: 'Acknowledged title' });
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (world.nodes[0] === saved && input.data.facets?.length !== 1) {
        await hold.promise;
      }
      return served(input);
    });
    vi.mocked(update).mockImplementation(async () => {
      world.nodes = [saved];
      onlineManager.setOnline(false);
      return saved;
    });
    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: saved.title },
    });
    await save(sheet);
    await within(sheet).findByText(/Saved, but the page didn't refresh/);
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    await userEvent.click(within(footer).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });

    // Back online, the record's read is still on its way: Edit waits for it.
    act(() => {
      onlineManager.setOnline(true);
    });
    const edit = await editRow();
    expect(edit).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');
    hold.resolve();
    await screen.findByRole('heading', { level: 1, name: saved.title });

    const again = await openEdit();
    const title = within(again).getByRole('textbox', { name: 'Title' });
    expect(title).toHaveValue(saved.title);
    fireEvent.change(title, { target: { value: 'Add the SQLite dialect' } });
    await save(again);
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(2);
    });
  });

  it('shows an outcome, not a busy Save, when the read-back pauses offline on its retry', async () => {
    stubViewport('desktop');
    const client = createQueryClient();
    // The production client's retry, sooner, so the test stays quick.
    client.setQueryDefaults(['node', 'MMR-417'], { retryDelay: 50 });
    await openTask(todo(), client);
    const served = vi.mocked(getNode).getMockImplementation()!;
    const held = Promise.withResolvers<EngineNode>();
    let wrote = false;
    vi.mocked(getNode).mockImplementation(async (input) =>
      wrote && input.data.id === 'MMR-417' && input.data.facets?.length !== 1
        ? held.promise
        : served(input),
    );
    vi.mocked(update).mockImplementation(async ({ data }) => {
      wrote = true;
      return todo({ title: data.title });
    });
    const sheet = await openEdit();
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Title' }), '!');
    await save(sheet);
    const record = () => client.getQueryState(['node', 'MMR-417'])?.fetchStatus;
    await waitFor(() => {
      expect(record()).toBe('fetching');
    });

    act(() => {
      onlineManager.setOnline(false);
    });
    held.reject(new TypeError('fetch failed'));
    // The production client retries once, and pauses that retry offline.
    await waitFor(() => {
      expect(record()).toBe('paused');
    });

    await within(sheet).findByText(/Saved, but the page didn't refresh/);
    expect(within(sheet).getByRole('button', { name: 'Save' })).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('closes once a grooming change reads back, while the other reads are still on their way', async () => {
    stubViewport('desktop');
    const world = await openTask(todo());
    vi.mocked(groom).mockImplementation(async () => {
      world.nodes = [todo({ grooming: 'groomed' })];
      // The tree's refetch never lands.
      vi.mocked(tree).mockReturnValue(
        Promise.withResolvers<Awaited<ReturnType<typeof tree>>>().promise,
      );
      return world.nodes;
    });
    const sheet = await openEdit();
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Groomed' }));
    await save(sheet);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
  });

  it('opens on the record the cache holds, even before the page has drawn it', async () => {
    stubViewport('desktop');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const world = await openTask(todo(), client);
    const served = vi.mocked(getNode).getMockImplementation()!;
    const hold = Promise.withResolvers<void>();
    const saved = todo({ title: 'Acknowledged title' });
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (world.nodes[0] === saved && input.data.facets?.length !== 1) {
        await hold.promise;
      }
      return served(input);
    });
    vi.mocked(update).mockImplementation(async () => {
      world.nodes = [saved];
      onlineManager.setOnline(false);
      return saved;
    });
    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: saved.title },
    });
    await save(sheet);
    await within(sheet).findByText(/Saved, but the page didn't refresh/);
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    await userEvent.click(within(footer).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    act(() => {
      onlineManager.setOnline(true);
    });

    // The read lands in the cache, but the page's observer has not yet passed it on.
    const pending: (() => void)[] = [];
    notifyManager.setScheduler((notify) => {
      pending.push(notify);
    });
    try {
      hold.resolve();
      await waitFor(() => {
        expect(client.getQueryData<EngineNode>(['node', 'MMR-417'])?.title).toBe(saved.title);
      });
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Add the SQLite dialect');
      const again = await openEdit();
      expect(within(again).getByRole('textbox', { name: 'Title' })).toHaveValue(saved.title);
    } finally {
      notifyManager.setScheduler(defaultScheduler);
      act(() => {
        for (const notify of pending.splice(0)) {
          notify();
        }
      });
    }
  });

  it('closes only on a read that started after the write, not one already on its way', async () => {
    stubViewport('desktop');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const world = await openTask(todo(), client);
    const served = vi.mocked(getNode).getMockImplementation()!;
    const stale = Promise.withResolvers<void>();
    let holdNext = true;
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (holdNext && input.data.facets?.length !== 1) {
        holdNext = false;
        // Read before the write lands, answered after it.
        const before = await served(input);
        await stale.promise;
        return before;
      }
      return served(input);
    });
    const ack = Promise.withResolvers<void>();
    vi.mocked(update).mockImplementation(async ({ data }) => {
      await ack.promise;
      world.nodes = [todo({ title: data.title })];
      return world.nodes[0]!;
    });
    const sheet = await openEdit();
    void client.refetchQueries({ exact: true, queryKey: ['node', 'MMR-417'] });
    await waitFor(() => {
      expect(holdNext).toBe(false);
    });
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Acknowledged title' },
    });
    await save(sheet);
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    ack.resolve();
    stale.resolve();

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    expect(client.getQueryData<EngineNode>(['node', 'MMR-417'])?.title).toBe('Acknowledged title');
  });

  it('leaves Edit on while another write’s read is on its way', async () => {
    stubViewport('desktop');
    await openTask(todo());
    const served = vi.mocked(getNode).getMockImplementation()!;
    const hold = Promise.withResolvers<void>();
    let started = false;
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (started && input.data.facets?.length !== 1) {
        await hold.promise;
      }
      return served(input);
    });
    vi.mocked(start).mockImplementation(async () => {
      started = true;
      return todo();
    });
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => {
      expect(start).toHaveBeenCalledOnce();
    });

    try {
      const edit = await editRow();
      expect(edit).not.toHaveAttribute('aria-disabled', 'true');
    } finally {
      hold.resolve();
    }
  });
});

/** A second task beside MMR-417, for a test to leave the first task's page for. */
const other = () => todo({ id: 'MMR-418', title: 'Add the Postgres dialect' });

/**
 * Render MMR-417's page for `node`, with `other()` served beside it. Returns
 * the served world, the router, and `visit`, which goes to a path and waits
 * for its heading.
 */
async function openBeside(node: EngineNode, client: QueryClient) {
  serveShell({ trees: { MMR: TREE } });
  const world = serveNodes({ nodes: [node, other()], notes: { [node.id]: [], 'MMR-418': [] } });
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/417', client);
  await screen.findByRole('heading', { level: 1 });
  const visit = async (path: string, title: string) => {
    await act(async () => {
      await router.navigate({ to: path });
    });
    await screen.findByRole('heading', { level: 1, name: title });
  };
  return { router, visit, world };
}

/** Wait for the query client to drop MMR-417's cached read. */
async function evicted(client: QueryClient) {
  await waitFor(() => {
    expect(client.getQueryCache().find({ exact: true, queryKey: ['node', 'MMR-417'] })).toBe(
      undefined,
    );
  });
}

describe('task edit sheet: the Save gate outlives the page (MMR-842)', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it('keeps Edit off when the page is left mid-Save and returned to, until the read-back lands', async () => {
    stubViewport('desktop');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { visit, world } = await openBeside(todo(), client);
    const served = vi.mocked(getNode).getMockImplementation()!;
    const read = Promise.withResolvers<void>();
    let wrote = false;
    let removed = false;
    // Record reads started after the last write (the untag) landed: the read-back.
    let readsBack = 0;
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (wrote && input.data.id === 'MMR-417' && input.data.facets?.length !== 1) {
        if (removed) {
          readsBack += 1;
        }
        await read.promise;
      }
      return served(input);
    });
    vi.mocked(update).mockImplementation(async ({ data }) => {
      const { id, ...fields } = data;
      world.nodes = world.nodes.map((n) => (n.id === id ? ({ ...n, ...fields } as EngineNode) : n));
      wrote = true;
      return world.nodes.find((n) => n.id === id)!;
    });
    const removal = Promise.withResolvers<void>();
    vi.mocked(untag).mockImplementation(async ({ data }) => {
      await removal.promise;
      const [record, ...rest] = world.nodes;
      world.nodes = [{ ...record!, tags: record!.tags?.filter((t) => t.tag !== 'ui') }, ...rest];
      return { ...data, removed: data.tags.length };
    });

    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Acknowledged title' },
    });
    await userEvent.click(sheet.querySelector('[aria-label="Remove ui"]')!);
    await save(sheet);
    await waitFor(() => {
      expect(untag).toHaveBeenCalledOnce();
    });

    await visit('/p/MMR/418', other().title);
    await visit('/p/MMR/417', 'Add the SQLite dialect');
    const edit = await editRow();
    expect(edit).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');

    removed = true;
    removal.resolve();
    // Every write has landed and the read-back is on its way: Edit stays off through it.
    await waitFor(() => {
      expect(readsBack).toBeGreaterThan(0);
    });
    await expect(editRow()).resolves.toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');
    read.resolve();
    await screen.findByRole('heading', { level: 1, name: 'Acknowledged title' });
    const again = await openEdit();
    expect(within(again).getByRole('textbox', { name: 'Title' })).toHaveValue('Acknowledged title');
  });

  it('leaves Edit on after a read that unlocked it, once the record’s query is evicted and read anew', async () => {
    stubViewport('desktop');
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: 75, retry: false } },
    });
    const { visit, world } = await openBeside(todo(), client);
    const saved = todo({ title: 'Acknowledged title' });
    vi.mocked(update).mockImplementation(async () => {
      world.nodes = [saved, other()];
      // The browser goes offline as the write lands, so the read-back pauses.
      onlineManager.setOnline(false);
      return saved;
    });
    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: saved.title },
    });
    await save(sheet);
    await within(sheet).findByText(/Saved, but the page didn't refresh/);
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    await userEvent.click(within(footer).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });

    // Back online, the paused read lands and unlocks Edit.
    act(() => {
      onlineManager.setOnline(true);
    });
    await screen.findByRole('heading', { level: 1, name: saved.title });
    await expect(editRow()).resolves.not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');

    await visit('/p/MMR/418', other().title);
    await evicted(client);
    await visit('/p/MMR/417', saved.title);

    await expect(editRow()).resolves.not.toHaveAttribute('aria-disabled', 'true');
  });

  // Two reads started before a write and still on their way (MMR-842, round 2).
  it('leaves no read stranded when the page is left twice during a Save, so the record can still be evicted', async () => {
    stubViewport('desktop');
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 75, retry: false } } });
    const { router, visit, world } = await openBeside(todo(), client);
    const served = vi.mocked(getNode).getMockImplementation()!;
    const stale = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    let holdNext = false;
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (holdNext && input.data.id === 'MMR-417' && input.data.facets?.length !== 1) {
        holdNext = false;
        const before = await served(input);
        started.resolve();
        await stale.promise;
        return before;
      }
      return served(input);
    });
    const commit = Promise.withResolvers<void>();
    vi.mocked(update).mockImplementation(async ({ data }) => {
      await commit.promise;
      world.nodes = [todo({ title: data.title }), other()];
      return world.nodes[0]!;
    });

    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Acknowledged title' },
    });
    await save(sheet);
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    await visit('/p/MMR/418', other().title);
    await evicted(client);
    holdNext = true;
    await act(async () => {
      await router.navigate({ params: { key: 'MMR', seq: '417' }, to: '/p/$key/$seq' });
    });
    await started.promise;
    await visit('/p/MMR/418', other().title);
    const query = client.getQueryCache().find({ exact: true, queryKey: ['node', 'MMR-417'] });
    expect(query?.getObserversCount()).toBe(0);
    expect(query?.state.fetchStatus).toBe('fetching');
    commit.resolve();
    await settle();
    stale.resolve();
    await settle();
    expect(query?.state.fetchStatus).toBe('idle');
    await evicted(client);
  });

  it('opens on the saved values when a read from before the write settles just as the Save reads back', async () => {
    stubViewport('desktop');
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 75, retry: false } } });
    const { router, visit, world } = await openBeside(todo(), client);
    const served = vi.mocked(getNode).getMockImplementation()!;
    const stale = Promise.withResolvers<EngineNode>();
    const started = Promise.withResolvers<void>();
    let holdNext = false;
    vi.mocked(getNode).mockImplementation((input) => {
      if (holdNext && input.data.id === 'MMR-417' && input.data.facets?.length !== 1) {
        holdNext = false;
        started.resolve();
        return stale.promise;
      }
      return served(input);
    });
    const commit = Promise.withResolvers<void>();
    vi.mocked(update).mockImplementation(async ({ data }) => {
      await commit.promise;
      const saved = todo({ title: data.title });
      world.nodes = [saved, other()];
      return saved;
    });
    const unlisten = client.getMutationCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'success') {
        stale.resolve(todo());
      }
    });
    try {
      const sheet = await openEdit();
      fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
        target: { value: 'Acknowledged title' },
      });
      await save(sheet);
      await waitFor(() => expect(update).toHaveBeenCalledOnce());
      await visit('/p/MMR/418', other().title);
      await evicted(client);
      holdNext = true;
      await act(async () => {
        await router.navigate({ params: { key: 'MMR', seq: '417' }, to: '/p/$key/$seq' });
      });
      await started.promise;
      commit.resolve();
      await settle();
      const again = await openEdit();
      expect(within(again).getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Acknowledged title',
      );
    } finally {
      unlisten();
    }
  });
});

describe('task edit sheet: the Save gate counts only a read of what saved (MMR-842)', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it('opens on the saved values when the page read anew left before the last write landed', async () => {
    stubViewport('desktop');
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: 75, retry: false } },
    });
    const { router, visit, world } = await openBeside(todo(), client);
    const served = vi.mocked(getNode).getMockImplementation()!;
    const stale = Promise.withResolvers<void>();
    let holdNext = false;
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (holdNext && input.data.id === 'MMR-417' && input.data.facets?.length !== 1) {
        holdNext = false;
        // Read before the write lands, answered after it.
        const before = await served(input);
        await stale.promise;
        return before;
      }
      return served(input);
    });
    const commit = Promise.withResolvers<void>();
    vi.mocked(update).mockImplementation(async ({ data }) => {
      await commit.promise;
      const { id, ...fields } = data;
      world.nodes = world.nodes.map((n) => (n.id === id ? ({ ...n, ...fields } as EngineNode) : n));
      return world.nodes.find((n) => n.id === id)!;
    });

    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Acknowledged title' },
    });
    await save(sheet);
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    await visit('/p/MMR/418', other().title);
    await evicted(client);
    holdNext = true;
    await act(async () => {
      void router.navigate({ params: { key: 'MMR', seq: '417' }, to: '/p/$key/$seq' });
    });
    await waitFor(() => {
      expect(holdNext).toBe(false);
    });

    commit.resolve();
    await settle();
    stale.resolve();
    await settle();

    const edit = await editRow();
    expect(edit).not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');
    const again = await openEdit();
    expect(within(again).getByRole('textbox', { name: 'Title' })).toHaveValue('Acknowledged title');
  });

  it('reads the record back after a write whose answer was lost, so a reopen starts from it', async () => {
    stubViewport('desktop');
    const world = await openTask(todo());
    const served = vi.mocked(getNode).getMockImplementation()!;
    const hold = Promise.withResolvers<void>();
    let wrote = false;
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (wrote && input.data.facets?.length !== 1) {
        await hold.promise;
      }
      return served(input);
    });
    vi.mocked(update).mockImplementation(async ({ data }) => {
      world.nodes = [todo({ title: data.title })];
      wrote = true;
      // The host wrote it, but its answer never arrived.
      throw new TypeError('fetch failed');
    });

    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Acknowledged title' },
    });
    await save(sheet);
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    await settle();
    try {
      expect(within(sheet).getByRole('button', { name: 'Save' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
    } finally {
      hold.resolve();
    }
    await within(sheet).findByText('Nothing saved.');
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    await userEvent.click(within(footer).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });

    const again = await openEdit();
    expect(within(again).getByRole('textbox', { name: 'Title' })).toHaveValue('Acknowledged title');
  });

  it('turns Edit back on once a Save that partly failed has read back and closed', async () => {
    stubViewport('desktop');
    const world = await openTask(todo());
    vi.mocked(update).mockImplementation(async ({ data }) => {
      const { id, ...fields } = data;
      world.nodes = world.nodes.map((n) => (n.id === id ? ({ ...n, ...fields } as EngineNode) : n));
      return world.nodes.find((n) => n.id === id)!;
    });
    vi.mocked(untag).mockRejectedValueOnce(new MimirError('conflict', 'the tag is held'));

    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Acknowledged title' },
    });
    await userEvent.click(sheet.querySelector('[aria-label="Remove ui"]')!);
    await save(sheet);
    await within(sheet).findByText("Title saved. The tag changes didn't.");
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    await userEvent.click(within(footer).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });

    const edit = await editRow();
    expect(edit).not.toHaveAttribute('aria-disabled', 'true');
  });

  // The Save's own refresh starts after its write, so its answer is the read-back:
  // a later read that fails must not leave Edit off on values already shown (MMR-842).
  it('counts the refresh its own write started as the read-back, starting no second read that could fail', async () => {
    stubViewport('desktop');
    const world = await openTask(todo());
    vi.mocked(update).mockImplementation(async ({ data }) => {
      const { id, ...fields } = data;
      world.nodes = world.nodes.map((n) => (n.id === id ? ({ ...n, ...fields } as EngineNode) : n));
      return world.nodes.find((n) => n.id === id)!;
    });
    const served = vi.mocked(getNode).getMockImplementation()!;
    // Once a read has delivered the saved title, every later read of the record fails.
    let delivered = false;
    let failedReads = 0;
    vi.mocked(getNode).mockImplementation(async (input) => {
      if (input.data.id === 'MMR-417' && input.data.facets?.length !== 1) {
        if (delivered) {
          failedReads += 1;
          throw new TypeError('fetch failed');
        }
        const node = await served(input);
        delivered = node.title === 'Acknowledged title';
        return node;
      }
      return served(input);
    });

    const sheet = await openEdit();
    fireEvent.change(within(sheet).getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Acknowledged title' },
    });
    await save(sheet);
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    const edit = await editRow();
    // Save read the record back once, from its own refresh, and started no other read.
    expect(failedReads).toBe(0);
    expect(edit).not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(edit);
    const again = await screen.findByRole('dialog', { name: 'Edit task' });
    expect(within(again).getByRole('textbox', { name: 'Title' })).toHaveValue('Acknowledged title');
  });
});
