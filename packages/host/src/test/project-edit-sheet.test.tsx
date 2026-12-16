import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getNode, tag, untag } from '../api/fns/nodes';
import { archive, unarchive, updateProject } from '../api/fns/shell';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineTag } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { fillField } from './user-session';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
// The undo Notice is the bare callable; `error` and `success` cover the rest.
const { toast } = vi.hoisted(() => {
  const fn =
    vi.fn<
      (
        message: ReactNode,
        opts?: { action?: { label: string; onClick: () => void }; duration?: number },
      ) => void
    >();
  return { toast: Object.assign(fn, { error: vi.fn(), success: vi.fn() }) };
});
vi.mock('../components/patterns/notice', async (orig) => ({
  // oxlint-disable-next-line typescript/consistent-type-imports
  ...(await orig<typeof import('../components/patterns/notice')>()),
  toast,
}));

/*
 * The project edit sheet (ADR 0019, MMR-794), driven from the project page's
 * More: Title and Description, then Links (tags and the remote), on the task
 * sheet's Save. Archive project is its own row in More, with no confirm.
 */

const MIMIR = engineProject({
  description: 'Work-state store.',
  id: 'MMR',
  remote: 'github.com/owner/mimir',
  tags: [engineTag('core')],
  title: 'Mimir',
});

beforeEach(() => {
  serveBrowse();
  serveViews();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Render the project page for `project`, and return its router. */
async function openProject(project: EngineNode = MIMIR) {
  const shell = serveShell({
    projects: [project],
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }),
    },
  });
  serveNodes({ nodes: [project] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await renderRoute(consoleRoutes, '/p/MMR', client);
  // The record header below 1024, the view heading from 1024 (MMR-970): More shows once the record has.
  await screen.findByRole('button', { name: `More actions for ${project.id}` });
  return { client, router: view.router, shell };
}

/** Choose the row named `name` from the open page's More. */
async function chooseMore(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
  await userEvent.click(await screen.findByText(name, { selector: 'button, [role="menuitem"]' }));
}

/** Open the project page, then its edit sheet, and return the sheet. */
async function openSheet(project: EngineNode = MIMIR) {
  await openProject(project);
  await chooseMore('Edit');
  return screen.findByRole('dialog', { name: 'Edit project' });
}

const save = (sheet: HTMLElement) =>
  userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));

const closed = () =>
  waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Edit project' })).toBeNull();
  });

describe('project edit sheet: opening and fields', () => {
  it('heads the sheet Edit project with its key, and focuses Title', async () => {
    const sheet = await openSheet();

    expect(within(sheet).getByText('MMR')).toHaveClass('font-mono');
    expect(sheet).toHaveAccessibleDescription('Project key MMR');
    await waitFor(() => {
      expect(within(sheet).getByRole('textbox', { name: 'Title' })).toHaveFocus();
    });
  });

  it('holds Title, Description, Tags, and a mono Remote with its help, and no Lifecycle or Archive', async () => {
    const sheet = await openSheet();

    expect(within(sheet).getByRole('textbox', { name: 'Title' })).toHaveValue('Mimir');
    expect(within(sheet).getByRole('textbox', { name: /Description/ })).toHaveValue(
      'Work-state store.',
    );
    expect(within(sheet).getByRole('tab', { name: 'Preview' })).toBeDefined();
    const remote = within(sheet).getByRole('textbox', { name: /Remote/ });
    expect(remote).toHaveValue('github.com/owner/mimir');
    expect(remote).toHaveClass('font-mono');
    expect(remote).toHaveAccessibleDescription(
      'A clone URL, or host/path such as github.com/owner/repo. Agents read the project’s code from it.',
    );
    expect(sheet.querySelector('[aria-label="Remove core"]')).not.toBeNull();
    expect(within(sheet).queryByRole('textbox', { name: /Summary/ })).toBeNull();
    expect(within(sheet).queryByRole('heading', { name: 'Lifecycle' })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: 'Archive project' })).toBeNull();
    const optional = [...sheet.querySelectorAll('label, span')]
      .filter((el) => el.lastElementChild?.textContent === 'optional')
      .map((el) => el.firstChild?.textContent);
    expect(optional).toStrictEqual(['Description', 'Tags', 'Remote']);
  });
});

describe('project edit sheet: Save', () => {
  it('saves nothing and closes when nothing changed', async () => {
    const sheet = await openSheet();
    await save(sheet);

    await closed();
    expect(updateProject).not.toHaveBeenCalled();
    expect(tag).not.toHaveBeenCalled();
  });

  it('sends the name and description in one update, and the remote in its own', async () => {
    const sheet = await openSheet();
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await fillField(title, 'Mimir 2');
    const description = within(sheet).getByRole('textbox', { name: /Description/ });
    await userEvent.clear(description);
    await fillField(description, 'New prose.');
    const remote = within(sheet).getByRole('textbox', { name: /Remote/ });
    await userEvent.clear(remote);
    await fillField(remote, 'git@github.com:owner/norn.git');
    await save(sheet);

    await closed();
    expect(vi.mocked(updateProject).mock.calls.map(([o]) => o.data)).toEqual([
      { description: 'New prose.', id: 'MMR', name: 'Mimir 2' },
      { id: 'MMR', remote: 'git@github.com:owner/norn.git' },
    ]);
  });

  it('saves the shown host/path remote edited in place, with no refusal', async () => {
    const sheet = await openSheet();
    await fillField(within(sheet).getByRole('textbox', { name: /Remote/ }), '2');
    await save(sheet);

    await closed();
    expect(vi.mocked(updateProject).mock.calls.map(([o]) => o.data)).toEqual([
      { id: 'MMR', remote: 'github.com/owner/mimir2' },
    ]);
  });

  it('saves the title when the Engine refuses the remote, and shows the refusal’s hint under Remote', async () => {
    const sheet = await openSheet();
    vi.mocked(updateProject).mockImplementation(async ({ data }) => {
      if (data.remote !== undefined) {
        throw new MimirError(
          'validation',
          'not a Git remote: "../upstream/repo"',
          'use the clone URL, such as git@github.com:owner/repo.git or https://github.com/owner/repo',
        );
      }
      return MIMIR;
    });
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await fillField(title, 'Mimir 2');
    const typed = within(sheet).getByRole('textbox', { name: /Remote/ });
    await userEvent.clear(typed);
    await fillField(typed, '../upstream/repo');
    await save(sheet);

    await within(sheet).findByText("Title saved. The remote didn't.");
    expect(vi.mocked(updateProject).mock.calls.map(([o]) => o.data)).toContainEqual({
      id: 'MMR',
      name: 'Mimir 2',
    });
    const remote = within(sheet).getByRole('textbox', { name: /Remote/ });
    expect(remote).toHaveAttribute('aria-invalid', 'true');
    expect(remote).toHaveAccessibleDescription(
      expect.stringContaining(
        'Not saved: not a Git remote: "../upstream/repo". Use the clone URL, such as git@github.com:owner/repo.git or https://github.com/owner/repo.',
      ),
    );
  });

  it('clears an emptied remote and description with null, and leaves the name alone', async () => {
    const sheet = await openSheet();
    await userEvent.clear(within(sheet).getByRole('textbox', { name: /Remote/ }));
    await userEvent.clear(within(sheet).getByRole('textbox', { name: /Description/ }));
    await save(sheet);

    await closed();
    expect(vi.mocked(updateProject).mock.calls.map(([o]) => o.data)).toEqual([
      { description: null, id: 'MMR' },
      { id: 'MMR', remote: null },
    ]);
  });

  it('untags a removed chip through the tag call, with the project key as the id', async () => {
    const sheet = await openSheet();
    await userEvent.click(sheet.querySelector('[aria-label="Remove core"]')!);
    await save(sheet);

    await closed();
    expect(vi.mocked(untag).mock.calls.map(([o]) => o.data)).toStrictEqual([
      { ids: ['MMR'], tags: ['core'] },
    ]);
    expect(updateProject).not.toHaveBeenCalled();
  });

  it('holds Save while the title is empty', async () => {
    const sheet = await openSheet();
    await userEvent.clear(within(sheet).getByRole('textbox', { name: 'Title' }));

    expect(within(sheet).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('holds Save, keeping the draft, while a failed project read has the page offline', async () => {
    const { client } = await openProject();
    await chooseMore('Edit');
    const sheet = await screen.findByRole('dialog', { name: 'Edit project' });
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await fillField(title, 'Mimir engine');
    // An errored read over loaded data is the console's offline signal.
    vi.mocked(getNode).mockRejectedValue(new TypeError('fetch failed'));
    await client.invalidateQueries({ queryKey: ['project', 'MMR'] });
    await screen.findByText(/Offline — last synced/i);

    const commit = within(sheet).getByRole('button', { name: 'Save' });
    await waitFor(() => {
      expect(commit).toBeDisabled();
    });
    await userEvent.click(commit);
    expect(updateProject).not.toHaveBeenCalled();
    expect(title).toHaveValue('Mimir engine');
  });

  it('stays open on a failed write, names what saved, reads Close, and raises no toast', async () => {
    stubViewport('desktop');
    const sheet = await openSheet();
    vi.mocked(updateProject).mockRejectedValueOnce(new Error("the host didn't answer"));
    await fillField(within(sheet).getByRole('textbox', { name: /Remote/ }), '2');
    await userEvent.click(sheet.querySelector('[aria-label="Remove core"]')!);
    await save(sheet);

    const remote = await within(sheet).findByRole('textbox', { name: /Remote/ });
    await waitFor(() => {
      expect(remote).toHaveAttribute('aria-invalid', 'true');
    });
    expect(within(sheet).getByText("Tags saved. The remote didn't.")).toBeVisible();
    const footer = sheet.querySelector<HTMLElement>('[data-slot="form-sheet-footer"]')!;
    expect(within(footer).getByRole('button', { name: 'Close' })).toBeVisible();
    expect(toast.error).not.toHaveBeenCalled();

    vi.mocked(untag).mockClear();
    await save(sheet);
    await closed();
    expect(untag).not.toHaveBeenCalled();
    expect(vi.mocked(updateProject).mock.lastCall?.[0].data).toMatchObject({
      remote: 'github.com/owner/mimir2',
    });
  });
});

describe('Archive project in More (ADR 0015, MMR-794)', () => {
  it('archives with no confirm, raises the Undo Notice for ten seconds, and returns to Home', async () => {
    const { router } = await openProject();
    await chooseMore('Archive project');

    await waitFor(() => {
      expect(archive).toHaveBeenCalledWith({ data: { id: 'MMR' } });
    });
    await waitFor(() => {
      expect(toast).toHaveBeenCalledOnce();
    });
    const [message, opts] = toast.mock.calls[0]!;
    // The Notice sets the project's name in bold, so the message is markup.
    expect(render(<p>{message}</p>).container).toHaveTextContent('Archived Mimir');
    expect(opts?.action?.label).toBe('Undo');
    expect(opts?.duration).toBe(10_000);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/');
    });
  });

  it('shows a refused archive’s error, with no Undo Notice, stays put, and offers Archive project again', async () => {
    const { router } = await openProject();
    vi.mocked(archive).mockRejectedValueOnce(new MimirError('conflict', 'project MMR is busy'));
    await chooseMore('Archive project');

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('project MMR is busy');
    });
    expect(toast).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/p/MMR');

    await chooseMore('Archive project');
    await waitFor(() => {
      expect(archive).toHaveBeenCalledTimes(2);
    });
  });

  it('Undo on the Notice unarchives the project', async () => {
    await openProject();
    await chooseMore('Archive project');
    await waitFor(() => {
      expect(toast).toHaveBeenCalled();
    });

    toast.mock.calls.at(0)?.[1]?.action?.onClick();
    await waitFor(() => {
      expect(unarchive).toHaveBeenCalledWith({ data: { id: 'MMR' } });
    });
  });
});
