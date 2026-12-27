// Pending-write gates need manually controlled server promises.
// oxlint-disable promise/avoid-new
import type { ConsoleOutput } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, within, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../api/errors';
import {
  confirm,
  overturn,
  deliveryUnblock,
  deliveryUnpark,
  deliveryPark,
  deliveryAbandon,
} from '../api/fns/deliveries';
import { deliveryJournal, deliveryPage, phaseDeliveries } from '../api/fns/views';
import { browserTimeZone } from '../api/queries';
import { shippedTime } from '../lib/work-page';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { DELIVERY_AT, deliveryPageFixture } from './delivery-fixtures';
import { engineProject } from './engine-fixtures';
import { engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { engineReview, stripRow } from './views-fixtures';
import { serveViews } from './views-fns';

vi.mock('../api/fns/deliveries');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/views');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

/** The Journal tab's own read: the whole journal, every decision, and the named tasks' titles. */
function journalFixture(): ConsoleOutput<'deliveryJournal'> {
  const page = deliveryPageFixture();
  return {
    decided: page.decisions,
    journal: page.journal,
    titles: [{ id: 'MMR-3', title: 'Build the page' }],
    transitions: [],
  };
}
/** The instant `n` minutes after the fixture's delivery time. */
function minutes(n: number): Date {
  return new Date(DELIVERY_AT.getTime() + n * 60_000);
}

/** MMR-3's lifecycle row from `from` to `to`, `n` minutes after the fixture's delivery time. */
function change(n: number, from: string, to: string) {
  return { at: minutes(n), from, kind: 'lifecycle' as const, reason: null, task: 'MMR-3', to };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(DELIVERY_AT);
  vi.mocked(confirm).mockResolvedValue({
    record: deliveryPageFixture().decisions[0]!,
    wake: { state: 'sent' },
  });
  vi.mocked(overturn).mockResolvedValue({
    record: deliveryPageFixture().decisions[0]!,
    wake: { state: 'sent' },
  });
  for (const fn of [deliveryUnblock, deliveryUnpark, deliveryPark, deliveryAbandon]) {
    vi.mocked(fn).mockResolvedValue({
      record: deliveryPageFixture().delivery,
      wake: { state: 'sent' },
    });
  }
  serveViews();
  serveShell({ projects: [engineProject({ id: 'MMR', title: 'Mimir' })] });
  vi.mocked(deliveryPage).mockResolvedValue(deliveryPageFixture());
  vi.mocked(deliveryJournal).mockResolvedValue(journalFixture());
  vi.mocked(phaseDeliveries).mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const open = async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { ...(await renderRoute(consoleRoutes, '/p/MMR/d3', qc)), qc };
};

/** The review report with this delivery's stop and its open decision in Needs you. */
function reviewWithStop(page: ConsoleOutput<'deliveryPage'>) {
  const d = page.delivery;
  return engineReview({
    needsYou: [
      {
        project: { key: 'MMR', name: 'Mimir' },
        rows: [
          {
            delivery: {
              hold_reason: d.hold_reason,
              id: d.id,
              lifecycle: d.lifecycle,
              phase: d.phase,
              project: d.project_key,
              seq: d.seq,
              title: d.title,
              updated_at: d.updated_at,
            },
            kind: 'delivery',
          },
          { decision: page.decisions[0]!, kind: 'decision', workBuiltOnIt: true },
        ],
      },
    ],
    projects: [stripRow({ key: 'MMR', name: 'Mimir' }, { needsYou: 2 })],
    queue: [
      { id: d.id, kind: 'delivery' },
      { id: 'MMR-q1', kind: 'decision' },
    ],
  });
}

/** Serve the page with the delivery changed by `delivery`, and open it. */
async function openWith(
  delivery: Partial<ConsoleOutput<'deliveryPage'>['delivery']>,
  page: Partial<ConsoleOutput<'deliveryPage'>> = {},
) {
  const base = deliveryPageFixture();
  vi.mocked(deliveryPage).mockResolvedValue({
    ...base,
    ...page,
    delivery: {
      ...base.delivery,
      block_owner: (delivery.hold ?? base.delivery.hold) === 'stopped' ? 'you' : null,
      ...delivery,
    },
  });
  const opened = await open();
  const title = await screen.findByRole('heading', { level: 1, name: 'Deliver the console' });
  return { ...opened, header: title.closest('header') as HTMLElement };
}

/**
 * Open the header's More (a bottom sheet on a phone) and list its rows,
 * separators as `—`; the sheet's Cancel and the separator before it left off.
 */
async function moreRows() {
  fireEvent.click(await screen.findByRole('button', { name: /^More/ }));
  const sheet = await screen.findByRole('dialog');
  return [...sheet.querySelectorAll('button, [data-slot="separator"], [role="separator"]')]
    .map((el) => (el.tagName === 'BUTTON' ? (el.textContent ?? '') : '—'))
    .filter((row) => row !== 'Cancel')
    .slice(0, -1);
}

/** A state mark's shape and family, from the mark an element holds. */
function markIn(el: Element | null | undefined) {
  const mark = el?.querySelector('[data-slot="state-mark"]');
  return [mark?.getAttribute('data-shape'), mark?.getAttribute('data-family')];
}

/** A hold row: the stop `owner` can clear, `n` minutes after the fixture's delivery time. */
function stop(n: number, owner: 'you' | 'others' | null, reason: string) {
  return {
    at: minutes(n),
    block_owner: owner,
    caller: null,
    from_value: 'none',
    kind: 'hold' as const,
    reason,
    task: null,
    to_value: 'stopped',
  };
}

const landedHistory = (to: 'landed' | 'abandoned') => [
  {
    at: new Date('2026-11-16T10:00:00Z'),
    block_owner: null,
    caller: null,
    from_value: 'agreed',
    kind: 'lifecycle' as const,
    reason: null,
    task: null,
    to_value: 'running',
  },
  {
    at: new Date('2026-11-16T11:30:00Z'),
    block_owner: null,
    caller: null,
    from_value: 'milestone',
    kind: 'lifecycle' as const,
    reason: null,
    task: null,
    to_value: to,
  },
];

test('opens on the record header and tabs in the page column, with no rail', async () => {
  // The page read carries the journal's newest five; its size counts the whole Journal.
  await openWith({}, { journalSize: { decisions: 2, history: 0, notes: 7, transitions: 0 } });
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toStrictEqual([
    'Work',
    'Tasks 1',
    // Its creation, 7 notes, and 2 decisions; the journal itself is not read yet.
    'Journal 10',
    'Details',
  ]);
  expect(deliveryJournal).not.toHaveBeenCalled();
  const trail = screen.getByRole('navigation', { name: 'Ancestors' });
  expect(within(trail).getByRole('link', { name: 'Console phase' })).toHaveAttribute(
    'href',
    '/p/MMR/2',
  );
});

describe('the actions', () => {
  it('a stop makes Clear stop the main action, which clears it once', async () => {
    await openWith({ hold: 'stopped' });
    const clear = screen.getByRole('button', { name: 'Clear stop' });
    fireEvent.click(clear);
    fireEvent.click(clear);
    await waitFor(() => expect(deliveryUnblock).toHaveBeenCalledTimes(1));
    expect(vi.mocked(deliveryUnblock).mock.calls[0]?.[0].data).toMatchObject({ id: 'MMR-d3' });
    await expect(moreRows()).resolves.toStrictEqual(['Copy link', '—', 'Abandon…']);
  });

  it('a pause makes Resume the main action', async () => {
    await openWith({ hold: 'paused' });
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(deliveryUnpark).toHaveBeenCalledTimes(1));
    await expect(moreRows()).resolves.toStrictEqual(['Copy link', '—', 'Abandon…']);
  });

  it('a running delivery has no main action; More holds Pause…, Copy link, then Abandon…', async () => {
    await openWith({ hold: 'none', hold_reason: null });
    expect(screen.queryByRole('button', { name: 'Clear stop' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    await expect(moreRows()).resolves.toStrictEqual(['Pause…', '—', 'Copy link', '—', 'Abandon…']);
  });

  it('a landed delivery offers only Copy link', async () => {
    await openWith({ history: landedHistory('landed'), hold: 'none', lifecycle: 'landed' });
    await expect(moreRows()).resolves.toStrictEqual(['Copy link']);
  });

  it('Pause… asks for a reason and pauses with it', async () => {
    await openWith({ hold: 'none', hold_reason: null });
    await moreRows();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pause…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause MMR-d3' });
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Lunch' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pause delivery' }));
    await waitFor(() => expect(deliveryPark).toHaveBeenCalledTimes(1));
    expect(vi.mocked(deliveryPark).mock.calls[0]?.[0].data).toMatchObject({
      id: 'MMR-d3',
      reason: 'Lunch',
    });
  });

  it('offline disables the main action and More’s verbs', async () => {
    const { qc } = await openWith({ hold: 'stopped' });
    // An errored read over loaded data is the console's offline signal.
    vi.mocked(deliveryPage).mockRejectedValue(new Error('Offline'));
    await qc.invalidateQueries({ queryKey: ['nodes'] });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clear stop' })).toBeDisabled());
    await moreRows();
    expect(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Abandon…' }),
    ).toHaveAttribute('aria-disabled', 'true');
  });
});

// The type allows a stop with no owner; it reads as one on the operator.
describe.each([
  { family: 'violet', owner: 'you', word: 'Stopped' },
  { family: 'amber', owner: 'others', word: 'Waiting on others' },
  { family: 'violet', owner: null, word: 'Stopped' },
] as const)('a stop whose owner is $owner', ({ family, owner, word }) => {
  it(`reads ${word} in ${family} on the status line, the time bar, and the banner`, async () => {
    const { header } = await openWith({ block_owner: owner, hold: 'stopped' });
    const status = within(header).getByText(word, { exact: true });
    expect(markIn(status.parentElement)).toStrictEqual(['bars', family]);
    const strip = within(header).getByRole('group', { name: 'Run progress' });
    expect(strip).toHaveTextContent(`42 min of 2 h, ${word.toLowerCase()}`);
    expect(strip.querySelector('[data-slot="time-bar"] > div')).toHaveAttribute(
      'data-family',
      family,
    );
    const banner = screen.getByRole('region', { name: word });
    expect(markIn(banner)).toStrictEqual(['bars', family]);
    // Only what needs the operator takes the attention edge.
    expect(banner.classList.contains('border-attention/35')).toBe(family === 'violet');
    expect(within(header).getByRole('button', { name: 'Clear stop' })).toBeEnabled();
  });
});

describe('the tabs', () => {
  it('Work leads with the stop’s banner and reason, then Needs you, Now, and the follow-ups with their items', async () => {
    serveBrowse();
    serveViews({ review: reviewWithStop(deliveryPageFixture()) });
    await openWith({ hold: 'stopped' });
    const banner = screen.getByRole('region', { name: 'Stopped' });
    expect(banner).toHaveTextContent('Decision cap reached');
    expect(banner).toHaveClass('border-attention/35');
    const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
    expect(needsYou).toHaveTextContent('Decisions');
    expect(needsYou).toHaveTextContent('Stopped');
    expect(screen.getByRole('region', { name: /^Now/ })).toHaveTextContent('Build the page');
    const followUps = screen.getByRole('region', { name: /^Follow-ups/ });
    expect(within(followUps).getByRole('link', { name: /Clean up/ })).toHaveAttribute(
      'href',
      '/p/MMR/4',
    );
    expect(followUps).toHaveTextContent('Remove fixtures');
  });

  it('Work’s decisions card says when the run is at its milestone', async () => {
    serveBrowse();
    const review = reviewWithStop(deliveryPageFixture());
    const set = { id: 'MMR-d3', kind: 'delivery' } as const;
    serveViews({
      review: {
        ...review,
        needsYouFacts: {
          ...review.needsYouFacts,
          bundles: [{ atMilestone: true, set, tasks: ['MMR-5'] }],
        },
      },
    });
    await openWith({ lifecycle: 'milestone' });
    const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
    expect(needsYou).toHaveTextContent('At milestone. 1 open decision across 1 task.');
  });

  it('Work’s decisions card opens the walkthrough', async () => {
    serveBrowse();
    serveViews({ review: reviewWithStop(deliveryPageFixture()) });
    stubViewport('desktop');
    const { router } = await openWith({ hold: 'stopped' });
    const needsYou = await screen.findByRole('region', { name: /^Needs you/ });
    fireEvent.click(within(needsYou).getByRole('button', { name: /Review 1 decision/ }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ mode: 'decisions' }));
  });

  it('Tasks folds the members by status, the open statuses open and the finished closed', async () => {
    const { router } = await openWith(
      {},
      {
        members: [
          engineTask({ id: 'MMR-3', status: 'ready', title: 'Build the page' }),
          engineTask({ id: 'MMR-5', status: 'done', title: 'Write the tests' }),
        ],
      },
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Tasks 2' }));
    await waitFor(() => expect(router.state.location.searchStr).toBe('?tab=tasks'));
    const ready = await screen.findByRole('button', { name: /^Ready/ });
    expect(ready).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: /Build the page/ })).toHaveAttribute(
      'href',
      '/p/MMR/3',
    );
    expect(screen.getByRole('button', { name: /^Done/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('Journal folds the run by day: its events, its decisions, and its notes as cards', async () => {
    await renderRoute(
      consoleRoutes,
      '/p/MMR/d3?tab=journal',
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    await screen.findByRole('tab', { name: /^Journal/, selected: true });
    await expect(screen.findByText('Stopped for your call')).resolves.toBeInTheDocument();
    expect(screen.getByText('Decided')).toBeInTheDocument();
    expect(screen.getByText('Keep the rail?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'MMR-a1' })).toHaveAttribute('href', '/p/MMR/a1');
  });

  // The page read polls on every tab, so the whole journal is read by the Journal tab alone.
  it('Journal reads the whole journal only once its tab opens', async () => {
    const { router } = await openWith({});
    expect(deliveryJournal).not.toHaveBeenCalled();
    // The Journal's own read holds an older note the page read's capped preview does not.
    const own = journalFixture();
    vi.mocked(deliveryJournal).mockResolvedValue({
      ...own,
      journal: [
        ...own.journal,
        { at: new Date(DELIVERY_AT.getTime() - 60_000), content: 'An older note', number: 0 },
      ],
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Journal 3' }));
    await waitFor(() => expect(router.state.location.searchStr).toBe('?tab=journal'));
    await expect(screen.findByText('An older note')).resolves.toBeInTheDocument();
    expect(screen.getByText('Stopped for your call')).toBeInTheDocument();
    expect(deliveryJournal).toHaveBeenCalledWith({ data: { id: 'MMR-d3' } });
  });

  // The thread's top hairline closes off what sits above the days, so a Journal
  // with nothing above them draws only the tab row's rule (MMR-847).
  it.each([
    { artifacts: [], rules: 0, what: 'no frozen journal' },
    { artifacts: ['MMR-a1'], rules: 1, what: 'a frozen journal' },
  ])('Journal with $what draws $rules hairline above its days', async ({ artifacts, rules }) => {
    await openWith({ journal: { artifacts, scratchpad: null } });
    fireEvent.click(screen.getByRole('tab', { name: /^Journal/ }));
    await screen.findByText('Stopped for your call');
    const panel = screen.getByRole('tabpanel');
    expect(panel.querySelectorAll('.border-t.border-line')).toHaveLength(rules);
  });

  // MMR-822: the Journal reads each member's start, submit, stage, and done, each at its time.
  it('Journal shows a member’s status changes with their times, and the tab counts them', async () => {
    const own = journalFixture();
    vi.mocked(deliveryJournal).mockResolvedValue({
      ...own,
      transitions: [
        change(1, 'todo', 'in_progress'),
        change(2, 'in_progress', 'under_review'),
        change(3, 'under_review', 'staged'),
        change(4, 'staged', 'done'),
      ],
    });
    await openWith({}, { journalSize: { decisions: 1, history: 0, notes: 1, transitions: 4 } });
    // Its creation, a note, a decision, and the four changes.
    fireEvent.click(screen.getByRole('tab', { name: 'Journal 7' }));
    const zone = browserTimeZone();
    for (const [word, n] of [
      ['Started', 1],
      ['Submitted for review', 2],
      ['Staged', 3],
      ['Completed', 4],
    ] as const) {
      const words = (await screen.findByText(word)).closest('p');
      expect(words).toHaveTextContent(`${word} MMR-3 Build the page`);
      // The event's time at the right of its words.
      expect(words?.parentElement?.nextElementSibling).toHaveTextContent(
        shippedTime(minutes(n), zone),
      );
    }
  });

  it('Journal reads each stop by the owner its row records', async () => {
    await openWith({
      history: [
        stop(1, 'others', 'Vendor outage'),
        stop(2, 'you', 'Pick a name'),
        stop(3, null, 'Before owners'),
      ],
      hold: 'none',
      hold_reason: null,
    });
    fireEvent.click(screen.getByRole('tab', { name: /^Journal/ }));
    await screen.findByText(/Vendor outage/);
    const panel = screen.getByRole('tabpanel');
    for (const [reason, word, family] of [
      ['Vendor outage', 'Waiting on others', 'amber'],
      ['Pick a name', 'Stopped', 'violet'],
      ['Before owners', 'Stopped', 'violet'],
    ] as const) {
      const row = within(panel).getByText(new RegExp(reason)).closest('li');
      expect(row).toHaveTextContent(`${word} — ${reason}`);
      expect(markIn(row)).toStrictEqual(['bars', family]);
    }
  });

  it('Details holds the run’s facts, then its known limitations and declined findings', async () => {
    await renderRoute(
      consoleRoutes,
      '/p/MMR/d3?tab=details',
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    const run = await screen.findByRole('region', { name: 'Run' });
    expect(within(run).getByText('delivery/console')).toBeInTheDocument();
    expect(within(run).getByRole('link', { name: /pull\/1|PR/ })).toHaveAttribute(
      'href',
      'https://example.com/pull/1',
    );
    expect(within(run).getByText('Thread').nextElementSibling).toHaveTextContent('None');
    expect(screen.getByRole('region', { name: /^Known limitations/ })).toHaveTextContent(
      'No offline edits',
    );
    expect(screen.getByRole('region', { name: /^Declined findings/ })).toHaveTextContent(
      'Motion is unnecessary',
    );
  });

  it('a run with no members has no Tasks tab, and its strip says so', async () => {
    const { header } = await openWith({ members: [] }, { members: [], now: [] });
    expect(screen.queryByRole('tab', { name: /^Tasks/ })).toBeNull();
    expect(within(header).getByRole('group', { name: 'Run progress' })).toHaveTextContent(
      'No tasks in this run yet',
    );
  });
});

test('redirects leading zeros to the canonical delivery address', async () => {
  const { router } = await renderRoute(consoleRoutes, '/p/mmr/D003');
  await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/d3'));
});

test('shows not found for an unknown delivery’s 404', async () => {
  vi.mocked(deliveryPage).mockRejectedValue(new ApiError('Missing', 404));
  await open();
  await expect(screen.findByText('No record MMR-d3.')).resolves.toBeInTheDocument();
});

test('lists the phase’s live deliveries on a Deliveries tab after Work, each card its dossier’s link', async () => {
  const page = deliveryPageFixture();
  serveNodes({ nodes: [page.phase] });
  vi.mocked(phaseDeliveries).mockResolvedValue([
    { delivery: page.delivery, members: page.members },
    {
      delivery: { ...page.delivery, block_owner: 'others', id: 'MMR-d4', title: 'Import pipeline' },
      members: [],
    },
  ]);
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/2');
  const tab = await screen.findByRole('tab', { name: 'Deliveries 2' });
  expect(screen.getAllByRole('tab').map((each) => each.textContent?.trim())).toStrictEqual([
    'Work',
    'Deliveries 2',
    'Details',
    expect.stringMatching(/^Timeline/),
  ]);
  // Work holds the scoped sections; the deliveries are on their own tab.
  expect(screen.queryByRole('list', { name: 'Live deliveries' })).toBeNull();

  fireEvent.click(tab);

  const cards = await screen.findByRole('list', { name: 'Live deliveries' });
  expect(router.state.location.searchStr).toBe('?tab=deliveries');
  const card = within(cards).getByRole('link', { name: /Deliver the console/ });
  expect(card).toHaveAttribute('href', '/p/MMR/d3');
  expect(card).toHaveClass('wrap-anywhere');
  expect(markIn(within(card).getByText('Stopped').parentElement)).toStrictEqual(['bars', 'violet']);
  const waiting = within(cards).getByRole('link', { name: /Import pipeline/ });
  expect(markIn(within(waiting).getByText('Waiting on others').parentElement)).toStrictEqual([
    'bars',
    'amber',
  ]);
  expect(within(cards).getByRole('img', { name: /1/ })).toBeInTheDocument();
});

test('opens the Deliveries tab its URL names', async () => {
  const page = deliveryPageFixture();
  serveNodes({ nodes: [page.phase] });
  vi.mocked(phaseDeliveries).mockResolvedValue([{ delivery: page.delivery, members: [] }]);
  await renderRoute(consoleRoutes, '/p/MMR/2?tab=deliveries');
  await screen.findByRole('tab', { name: 'Deliveries 1', selected: true });
  await expect(
    screen.findByRole('link', { name: /Deliver the console/ }),
  ).resolves.toBeInTheDocument();
});

test.each([
  [
    1,
    'No check covers this task against the rules as they are now. This doesn’t hold up the landing, but it’s best to check it before the merge.',
  ],
  [
    2,
    'No check covers these tasks against the rules as they are now. This doesn’t hold up the landing, but it’s best to check them before the merge.',
  ],
])(
  '%i staged tasks without a check are named with no cause and no promise to land',
  async (count, says) => {
    const read = deliveryPageFixture();
    // One was staged before the board had task checks, so no rule changed.
    read.delivery.rule_changes = [
      { rules: [], state: 'never_checked' as const, task: 'MMR-3' },
      { rules: [], state: 'never_checked' as const, task: 'MMR-5' },
    ].slice(0, count);
    vi.mocked(deliveryPage).mockResolvedValue(read);
    await open();
    const banner = await screen.findByRole('region', { name: /need(s)? a check$/u });
    expect(banner).toHaveTextContent(says);
    expect(within(banner).getAllByRole('link')[0]).toHaveTextContent('Not checked');
  },
);
