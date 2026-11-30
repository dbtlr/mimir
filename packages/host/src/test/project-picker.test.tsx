import type { EngineNode } from '@mimir/contract';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import { projects, updateProject } from '../api/fns/shell';
import { review } from '../api/fns/views';
import { browserTimeZone } from '../api/queries';
import type { ReviewReport } from '../api/view-queries';
import { ProjectPicker } from '../components/project-picker';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { serveBareRecords } from './node-fns';
import { renderInRouter, renderShell } from './router';
import { failShellReads, serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { engineReview, stripRow } from './views-fixtures';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

/*
 * The sidebar's project switcher (MMR-497, ADR 0013 refinement): a searchable
 * popover from the header, pinned projects first, then by recent activity,
 * with archived projects folded away. Rendered through the real router so a
 * pick moves the page.
 */

const atDay = (day: string) => new Date(`2026-09-${day}T00:00:00.000Z`);

const NRN = engineProject({ id: 'NRN', lastActivityAt: atDay('05'), pinned: true, title: 'Norn' });
const MMR = engineProject({ id: 'MMR', lastActivityAt: atDay('09'), title: 'Mimir' });
const LUM = engineProject({ id: 'LUM', lastActivityAt: atDay('02'), title: 'Lumen' });
const OLD = engineProject({ archivedAt: atDay('01'), id: 'OLD', title: 'Retired' });
const MUM = engineProject({ archivedAt: atDay('01'), id: 'MUM', title: 'Museum' });

function needsYou(key: string, count: number): ReviewReport['projects'][number] {
  return stripRow({ key, name: key }, { needsYou: count });
}

type World = {
  projects: EngineNode[];
  archived: EngineNode[];
  review: ReviewReport['projects'];
};

/** The project with its pin set, when it is the one the write names. */
function withPin(p: EngineNode, key: string, pinned: boolean | undefined): EngineNode {
  return p.id === key && pinned !== undefined ? { ...p, pinned } : p;
}

/** Serve a small world; a pin writes into it, as the host would. */
function serve(world: Partial<World> = {}) {
  const { review: decisionRows, ...lists } = {
    archived: [OLD],
    projects: [NRN, MMR, LUM],
    review: [],
    ...world,
  };
  const shell = serveShell(lists);
  serveViews({ review: engineReview({ projects: decisionRows }) });
  vi.mocked(updateProject).mockImplementation(async ({ data }) => {
    shell.projects = shell.projects.map((p) => withPin(p, data.id, data.pinned));
    return engineProject({ id: data.id });
  });
  serveBareRecords();
}

/** The host is unreachable: every read fails. */
function unreachable() {
  vi.mocked(review).mockRejectedValue(new Error('unreachable'));
  failShellReads();
}

/** The pin write the switcher sends for `key`. */
const pinWrite = (key: string, pinned: boolean) => ({ data: { id: key, pinned } });

const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { refetchInterval: false, retry: false } } });

const renderAt = async (initial: string, client = newClient()) =>
  (await renderShell(initial, client)).router;

/** The header button of the project the page shows. */
const header = (key = 'NRN') => screen.findByRole('button', { name: new RegExp(`^${key}`) });

/**
 * The switcher's search box, once the popup has focused it. The box can render
 * before it takes focus; a keystroke sent before then reaches the header
 * button instead.
 */
async function switcherSearch() {
  const search = await screen.findByRole('combobox', { name: 'Find a project' });
  await waitFor(() => {
    expect(search).toHaveFocus();
  });
  return search;
}

/** Open the switcher of a picker rendered on its own (no sidebar around it). */
async function openSwitcherFromButton() {
  await userEvent.click(screen.getByRole('button', { name: /NRN/ }));
  return switcherSearch();
}

/** Open the switcher from the header of the project the page shows. */
async function openSwitcher(key?: string) {
  await userEvent.click(await header(key));
  return switcherSearch();
}

const projectOf = (option: HTMLElement) => option.getAttribute('data-project');
const allOption = () => within(listbox()).getByRole('option', { name: /^All projects/ });
const listbox = () => screen.getByRole('listbox', { name: 'Projects' });
const optionOf = (key: string) => {
  const found = within(listbox())
    .getAllByRole('option')
    .find((o) => projectOf(o) === key);
  expect(found).toBeDefined();
  return found as HTMLElement;
};
const pinIcon = (key: string) => optionOf(key).querySelector('[data-pin]');
const archivedGroup = () => within(listbox()).getByRole('group', { name: 'Archived' });
/** The row that shows or hides the archive: "Show archived · N", then "Hide archived · N". */
const archiveRow = async () =>
  within(await screen.findByRole('listbox', { name: 'Projects' })).findByRole('option', {
    name: /^(Show|Hide) archived · \d+$/,
  });
const isArchiveRow = (option: HTMLElement) => /archived · \d+$/.test(option.textContent ?? '');
// The All projects option and the archive row are no projects: they read as ALL and ARCHIVE
// here, and stay out of keysInOrder.
const keysWhere = (holds: (option: HTMLElement) => boolean) =>
  within(listbox())
    .getAllByRole('option')
    .filter(holds)
    .map((o) => projectOf(o) ?? (isArchiveRow(o) ? 'ARCHIVE' : 'ALL'));
/** The highlighted row: the one Enter opens and Alt+P pins. */
const activeKeys = () => keysWhere((o) => o.hasAttribute('data-highlighted'));
/** The chosen row: the context the page shows, marked with the picker's check. */
const chosenKeys = () => keysWhere((o) => o.getAttribute('aria-selected') === 'true');
// Archived rows sit in the same list, under their own group, once the archive row shows them.
const keysInOrder = () =>
  within(listbox())
    .queryAllByRole('option')
    .filter((o) => !archivedGroupHolds(o))
    .map((o) => projectOf(o))
    .filter((key) => key !== null);
function archivedGroupHolds(option: HTMLElement): boolean {
  const group = within(listbox()).queryByRole('group', { name: 'Archived' });
  return group?.contains(option) ?? false;
}

beforeEach(() => {
  serveBrowse();
  serveViews();
  localStorage.clear();
  stubViewport('desktop');
  serve();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('switcher order and groups', () => {
  it('lists the pinned project first, then the rest by most recent activity', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    expect(keysInOrder()).toStrictEqual(['NRN', 'MMR', 'LUM']);
    const pinned = within(listbox()).getByRole('group', { name: 'Pinned' });
    expect(within(pinned).getAllByRole('option')).toHaveLength(1);
    const rest = within(listbox()).getByRole('group', { name: 'Recent' });
    expect(
      within(rest)
        .getAllByRole('option')
        .map((o) => projectOf(o)),
    ).toStrictEqual(['MMR', 'LUM']);
  });

  it('omits the Pinned group when nothing is pinned', async () => {
    serve({ projects: [MMR, LUM] });
    await renderAt('/p/MMR');
    await openSwitcher('MMR');
    expect(within(listbox()).queryByRole('group', { name: 'Pinned' })).toBeNull();
  });

  it('keeps archived projects in a collapsed group, openable but with no pin', async () => {
    const testRouter = await renderAt('/p/NRN/tasks');
    await openSwitcher();
    expect(within(listbox()).queryByRole('group', { name: 'Archived' })).toBeNull();
    const fold = await archiveRow();
    expect(fold).toHaveAccessibleName('Show archived · 1');
    await userEvent.click(fold);
    expect(fold).toHaveAccessibleName('Hide archived · 1');
    // The row keeps focus in the search box, so the keys still drive the list.
    expect(screen.getByRole('combobox', { name: 'Find a project' })).toHaveFocus();
    const archived = within(archivedGroup()).getByRole('option', { name: /OLD/ });
    expect(archived).toHaveTextContent('Retired');
    expect(archived.querySelector('[data-pin]')).toBeNull();
    expect(keysInOrder()).toStrictEqual(['NRN', 'MMR', 'LUM']);
    await userEvent.click(archived);
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/OLD/tasks');
    });
  });

  it('folds the archive away again once the popup closes and reopens', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.click(await archiveRow());
    expect(archivedGroup()).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    await openSwitcher();
    await expect(archiveRow()).resolves.toHaveAccessibleName('Show archived · 1');
    expect(within(listbox()).queryByRole('group', { name: 'Archived' })).toBeNull();
  });

  it('reaches the archive row, and an archived project it shows, with the arrow keys', async () => {
    const testRouter = await renderAt('/p/NRN');
    await openSwitcher();
    await archiveRow();
    await userEvent.keyboard('{ArrowUp}');
    expect(activeKeys()).toStrictEqual(['ALL']);
    await userEvent.keyboard('{ArrowUp}');
    expect(activeKeys()).toStrictEqual(['ARCHIVE']);
    await userEvent.keyboard('{Enter}{ArrowDown}');
    expect(activeKeys()).toStrictEqual(['OLD']);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/OLD');
    });
  });

  it('lists the archived projects after the archive row, under a heading only a screen reader hears', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.click(await archiveRow());
    const order = within(listbox()).getAllByRole('option');
    expect(order.map((o) => projectOf(o) ?? (isArchiveRow(o) ? 'ARCHIVE' : 'ALL'))).toStrictEqual([
      'ALL',
      'NRN',
      'MMR',
      'LUM',
      'ARCHIVE',
      'OLD',
    ]);
    const heading = document.getElementById(archivedGroup().getAttribute('aria-labelledby') ?? '');
    expect(heading).toHaveTextContent('Archived');
    expect(heading).toHaveClass('sr-only');
  });

  it('names an archived current project in the header, with the snowflake drawn in ink-dim', async () => {
    await renderAt('/p/OLD');
    const button = await screen.findByRole('button', { name: /^OLD.*Retired/ });
    // An icon-set glyph in currentColor: the ❄ character draws as a colour emoji in some fonts.
    expect(button.textContent).not.toContain('❄');
    expect(button.querySelector('svg.text-ink-dim')).not.toBeNull();
  });

  it('marks the current project with the picker’s check and shows a decision count only where there is one', async () => {
    serve({ review: [needsYou('NRN', 0), needsYou('MMR', 3)] });
    await renderAt('/p/NRN');
    await openSwitcher();
    await waitFor(() => {
      expect(within(optionOf('MMR')).getByLabelText('3 need you')).toBeInTheDocument();
    });
    expect(chosenKeys()).toStrictEqual(['NRN']);
    // Every row keeps the check's slot; only the chosen row shows it.
    const check = (key: string) =>
      optionOf(key).querySelector('[data-slot="combobox-item-indicator"]');
    expect(check('NRN')).toHaveAttribute('data-selected');
    expect(check('MMR')).toHaveClass('not-data-[selected]:invisible');
    expect(check('MMR')).not.toHaveAttribute('data-selected');
    expect(within(optionOf('MMR')).getByLabelText('3 need you')).toHaveTextContent('3');
    expect(within(optionOf('NRN')).queryByLabelText(/decision/)).toBeNull();
    expect(within(optionOf('LUM')).queryByLabelText(/decision/)).toBeNull();
  });
});

/*
 * A status dot is aria-hidden, so each row and the header say the status in
 * words too (MMR-808, as MMR-807 did for the sidebar's rows).
 */
describe('switcher status words', () => {
  it('says each project’s status, and that an archived one is archived', async () => {
    serve({ projects: [NRN, { ...MMR, status: 'blocked' }, LUM] });
    await renderAt('/p/NRN');
    await openSwitcher();
    expect(optionOf('NRN')).toHaveAccessibleName(/^NRN Norn, In progress/);
    expect(optionOf('MMR')).toHaveAccessibleName(/^MMR Mimir, Blocked/);
    await userEvent.click(await archiveRow());
    expect(within(archivedGroup()).getByRole('option')).toHaveAccessibleName(
      /^OLD Retired, Archived/,
    );
  });

  it('says the status after a needs-you count too', async () => {
    serve({ review: [needsYou('MMR', 3)] });
    await renderAt('/p/NRN');
    await openSwitcher();
    await waitFor(() => {
      expect(optionOf('MMR')).toHaveAccessibleName('MMR Mimir 3 need you, In progress');
    });
  });

  it('says the current project’s status in the header button', async () => {
    serve({ projects: [{ ...NRN, status: 'blocked' }, MMR, LUM] });
    await renderAt('/p/NRN');
    await expect(
      screen.findByRole('button', { name: /^NRN Norn, Blocked/ }),
    ).resolves.toBeVisible();
  });

  it('says an archived current project is archived in the header button', async () => {
    await renderAt('/p/OLD');
    await expect(
      screen.findByRole('button', { name: /^OLD Retired, Archived/ }),
    ).resolves.toBeVisible();
  });
});

/** The menu group heading DESIGN.md sets the picker's headings in: 13/20 ink-dim at 500. */
const GROUP_HEADING = ['text-meta', 'leading-5', 'font-medium', 'text-ink-dim'];
/** The faint uppercase microlabel the headings left behind. */
const MICROLABEL = ['microlabel', 'text-ink-faint'];

describe('switcher styles', () => {
  it('heads Pinned and Recent as menu group headings, not microlabels', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    for (const name of ['Pinned', 'Recent']) {
      const group = within(listbox()).getByRole('group', { name });
      const heading = document.getElementById(group.getAttribute('aria-labelledby') ?? '');
      expect(heading).toHaveClass(...GROUP_HEADING);
      for (const old of MICROLABEL) {
        expect(heading).not.toHaveClass(old);
      }
    }
  });

  it('sets the archive row as a group heading, with the icon set’s chevrons rather than glyphs', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    const fold = await archiveRow();
    expect(fold).toHaveClass(...GROUP_HEADING);
    for (const old of MICROLABEL) {
      expect(fold).not.toHaveClass(old);
    }
    for (const [open, text] of [
      [false, 'Show archived · 1'],
      [true, 'Hide archived · 1'],
    ] as const) {
      // The chevron sits in the rows' leading column; the other svg is the check's kept slot.
      expect(fold.firstElementChild?.querySelectorAll('svg')).toHaveLength(1);
      expect(fold.textContent).toBe(text);
      if (!open) {
        await userEvent.click(fold);
      }
    }
  });

  it('sets its search box’s placeholder in ink-dim, as a search box’s is', async () => {
    await renderAt('/p/NRN');
    const search = await openSwitcher();
    expect(search).toHaveClass('placeholder:text-ink-dim');
    expect(search).not.toHaveClass('placeholder:text-ink-faint');
  });
});

describe('switcher search', () => {
  it('focuses the search box on open and filters by key or name', async () => {
    await renderAt('/p/NRN');
    const search = await openSwitcher();
    expect(search).toHaveFocus();
    await userEvent.keyboard('lum');
    expect(keysInOrder()).toStrictEqual(['LUM']);
    await userEvent.clear(search);
    await userEvent.keyboard('mimir');
    expect(keysInOrder()).toStrictEqual(['MMR']);
  });

  it('says so when nothing matches a search', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.keyboard('zzz');
    expect(keysInOrder()).toStrictEqual([]);
    expect(screen.getByText(/No project matches/)).toBeInTheDocument();
  });

  it('does nothing on Enter when nothing matches', async () => {
    const testRouter = await renderAt('/p/NRN/tasks');
    await openSwitcher();
    await userEvent.keyboard('zzz{Enter}');
    expect(testRouter.state.location.pathname).toBe('/p/NRN/tasks');
    expect(screen.getByRole('combobox', { name: 'Find a project' })).toBeInTheDocument();
  });

  it('says it is loading, not that nothing matches, before the list arrives', async () => {
    vi.mocked(projects).mockReturnValue(Promise.withResolvers<EngineNode[]>().promise);
    await renderInRouter(<ProjectPicker context={{ key: 'NRN', kind: 'project' }} />);
    await openSwitcherFromButton();
    await expect(screen.findByText('Loading projects…')).resolves.toBeInTheDocument();
    expect(screen.queryByText(/No project matches/)).toBeNull();
  });

  it('says the archive is still loading, not that nothing matches, while only it could match', async () => {
    const shown = vi.mocked(projects).getMockImplementation();
    const held = Promise.withResolvers<EngineNode[]>();
    vi.mocked(projects).mockImplementation(async (args) =>
      args.data.status === 'archived' ? held.promise : (shown as NonNullable<typeof shown>)(args),
    );
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.keyboard('reti');
    expect(screen.getByText('Loading projects…')).toBeInTheDocument();
    expect(screen.queryByText(/No project matches/)).toBeNull();
    held.resolve([OLD]);
    await expect(within(listbox()).findByRole('option', { name: /^OLD/ })).resolves.toBeVisible();
  });

  it('says the projects could not load, not that nothing matches, when the archive read fails', async () => {
    const shown = vi.mocked(projects).getMockImplementation();
    vi.mocked(projects).mockImplementation(async (args) =>
      args.data.status === 'archived'
        ? Promise.reject(new Error('unreachable'))
        : (shown as NonNullable<typeof shown>)(args),
    );
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.keyboard('reti');
    await expect(screen.findByText('Couldn’t load the projects.')).resolves.toBeInTheDocument();
    expect(screen.queryByText(/No project matches/)).toBeNull();
  });

  it('says the projects could not load, not that they are loading, when offline pauses the archive read', async () => {
    // On its own, so nothing has read the archive before the switcher opens offline.
    await renderInRouter(<ProjectPicker context={{ key: 'NRN', kind: 'project' }} />);
    await screen.findByRole('button', { name: /^NRN Norn/ });
    act(() => {
      onlineManager.setOnline(false);
    });
    try {
      await openSwitcherFromButton();
      await userEvent.keyboard('reti');
      await expect(screen.findByText('Couldn’t load the projects.')).resolves.toBeInTheDocument();
      expect(screen.queryByText('Loading projects…')).toBeNull();
    } finally {
      act(() => {
        onlineManager.setOnline(true);
      });
    }
  });

  it('says the list is unavailable when the read fails', async () => {
    unreachable();
    await renderInRouter(
      <ProjectPicker context={{ key: 'NRN', kind: 'project' }} />,
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await openSwitcherFromButton();
    await expect(screen.findByText('Couldn’t load the projects.')).resolves.toBeInTheDocument();
  });

  it.each([
    ['folded', false],
    ['shown', true],
  ])(
    'opens an archived project only a search matches on Enter, with the archive %s',
    async (_, shown) => {
      const testRouter = await renderAt('/p/NRN/tasks');
      await openSwitcher();
      if (shown) {
        await userEvent.click(await archiveRow());
      }
      await userEvent.keyboard('reti');
      expect(activeKeys()).toStrictEqual(['OLD']);
      await userEvent.keyboard('{Enter}');
      await waitFor(() => {
        expect(testRouter.state.location.pathname).toBe('/p/OLD/tasks');
      });
    },
  );

  it('lists active matches, then archived ones under a heading it shows, with no archive row', async () => {
    serve({ archived: [OLD, MUM] });
    await renderAt('/p/NRN');
    await openSwitcher();
    await archiveRow();
    await userEvent.keyboard('m');
    expect(keysWhere(() => true)).toStrictEqual(['MMR', 'LUM', 'MUM']);
    expect(within(archivedGroup()).getByRole('option')).toBe(optionOf('MUM'));
    const heading = document.getElementById(archivedGroup().getAttribute('aria-labelledby') ?? '');
    expect(heading).toHaveTextContent('Archived');
    expect(heading).not.toHaveClass('sr-only');
  });

  it.each([
    ['folded', false, 'Show archived · 2'],
    ['shown', true, 'Hide archived · 2'],
  ])(
    'brings the archive row back as it was, %s, once the search is cleared',
    async (_, shown, name) => {
      serve({ archived: [OLD, MUM] });
      await renderAt('/p/NRN');
      const search = await openSwitcher();
      if (shown) {
        await userEvent.click(await archiveRow());
      }
      await userEvent.keyboard('m');
      expect(within(listbox()).queryByRole('option', { name: /archived · \d+$/ })).toBeNull();
      await userEvent.clear(search);
      await expect(archiveRow()).resolves.toHaveAccessibleName(name);
      expect(within(listbox()).queryByRole('group', { name: 'Archived' }) !== null).toBe(shown);
    },
  );
});

describe('switcher pinning', () => {
  it('pins the highlighted row with Alt+P: write, reorder at once, keep the highlight, no navigation', async () => {
    const held = Promise.withResolvers<EngineNode>();
    const testRouter = await renderAt('/p/NRN/tasks');
    const search = await openSwitcher();
    expect(search).toHaveAttribute('aria-keyshortcuts', 'Alt+P');
    vi.mocked(updateProject).mockReturnValueOnce(held.promise);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Alt>}p{/Alt}');
    expect(updateProject).toHaveBeenCalledWith(pinWrite('LUM', true));
    await waitFor(() => {
      expect(keysInOrder()).toStrictEqual(['NRN', 'LUM', 'MMR']);
    });
    expect(optionOf('LUM')).toHaveAccessibleName(/LUM.*pinned/);
    expect(optionOf('MMR')).not.toHaveAccessibleName(/pinned/);
    expect(search).toHaveFocus();
    expect(testRouter.state.location.pathname).toBe('/p/NRN/tasks');
    // The highlight stays on the pinned project through the reorder.
    expect(activeKeys()).toStrictEqual(['LUM']);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/LUM/tasks');
    });
    held.resolve(engineProject());
  });

  it('keeps a pending pin when a background poll returns the older list', async () => {
    const held = Promise.withResolvers<EngineNode>();
    const client = newClient();
    await renderAt('/p/NRN/tasks', client);
    await openSwitcher();
    vi.mocked(updateProject).mockReturnValueOnce(held.promise);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Alt>}p{/Alt}');
    await waitFor(() => {
      expect(keysInOrder()).toStrictEqual(['NRN', 'LUM', 'MMR']);
    });
    // The server still lists LUM unpinned: the write has not committed.
    await act(() => client.refetchQueries({ queryKey: ['projects'] }));
    expect(keysInOrder()).toStrictEqual(['NRN', 'LUM', 'MMR']);
    expect(optionOf('LUM')).toHaveAccessibleName(/pinned/);
    held.resolve(engineProject());
  });

  it('falls back to the server’s list when the pin fails', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    vi.mocked(updateProject).mockRejectedValueOnce(new Error('read only'));
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Alt>}p{/Alt}');
    await waitFor(() => {
      expect(keysInOrder()).toStrictEqual(['NRN', 'MMR', 'LUM']);
    });
    expect(optionOf('LUM')).not.toHaveAccessibleName(/pinned/);
  });

  it('unpins a pinned row and announces both changes politely', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    // The UI SDK toast announcer is a status region too; the picker's own is the other.
    const live = screen
      .getAllByRole('status')
      .find((region) => !region.hasAttribute('data-ui-sdk-announcer'));
    expect(live).toBeDefined();
    expect(live).toHaveAttribute('aria-live', 'polite');
    await userEvent.keyboard('{Alt>}p{/Alt}');
    expect(updateProject).toHaveBeenCalledWith(pinWrite('NRN', false));
    expect(live).toHaveTextContent('Unpinned NRN');
    await waitFor(() => {
      expect(keysInOrder()).toStrictEqual(['MMR', 'NRN', 'LUM']);
    });
    await userEvent.keyboard('{Alt>}p{/Alt}');
    expect(live).toHaveTextContent('Pinned NRN');
  });

  it('toggles with a click on the pin icon, without navigating', async () => {
    const testRouter = await renderAt('/p/NRN/tasks');
    await openSwitcher();
    const icon = pinIcon('MMR');
    expect(icon).not.toBeNull();
    await userEvent.click(icon as Element);
    await waitFor(() => {
      expect(updateProject).toHaveBeenCalledWith(pinWrite('MMR', true));
    });
    expect(testRouter.state.location.pathname).toBe('/p/NRN/tasks');
    expect(screen.getByRole('combobox', { name: 'Find a project' })).toHaveFocus();
  });

  it('puts no focusable control inside an option', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.click(await archiveRow());
    const options = within(listbox()).getAllByRole('option');
    expect(options.map((o) => projectOf(o) ?? 'ALL')).toContain('OLD');
    for (const option of options) {
      expect(option.querySelectorAll('button, a, input, select, textarea')).toHaveLength(0);
    }
  });
});

describe('switcher keyboard', () => {
  it('moves the active row with the arrows and switches on Enter, keeping the section', async () => {
    const testRouter = await renderAt('/p/NRN/tasks');
    await openSwitcher();
    expect(activeKeys()).toStrictEqual(['NRN']);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(activeKeys()).toStrictEqual(['LUM']);
    await userEvent.keyboard('{ArrowUp}');
    expect(activeKeys()).toStrictEqual(['MMR']);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/MMR/tasks');
    });
    expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
  });

  it('switches on a click too', async () => {
    const testRouter = await renderAt('/p/NRN/artifacts');
    await openSwitcher();
    await userEvent.click(within(listbox()).getByText('Lumen'));
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/LUM/artifacts');
    });
  });

  it('closes on Escape and returns focus to the header button', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    await expect(header()).resolves.toHaveFocus();
  });

  it('shows the archive on Enter on its row, keeping the popup open, the highlight, and the current project chosen', async () => {
    const testRouter = await renderAt('/p/NRN/tasks');
    const search = await openSwitcher();
    const fold = await archiveRow();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(activeKeys()).toStrictEqual(['ARCHIVE']);
    await userEvent.keyboard('{Enter}');
    expect(archivedGroup()).toBeInTheDocument();
    expect(fold).toHaveAccessibleName('Hide archived · 1');
    expect(activeKeys()).toStrictEqual(['ARCHIVE']);
    expect(chosenKeys()).toStrictEqual(['NRN']);
    expect(search).toHaveFocus();
    expect(search).toHaveValue('');
    expect(testRouter.state.location.pathname).toBe('/p/NRN/tasks');
    await userEvent.keyboard('{Enter}');
    expect(within(listbox()).queryByRole('group', { name: 'Archived' })).toBeNull();
    expect(fold).toHaveAccessibleName('Show archived · 1');
    expect(activeKeys()).toStrictEqual(['ARCHIVE']);
  });

  it('shows the archive on a press on its row and hides it on a second, without navigating', async () => {
    const testRouter = await renderAt('/p/NRN/tasks');
    const search = await openSwitcher();
    const fold = await archiveRow();
    await userEvent.click(fold);
    expect(archivedGroup()).toBeInTheDocument();
    expect(activeKeys()).toStrictEqual(['ARCHIVE']);
    expect(chosenKeys()).toStrictEqual(['NRN']);
    expect(search).toHaveFocus();
    await userEvent.click(fold);
    expect(within(listbox()).queryByRole('group', { name: 'Archived' })).toBeNull();
    expect(listbox()).toBeInTheDocument();
    expect(testRouter.state.location.pathname).toBe('/p/NRN/tasks');
  });

  it('pins nothing on Alt+P on the archive row', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await archiveRow();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{Alt>}p{/Alt}');
    expect(activeKeys()).toStrictEqual(['ARCHIVE']);
    expect(updateProject).not.toHaveBeenCalled();
    expect(within(listbox()).queryByRole('group', { name: 'Archived' })).toBeNull();
  });

  it('reaches + New project with Tab, the popup still open, and opens the create sheet with Enter', async () => {
    await renderAt('/p/NRN/tasks');
    await openSwitcher();
    await archiveRow();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: /new project/i })).toHaveFocus();
    expect(listbox()).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await expect(screen.findByLabelText(/title/i)).resolves.toBeInTheDocument();
  });

  it('closes on Shift+Tab from the search box', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.tab({ shift: true });
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
  });

  it('closes on Tab past + New project', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.tab();
    await userEvent.tab();
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
  });

  it('closes on Escape once the archive row has run, and returns focus to the header button', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await archiveRow();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter}{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    await expect(header()).resolves.toHaveFocus();
  });

  it('pins on Alt+P as macOS sends it (Option+P types π), typing nothing', async () => {
    await renderAt('/p/NRN');
    const search = await openSwitcher();
    await userEvent.keyboard('{ArrowDown}');
    expect(fireEvent.keyDown(search, { altKey: true, code: 'KeyP', key: 'π' })).toBe(false);
    await waitFor(() => {
      expect(updateProject).toHaveBeenCalledWith(pinWrite('MMR', true));
    });
    expect(search).toHaveValue('');
  });

  it('leaves Alt+P to an input method while it composes', async () => {
    await renderAt('/p/NRN');
    const search = await openSwitcher();
    await userEvent.keyboard('{ArrowDown}');
    expect(
      fireEvent.keyDown(search, { altKey: true, code: 'KeyP', isComposing: true, key: 'π' }),
    ).toBe(true);
    expect(updateProject).not.toHaveBeenCalled();
  });
});

describe('switcher All projects option (MMR-505)', () => {
  it('carries no pin control and ignores Alt+P', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    expect(allOption().querySelector('[data-pin]')).toBeNull();
    await userEvent.keyboard('{ArrowUp}{Alt>}p{/Alt}');
    expect(activeKeys()).toStrictEqual(['ALL']);
    expect(updateProject).not.toHaveBeenCalled();
  });

  it('shows the needsYou across every project', async () => {
    serve({ review: [needsYou('NRN', 1), needsYou('MMR', 3)] });
    await renderAt('/p/NRN');
    await openSwitcher();
    await waitFor(() => {
      expect(allOption()).toHaveAccessibleName(/4 need you/);
    });
  });

  it.each([
    ['/p/MMR/tasks', 'MMR', 'MMR', ['MMR']],
    ['/doctor', 'All', 'ALL', ['ALL']],
    // The archived project is chosen but folded away, so the highlight starts at the top.
    ['/p/OLD', 'OLD', 'ALL', []],
  ])(
    'opens on %s with the current context active; All projects is chosen only outside a project',
    async (path, headerKey, expectedActive, expectedChosen) => {
      await renderAt(path);
      await openSwitcher(headerKey);
      expect(activeKeys()).toStrictEqual([expectedActive]);
      // All projects leads the list, above the Pinned group.
      expect(within(listbox()).getAllByRole('option')[0]).toBe(allOption());
      expect(chosenKeys()).toStrictEqual(expectedChosen);
    },
  );

  it('opens a project clicked from /doctor, not home', async () => {
    const testRouter = await renderAt('/doctor');
    await openSwitcher('All');
    await userEvent.click(within(listbox()).getByText('Lumen'));
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/LUM');
    });
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    expect(testRouter.state.location.pathname).toBe('/p/LUM');
  });

  it('opens the project Enter picks from /doctor, not home', async () => {
    const testRouter = await renderAt('/doctor');
    await openSwitcher('All');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/NRN');
    });
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    expect(testRouter.state.location.pathname).toBe('/p/NRN');
  });

  it('offers the archive row at /doctor too', async () => {
    await renderAt('/doctor');
    await openSwitcher('All');
    await expect(archiveRow()).resolves.toBeInTheDocument();
  });

  it('goes home from /doctor, where All projects is already chosen', async () => {
    const testRouter = await renderAt('/doctor');
    await openSwitcher('All');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/');
    });
  });

  it('goes to / on a click from a project page, and only closes when already on /', async () => {
    const testRouter = await renderAt('/p/NRN/tasks');
    await openSwitcher();
    await userEvent.click(allOption());
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/');
    });
    expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    await openSwitcher('All');
    await userEvent.click(allOption());
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    expect(testRouter.state.location.pathname).toBe('/');
  });

  it('is reached by ArrowUp from the first project, wraps from the last, and opens with Enter', async () => {
    const testRouter = await renderAt('/p/NRN/seeds');
    await openSwitcher();
    await archiveRow();
    expect(activeKeys()).toStrictEqual(['NRN']);
    await userEvent.keyboard('{ArrowUp}');
    expect(activeKeys()).toStrictEqual(['ALL']);
    // The list's last row is the archive row.
    await userEvent.keyboard('{ArrowUp}');
    expect(activeKeys()).toStrictEqual(['ARCHIVE']);
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/');
    });
  });

  it('does not leave the page on Enter when opened on a project page', async () => {
    const testRouter = await renderAt('/p/MMR/tasks');
    await openSwitcher('MMR');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    expect(testRouter.state.location.pathname).toBe('/p/MMR/tasks');
  });

  it('highlights the first match, not the current project, once a search is typed', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.keyboard('m');
    expect(activeKeys()).toStrictEqual(['MMR']);
  });

  it('is hidden while a search is typed, back when it is cleared, and not found by typing "all"', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    await userEvent.keyboard('mmr');
    expect(within(listbox()).queryByRole('option', { name: /^All projects/ })).toBeNull();
    expect(activeKeys()).toStrictEqual(['MMR']);
    await userEvent.keyboard('{Backspace}{Backspace}{Backspace}');
    expect(allOption()).toBeInTheDocument();
    await userEvent.keyboard('all projects');
    expect(screen.getByText(/No project matches/)).toBeInTheDocument();
  });
});

describe('switcher header', () => {
  it('counts the needsYou waiting in other projects', async () => {
    serve({ review: [needsYou('NRN', 4), needsYou('MMR', 2), needsYou('LUM', 1)] });
    await renderAt('/p/NRN');
    await expect(screen.findByText('3 elsewhere')).resolves.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /NRN.*In progress, 3 need you in other projects/ }),
    ).toBeVisible();
  });

  it('says nothing about elsewhere when only this project needs you', async () => {
    serve({ review: [needsYou('NRN', 4), needsYou('MMR', 0)] });
    await renderAt('/p/NRN');
    await header();
    await waitFor(() => {
      expect(review).toHaveBeenCalledWith({ data: { timeZone: browserTimeZone() } });
    });
    expect(screen.queryByText(/elsewhere/)).toBeNull();
  });
});

describe('switcher New project entry (MMR-230)', () => {
  it('sits at the bottom and opens the create sheet', async () => {
    await renderAt('/p/NRN');
    await openSwitcher();
    const add = screen.getByRole('button', { name: /new project/i });
    expect(add.compareDocumentPosition(listbox()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    await userEvent.click(add);
    await expect(screen.findByLabelText(/title/i)).resolves.toBeInTheDocument();
    // The note sits in the Form sheet's footer, in sentence case (MMR-743).
    expect(screen.getByText(/joins the project list in the sidebar/i)).toBeInTheDocument();
  });

  it('is disabled when the projects query errors (offline)', async () => {
    unreachable();
    await renderInRouter(
      <ProjectPicker context={{ key: 'NRN', kind: 'project' }} />,
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await openSwitcherFromButton();
    const add = await screen.findByRole('button', { name: /new project/i });
    await waitFor(() => {
      expect(add).toBeDisabled();
    });
  });

  it('closes on Tab when nothing under the list can take focus (offline, no archive)', async () => {
    unreachable();
    await renderInRouter(
      <ProjectPicker context={{ key: 'NRN', kind: 'project' }} />,
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await openSwitcherFromButton();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /new project/i })).toBeDisabled();
    });
    expect(within(listbox()).queryByRole('option', { name: /archived/ })).toBeNull();
    await userEvent.tab();
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
  });
});

describe('switcher while offline', () => {
  it('does not pin', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderInRouter(<ProjectPicker context={{ key: 'NRN', kind: 'project' }} />, client);
    await openSwitcherFromButton();
    await screen.findByRole('option', { name: /MMR/ });
    unreachable();
    await act(() => client.invalidateQueries({ queryKey: ['projects'] }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /new project/i })).toBeDisabled();
    });
    await userEvent.keyboard('{Alt>}p{/Alt}');
    await userEvent.click(pinIcon('MMR') as Element);
    expect(updateProject).not.toHaveBeenCalled();
  });
});

describe('switcher header on All projects (MMR-505)', () => {
  it('names All projects with the needsYou across every project, and no elsewhere', async () => {
    serve({ review: [needsYou('NRN', 1), needsYou('MMR', 3)] });
    await renderAt('/');
    const button = await screen.findByRole('button', { name: /^All projects.*4 need you/ });
    expect(button).toHaveTextContent('4');
    expect(button).not.toHaveTextContent('elsewhere');
  });

  it('opens a project from All projects, even the one remembered', async () => {
    const testRouter = await renderAt('/');
    await openSwitcher('All');
    await userEvent.click(optionOf('NRN'));
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/NRN');
    });
  });
});

describe('switcher in the phone drawer', () => {
  it('closes on Escape without closing the drawer', async () => {
    stubViewport('phone');
    await renderAt('/p/NRN/tasks');
    await userEvent.click(await screen.findByRole('button', { name: 'Open project menu' }));
    await openSwitcher();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: 'Project' })).toBeInTheDocument();
  });

  it('closes on Escape once the archive row has run, without closing the drawer', async () => {
    stubViewport('phone');
    await renderAt('/p/NRN/tasks');
    await userEvent.click(await screen.findByRole('button', { name: 'Open project menu' }));
    await openSwitcher();
    await userEvent.click(await archiveRow());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox', { name: 'Projects' })).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: 'Project' })).toBeInTheDocument();
  });

  it('opens inside the drawer and switches project', async () => {
    stubViewport('phone');
    const testRouter = await renderAt('/p/NRN/tasks');
    await userEvent.click(await screen.findByRole('button', { name: 'Open project menu' }));
    await openSwitcher();
    await userEvent.keyboard('mmr{Enter}');
    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/MMR/tasks');
    });
  });
});
