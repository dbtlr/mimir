import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTaskEdit, groom, move, tag, untag, update } from '../api/fns/nodes';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { engineTag, engineTask } from './node-fixtures';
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

/*
 * The task edit sheet, driven from the task page's More:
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
    agreement_version: 'opening',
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

/** Open the edit sheet from the open task page's More, and return the sheet. */
async function openEdit() {
  await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
  // More is a bottom sheet of buttons on a phone and an anchored menu on desktop.
  await userEvent.click(await screen.findByText('Edit', { selector: 'button, [role="menuitem"]' }));
  return screen.findByRole('dialog', { name: 'Edit task' });
}

const save = (sheet: HTMLElement) =>
  userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

/** Every write of one kind, by its payload. */
const sent = (fn: typeof update | typeof tag | typeof untag | typeof move | typeof groom) =>
  vi.mocked(fn).mock.calls.map(([options]) => options.data);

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

  it('keeps the opening version through a refresh, then retries only the draft against the text shown', async () => {
    const client = new QueryClient();
    const node = todo();
    const world = await openTask(node, client);
    const sheet = await openEdit();
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await fillField(title, 'New title');
    await userEvent.click(sheet.querySelector('[aria-label="Remove feed"]')!);
    world.nodes[0] = todo({ agreement_version: 'newer', description: 'A later edit' });
    await client.invalidateQueries({ queryKey: ['node', node.id] });
    vi.mocked(update).mockRejectedValueOnce(new MimirError('conflict', 'Task changed'));
    vi.mocked(getTaskEdit).mockResolvedValueOnce({
      answer: null,
      description: 'A later edit',
      title: node.title,
      version: 'newer',
    });
    await save(sheet);
    await expect(
      within(sheet).findByText('A later edit', { selector: 'p' }),
    ).resolves.toBeVisible();
    expect(title).toHaveValue('New title');
    expect(within(sheet).getByRole('textbox', { name: /Description/ })).toHaveValue('A later edit');
    expect(sent(update)).toEqual([{ expectedVersion: 'opening', id: node.id, title: 'New title' }]);
    expect(untag).toHaveBeenCalledTimes(1);
    world.nodes[0] = todo({ agreement_version: 'another', description: 'Another edit' });
    await client.invalidateQueries({ queryKey: ['node', node.id] });
    vi.mocked(update).mockRejectedValueOnce(new MimirError('conflict', 'Task changed again'));
    vi.mocked(getTaskEdit).mockResolvedValueOnce({
      answer: null,
      description: 'Another edit',
      title: node.title,
      version: 'another',
    });
    const retry = within(sheet).getByRole('button', { name: 'Save changes' });
    await waitFor(() => expect(retry).toBeEnabled());
    await userEvent.click(retry);
    expect(sent(update)[1]).toEqual({ expectedVersion: 'newer', id: node.id, title: 'New title' });
    expect(untag).toHaveBeenCalledTimes(1);
  });

  it('keeps a stale clear when comparison fails and reads again before it can write', async () => {
    stubViewport('desktop');
    const sheet = await openSheet(todo());
    await userEvent.click(sheet.querySelector('[aria-label="Remove ui"]')!);
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    vi.mocked(move).mockRejectedValueOnce(new Error('Move failed'));
    const description = within(sheet).getByRole('textbox', { name: /Description/ });
    await userEvent.clear(description);
    vi.mocked(update).mockRejectedValueOnce(new MimirError('conflict', 'Task changed'));
    vi.mocked(getTaskEdit).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
      answer: null,
      description: 'Latest draft',
      title: 'New board title',
      version: 'latest',
    });
    await save(sheet);
    const check = await within(sheet).findByRole('button', { name: 'Check again' });
    const parent = within(sheet).getByRole('button', { name: /^Parent/ });
    expect(parent).toHaveAttribute('aria-invalid', 'true');
    const report = within(sheet).getByText(/Tags saved/).textContent;
    expect(description).toHaveValue('');
    await userEvent.click(sheet.querySelector('[aria-label="Remove feed"]')!);
    await waitFor(() => expect(check).toBeEnabled());
    await userEvent.click(check);
    await expect(within(sheet).findByText('Latest draft')).resolves.toBeVisible();
    expect(update).toHaveBeenCalledTimes(1);
    expect(untag).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledTimes(1);
    expect(parent).toHaveAttribute('aria-invalid', 'true');
    expect(within(sheet).getByText(/Tags saved/).textContent).toBe(report);
    expect(description).toHaveValue('');
    expect(within(sheet).getByRole('button', { name: 'Clear description' })).toBeDisabled();
    await fillField(within(sheet).getByRole('textbox', { name: 'Title' }), ' and tests');
    expect(
      within(sheet).getByRole('button', { name: 'Replace title and clear description' }),
    ).toBeVisible();
  });

  it('cannot reuse the opening version after its own edit saves but readback shows the original text', async () => {
    const node = todo();
    const sheet = await openSheet(node);
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await fillField(title, 'Saved once');
    await userEvent.click(sheet.querySelector('[aria-label="Remove ui"]')!);
    vi.mocked(update).mockResolvedValueOnce(todo({ title: 'Saved once' }));
    vi.mocked(untag).mockRejectedValueOnce(new Error('Tag failed'));
    await save(sheet);
    await expect(within(sheet).findByText(/Title saved/)).resolves.toBeVisible();
    await userEvent.clear(title);
    await fillField(title, 'Next draft');
    vi.mocked(getTaskEdit).mockResolvedValueOnce({
      answer: null,
      description: node.description ?? null,
      title: node.title,
      version: 'opening',
    });
    await save(sheet);
    expect(update).toHaveBeenCalledTimes(1);
    expect(title).toHaveValue('Next draft');
    expect(within(sheet).getByText('Title on the board')).toBeVisible();
    expect(within(sheet).getByRole('button', { name: 'Replace title' })).toBeVisible();
    await userEvent.clear(within(sheet).getByRole('textbox', { name: /Description/ }));
    expect(
      within(sheet).getByRole('button', { name: 'Replace title and clear description' }),
    ).toBeVisible();
  });

  it('describes a group answer without attributing another member’s start permission to this task', async () => {
    const node = todo();
    const sheet = await openSheet(node);
    await userEvent.clear(within(sheet).getByRole('textbox', { name: /Description/ }));
    vi.mocked(update).mockRejectedValueOnce(new MimirError('conflict', 'Task changed'));
    vi.mocked(getTaskEdit).mockResolvedValueOnce({
      answer: {
        action: 'authorize',
        authorized: false,
        current: true,
        number: 2,
        reply: 'Go ahead.',
        terms: 'Test both',
      },
      description: node.description ?? null,
      title: node.title,
      version: 'next',
    });
    await save(sheet);
    await expect(
      within(sheet).findByText('This task has no permission to start'),
    ).resolves.toBeVisible();
  });

  it('sends no version with metadata alone', async () => {
    const sheet = await openSheet(todo());
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Large' }));
    await save(sheet);
    expect(sent(update)).toEqual([{ id: 'MMR-417', size: 'large' }]);
  });

  it('sends the changed content fields in one update, and none of the rest', async () => {
    const sheet = await openSheet(todo({ priority: 'p2', size: 'small' }));
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await fillField(title, 'Add the SQLite store');
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Large' }));
    await fillField(within(sheet).getByRole('textbox', { name: /External ref/ }), 'GH-7');
    await save(sheet);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
    });
    expect(sent(update)).toStrictEqual([
      {
        expectedVersion: 'opening',
        externalRef: 'GH-7',
        id: 'MMR-417',
        size: 'large',
        title: 'Add the SQLite store',
      },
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
        {
          description: null,
          expectedVersion: 'opening',
          id: 'MMR-417',
          priority: null,
          summary: null,
        },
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
    await fillField(title, 'SQLite store');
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
});

describe('task edit sheet: a description over the Markdown budget', () => {
  /*
   * MMR-993: the Engine refuses a description nested too deep before writing
   * anything. Preview shows the draft as plain text instead of parsing it,
   * and the refusal stands under Description with the draft kept to correct.
   */
  it('previews the draft as text, shows the refusal under Description, and keeps the draft', async () => {
    stubViewport('desktop');
    const sheet = await openSheet(todo());
    const nested = `Old prose.\n\n${'> '.repeat(33)}deep`;
    const description = within(sheet).getByRole('textbox', { name: /Description/ });
    await userEvent.clear(description);
    await userEvent.click(description);
    await userEvent.paste(nested);
    await userEvent.click(within(sheet).getByRole('tab', { name: 'Preview' }));
    await expect(
      within(sheet).findByText(/^Shown as plain text: it nests quotes, lists, or footnotes/),
    ).resolves.toBeVisible();
    expect(within(sheet).getByRole('tabpanel').querySelector('blockquote')).toBeNull();
    await userEvent.click(within(sheet).getByRole('tab', { name: 'Write' }));

    vi.mocked(update).mockRejectedValueOnce(
      new MimirError(
        'validation',
        'description nests quotes, lists, or footnotes more than 32 levels deep on line 3',
        'flatten the quotes or lists on line 3; nothing was saved',
      ),
    );
    await save(sheet);

    await waitFor(() => {
      expect(description).toHaveAccessibleDescription(
        'Not saved: description nests quotes, lists, or footnotes more than 32 levels deep on line 3.',
      );
    });
    expect(screen.getByRole('dialog', { name: 'Edit task' })).toBe(sheet);
    expect(description).toHaveValue(nested);
    expect(sent(update)).toStrictEqual([
      { description: nested, expectedVersion: 'opening', id: 'MMR-417' },
    ]);
  });
});
