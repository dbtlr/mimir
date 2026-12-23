import { MimirError } from '@mimir/contract';
import type { EngineNode, EngineTree } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import { ApiError } from '../api/errors';
import { latestBrief } from '../api/fns/briefs';
import { guidanceRules } from '../api/fns/guidance';
import { getNode } from '../api/fns/nodes';
import { projects, tree } from '../api/fns/shell';
import type { ReviewReport } from '../api/view-queries';
import { subtreeOf } from '../lib/ancestry';
import { unreadBrief } from './brief-fixtures';
import { serveBrowse } from './browse-fns';
import { serveDevices } from './devices-fns';
import { engineNode, engineProject, engineTree } from './engine-fixtures';
import { serveGrants } from './grants-fns';
import { ruleRow } from './guidance-fixtures';
import { INBOX_ROWS, serveInbox } from './inbox-fns';
import { decision, question, report, stopped } from './needs-you-fixtures';
import { serveNodes } from './node-fns';
import { servePush } from './push-fns';
import { renderShell } from './router';
import { serveShell } from './shell-fns';
import { serveT3 } from './t3-fns';
import { stubViewport } from './viewport';
import { engineReview } from './views-fixtures';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/access-grants');
vi.mock('../api/fns/devices');
vi.mock('../api/fns/t3');
vi.mock('../api/fns/push');

/*
 * The shell's sidebar: Jump to,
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

/** Below 1024 the sidebar is the drawer: render `initial` and open it. */
async function renderDrawerAt(initial: string) {
  const testRouter = await renderAt(initial);
  await userEvent.click(await screen.findByRole('button', { name: 'Open project menu' }));
  return testRouter;
}

const MMR = engineProject({ id: 'MMR', title: 'Mimir' });
const NRN = engineProject({ id: 'NRN', title: 'Norn' });

const sidebar = () =>
  screen.findByRole('navigation', { name: /^(All projects|Project|Settings)$/ });

/** The sidebar's links in order, as their accessible text: everything under the switcher. */
const rowsOf = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole('link')
    .filter((link) => link.closest('details:not([open])') === null)
    // The Inbox and Needs you rows sit above the switcher.
    .filter((link) => !['/inbox', '/needs-you'].includes(link.getAttribute('href') ?? ''))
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

function serveWorld(review: ReviewReport = engineReview()) {
  serveShell({ projects: [FLT, LOM, HND, MUN] });
  serveViews({ review });
}

beforeEach(() => {
  serveBrowse();
  serveDevices();
  serveGrants();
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
    stubViewport('tablet');
    serve([MMR, NRN]);
    await renderDrawerAt('/p/NRN/seeds');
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

describe('sidebar’s Inbox', () => {
  /** Three on the badge, and a question that is not. */
  const ENTRIES = [...INBOX_ROWS.slice(0, 3), INBOX_ROWS[5]!];

  afterEach(() => {
    serveInbox({ rows: [] });
  });

  it.each([
    ['/', 'desktop'],
    ['/p/MMR', 'tablet'],
  ] as const)(
    'leads the sidebar after Jump to on %s (%s), counting the entries on the badge',
    async (path, viewport) => {
      stubViewport(viewport);
      serveWorld();
      serveInbox({ rows: ENTRIES });
      await (viewport === 'desktop' ? renderAt(path) : renderDrawerAt(path));
      await waitFor(async () => {
        const [inbox] = await sidebarLinks();
        expect(inbox).toHaveAccessibleName('Inbox, 3 on your badge');
      });
      const [inbox] = await sidebarLinks();
      expect(inbox).toHaveAttribute('href', '/inbox');
      expect(inbox).not.toHaveAttribute('aria-current');
    },
  );

  it('shows no count while nothing in the inbox is on the badge', async () => {
    serveWorld();
    serveInbox({ rows: [INBOX_ROWS[5]!] });
    await renderAt('/');
    const inbox = await within(await sidebar()).findByRole('link', { name: /^Inbox/ });
    expect(inbox).toHaveAccessibleName('Inbox');
    expect(inbox).toHaveTextContent(/^Inbox$/);
  });

  it('is the page on the inbox, where Home neither is nor holds it', async () => {
    serveWorld();
    serveInbox({ rows: ENTRIES });
    await renderAt('/inbox');
    const inbox = await within(await sidebar()).findByRole('link', {
      name: 'Inbox, 3 on your badge',
    });
    expect(inbox).toHaveAttribute('aria-current', 'page');
    await expect(pageMarks()).resolves.toHaveLength(1);
    const home = within(await sidebar()).getByRole('link', { name: /^Home/ });
    expect(home).not.toHaveAttribute('data-holds');
    expect(home).not.toHaveAttribute('aria-current');
  });

  it('is the one count in the attention hue, over plain counts of the cards that need you', async () => {
    // Three cards: a stopped delivery, its two decisions as one, and a question.
    serveWorld(
      report([
        stopped('FLT-d1'),
        decision('FLT-q1', { delivery: 'FLT-d1' }),
        decision('FLT-q2', { delivery: 'FLT-d1' }),
        question('HND-1'),
      ]),
    );
    serveInbox({ rows: ENTRIES });
    await renderAt('/');
    const nav = await sidebar();
    const inbox = await within(nav).findByRole('link', { name: 'Inbox, 3 on your badge' });
    const needsYou = await within(nav).findByRole('link', { name: 'Needs you, 3 waiting' });
    expect(inbox.compareDocumentPosition(needsYou)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(inbox).getByText('3')).toHaveClass('text-attention-foreground');
    expect(within(needsYou).getByText('3')).toHaveClass('text-ink-dim');
    // The projects that need the operator lead, each with its own cards; Home counts nothing.
    await expectRows([
      'Home',
      'FLT FLT title 2, 2 need you, In progress',
      'HND HND title 1, 1 needs you, In progress',
      'LOM LOM title, In progress',
      'MUN MUN title, In progress',
      'See all 4 projects',
    ]);
    const switcher = within(nav).getByRole('button', { name: /All projects/ });
    expect(within(switcher).getByLabelText('3 need you')).toHaveClass('text-ink-dim');
  });

  it('counts the cards in the other projects on a project’s switcher', async () => {
    serveWorld(
      report([
        question('FLT-1'),
        decision('HND-q1', {}),
        decision('HND-q2', {}),
        stopped('LOM-d1'),
      ]),
    );
    await renderAt('/p/FLT');
    await expect(
      within(await sidebar()).findByText(/2 need you in other projects/),
    ).resolves.toBeInTheDocument();
  });

  it('gives Needs you the page on /needs-you, where Home neither is nor holds it', async () => {
    serveWorld();
    await renderAt('/needs-you');
    const nav = await sidebar();
    await waitFor(async () => {
      await expect(pageMarks()).resolves.toStrictEqual(['Needs you']);
    });
    expect(within(nav).getByRole('link', { name: /^Home/ })).not.toHaveAttribute('data-holds');
  });

  it('opens the inbox from the phone drawer and closes the drawer behind it', async () => {
    stubViewport('phone');
    serveWorld();
    serveInbox({ rows: ENTRIES });
    const testRouter = await renderAt('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Open project menu' }));
    const drawer = await screen.findByRole('dialog', { name: 'All projects' });
    await userEvent.click(
      await within(drawer).findByRole('link', { name: 'Inbox, 3 on your badge' }),
    );
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/inbox');
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('is not in Settings’ sidebar, which lists Settings’ pages', async () => {
    serveInbox({ rows: ENTRIES });
    await renderAt('/settings');
    const nav = await screen.findByRole('navigation', { name: 'Settings' });
    expect(within(nav).queryByRole('link', { name: /^Inbox/ })).toBeNull();
  });
});

// Below 1024 the drawer keeps the container list; from 1024 the sidebar is project navigation (MMR-970).
describe('drawer on a project (MMR-730)', () => {
  beforeEach(() => {
    stubViewport('tablet');
  });

  it('leads back to Home, washes the project as the page, and lists its live initiatives', async () => {
    await renderDrawerAt('/p/MMR');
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
    await renderDrawerAt('/p/MMR');
    const nav = await sidebar();
    const project = await within(nav).findByRole('link', { name: /^MMR Mimir/ });
    expect(within(project).getByText('MMR')).toHaveClass('w-10');
  });

  it('keeps the project the page on its Details tab', async () => {
    await renderDrawerAt('/p/MMR?tab=details');
    await waitFor(async () => {
      await expect(pageMarks()).resolves.toStrictEqual(['MMR Mimir 1/5, In progress']);
    });
  });

  it('shows no task, no Work row, and no Tasks, Seeds, or Artifacts rows', async () => {
    await renderDrawerAt('/p/MMR');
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
    await renderDrawerAt('/p/MMR');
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
    const testRouter = await renderDrawerAt('/p/MMR');
    const nav = await sidebar();
    await userEvent.click(await within(nav).findByText('1 finished initiative'));
    expect(nav.querySelector('details')).toHaveAttribute('open');
    await act(async () => {
      await testRouter.navigate({ params: { key: 'MMR' }, to: '/p/$key/tasks' });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await userEvent.click(screen.getByRole('button', { name: 'Open project menu' }));
    const reopened = await sidebar();
    await within(reopened).findByRole('link', { name: /^MMR Mimir.*contains this page/ });
    expect(reopened.querySelector('details')).not.toHaveAttribute('open');
  });

  it.each(['/p/MMR/tasks', '/p/MMR/seeds', '/p/MMR/artifacts', '/p/MMR/s41', '/p/MMR/99'])(
    'rings the project on %s, which it holds, with its initiatives below',
    async (path) => {
      await renderDrawerAt(path);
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
    await renderDrawerAt('/p/MMR');
    const nav = await expectRows(['← Home']);
    expect(nav.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('says so when the tree cannot be read, keeping the project’s key and name', async () => {
    vi.mocked(tree).mockRejectedValue(new Error('down'));
    await renderDrawerAt('/p/MMR');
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
    await userEvent.click(await screen.findByRole('button', { name: 'Open project menu' }));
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

describe('drawer on an archived or unavailable project (MMR-730)', () => {
  beforeEach(() => {
    stubViewport('tablet');
  });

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
    await renderDrawerAt('/p/OLD');
    const nav = await expectRows(['← Home', 'OLD Old project']);
    const row = within(nav).getByRole('link', { name: /^OLD/ });
    expect(row).toHaveAttribute('aria-current', 'page');
    expect(row.querySelector('[class*="rounded-full"]')).toBeNull();
    expect(within(nav).queryByText('Couldn’t load the structure.')).toBeNull();
  });

  it('rings the archived project’s row, not marking it the page, on a page it holds', async () => {
    serveArchived();
    await renderDrawerAt('/p/OLD/s3');
    const nav = await expectRows(['← Home', 'OLD Old project, contains this page']);
    const row = within(nav).getByRole('link', { name: /^OLD/ });
    expect(row).not.toHaveAttribute('aria-current');
    expect(row).toHaveAttribute('data-holds', 'true');
    expect(row).toHaveAccessibleName('OLD Old project, contains this page');
  });

  it('shows ← Home and an unavailable project’s key alone', async () => {
    serveArchived();
    await renderDrawerAt('/p/GONE');
    const nav = await expectRows(['← Home', 'GONE']);
    expect(within(nav).queryByText('Couldn’t load the structure.')).toBeNull();
  });
});

/** A link's accessible name, for links named by their label or their text. */
const nameOf = (link: HTMLElement) =>
  (link.getAttribute('aria-label') ?? link.textContent).replaceAll(/\s+/g, ' ').trim();

/** The sidebar's links in order, by accessible name. */
const linkNames = async () =>
  within(await sidebar())
    .getAllByRole('link')
    .map((link) => nameOf(link));

/** Every sidebar link that names a current location, with its `aria-current` or `holds`. */
const marks = async () =>
  within(await sidebar())
    .getAllByRole('link')
    .filter((link) => link.hasAttribute('aria-current') || link.hasAttribute('data-holds'))
    .map((link) => [
      nameOf(link),
      link.getAttribute('aria-current') ?? (link.hasAttribute('data-holds') ? 'holds' : ''),
    ]);

/** One of the project's views in the sidebar, by its label. */
const viewLink = async (name: string) =>
  within(await sidebar()).findByRole('link', { name: new RegExp(`^${name}\\b`) });

/*
 * From 1024 the sidebar beside a project page is its navigation: the global links, the
 * switcher, the project's views, the initiative outline, and Settings.
 */
describe('desktop project navigation (MMR-970)', () => {
  const VIEWS = ['Work', 'Brief', 'Tasks', 'Seeds', 'Guidance', 'Artifacts', 'Details'];
  const OUTLINE = [
    'initiative MMR-1, In progress',
    'initiative MMR-5, Done',
    'initiative MMR-8, Ready',
    'initiative MMR-9, Parked',
  ];

  afterEach(() => {
    vi.mocked(latestBrief).mockResolvedValue(null);
    vi.mocked(guidanceRules).mockResolvedValue({ guidance_number: 0, rules: [] });
  });

  it('lists the global links, the views, the outline in tree order, and Settings', async () => {
    serveViews({ review: report([question('MMR-3')]) });
    await renderAt('/p/MMR');
    await waitFor(async () => {
      await expect(linkNames()).resolves.toStrictEqual([
        'Home',
        'Inbox',
        'Needs you, 1 waiting',
        ...VIEWS,
        ...OUTLINE,
        'Settings',
      ]);
    });
    const nav = await sidebar();
    // Jump to and the switcher stay its buttons, ahead of the links.
    const buttons = within(nav).getAllByRole('button');
    expect(buttons[0]).toHaveAccessibleName('Jump to…');
    expect(buttons[1]).toHaveAccessibleName(/Mimir/);
    expect(within(nav).getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: /^Needs you/ })).toHaveAttribute(
      'href',
      '/needs-you',
    );
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings',
    );
    expect(
      VIEWS.map((name) =>
        within(nav)
          .getByRole('link', { name: new RegExp(`^${name}`) })
          .getAttribute('href'),
      ),
    ).toStrictEqual([
      '/p/MMR',
      '/p/MMR?tab=brief',
      '/p/MMR/tasks',
      '/p/MMR/seeds',
      '/p/MMR/guidance',
      '/p/MMR/artifacts',
      '/p/MMR?tab=details',
    ]);
    // No container list, no Needs you slot, and no task in the outline.
    expect(within(nav).queryByRole('link', { name: '← Home' })).toBeNull();
    expect(within(nav).queryByText('Nothing needs you in Mimir.')).toBeNull();
    expect(within(nav).queryByRole('link', { name: /task MMR-/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open project menu' })).toBeNull();
  });

  it('keeps the counts and the unread dot the tabs carried', async () => {
    serve([MMR]);
    vi.mocked(getNode).mockResolvedValue(
      engineProject({
        artifactCount: 2,
        id: 'MMR',
        seedCounts: { open: 4, total: 6 },
        title: 'Mimir',
      }),
    );
    vi.mocked(latestBrief).mockResolvedValue(unreadBrief('MMR-b3'));
    vi.mocked(guidanceRules).mockResolvedValue({
      guidance_number: 2,
      rules: [ruleRow(), ruleRow({ id: 'MMR-g8' })],
    });
    await renderAt('/p/MMR/tasks');
    await expect(viewLink('Seeds')).resolves.toHaveAccessibleName('Seeds, 4 open');
    await expect(viewLink('Guidance')).resolves.toHaveAccessibleName('Guidance, 2 in force');
    await expect(viewLink('Artifacts')).resolves.toHaveAccessibleName('Artifacts, 2');
    await expect(viewLink('Brief')).resolves.toHaveAccessibleName('Brief, unread');
  });

  it.each([
    ['/p/MMR', 'Work'],
    ['/p/MMR?tab=brief', 'Brief'],
    ['/p/MMR?tab=details', 'Details'],
    ['/p/MMR?mode=decisions', 'Work'],
    ['/p/MMR/tasks', 'Tasks'],
    ['/p/MMR/seeds', 'Seeds'],
    ['/p/MMR/guidance', 'Guidance'],
    ['/p/MMR/artifacts', 'Artifacts'],
  ])('marks the view %s shows as the page', async (path, view) => {
    await renderAt(path);
    await waitFor(async () => {
      await expect(marks()).resolves.toStrictEqual([[view, 'page']]);
    });
    expect((await viewLink(view)).className).toContain('aria-[current]:inset-ring-accent');
  });

  it.each([
    ['/p/MMR/s41', 'Seeds'],
    ['/p/MMR/b3', 'Brief'],
    ['/p/MMR/g7', 'Guidance'],
    ['/p/MMR/c1', 'Guidance'],
  ])('keeps the view that lists %s selected, without calling it the page', async (path, view) => {
    await renderAt(path);
    await waitFor(async () => {
      await expect(marks()).resolves.toStrictEqual([[view, 'true']]);
    });
  });

  it('selects Tasks on a task and rings the phase that holds it, revealing its branch', async () => {
    await renderAt('/p/MMR/3');
    await waitFor(async () => {
      await expect(marks()).resolves.toStrictEqual([
        ['Tasks', 'true'],
        ['phase MMR-2, In progress, contains this page', 'holds'],
      ]);
    });
    const nav = await sidebar();
    expect(within(nav).getByRole('button', { name: 'Phases of initiative MMR-1' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    // Only the branch that holds the page opens.
    expect(within(nav).getByRole('button', { name: 'Phases of initiative MMR-5' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('keeps Tasks selected when the task loads but the outline fails', async () => {
    vi.mocked(tree).mockRejectedValue(new Error('down'));
    await renderAt('/p/MMR/3');
    await screen.findByRole('heading', { level: 1, name: 'task MMR-3' });
    await within(await sidebar()).findByText('Couldn’t load the initiatives.');
    await expect(marks()).resolves.toStrictEqual([['Tasks', 'true']]);
  });

  it('rings the initiative that holds a task outside any phase', async () => {
    await renderAt('/p/MMR/11');
    await waitFor(async () => {
      await expect(marks()).resolves.toStrictEqual([
        ['Tasks', 'true'],
        ['initiative MMR-1, In progress, contains this page', 'holds'],
      ]);
    });
  });

  it('selects nothing but Tasks on a task the project holds directly', async () => {
    await renderAt('/p/MMR/7');
    await waitFor(async () => {
      await expect(marks()).resolves.toStrictEqual([['Tasks', 'true']]);
    });
  });

  it.each([
    ['/p/MMR/1', 'initiative MMR-1, In progress'],
    ['/p/MMR/2', 'phase MMR-2, In progress'],
    ['/p/MMR/6', 'phase MMR-6, Done'],
  ])('marks the outline link of the container %s as the page', async (path, name) => {
    await renderAt(path);
    await waitFor(async () => {
      await expect(marks()).resolves.toStrictEqual([[name, 'page']]);
    });
  });

  it('shows each initiative’s phases behind its own disclosure, without navigating', async () => {
    const testRouter = await renderAt('/p/MMR');
    const nav = await sidebar();
    const toggle = await within(nav).findByRole('button', { name: 'Phases of initiative MMR-1' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).queryByRole('link', { name: /phase MMR-2/ })).toBeNull();
    // Initiatives with no phases have no disclosure.
    expect(within(nav).queryByRole('button', { name: /initiative MMR-8/ })).toBeNull();
    expect(within(nav).queryByRole('button', { name: /initiative MMR-9/ })).toBeNull();

    toggle.focus();
    await userEvent.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveFocus();
    expect(
      within(nav)
        .getAllByRole('link', { name: /^phase MMR-/ })
        .map((link) => link.getAttribute('href')),
    ).toStrictEqual(['/p/MMR/2', '/p/MMR/4']);
    expect(testRouter.state.location.pathname).toBe('/p/MMR');
    await userEvent.keyboard(' ');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).queryByRole('link', { name: /phase MMR-2/ })).toBeNull();
  });

  it('reveals a phase on Back even after its initiative was collapsed', async () => {
    const testRouter = await renderAt('/p/MMR/2');
    const nav = within(await sidebar());
    await userEvent.click(await nav.findByRole('link', { name: /^initiative MMR-1,/ }));
    await waitFor(() => expect(testRouter.state.location.pathname).toBe('/p/MMR/1'));
    await userEvent.click(nav.getByRole('button', { name: 'Phases of initiative MMR-1' }));
    expect(nav.queryByRole('link', { name: /^phase MMR-2/ })).toBeNull();

    act(() => testRouter.history.back());
    await waitFor(() => expect(testRouter.state.location.pathname).toBe('/p/MMR/2'));
    expect(nav.getByRole('link', { name: /^phase MMR-2/ })).toHaveAttribute('aria-current', 'page');
  });

  it('carries no selection or open branch to another project, nor stale marks on Back', async () => {
    serve([MMR, NRN]);
    const testRouter = await renderAt('/p/MMR/3');
    await waitFor(async () => {
      await expect(marks()).resolves.toHaveLength(2);
    });
    await act(async () => {
      await testRouter.navigate({ params: { key: 'NRN' }, to: '/p/$key/seeds' });
    });
    await waitFor(async () => {
      await expect(marks()).resolves.toStrictEqual([['Seeds', 'page']]);
    });
    expect(within(await sidebar()).queryByRole('link', { name: /MMR-/ })).toBeNull();
    await expect(viewLink('Seeds')).resolves.toHaveAttribute('href', '/p/NRN/seeds');

    act(() => {
      testRouter.history.back();
    });
    await waitFor(async () => {
      await expect(marks()).resolves.toStrictEqual([
        ['Tasks', 'true'],
        ['phase MMR-2, In progress, contains this page', 'holds'],
      ]);
    });
  });

  it('keeps the views usable while the outline loads, and says when it fails', async () => {
    vi.mocked(tree).mockReturnValue(Promise.withResolvers<never>().promise);
    await renderAt('/p/MMR/tasks');
    await waitFor(async () => {
      await expect(linkNames()).resolves.toStrictEqual([
        'Home',
        'Inbox',
        'Needs you',
        ...VIEWS,
        'Settings',
      ]);
    });
    expect((await sidebar()).querySelector('[aria-busy="true"]')).not.toBeNull();
    await expect(marks()).resolves.toStrictEqual([['Tasks', 'page']]);
  });

  it('says so when the outline cannot be read', async () => {
    vi.mocked(tree).mockRejectedValue(new Error('down'));
    await renderAt('/p/MMR');
    const nav = await sidebar();
    await expect(
      within(nav).findByText('Couldn’t load the initiatives.'),
    ).resolves.toBeInTheDocument();
    await expect(linkNames()).resolves.toStrictEqual([
      'Home',
      'Inbox',
      'Needs you',
      ...VIEWS,
      'Settings',
    ]);
  });

  it('omits the views and the outline for an archived project, marking nothing', async () => {
    const OLD = engineProject({
      archivedAt: new Date('2026-09-30T15:00:00.000Z'),
      id: 'OLD',
      status: 'done',
      title: 'Old project',
    });
    vi.mocked(projects).mockImplementation(async ({ data }) =>
      data.status === 'archived' ? [OLD] : [MMR],
    );
    vi.mocked(getNode).mockRejectedValue(new MimirError('not_found', 'no such project'));
    await renderAt('/p/OLD/tasks');
    await screen.findByText(/^Archived/);
    const nav = await sidebar();
    await waitFor(async () => {
      await expect(linkNames()).resolves.toStrictEqual(['Home', 'Inbox', 'Needs you', 'Settings']);
    });
    expect(within(nav).getAllByRole('button')[1]).toHaveAccessibleName(/OLD/);
    await expect(marks()).resolves.toStrictEqual([]);
  });

  it('omits the views and the outline for a key that names no project', async () => {
    vi.mocked(tree).mockRejectedValue(new ApiError('tree GONE → 404', 404));
    vi.mocked(getNode).mockRejectedValue(new MimirError('not_found', 'no such project'));
    await renderAt('/p/GONE');
    await waitFor(async () => {
      await expect(linkNames()).resolves.toStrictEqual(['Home', 'Inbox', 'Needs you', 'Settings']);
    });
  });

  it('is the drawer’s container list again below 1024', async () => {
    const resize = stubViewport('desktop');
    await renderAt('/p/MMR/tasks');
    await expect(viewLink('Tasks')).resolves.toHaveAttribute('aria-current', 'page');
    resize(1023);
    await userEvent.click(await screen.findByRole('button', { name: 'Open project menu' }));
    await expectRows([
      '← Home',
      'MMR Mimir 1/5, In progress, contains this page',
      'initiative MMR-1 0/3, In progress',
      'initiative MMR-8 ∞, Ready',
      'initiative MMR-9 parked, Parked',
    ]);
  });
});

const settingsNav = () => screen.findByRole('navigation', { name: 'Settings' });

describe('Settings sidebar (MMR-733)', () => {
  const SETTINGS_LINKS = [
    'Notifications',
    'Appearance',
    'Devices',
    'Access grants',
    'Connections',
    'About',
  ];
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
    expect(within(nav).getByText('Preferences')).toBeInTheDocument();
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
      '/settings/access-grants',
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
