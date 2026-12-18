import type { EngineNode } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { tag } from '../api/fns/nodes';
import { move, untag, update } from '../api/fns/nodes';
import { toast } from '../components/patterns/notice';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineTree } from './engine-fixtures';
import { engineContainer, engineTag } from './node-fixtures';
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
 * The container edit sheet (ADR 0019, MMR-793), driven from an initiative's or
 * phase's More: the task sheet's layout and Save, with Completion, and a
 * phase's Target and Parent, in Planning.
 */

const stamp = '2026-06-01T00:00:00.000Z';

const TREE = engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }, [
  engineTree({ id: 'MMR-1', status: 'ready', title: 'Backends', type: 'initiative' }, [
    engineTree({ id: 'MMR-2', parent: 'MMR-1', status: 'ready', title: 'SQLite', type: 'phase' }),
  ]),
  engineTree({ id: 'MMR-3', status: 'ready', title: 'Console', type: 'initiative' }),
]);

const initiative = (overrides: Partial<EngineNode> = {}) =>
  engineContainer({
    description: 'Old prose.',
    id: 'MMR-1',
    open_ended: false,
    status: 'ready',
    summary: 'Where the stores live.',
    tags: [engineTag('core', stamp)],
    title: 'Backends',
    type: 'initiative',
    ...overrides,
  });

const phase = (overrides: Partial<EngineNode> = {}) =>
  engineContainer({
    id: 'MMR-2',
    open_ended: false,
    parent: 'MMR-1',
    status: 'ready',
    target: 'Dec 15',
    title: 'SQLite',
    type: 'phase',
    ...overrides,
  });

beforeEach(() => {
  serveBrowse();
  serveViews();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Render the page for `node`, then open its edit sheet from More, and return the sheet. */
async function openSheet(
  node: EngineNode,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  serveShell({ trees: { MMR: TREE } });
  serveNodes({ nodes: [node], notes: { [node.id]: [] } });
  await renderRoute(consoleRoutes, `/p/MMR/${node.id.replace('MMR-', '')}`, client);
  await screen.findByRole('heading', { level: 1 });
  await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
  await userEvent.click(await screen.findByText('Edit', { selector: 'button, [role="menuitem"]' }));
  return screen.findByRole('dialog', {
    name: node.type === 'phase' ? 'Edit phase' : 'Edit initiative',
  });
}

const save = (sheet: HTMLElement) =>
  userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

const closed = (name: string) =>
  waitFor(() => {
    expect(screen.queryByRole('dialog', { name })).toBeNull();
  });

const sent = (fn: typeof update | typeof tag | typeof untag | typeof move) =>
  vi.mocked(fn).mock.calls.map(([options]) => options.data);

describe('container edit sheet: opening and closing', () => {
  it('heads the sheet Edit initiative with the ID and title, and focuses Title', async () => {
    const sheet = await openSheet(initiative());

    expect(within(sheet).getByText('MMR-1')).toHaveClass('font-mono');
    expect(sheet).toHaveAccessibleDescription('MMR-1 Backends');
    await waitFor(() => {
      expect(within(sheet).getByRole('textbox', { name: 'Title' })).toHaveFocus();
    });
  });

  it('returns focus to More when it closes', async () => {
    const sheet = await openSheet(phase());
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^More actions for / })).toHaveFocus();
    });
  });

  it('turns Edit off while the browser is offline (MMR-796)', async () => {
    serveShell({ trees: { MMR: TREE } });
    serveNodes({ nodes: [phase()], notes: { 'MMR-2': [] } });
    await renderRoute(
      consoleRoutes,
      '/p/MMR/2',
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await screen.findByRole('heading', { level: 1 });
    act(() => {
      onlineManager.setOnline(false);
    });
    try {
      await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));

      const edit = await screen.findByText('Edit', { selector: 'button, [role="menuitem"]' });
      expect(edit).toHaveAttribute('aria-disabled', 'true');
    } finally {
      onlineManager.setOnline(true);
    }
  });
});

describe('container edit sheet: fields', () => {
  it('gives an initiative Title, Summary, Description, Completion, and Tags, and nothing of a task’s', async () => {
    const sheet = await openSheet(initiative());

    expect(within(sheet).getByRole('textbox', { name: 'Title' })).toHaveValue('Backends');
    expect(within(sheet).getByRole('textbox', { name: /Summary/ })).toHaveValue(
      'Where the stores live.',
    );
    expect(within(sheet).getByRole('textbox', { name: /Description/ })).toHaveValue('Old prose.');
    const completion = within(sheet).getByRole('radiogroup', { name: 'Completion' });
    expect(within(completion).getByRole('radio', { name: 'Finishes' })).toBeChecked();
    expect(completion).toHaveAccessibleDescription(
      'Finishes rolls up to done with its last task. Open-ended stays open and keeps taking work.',
    );
    expect(within(sheet).getByRole('heading', { name: 'Planning' })).toBeDefined();
    expect(within(sheet).getByRole('heading', { name: 'Links' })).toBeDefined();
    for (const absent of ['Size', 'Priority', 'Grooming']) {
      expect(within(sheet).queryByRole('radiogroup', { name: absent })).toBeNull();
    }
    expect(within(sheet).queryByRole('textbox', { name: /Target/ })).toBeNull();
    expect(within(sheet).queryByRole('textbox', { name: /External ref/ })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: /^Parent/ })).toBeNull();
  });

  it('adds Target and Parent for a phase, Parent listing only its project’s initiatives', async () => {
    const sheet = await openSheet(phase());

    expect(within(sheet).getByRole('textbox', { name: /Target/ })).toHaveValue('Dec 15');
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toStrictEqual([
      expect.stringContaining('Backends'),
      expect.stringContaining('Console'),
    ]);
  });

  it('marks Summary, Description, Target, and Tags optional, and not Title, Completion, or Parent', async () => {
    const sheet = await openSheet(phase());
    const optional = [...sheet.querySelectorAll('label, span')]
      .filter((el) => el.lastElementChild?.textContent === 'optional')
      .map((el) => el.firstChild?.textContent);
    expect(optional).toStrictEqual(['Summary', 'Description', 'Target', 'Tags']);
  });
});

describe('container edit sheet: Save', () => {
  it('sends the title and Completion in one update, and closes', async () => {
    const sheet = await openSheet(initiative());
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await fillField(title, 'Stores');
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Open-ended' }));
    await save(sheet);

    await closed('Edit initiative');
    expect(sent(update)).toStrictEqual([{ id: 'MMR-1', openEnded: true, title: 'Stores' }]);
    expect(move).not.toHaveBeenCalled();
  });

  it('holds Save, keeping the draft, while a failed read has the page offline', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sheet = await openSheet(phase(), client);
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await fillField(title, 'Postgres');
    // An errored read over loaded data is the console's offline signal.
    failNotes();
    await client.invalidateQueries({ queryKey: ['node', 'MMR-2', 'annotations'] });
    await screen.findByText(/Offline — last synced/i);

    const commit = within(sheet).getByRole('button', { name: 'Save' });
    await waitFor(() => {
      expect(commit).toBeDisabled();
    });
    await userEvent.click(commit);
    expect(update).not.toHaveBeenCalled();
    expect(title).toHaveValue('Postgres');
  });

  it('untags a removed chip', async () => {
    const sheet = await openSheet(initiative());
    await userEvent.click(sheet.querySelector('[aria-label="Remove core"]')!);
    await save(sheet);

    await closed('Edit initiative');
    expect(sent(untag)).toStrictEqual([{ ids: ['MMR-1'], tags: ['core'] }]);
    expect(update).not.toHaveBeenCalled();
  });

  it('clears an emptied target with null, and moves a phase to the initiative chosen', async () => {
    const sheet = await openSheet(phase());
    await userEvent.clear(within(sheet).getByRole('textbox', { name: /Target/ }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    await save(sheet);

    await closed('Edit phase');
    expect(sent(update)).toStrictEqual([{ id: 'MMR-2', target: null }]);
    expect(sent(move)).toStrictEqual([{ id: 'MMR-2', to: 'MMR-3' }]);
  });
});

describe('container edit sheet: a Save that partly fails', () => {
  it('stays open on the failed field, names what saved, reads Close, and sends only what failed again', async () => {
    stubViewport('desktop');
    const sheet = await openSheet(phase());
    vi.mocked(move).mockRejectedValueOnce(new Error("the host didn't answer"));
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Open-ended' }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Parent/ }));
    await userEvent.click(await screen.findByRole('option', { name: /Console/ }));
    await save(sheet);

    const parent = await within(sheet).findByRole('button', { name: /^Parent/ });
    expect(parent).toHaveAccessibleDescription(
      "Not moved: the host didn't answer. Save again to move it.",
    );
    expect(within(sheet).getByText("Completion saved. The move didn't.")).toBeVisible();
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    expect(within(footer).getByRole('button', { name: 'Close' })).toBeVisible();
    expect(within(footer).queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();

    vi.mocked(update).mockClear();
    vi.mocked(move).mockClear();
    await save(sheet);
    await closed('Edit phase');
    expect(sent(move)).toStrictEqual([{ id: 'MMR-2', to: 'MMR-3' }]);
    expect(update).not.toHaveBeenCalled();
  });
});
