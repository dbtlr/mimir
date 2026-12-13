import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { EngineSeed, EngineSeedDetail } from '../api/browse-queries';
import { seedCreate, seedPark, seeds, seedUnpark } from '../api/fns/browse';
import { SeedCaptureProvider } from '../components/seed-capture';
import { seedsRoute } from '../router';
import { seedIn } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { serveBareRecords, serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');

// The project gate and the task pages these cases open read the record by server function.
beforeEach(() => {
  serveViews();
  serveBareRecords();
});
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

/** One seed in every lane, two of them settled. */
const list: EngineSeedDetail[] = [
  seedIn('untriaged', {
    id: 'MMR-s1',
    kind: 'bug',
    lede: 'The list scroll position jumps back to the top on every refetch.',
    title: 'Scroll snaps to top',
  }),
  seedIn('ready', {
    id: 'MMR-s2',
    kind: 'feature',
    requester: 'NRN',
    spawned: ['MMR-118'],
    title: 'Offline banner flicker',
  }),
  seedIn('promoted', { id: 'MMR-s3', spawned: ['MMR-90'], title: 'Promoted idea' }),
  seedIn('parked', { id: 'MMR-s6', title: 'Someday idea' }),
  seedIn('settled', { id: 'MMR-s4', title: 'Old resolved thing' }),
  seedIn('settled', { id: 'MMR-s5', lifecycle: 'rejected', title: 'Old rejected thing' }),
];

function mockApi(items: EngineSeed[] = list) {
  serveShell({
    projects: [
      engineProject({ id: 'MMR', title: 'Mimir' }),
      engineProject({ id: 'NRN', status: 'ready', title: 'Norn' }),
    ],
  });
  serveBrowse();
  // Every board answers the same queue, so a case can read any path's project.
  vi.mocked(seeds).mockResolvedValue(items);
}

const quietClient = () =>
  new QueryClient({ defaultOptions: { queries: { refetchInterval: false, retry: false } } });

const renderSeeds = (initial = '/p/MMR/seeds') =>
  renderRoute([seedsRoute], initial, quietClient(), SeedCaptureProvider);

const line = () => document.querySelector('[data-slot="list-count"]')?.textContent ?? '';

/** The count line's words, once the read has landed (its no-break spaces read as spaces). */
async function countText() {
  await waitFor(() => {
    expect(line()).not.toBe('');
  });
  return line().replaceAll('\u00a0', ' ');
}
const groupHeadings = () =>
  screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent ?? '');
const filterChip = () => screen.getByRole('button', { name: /^Filter/ });
const chipNames = () =>
  within(document.querySelector('[data-slot="list-chips"]') as HTMLElement)
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'));
const search = (r: Awaited<ReturnType<typeof renderSeeds>>['router']) => r.state.location.search;

afterEach(() => {
  vi.clearAllMocks();
});

describe('seedsPage (the Seeds list, MMR-725)', () => {
  it('heads the live lanes in order, folds Parked and Settled after them, and counts the open seeds', async () => {
    mockApi();
    await renderSeeds();
    await screen.findByText('Scroll snaps to top');
    expect(groupHeadings()).toStrictEqual(['To triage 1', 'Ready to resolve 1', 'Promoted 1']);
    await expect(countText()).resolves.toBe(
      '4 open seeds: 1 to triage, 1 ready to resolve, 1 promoted, 1 parked',
    );
    const parked = screen.getByRole('button', { name: 'Parked 1' });
    const settled = screen.getByRole('button', { name: 'Settled 2' });
    for (const fold of [parked, settled]) {
      expect(fold).toHaveAttribute('aria-expanded', 'false');
    }
    expect(screen.queryByText('Someday idea')).toBeNull();
    expect(
      screen.getByRole('heading', { name: 'Promoted 1' }).compareDocumentPosition(parked) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it('opens a folded lane in place to show its seeds', async () => {
    mockApi();
    const user = userEvent.setup();
    await renderSeeds();
    await user.click(await screen.findByRole('button', { name: 'Settled 2' }));
    expect(screen.getByRole('button', { name: 'Settled 2' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    // A settled seed's card says how it settled.
    expect(cardOf(screen.getByRole('button', { name: 'Old rejected thing' }))).toHaveTextContent(
      'Rejected',
    );
    await user.click(screen.getByRole('button', { name: 'Parked 1' }));
    expect(screen.getByRole('button', { name: 'Someday idea' })).toBeVisible();
  });

  it('states each card’s kind, ID, origin, and age, and where its spawned work stands', async () => {
    mockApi();
    await renderSeeds();
    const ready = cardOf(await screen.findByRole('button', { name: 'Offline banner flicker' }));
    expect(within(ready).getByText('feature')).toBeVisible();
    expect(within(ready).getByText('MMR-s2')).toBeVisible();
    expect(within(ready).getByText(/from/)).toHaveTextContent('from NRN');
    expect(within(ready).getByText(/is done$/)).toHaveTextContent('MMR-118 is done');
    const promoted = cardOf(screen.getByRole('button', { name: 'Promoted idea' }));
    expect(within(promoted).getByText(/^Became/)).toHaveTextContent('Became MMR-90');
    // A seed filed in its own project names no origin.
    expect(screen.getAllByText(/^from\b/)).toHaveLength(1);
    // No card carries a button of its own.
    expect(document.querySelector('[data-slot="feed-card-action"]')).toBeNull();
  });

  it('opens a card’s preview with the lede and the seed’s page', async () => {
    mockApi();
    const user = userEvent.setup();
    const { router } = await renderSeeds();
    await user.click(await screen.findByRole('button', { name: 'Scroll snaps to top' }));
    const preview = await screen.findByRole('dialog', { name: 'Scroll snaps to top' });
    expect(
      within(preview).getByText('The list scroll position jumps back to the top on every refetch.'),
    ).toBeVisible();
    await user.click(within(preview).getByRole('link', { name: 'Open MMR-s1' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/s1');
    });
  });

  it.each([
    ['to-triage', 'To triage', 'Scroll snaps to top', '1 seed to triage'],
    ['ready-to-resolve', 'Ready to resolve', 'Offline banner flicker', '1 seed ready to resolve'],
    ['parked', 'Parked', 'Someday idea', '1 parked seed'],
    ['settled', 'Settled', 'Old resolved thing', '2 settled seeds'],
  ])(
    '?show=%s lists that lane alone under its chip, with no group head',
    async (show, label, title, count) => {
      mockApi();
      const user = userEvent.setup();
      const { router } = await renderSeeds(`/p/MMR/seeds?show=${show}`);
      await screen.findByRole('button', { name: title });
      await expect(countText()).resolves.toBe(count);
      expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
      // Promoted seeds show only under All.
      expect(screen.queryByRole('button', { name: 'Promoted idea' })).toBeNull();

      await user.click(screen.getByRole('button', { name: `Remove ${label}` }));
      await waitFor(() => {
        expect(search(router).show).toBeUndefined();
      });
      await screen.findByRole('heading', { name: 'Promoted 1' });
      expect(screen.getByRole('searchbox', { name: 'Search seeds' })).toHaveFocus();
    },
  );

  it('sets Show and Kind in the Filter sheet, counting what it will show, and applies only on its button', async () => {
    mockApi();
    const user = userEvent.setup();
    const { router } = await renderSeeds();
    await screen.findByText('Scroll snaps to top');
    await user.click(filterChip());
    const sheet = await screen.findByRole('dialog', { name: 'Filter seeds' });
    const show = within(sheet).getByRole('radiogroup', { name: 'Show' });
    expect(within(show).getByRole('radio', { name: 'All' })).toBeChecked();
    // All lists the settled seeds too, folded after the open lanes, so its count holds them.
    expect(within(sheet).getByRole('button', { name: 'Show 6 seeds' })).toBeEnabled();

    await user.click(within(show).getByRole('radio', { name: 'To resolve' }));
    await user.click(within(sheet).getByRole('checkbox', { name: 'Bug' }));
    expect(within(sheet).getByRole('button', { name: 'Show 0 seeds' })).toBeEnabled();
    await user.click(within(sheet).getByRole('checkbox', { name: 'Feature' }));
    expect(search(router).show).toBeUndefined();

    await user.click(within(sheet).getByRole('button', { name: 'Show 1 seed' }));
    await waitFor(() => {
      expect(search(router)).toEqual({ kind: 'bug,feature', show: 'ready-to-resolve' });
    });
    expect(screen.getByRole('button', { name: 'Remove Ready to resolve' })).toBeVisible();
    expect(filterChip()).toHaveAccessibleName('Filter, 1 applied');
    expect(filterChip()).toHaveFocus();

    // Opening again starts from what applies; Clear resets without applying.
    await user.click(filterChip());
    const again = await screen.findByRole('dialog', { name: 'Filter seeds' });
    expect(within(again).getByRole('radio', { name: 'To resolve' })).toBeChecked();
    expect(within(again).getByRole('checkbox', { name: 'Feature' })).toBeChecked();
    await user.click(within(again).getByRole('button', { name: 'Clear' }));
    expect(within(again).getByRole('radio', { name: 'All' })).toBeChecked();
    expect(within(again).getByRole('checkbox', { name: 'Feature' })).not.toBeChecked();
    expect(search(router)).toEqual({ kind: 'bug,feature', show: 'ready-to-resolve' });
  });

  it('offers "Show seeds" without a count while the seeds have not loaded', async () => {
    mockApi();
    vi.mocked(seeds).mockReturnValue(Promise.withResolvers<EngineSeed[]>().promise);
    const user = userEvent.setup();
    await renderSeeds();
    await user.click(filterChip());
    const sheet = await screen.findByRole('dialog', { name: 'Filter seeds' });
    expect(within(sheet).getByRole('button', { name: 'Show seeds' })).toBeEnabled();
  });

  it('narrows by a comma list of kinds from the URL, dropping words that name no kind', async () => {
    mockApi();
    const { router } = await renderSeeds('/p/MMR/seeds?kind=feature,epic');
    await screen.findByText('Offline banner flicker');
    expect(screen.queryByText('Scroll snaps to top')).toBeNull();
    expect(search(router)).toEqual({ kind: 'feature' });

    await act(async () => {
      await router.navigate({ href: '/p/MMR/seeds?kind=epic' });
    });
    await screen.findByText('Scroll snaps to top');
    expect(search(router)).not.toHaveProperty('kind');
  });

  it('searches titles and IDs, carrying the text into q', async () => {
    mockApi();
    const user = userEvent.setup();
    const { router } = await renderSeeds();
    const box = await screen.findByRole('searchbox', { name: 'Search seeds' });
    expect(box).toHaveAttribute('placeholder', 'Search titles and IDs');
    await user.type(box, 'mmr-s1');
    expect(screen.getByText('Scroll snaps to top')).toBeVisible();
    expect(screen.queryByText('Offline banner flicker')).toBeNull();
    await waitFor(() => {
      expect(search(router)).toMatchObject({ q: 'mmr-s1' });
    });
  });

  it('treats a numeric q in the URL as text', async () => {
    mockApi([
      seedIn('untriaged', { id: 'MMR-s1', title: 'Scroll snaps to top' }),
      seedIn('untriaged', { id: 'MMR-s2', title: 'Retry 45 times' }),
    ]);
    await renderSeeds('/p/MMR/seeds?q=45');
    await screen.findByText('Retry 45 times');
    expect(screen.queryByText('Scroll snaps to top')).toBeNull();
  });

  it('says "No seeds match." when the filters exclude everything', async () => {
    mockApi();
    const user = userEvent.setup();
    await renderSeeds();
    await user.type(await screen.findByRole('searchbox', { name: 'Search seeds' }), 'zzzzz');
    await expect(screen.findByText('No seeds match.')).resolves.toBeVisible();
  });

  it('says so when a lane is empty', async () => {
    mockApi([seedIn('promoted', { id: 'MMR-s3' })]);
    await renderSeeds('/p/MMR/seeds?show=to-triage');
    await expect(
      screen.findByText('Nothing to triage. Every seed has a lane.'),
    ).resolves.toBeVisible();
    await expect(countText()).resolves.toBe('No seeds to triage');
  });

  it('files a seed from the count line, and offers it when the project has none yet', async () => {
    mockApi([]);
    const user = userEvent.setup();
    await renderSeeds();
    await expect(screen.findByText('No seeds yet.')).resolves.toBeVisible();
    await expect(countText()).resolves.toBe('No seeds');
    await user.click(screen.getByRole('button', { name: 'File a seed' }));
    await expect(screen.findByLabelText('Seed')).resolves.toBeDefined();
  });

  it('shows the date bounds a link carries as removable chips, and the Filter sheet keeps them', async () => {
    mockApi();
    const user = userEvent.setup();
    const from = '2025-03-01T03:00:00.001Z';
    const to = '2025-03-03T08:00:00.000Z';
    const { router } = await renderSeeds(`/p/MMR/seeds?atOrAfter=${from}&atOrBefore=${to}`);
    await screen.findByText('Scroll snaps to top');
    expect(chipNames()).toStrictEqual([
      'Filter',
      'Remove Since 28 February 2025',
      'Remove Until 3 March 2025',
    ]);
    expect(seeds).toHaveBeenLastCalledWith({
      data: {
        dates: [
          { field: 'created_at', op: 'at-or-after', value: from },
          { field: 'created_at', op: 'at-or-before', value: to },
        ],
        project: 'MMR',
        status: 'all',
        timeZone: 'America/New_York',
      },
    });

    await user.click(filterChip());
    const sheet = await screen.findByRole('dialog', { name: 'Filter seeds' });
    await user.click(within(sheet).getByRole('checkbox', { name: 'Bug' }));
    await user.click(within(sheet).getByRole('button', { name: /^Show \d+ seeds?$/ }));
    await waitFor(() => {
      expect(search(router)).toEqual({ atOrAfter: from, atOrBefore: to, kind: 'bug' });
    });

    await user.click(screen.getByRole('button', { name: 'Remove Since 28 February 2025' }));
    await waitFor(() => {
      expect(search(router)).toEqual({ atOrBefore: to, kind: 'bug' });
    });
    expect(chipNames()).toStrictEqual(['Filter, 1 applied', 'Remove Until 3 March 2025']);
    expect(screen.getByRole('searchbox', { name: 'Search seeds' })).toHaveFocus();
  });

  it('scopes the read to the project in the path', async () => {
    mockApi();
    await renderSeeds('/p/NRN/seeds');
    await screen.findByText('Scroll snaps to top');
    expect(seeds).toHaveBeenCalledWith({ data: { project: 'NRN', status: 'all' } });
  });
});

/** A seed's card, found from its target button. */
function cardOf(target: HTMLElement): HTMLElement {
  const card = target.closest<HTMLElement>('[data-slot="feed-card"]');
  if (card === null) {
    throw new Error('no card');
  }
  return card;
}

/** The desktop table's rows, each read as its text. */
const tableRows = () =>
  [...document.querySelectorAll('[data-slot="feed-table-row"]')].map((row) => {
    const read = row.cloneNode(true) as HTMLElement;
    for (const hidden of read.querySelectorAll('[hidden]')) {
      hidden.remove();
    }
    return read.textContent;
  });

/** The desktop inspector, a non-modal region named by its seed. */
const inspector = (title: string) => screen.findByRole('complementary', { name: title });

/** The footer's controls, in reading order. */
const footerNames = (panel: HTMLElement) =>
  within(panel.querySelector('[data-slot="inspector-actions"]') as HTMLElement)
    .getAllByRole('button')
    .map((b) => b.textContent);

/** Desktop Seeds over a live world: a write stub changes `world.seeds` before it answers. */
function mockDesktop(items: EngineSeedDetail[] = list) {
  const projects = [
    engineProject({ id: 'MMR', title: 'Mimir' }),
    engineProject({ id: 'NRN', status: 'ready', title: 'Norn' }),
  ];
  serveShell({ projects });
  // The view heading reads the project's record.
  serveNodes({ nodes: projects });
  return serveBrowse({
    seeds: items.map((seed) => ({ ...seed, description: `Body of ${seed.id}.` })),
  });
}

describe('seedsPage desktop table and inspector (ADR 0050, MMR-978 refinement)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the live seeds as one table in lane order, with the folds after it holding their own', async () => {
    stubViewport('desktop');
    mockDesktop();
    const user = userEvent.setup();
    await renderSeeds();
    await screen.findByRole('button', { name: 'Scroll snaps to top' });
    expect(document.querySelectorAll('[data-slot="feed-card"]')).toHaveLength(0);
    // No lane heads: the Lane column says it.
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
    const captions = document.querySelectorAll('[data-slot="feed-table-captions"]');
    expect(captions).toHaveLength(1);
    expect(captions[0]?.textContent).toBe('IDSeedKindLaneWhat came of itFiled');
    expect(tableRows()).toStrictEqual([
      expect.stringMatching(/^MMR-s1Scroll snaps to topbugUntriagedFiled \S+$/u),
      expect.stringMatching(
        /^MMR-s2Offline banner flickerFrom NRNfeatureReady to resolveMMR-118 is doneFiled \S+$/u,
      ),
      expect.stringMatching(/^MMR-s3Promoted ideaideaPromotedBecame MMR-90Filed \S+$/u),
    ]);
    expect(screen.getByRole('link', { name: 'MMR-90' })).toHaveAttribute('href', '/p/MMR/90');
    expect(screen.getByRole('button', { name: 'Scroll snaps to top' })).toHaveAccessibleDescription(
      'MMR-s1 bug Untriaged',
    );

    await user.click(screen.getByRole('button', { name: 'Parked 1' }));
    expect(document.querySelectorAll('[data-slot="feed-table"]')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Someday idea' }).closest('li')).toHaveTextContent(
      'Parked',
    );
  });

  it('a row inspects its seed beside the list, and File a seed steps back while it does', async () => {
    stubViewport('desktop');
    mockDesktop();
    const user = userEvent.setup();
    await renderSeeds();
    const fileSeed = await screen.findByRole('button', { name: 'File a seed' });
    expect(fileSeed).toHaveAttribute('data-variant', 'action');
    // The count line no longer holds File a seed: the heading does, once.
    expect(screen.getAllByRole('button', { name: 'File a seed' })).toHaveLength(1);

    const target = screen.getByRole('button', { name: 'Offline banner flicker' });
    await user.click(target);
    const panel = await inspector('Offline banner flicker');
    expect(target).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(panel).getByRole('link', { name: 'Open seed MMR-s2' })).toHaveAttribute(
      'href',
      '/p/MMR/s2',
    );
    expect(within(panel).getByText('Ready to resolve')).toBeVisible();
    expect(panel.querySelector('[data-slot="inspector-chips"]')).toHaveTextContent(
      /^featureFrom\sNRN$/u,
    );
    await within(panel).findByText('Body of MMR-s2.');
    expect(within(panel).getByText('Requested by').nextSibling).toHaveTextContent('NRN Norn');
    expect(within(panel).getByText('What came of it').nextSibling).toHaveTextContent(
      'MMR-118 is done',
    );
    expect(footerNames(panel)).toStrictEqual(['Resolve…', 'Promote', 'More']);
    expect(screen.getByRole('button', { name: 'File a seed' })).toHaveAttribute(
      'data-variant',
      'pageOutline',
    );

    await user.click(within(panel).getByRole('button', { name: 'Close inspector' }));
    await waitFor(() => {
      expect(screen.queryByRole('complementary')).toBeNull();
    });
    expect(target).toHaveFocus();
    expect(screen.getByRole('button', { name: 'File a seed' })).toHaveAttribute(
      'data-variant',
      'action',
    );
  });

  it.each([
    ['untriaged', ['Promote', 'Reject…', 'Park…', 'More']],
    ['promoted', ['Promote', 'Reject…', 'More']],
    ['parked', ['Unpark', 'Promote', 'More']],
    ['settled', ['More']],
  ] as const)(
    'a %s seed’s inspector offers its lane’s verbs, as its page does',
    async (lane, verbs) => {
      stubViewport('desktop');
      mockDesktop([seedIn(lane, { id: 'MMR-s9', title: 'The seed' })]);
      const user = userEvent.setup();
      const show = {
        parked: 'parked',
        promoted: undefined,
        settled: 'settled',
        untriaged: 'to-triage',
      }[lane];
      await renderSeeds(show === undefined ? '/p/MMR/seeds' : `/p/MMR/seeds?show=${show}`);
      await user.click(await screen.findByRole('button', { name: 'The seed' }));
      const panel = await inspector('The seed');
      expect(footerNames(panel)).toStrictEqual(verbs);
      // The first verb is the one solid button, so File a seed steps back; a settled seed has none.
      expect(screen.getByRole('button', { name: 'File a seed' })).toHaveAttribute(
        'data-variant',
        lane === 'settled' ? 'action' : 'pageOutline',
      );
    },
  );

  it('parking a seed from the inspector hands it to the row that followed it, focusing that row', async () => {
    stubViewport('desktop');
    const world = mockDesktop([
      seedIn('untriaged', { id: 'MMR-s1', title: 'First' }),
      seedIn('untriaged', { id: 'MMR-s2', title: 'Second' }),
      seedIn('untriaged', { id: 'MMR-s3', title: 'Third' }),
    ]);
    vi.mocked(seedPark).mockImplementation(async ({ data }) => {
      world.seeds = world.seeds.map((seed) =>
        seed.id === data.id ? { ...seed, lifecycle: 'parked' } : seed,
      );
      return world.seeds.find((seed) => seed.id === data.id) ?? seedIn('parked');
    });
    const user = userEvent.setup();
    await renderSeeds();
    await user.click(await screen.findByRole('button', { name: 'Second' }));
    const panel = await inspector('Second');
    await user.click(within(panel).getByRole('button', { name: 'Park…' }));
    const reason = await screen.findByRole('dialog', { name: 'Park seed' });
    await user.click(within(reason).getByRole('button', { name: 'Park' }));

    await expect(inspector('Third')).resolves.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Third' })).toHaveFocus();
    expect(seedPark).toHaveBeenCalledTimes(1);
    expect(seedPark).toHaveBeenCalledWith({ data: { id: 'MMR-s2' } });
    // The parked seed went to its closed fold, out of the table.
    expect(screen.queryByRole('button', { name: 'Second' })).toBeNull();
  });

  it('offline disables the inspector’s verbs and sends nothing', async () => {
    stubViewport('desktop');
    mockDesktop();
    const user = userEvent.setup();
    await renderSeeds();
    // A parked seed is inspected from its open fold.
    await user.click(await screen.findByRole('button', { name: 'Parked 1' }));
    await user.click(screen.getByRole('button', { name: 'Someday idea' }));
    const panel = await inspector('Someday idea');
    expect(footerNames(panel)).toStrictEqual(['Unpark', 'Promote', 'More']);
    act(() => {
      onlineManager.setOnline(false);
    });
    onTestFinished(() => {
      onlineManager.setOnline(true);
    });
    for (const name of ['Unpark', 'Promote']) {
      expect(within(panel).getByRole('button', { name })).toBeDisabled();
    }
    await user.click(within(panel).getByRole('button', { name: 'Unpark' }));
    expect(seedUnpark).not.toHaveBeenCalled();
  });

  it('Enter on a row opens the seed’s page, and ↓ moves the selection on', async () => {
    stubViewport('desktop');
    mockDesktop();
    const user = userEvent.setup();
    const { router } = await renderSeeds();
    await user.click(await screen.findByRole('button', { name: 'Scroll snaps to top' }));
    await inspector('Scroll snaps to top');
    await user.keyboard('{ArrowDown}');
    await expect(inspector('Offline banner flicker')).resolves.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Offline banner flicker' })).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/MMR/s2');
    });
  });

  it('puts New task in the view heading’s More, which files into this project', async () => {
    stubViewport('desktop');
    mockDesktop();
    const user = userEvent.setup();
    await renderSeeds();
    await screen.findByRole('button', { name: 'Scroll snaps to top' });
    expect(screen.queryByRole('button', { name: 'New task' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'More actions for MMR' }));
    await user.click(await screen.findByRole('menuitem', { name: 'New task' }));
    await expect(screen.findByRole('dialog', { name: 'New task' })).resolves.toBeDefined();
  });

  it('files a seed from the view heading into this project', async () => {
    stubViewport('desktop');
    mockDesktop([]);
    const user = userEvent.setup();
    await renderSeeds('/p/NRN/seeds');
    await expect(screen.findByText('No seeds yet.')).resolves.toBeVisible();
    await user.click(await screen.findByRole('button', { name: 'File a seed' }));
    const sheet = await screen.findByRole('dialog', { name: /seed/iu });
    expect(within(sheet).getByText(/Norn/u)).toBeDefined();
    // Cancelling files nothing and hands focus back to File a seed.
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'File a seed' })).toHaveFocus();
    expect(seedCreate).not.toHaveBeenCalled();
  });

  it.each(['tablet', 'phone'] as const)(
    'a %s keeps the lane groups of cards, the preview sheet and the count line’s File a seed',
    async (viewport) => {
      stubViewport(viewport);
      mockDesktop();
      const user = userEvent.setup();
      await renderSeeds();
      await screen.findByText('Scroll snaps to top');
      expect(document.querySelector('[data-slot="feed-table"]')).toBeNull();
      expect(groupHeadings()).toStrictEqual(['To triage 1', 'Ready to resolve 1', 'Promoted 1']);
      const countLine = document.querySelector('[data-slot="list-count"]')?.parentElement;
      expect(
        within(countLine as HTMLElement).getByRole('button', { name: 'File a seed' }),
      ).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Scroll snaps to top' }));
      await expect(
        screen.findByRole('dialog', { name: 'Scroll snaps to top' }),
      ).resolves.toBeDefined();
      expect(screen.queryByRole('complementary')).toBeNull();
    },
  );
});
