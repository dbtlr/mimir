import { MimirError } from '@mimir/contract';
import type { EngineNode } from '@mimir/contract';
import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getNode, tag, untag } from '../api/fns/nodes';
import { archive, unarchive, updateProject } from '../api/fns/shell';
import type { NoticeHost, toast as realToast } from '../components/patterns/notice';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineProject, engineTree } from './engine-fixtures';
import { engineTag } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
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
  await screen.findByRole('heading', { level: 1, name: project.title });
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

  it('returns focus to More when it closes', async () => {
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^More actions for / })).toHaveFocus();
    });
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
    await userEvent.type(title, 'Mimir 2');
    const description = within(sheet).getByRole('textbox', { name: /Description/ });
    await userEvent.clear(description);
    await userEvent.type(description, 'New prose.');
    const remote = within(sheet).getByRole('textbox', { name: /Remote/ });
    await userEvent.clear(remote);
    await userEvent.type(remote, 'git@github.com:owner/norn.git');
    await save(sheet);

    await closed();
    expect(vi.mocked(updateProject).mock.calls.map(([o]) => o.data)).toEqual([
      { description: 'New prose.', id: 'MMR', name: 'Mimir 2' },
      { id: 'MMR', remote: 'git@github.com:owner/norn.git' },
    ]);
  });

  it('saves the shown host/path remote edited in place, with no refusal', async () => {
    const sheet = await openSheet();
    await userEvent.type(within(sheet).getByRole('textbox', { name: /Remote/ }), '2');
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
    await userEvent.type(title, 'Mimir 2');
    const typed = within(sheet).getByRole('textbox', { name: /Remote/ });
    await userEvent.clear(typed);
    await userEvent.type(typed, '../upstream/repo');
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
    await userEvent.type(title, 'Mimir engine');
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
    await userEvent.type(within(sheet).getByRole('textbox', { name: /Remote/ }), '2');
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

describe('project edit sheet: the connection drops mid-Save (MMR-796)', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it('turns Edit off while the browser is offline', async () => {
    await openProject();
    act(() => {
      onlineManager.setOnline(false);
    });
    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));

    const edit = await screen.findByText('Edit', { selector: 'button, [role="menuitem"]' });
    expect(edit).toBeDisabled();
  });

  it('sends no Remote once the browser goes offline after the title lands, and none on reconnect', async () => {
    const sheet = await openSheet();
    const landing = Promise.withResolvers<Awaited<ReturnType<typeof updateProject>>>();
    vi.mocked(updateProject).mockReturnValueOnce(landing.promise);
    const title = within(sheet).getByRole('textbox', { name: 'Title' });
    await userEvent.clear(title);
    await userEvent.type(title, 'Mimir 2');
    await userEvent.type(within(sheet).getByRole('textbox', { name: /Remote/ }), '2');
    await save(sheet);
    await waitFor(() => {
      expect(updateProject).toHaveBeenCalledOnce();
    });

    act(() => {
      onlineManager.setOnline(false);
    });
    landing.resolve({ ...MIMIR, title: 'Mimir 2' });

    await within(sheet).findByText("Title saved. The remote didn't.");
    expect(within(sheet).getByRole('textbox', { name: /Remote/ })).toHaveAccessibleDescription(
      expect.stringContaining("Not saved: you're offline. Save again to save it."),
    );
    expect(within(sheet).getByRole('button', { name: 'Save' })).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
    act(() => {
      onlineManager.setOnline(true);
    });
    // Long enough for a mutation paused offline to resume and send.
    const resumed = Promise.withResolvers<void>();
    setTimeout(resumed.resolve, 50);
    await act(() => resumed.promise);
    expect(vi.mocked(updateProject).mock.calls.map(([o]) => o.data)).toStrictEqual([
      { id: 'MMR', name: 'Mimir 2' },
    ]);
  });
});

/** Whether a toast titled `text` is on screen, not only in the live region's copy of it. */
const toastShown = (text: string) =>
  [...document.querySelectorAll('[data-slot="toast-title"]')].some(
    (title) => title.textContent === text,
  );

type HeldArchive = PromiseWithResolvers<Awaited<ReturnType<typeof archive>>>;

/** Hold the next archive in flight until the returned resolvers settle it. */
function holdArchive(): HeldArchive {
  const landed: HeldArchive = Promise.withResolvers();
  vi.mocked(archive).mockReturnValue(landed.promise);
  return landed;
}

/** Settle a held archive with `settle`, flushing what its answer runs. */
const settleArchive = (landed: HeldArchive, settle: () => void) =>
  act(async () => {
    settle();
    await landed.promise.catch(() => undefined);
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

  // MMR-916: the Notice is Undo for what can be undone, so it shows even once the
  // page has gone; an operator who has left stays where they went.
  it('raises the Undo Notice but stays put when the page is left while the archive is in flight', async () => {
    const { router } = await openProject();
    const landed = Promise.withResolvers<Awaited<ReturnType<typeof archive>>>();
    vi.mocked(archive).mockReturnValue(landed.promise);
    await chooseMore('Archive project');
    await waitFor(() => {
      expect(archive).toHaveBeenCalledOnce();
    });

    await act(() => router.navigate({ to: '/projects' }));
    expect(screen.queryByRole('heading', { level: 1, name: 'Mimir' })).toBeNull();
    await act(async () => {
      landed.resolve({ ...MIMIR, released: [] });
      await landed.promise;
    });

    await waitFor(() => {
      expect(toast).toHaveBeenCalledOnce();
    });
    const [message, opts] = toast.mock.calls[0]!;
    expect(render(<p>{message}</p>).container).toHaveTextContent('Archived Mimir');
    expect(opts?.duration).toBe(10_000);
    expect(router.state.location.pathname).toBe('/projects');

    // Undo still reaches the Engine from a page that is gone.
    opts?.action?.onClick();
    await waitFor(() => {
      expect(unarchive).toHaveBeenCalledWith({ data: { id: 'MMR' } });
    });
    expect(router.state.location.pathname).toBe('/projects');
  });

  // The project's pages are many routes, each with its own header, and its own
  // page shows the archived notice once the archive is read back: Home follows
  // from where the operator is when the archive lands, not from which header
  // started it.
  describe('returns to Home while the operator is on the project’s pages when the archive lands', () => {
    it('after moving to the project’s Tasks', async () => {
      const { router } = await openProject();
      const landed = holdArchive();
      await chooseMore('Archive project');
      await waitFor(() => {
        expect(archive).toHaveBeenCalledOnce();
      });

      await act(() => router.navigate({ params: { key: 'MMR' }, to: '/p/$key/tasks' }));
      await settleArchive(landed, () => landed.resolve({ ...MIMIR, released: [] }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/');
      });
      expect(toast).toHaveBeenCalledOnce();
    });

    it('after leaving the project and coming back', async () => {
      const { router } = await openProject();
      const landed = holdArchive();
      await chooseMore('Archive project');
      await waitFor(() => {
        expect(archive).toHaveBeenCalledOnce();
      });

      await act(() => router.navigate({ to: '/projects' }));
      await act(() => router.navigate({ params: { key: 'MMR' }, to: '/p/$key' }));
      await screen.findByRole('heading', { level: 1, name: 'Mimir' });
      await settleArchive(landed, () => landed.resolve({ ...MIMIR, released: [] }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/');
      });
      expect(toast).toHaveBeenCalledOnce();
    });

    it('after a poll reads the project back as archived before the archive answers', async () => {
      const { client, router, shell } = await openProject();
      const landed = holdArchive();
      await chooseMore('Archive project');
      await waitFor(() => {
        expect(archive).toHaveBeenCalledOnce();
      });

      shell.projects = [];
      shell.archived = [MIMIR];
      await act(() => client.invalidateQueries({ queryKey: ['projects', 'archived'] }));
      await screen.findByRole('button', { name: 'Unarchive Mimir' });
      await settleArchive(landed, () => landed.resolve({ ...MIMIR, released: [] }));

      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/');
      });
      expect(toast).toHaveBeenCalledOnce();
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

  it('shows an archive’s refusal after the page is left, with no Undo Notice, and stays put', async () => {
    const { router } = await openProject();
    const landed = holdArchive();
    await chooseMore('Archive project');
    await waitFor(() => {
      expect(archive).toHaveBeenCalledOnce();
    });

    await act(() => router.navigate({ to: '/projects' }));
    await settleArchive(landed, () =>
      landed.reject(new MimirError('conflict', 'project MMR is busy')),
    );

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('project MMR is busy');
    });
    expect(toast).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/projects');
  });

  it('holds Archive project on a page opened again while the first archive is in flight', async () => {
    const { router } = await openProject();
    holdArchive();
    await chooseMore('Archive project');
    await waitFor(() => {
      expect(archive).toHaveBeenCalledOnce();
    });

    await act(() => router.navigate({ to: '/projects' }));
    await act(() => router.navigate({ params: { key: 'MMR' }, to: '/p/$key' }));
    await screen.findByRole('heading', { level: 1, name: 'Mimir' });

    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    await expect(
      screen.findByText('Archive project', { selector: 'button, [role="menuitem"]' }),
    ).resolves.toBeDisabled();
  });

  it('holds a second Archive project while the first is in flight, even in the same task', async () => {
    await openProject();
    vi.mocked(archive).mockReturnValue(Promise.withResolvers<never>().promise);
    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    const row = await screen.findByText('Archive project', {
      selector: 'button, [role="menuitem"]',
    });

    await act(async () => {
      row.click();
      row.click();
    });

    expect(archive).toHaveBeenCalledOnce();
    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    await expect(
      screen.findByText('Archive project', { selector: 'button, [role="menuitem"]' }),
    ).resolves.toBeDisabled();
  });

  it('holds Edit while an archive is in flight, so no edit saves into a page about to leave', async () => {
    await openProject();
    vi.mocked(archive).mockReturnValue(Promise.withResolvers<never>().promise);
    await chooseMore('Archive project');
    await waitFor(() => {
      expect(archive).toHaveBeenCalledOnce();
    });

    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    await expect(
      screen.findByText('Edit', { selector: 'button, [role="menuitem"]' }),
    ).resolves.toBeDisabled();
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

  // The option alone is not enough: the Notice must keep the toast up for it.
  it('keeps the Undo Notice on screen for ten seconds, past the five-second default', async () => {
    const notice = await vi.importActual<{
      NoticeHost: typeof NoticeHost;
      toast: typeof realToast;
    }>('../components/patterns/notice');
    toast.mockImplementation((message, opts) => {
      notice.toast(message, opts);
    });
    render(<notice.NoticeHost />);
    await openProject();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await chooseMore('Archive project');
    await waitFor(() => {
      expect(toastShown('Archived Mimir')).toBe(true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(7_000);
    });
    expect(toastShown('Archived Mimir')).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(toastShown('Archived Mimir')).toBe(false);
    act(() => {
      notice.toast.dismiss();
    });
  });

  it('sits below Edit and Edit direction…, after a separator, and a separator sets it apart from Cancel', async () => {
    await openProject();
    await userEvent.click(await screen.findByRole('button', { name: /^More actions for / }));
    const more = await screen.findByRole('dialog');
    const rows = [
      ...more.querySelectorAll('button, [data-slot="separator"], [role="separator"]'),
    ].map((el) => (el.tagName === 'BUTTON' ? (el.textContent ?? '') : '—'));
    expect(rows).toStrictEqual(['Edit', 'Edit direction…', '—', 'Archive project', '—', 'Cancel']);
  });
});
