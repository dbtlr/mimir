import { MimirError } from '@mimir/contract';
import type { EngineNode, EngineTree } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import { ApiError } from '../api/errors';
import { getNode } from '../api/fns/nodes';
import { projects, tree } from '../api/fns/shell';
import type { ReviewReport } from '../api/view-queries';
import { subtreeOf } from '../lib/ancestry';
import { inboxBrief } from './brief-fixtures';
import { serveBriefs } from './briefs-fns';
import { serveBrowse } from './browse-fns';
import { serveDevices } from './devices-fns';
import { engineNode, engineProject, engineTree } from './engine-fixtures';
import { serveNodes } from './node-fns';
import { servePush } from './push-fns';
import { renderShell } from './router';
import { serveShell } from './shell-fns';
import { serveT3 } from './t3-fns';
import { stubViewport } from './viewport';
import { engineReview, stripRow } from './views-fixtures';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/devices');
vi.mock('../api/fns/t3');
vi.mock('../api/fns/push');

/*
 * The shell's sidebar (ADR 0013, MMR-730 and MMR-804 refinements): Jump to,
 * the switcher, on a project's pages what needs you there, then one container
 * list at every level, a link to the parent, the current container, and its
 * child containers. On a phone it is a drawer behind a top-bar button.
 */

function node(
  id: string,
  type: EngineTree['type'],
  status: EngineTree['status'],
  children: EngineTree[] = [],
  extra: Partial<EngineTree> = {},
): EngineTree {
  return engineTree({ id, status, type, ...extra }, children);
}

/**
 * MMR: an initiative holding a phase with a task, an empty phase, and a direct
 * task; a finished initiative; a task under the project; an open-ended
 * initiative; and a parked one.
 */
const TREE = node(
  'MMR',
  'project',
  'in_progress',
  [
    node('MMR-1', 'initiative', 'in_progress', [
      node('MMR-2', 'phase', 'in_progress', [node('MMR-3', 'task', 'blocked')]),
      node('MMR-4', 'phase', 'ready'),
      node('MMR-11', 'task', 'ready'),
    ]),
    node('MMR-5', 'initiative', 'done', [
      node('MMR-6', 'phase', 'done', [node('MMR-12', 'task', 'done')]),
    ]),
    node('MMR-7', 'task', 'ready'),
    node('MMR-8', 'initiative', 'ready', [], { open_ended: true }),
    node('MMR-9', 'initiative', 'parked', [node('MMR-10', 'task', 'parked')]),
  ],
  { title: 'Mimir' },
);

function serve(
  active: EngineNode[],
  trees: Record<string, EngineTree> = {},
  decisionRows: ReviewReport['projects'] = [],
) {
  serveShell({
    projects: active,
    trees: {
      ...Object.fromEntries(active.map((p) => [p.id, node(p.id, 'project', p.status)])),
      MMR: TREE,
      ...trees,
    },
  });
  serveViews({ review: engineReview({ projects: decisionRows }) });
  serveNodes();
  vi.mocked(getNode).mockImplementation(async ({ data }) => {
    // The project's own record never loads.
    if (/^[A-Z]+$/.test(data.id)) {
      return Promise.withResolvers<never>().promise;
    }
    // A record page does load: the sidebar reads the open record's type from it.
    const found = subtreeOf(TREE, data.id);
    if (found === undefined) {
      throw new MimirError('not_found', `${data.id} doesn't exist`);
    }
    return engineNode({
      id: found.id,
      parent: found.parent,
      status: found.status,
      title: found.title,
      type: found.type,
    });
  });
}

const renderAt = async (initial: string) =>
  (
    await renderShell(
      initial,
      new QueryClient({ defaultOptions: { queries: { refetchInterval: false, retry: false } } }),
    )
  ).router;

const MMR = engineProject({ id: 'MMR', title: 'Mimir' });
const NRN = engineProject({ id: 'NRN', title: 'Norn' });

const sidebar = () =>
  screen.findByRole('navigation', { name: /^(All projects|Project|Settings)$/ });

/** The sidebar's links in order, as their accessible text: everything under the switcher. */
const rowsOf = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole('link')
    .filter((link) => link.closest('details:not([open])') === null)
    // The Inbox row sits above the switcher.
    .filter((link) => link.getAttribute('href') !== '/inbox')
    .map((link) => link.textContent.replaceAll(/\s+/g, ' ').trim());

/** The sidebar's rows once `expected` has landed. */
async function expectRows(expected: string[]) {
  const nav = await sidebar();
  await waitFor(() => {
    expect(rowsOf(nav)).toStrictEqual(expected);
  });
  return nav;
}

/** Every sidebar link marked as the current page. */
const pageMarks = async () =>
  within(await sidebar())
    .queryAllByRole('link', { current: 'page' })
    .map((l) => l.textContent.replaceAll(/\s+/g, ' ').trim());

/*
 * Home's world (MMR-730): two pinned projects and two others.
 */
const atDay = (day: string) => new Date(`2026-09-${day}T00:00:00.000Z`);
const dated = (id: string, day: string, extra: Partial<EngineNode> = {}) =>
  engineProject({ id, lastActivityAt: atDay(day), title: `${id} title`, ...extra });
const FLT = dated('FLT', '08', { pinned: true });
const LOM = dated('LOM', '03', { pinned: true });
const HND = dated('HND', '09');
const MUN = dated('MUN', '07');

function serveWorld(decisionRows: ReviewReport['projects'] = [], more: EngineNode[] = []) {
  serveShell({ projects: [FLT, LOM, HND, MUN, ...more] });
  serveViews({ review: engineReview({ projects: decisionRows }) });
}

beforeEach(() => {
  serveBrowse();
  serveDevices();
  serveT3();
  servePush();
  serveViews();
  localStorage.clear();
  stubViewport('desktop');
  serve([MMR]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('sidebar names the current project', () => {
  it('shows the URL’s project in the header', async () => {
    serve([MMR, NRN]);
    await renderAt('/p/NRN/seeds');
    const nav = await sidebar();
    await expect(
      within(nav).findByRole('button', { name: /NRN.*Norn/ }),
    ).resolves.toBeInTheDocument();
    await expect(within(nav).findByRole('link', { name: /^NRN/ })).resolves.toHaveAttribute(
      'href',
      '/p/NRN',
    );
  });

  it('renders no sidebar when there are no projects', async () => {
    serve([]);
    await renderAt('/');
    await screen.findByRole('link', { name: 'Mimir' });
    await waitFor(() => {
      expect(projects).toHaveBeenCalledWith({
        data: { facets: ['distribution', 'tags'], status: 'active' },
      });
    });
    expect(screen.queryByRole('navigation', { name: 'Project' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open project menu' })).toBeNull();
  });
});

/** The sidebar's links in order; the first is the row right after Jump to. */
const sidebarLinks = async () => within(await sidebar()).findAllByRole('link');

describe('sidebar’s Inbox (MMR-869)', () => {
  const UNREAD = [inboxBrief('FLT-b4'), inboxBrief('LOM-b2'), inboxBrief('HND-b9')];

  afterEach(() => {
    serveBriefs();
  });

  it.each(['/', '/p/MMR'])(
    'leads the sidebar after Jump to on %s, counting the unread briefs',
    async (path) => {
      serveWorld();
      serveBriefs({ inbox: UNREAD });
      await renderAt(path);
      await waitFor(async () => {
        const [inbox] = await sidebarLinks();
        expect(inbox).toHaveAccessibleName('Inbox, 3 unread');
      });
      const [inbox] = await sidebarLinks();
      expect(inbox).toHaveAttribute('href', '/inbox');
      expect(inbox).not.toHaveAttribute('aria-current');
    },
  );

  it('shows no count while nothing is unread', async () => {
    serveWorld();
    serveBriefs({ inbox: [] });
    await renderAt('/');
    const inbox = await within(await sidebar()).findByRole('link', { name: /^Inbox/ });
    expect(inbox).toHaveAccessibleName('Inbox');
    expect(inbox).toHaveTextContent(/^Inbox$/);
  });

  it('is the page on the inbox, where Home neither is nor holds it', async () => {
    serveWorld();
    serveBriefs({ inbox: UNREAD });
    await renderAt('/inbox');
    const inbox = await within(await sidebar()).findByRole('link', { name: 'Inbox, 3 unread' });
    expect(inbox).toHaveAttribute('aria-current', 'page');
    await expect(pageMarks()).resolves.toHaveLength(1);
    const home = within(await sidebar()).getByRole('link', { name: /^Home/ });
    expect(home).not.toHaveAttribute('data-holds');
    expect(home).not.toHaveAttribute('aria-current');
  });

  it('counts its briefs apart from what needs you', async () => {
    serveWorld([stripRow({ key: 'FLT', name: 'FLT title' }, { needsYou: 2 })]);
    serveBriefs({ inbox: UNREAD });
    await renderAt('/');
    const nav = await sidebar();
    await expect(
      within(nav).findByRole('link', { name: 'Inbox, 3 unread' }),
    ).resolves.toBeVisible();
    // The project's needs-you count stays the review's 2; the briefs add nothing to it.
    await expect(
      within(nav).findByRole('link', { name: /^FLT.*2 need you/ }),
    ).resolves.toBeVisible();
  });

  it('opens the inbox from the phone drawer and closes the drawer behind it', async () => {
    stubViewport('phone');
    serveWorld();
    serveBriefs({ inbox: UNREAD });
    const testRouter = await renderAt('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Open project menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'All projects' });
    await userEvent.click(await within(drawer).findByRole('link', { name: 'Inbox, 3 unread' }));
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/inbox');
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('is not in Settings’ sidebar, which lists Settings’ pages', async () => {
    serveBriefs({ inbox: UNREAD });
    await renderAt('/settings');
    const nav = await screen.findByRole('navigation', { name: 'Settings' });
    expect(within(nav).queryByRole('link', { name: /^Inbox/ })).toBeNull();
  });
});

describe('sidebar on a project (MMR-730)', () => {
  it('leads back to Home, washes the project as the page, and lists its live initiatives', async () => {
    await renderAt('/p/MMR');
    const nav = await expectRows([
      '← Home',
      'MMR Mimir 1/5, In progress',
      'initiative MMR-1 0/3, In progress',
      'initiative MMR-8 ∞, Ready',
      'initiative MMR-9 parked, Parked',
    ]);
    expect(within(nav).getByRole('link', { name: '← Home' })).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: /^MMR Mimir/ })).toHaveAttribute('href', '/p/MMR');
    expect(within(nav).getByRole('link', { name: /initiative MMR-1/ })).toHaveAttribute(
      'href',
      '/p/MMR/1',
    );
    await expect(pageMarks()).resolves.toStrictEqual(['MMR Mimir 1/5, In progress']);
  });

  it('sets the project’s key in the switcher row’s key column', async () => {
    await renderAt('/p/MMR');
    const nav = await sidebar();
    const project = await within(nav).findByRole('link', { name: /^MMR Mimir/ });
    expect(within(project).getByText('MMR')).toHaveClass('w-10');
  });

  it('keeps the project the page on its Details tab', async () => {
    await renderAt('/p/MMR?tab=details');
    await waitFor(async () => {
      await expect(pageMarks()).resolves.toStrictEqual(['MMR Mimir 1/5, In progress']);
    });
  });

  it('shows no task, no Work row, and no Tasks, Seeds, or Artifacts rows', async () => {
    await renderAt('/p/MMR');
    const nav = await expectRows([
      '← Home',
      'MMR Mimir 1/5, In progress',
      'initiative MMR-1 0/3, In progress',
      'initiative MMR-8 ∞, Ready',
      'initiative MMR-9 parked, Parked',
    ]);
    for (const name of ['Work', 'Tasks', 'Seeds', 'Artifacts', /task MMR-7/, /phase MMR-2/]) {
      expect(within(nav).queryByRole('link', { name })).toBeNull();
    }
  });

  it('folds the finished initiatives into one closed row, in the singular for one', async () => {
    await renderAt('/p/MMR');
    const nav = await sidebar();
    const fold = await within(nav).findByText('1 finished initiative');
    expect(within(nav).getByRole('link', { name: /initiative MMR-5/ })).not.toBeVisible();
    await userEvent.click(fold);
    const finished = within(nav).getByRole('link', { name: /initiative MMR-5/ });
    expect(finished).toBeVisible();
    expect(finished).toHaveAttribute('href', '/p/MMR/5');
    // The fold holds rows, not disclosures of their own.
    expect(within(nav).queryByRole('button', { name: /Contents of/ })).toBeNull();
  });

  it('closes the fold again on the next navigation', async () => {
    const testRouter = await renderAt('/p/MMR');
    const nav = await sidebar();
    await userEvent.click(await within(nav).findByText('1 finished initiative'));
    expect(nav.querySelector('details')).toHaveAttribute('open');
    await act(async () => {
      await testRouter.navigate({ params: { key: 'MMR' }, to: '/p/$key/tasks' });
    });
    await within(nav).findByRole('link', { name: /^MMR Mimir.*contains this page/ });
    expect(nav.querySelector('details')).not.toHaveAttribute('open');
  });

  it.each(['/p/MMR/tasks', '/p/MMR/seeds', '/p/MMR/artifacts', '/p/MMR/s41', '/p/MMR/99'])(
    'rings the project on %s, which it holds, with its initiatives below',
    async (path) => {
      await renderAt(path);
      const nav = await expectRows([
        '← Home',
        'MMR Mimir 1/5, In progress, contains this page',
        'initiative MMR-1 0/3, In progress',
        'initiative MMR-8 ∞, Ready',
        'initiative MMR-9 parked, Parked',
      ]);
      const project = within(nav).getByRole('link', { name: /^MMR Mimir/ });
      expect(project).not.toHaveAttribute('aria-current');
      expect(project).toHaveAttribute('data-holds', 'true');
      expect(project.className).toContain('data-[holds]:inset-ring-accent');
      await expect(pageMarks()).resolves.toStrictEqual([]);
    },
  );

  it('shows ← Home and a skeleton while the tree loads', async () => {
    vi.mocked(tree).mockReturnValue(Promise.withResolvers<never>().promise);
    await renderAt('/p/MMR');
    const nav = await expectRows(['← Home']);
    expect(nav.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('says so when the tree cannot be read, keeping the project’s key and name', async () => {
    vi.mocked(tree).mockRejectedValue(new Error('down'));
    await renderAt('/p/MMR');
    const nav = await sidebar();
    await expect(
      within(nav).findByText('Couldn’t load the structure.'),
    ).resolves.toBeInTheDocument();
    expect(rowsOf(nav)).toStrictEqual(['← Home', 'MMR Mimir']);
  });

  // Archived in another tab: the refetched tree 404s while the cached one still lists its initiatives.
  it('drops the cached initiatives once a refetched tree is not found', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { refetchInterval: false, retry: false } },
    });
    await renderShell('/p/MMR', client);
    await expectRows([
      '← Home',
      'MMR Mimir 1/5, In progress',
      'initiative MMR-1 0/3, In progress',
      'initiative MMR-8 ∞, Ready',
      'initiative MMR-9 parked, Parked',
    ]);
    vi.mocked(tree).mockRejectedValue(new ApiError('tree MMR → 404', 404));
    await client.invalidateQueries({ queryKey: ['tree', 'MMR'] });
    const nav = await expectRows(['← Home', 'MMR']);
    expect(within(nav).queryByRole('link', { name: /^initiative/ })).toBeNull();
  });
});

describe('sidebar on an archived or unavailable project (MMR-730)', () => {
  const OLD = engineProject({
    archivedAt: new Date('2026-09-30T15:00:00.000Z'),
    id: 'OLD',
    status: 'done',
    title: 'Old project',
  });

  /** `OLD` is archived and `GONE` is no project: their records and trees 404. */
  function serveArchived() {
    vi.mocked(projects).mockImplementation(async ({ data }) =>
      data.status === 'archived' ? [OLD] : [MMR],
    );
    const servedTree = vi.mocked(tree).getMockImplementation();
    vi.mocked(tree).mockImplementation(async (options) => {
      if (options.data.id === 'OLD' || options.data.id === 'GONE') {
        throw new ApiError(`tree ${options.data.id} → 404`, 404);
      }
      return servedTree?.(options) as Promise<EngineTree>;
    });
    vi.mocked(getNode).mockRejectedValue(new MimirError('not_found', 'no such project'));
  }

  it('shows ← Home and the archived project’s key and name alone, with no dot, tally, or error', async () => {
    serveArchived();
    await renderAt('/p/OLD');
    const nav = await expectRows(['← Home', 'OLD Old project']);
    const row = within(nav).getByRole('link', { name: /^OLD/ });
    expect(row).toHaveAttribute('aria-current', 'page');
    expect(row.querySelector('[class*="rounded-full"]')).toBeNull();
    expect(within(nav).queryByText('Couldn’t load the structure.')).toBeNull();
  });

  it('rings the archived project’s row, not marking it the page, on a page it holds', async () => {
    serveArchived();
    await renderAt('/p/OLD/s3');
    const nav = await expectRows(['← Home', 'OLD Old project, contains this page']);
    const row = within(nav).getByRole('link', { name: /^OLD/ });
    expect(row).not.toHaveAttribute('aria-current');
    expect(row).toHaveAttribute('data-holds', 'true');
    expect(row).toHaveAccessibleName('OLD Old project, contains this page');
  });

  it('shows ← Home and an unavailable project’s key alone', async () => {
    serveArchived();
    await renderAt('/p/GONE');
    const nav = await expectRows(['← Home', 'GONE']);
    expect(within(nav).queryByText('Couldn’t load the structure.')).toBeNull();
  });
});

const settingsNav = () => screen.findByRole('navigation', { name: 'Settings' });

describe('Settings sidebar (MMR-733)', () => {
  const SETTINGS_LINKS = ['Notifications', 'Appearance', 'Devices', 'Connections', 'About'];
  const current = (nav: HTMLElement) =>
    SETTINGS_LINKS.filter(
      (name) =>
        within(nav)
          .getByRole('link', { name: new RegExp(`^${name}`) })
          .getAttribute('aria-current') !== null,
    );

  it('lists the pages under their groups, with a way back to work and no project picker', async () => {
    await renderAt('/settings');
    const nav = await settingsNav();
    expect(screen.getByRole('complementary', { name: 'Settings' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: '← Back to work' })).toHaveAttribute('href', '/');
    expect(within(nav).getByText('This device')).toBeInTheDocument();
    expect(within(nav).getByText('Host')).toBeInTheDocument();
    expect(
      SETTINGS_LINKS.map((name) =>
        within(nav)
          .getByRole('link', { name: new RegExp(`^${name}`) })
          .getAttribute('href'),
      ),
    ).toStrictEqual([
      '/settings/notifications',
      '/settings/appearance',
      '/settings/devices',
      '/settings/connections',
      '/settings/about',
    ]);
    // Jump to is its one button: there is no project picker.
    expect(
      within(nav)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual(['Jump to…']);
    expect(current(nav)).toStrictEqual([]);
  });

  it('marks the open page with the selection treatment', async () => {
    await renderAt('/settings/connections');
    const nav = await settingsNav();
    expect(current(nav)).toStrictEqual(['Connections']);
    const link = within(nav).getByRole('link', { name: 'Connections' });
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(link.className).toContain('aria-[current=page]:bg-accent/10');
    expect(link.className).toContain('aria-[current=page]:inset-ring-accent');
    expect(link.className).not.toContain('inset-ring-accent/28');
  });

  it('marks Devices as the current section on /pair', async () => {
    await renderAt('/pair');
    const nav = await settingsNav();
    const devices = within(nav).getByRole('link', { name: 'Devices' });
    expect(devices).toHaveAttribute('aria-current', 'true');
    // It holds the page, as a container's row does: the full-strength ring alone.
    expect(devices).toHaveAttribute('data-holds', 'true');
    expect(devices.className).toContain('data-[holds]:inset-ring-accent');
    expect(current(nav)).toStrictEqual(['Devices']);
  });

  it('shows the waiting pairing requests beside Devices', async () => {
    serveDevices({
      pending: [
        {
          created_at: '2026-09-30T15:00:00.000Z',
          device: 'build-box',
          expires_at: '2099-01-01T00:00:00.000Z',
        },
      ],
    });
    await renderAt('/settings/about');
    const nav = await settingsNav();
    const devices = await within(nav).findByRole('link', { name: 'Devices, 1 waiting' });
    expect(within(devices).getByText('1')).toHaveClass('text-attention-foreground');
  });

  it('is the drawer on a phone, with the same content', async () => {
    stubViewport('phone');
    await renderAt('/settings/appearance');
    await userEvent.click(await screen.findByRole('button', { name: 'Open settings menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(drawer).getByRole('link', { name: 'Appearance' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(drawer).getByRole('link', { name: '← Back to work' })).toBeInTheDocument();
  });

  it('frames Settings with no project to frame', async () => {
    serve([]);
    await renderAt('/settings');
    await expect(settingsNav()).resolves.toBeInTheDocument();
  });
});
