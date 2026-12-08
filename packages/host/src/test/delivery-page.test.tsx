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
import { createQueryClient } from '../api/query-client';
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
  vi.mocked(confirm).mockResolvedValue(deliveryPageFixture().decisions[0]!);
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
    delivery: { ...base.delivery, ...delivery },
  });
  const opened = await open();
  const title = await screen.findByRole('heading', { level: 1, name: 'Deliver the console' });
  return { ...opened, header: title.closest('header') as HTMLElement };
}

/** The status line's lead word inside the header, and the fill of the dot before it. */
function lead(header: HTMLElement, word: string) {
  const text = within(header).getByText(word, { selector: 'span' });
  const dot = text.parentElement?.querySelector('[aria-hidden]');
  return { dot, text };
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

const landedHistory = (to: 'landed' | 'abandoned') => [
  {
    at: new Date('2026-11-16T10:00:00Z'),
    from_value: 'agreed',
    kind: 'lifecycle' as const,
    reason: null,
    task: null,
    to_value: 'running',
  },
  {
    at: new Date('2026-11-16T11:30:00Z'),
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

test('a restored page read from before its journal size still opens (MMR-816)', async () => {
  const { journalSize: _size, ...stale } = deliveryPageFixture();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a snapshot in the old shape
  vi.mocked(deliveryPage).mockResolvedValue(stale as ConsoleOutput<'deliveryPage'>);
  await open();
  await screen.findByRole('heading', { level: 1, name: 'Deliver the console' });
  // Its creation, the carried note, and the carried decision.
  expect(screen.getByRole('tab', { name: /^Journal/ })).toHaveTextContent('Journal 3');
});

describe('the status line', () => {
  it('under a stop reads Stopped with the attention dot, then Delivery and the ID', async () => {
    const { header } = await openWith({ hold: 'stopped', lifecycle: 'running' });
    const { dot } = lead(header, 'Stopped');
    expect(dot).toHaveClass('bg-attention');
    expect(within(header).getByText('Delivery')).toBeInTheDocument();
    expect(within(header).getByText('MMR-d3')).toBeInTheDocument();
    expect(within(header).queryByText('Running')).toBeNull();
  });

  it('under a pause reads Paused with the parked dot, not the lifecycle', async () => {
    const { header } = await openWith({ hold: 'paused', lifecycle: 'running' });
    expect(lead(header, 'Paused').dot).toHaveClass('bg-status-parked');
    expect(within(header).queryByText('Running')).toBeNull();
  });

  it.each([
    ['agreed', 'Agreed', 'bg-status-ready'],
    ['running', 'Running', 'bg-status-in-progress'],
    ['landed', 'Landed', 'bg-status-done'],
    ['abandoned', 'Abandoned', 'bg-status-abandoned'],
  ] as const)('with no hold, a %s delivery reads its lifecycle', async (lifecycle, word, hue) => {
    const { header } = await openWith({ hold: 'none', hold_reason: null, lifecycle });
    expect(lead(header, word).dot).toHaveClass(hue);
  });
});

describe('the run strip', () => {
  it('sits in the header, its time against the budget and its members counted done alone with staged in the legend', async () => {
    const { header } = await openWith(
      { hold: 'none', hold_reason: null },
      {
        members: [
          engineTask({ id: 'MMR-3', status: 'done', title: 'Build the page' }),
          engineTask({ id: 'MMR-5', status: 'staged', title: 'Write the tests' }),
          engineTask({ id: 'MMR-6', status: 'in_progress', title: 'Draw the strip' }),
        ],
      },
    );
    const strip = within(header).getByRole('group', { name: 'Run progress' });
    expect(strip).toHaveTextContent('42 min of 2 h');
    expect(strip).toHaveTextContent('1 of 3 done');
    const legend = within(strip).getByRole('list', { name: 'Members by status' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toStrictEqual(['1 done', '1 staged', '1 in progress']);
  });

  it('says a hold after the budget', async () => {
    const { header } = await openWith({ hold: 'paused' });
    expect(within(header).getByRole('group', { name: 'Run progress' })).toHaveTextContent(
      '42 min of 2 h, paused',
    );
  });

  it('keeps the time a run that is over took, and when it ended', async () => {
    const { header } = await openWith({
      elapsed_minutes: 5000,
      history: landedHistory('landed'),
      hold: 'none',
      lifecycle: 'landed',
    });
    const strip = within(header).getByRole('group', { name: 'Run progress' });
    expect(strip).toHaveTextContent('1 h 30 min of 2 h');
    expect(strip).toHaveTextContent(/Landed (16 November, )?\d\d:30/);
  });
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

  it('hands focus to More when Clear stop leaves the header', async () => {
    await openWith({ hold: 'stopped' });
    const base = deliveryPageFixture();
    // The stop clears: the next read has no hold, so the main action goes away.
    vi.mocked(deliveryPage).mockResolvedValue({
      ...base,
      delivery: { ...base.delivery, hold: 'none', hold_reason: null },
    });
    const clear = screen.getByRole('button', { name: 'Clear stop' });
    clear.focus();
    fireEvent.click(clear);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear stop' })).toBeNull());
    expect(screen.getByRole('button', { name: /^More/ })).toHaveFocus();
  });

  it('gives focus back to Resume once a refused resume can be retried', async () => {
    await openWith({ hold: 'paused' });
    vi.mocked(deliveryUnpark).mockRejectedValueOnce(new Error('MMR-d3 is landed'));
    const resume = screen.getByRole('button', { name: 'Resume' });
    resume.focus();
    fireEvent.click(resume);
    // A browser drops focus from a button that disables under it while its write runs.
    resume.blur();
    await waitFor(() => expect(deliveryUnpark).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resume' })).toHaveFocus());
  });

  it('hands focus to More when a refused resume leaves a different main action', async () => {
    await openWith({ hold: 'paused' });
    const base = deliveryPageFixture();
    vi.mocked(deliveryUnpark).mockRejectedValueOnce(new Error('MMR-d3 is stopped'));
    // The refusal's refetch finds the run stopped: the same button now offers Clear stop.
    vi.mocked(deliveryPage).mockResolvedValue({
      ...base,
      delivery: { ...base.delivery, hold: 'stopped' },
    });
    const resume = screen.getByRole('button', { name: 'Resume' });
    resume.focus();
    fireEvent.click(resume);
    resume.blur();
    await screen.findByRole('button', { name: 'Clear stop' });
    await waitFor(() => expect(screen.getByRole('button', { name: /^More/ })).toHaveFocus());
  });

  it('leaves focus where the operator moved it while a refused resume ran', async () => {
    await openWith({ hold: 'paused' });
    vi.mocked(deliveryUnpark).mockRejectedValueOnce(new Error('MMR-d3 is landed'));
    const resume = screen.getByRole('button', { name: 'Resume' });
    resume.focus();
    fireEvent.click(resume);
    const journal = screen.getByRole('tab', { name: /^Journal/ });
    journal.focus();
    await waitFor(() => expect(deliveryUnpark).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled());
    expect(journal).toHaveFocus();
  });

  it('waits out an offline spell before giving a refused resume its focus back', async () => {
    const { qc } = await openWith({ hold: 'paused' });
    const write = Promise.withResolvers<never>();
    vi.mocked(deliveryUnpark).mockReturnValueOnce(write.promise);
    const resume = screen.getByRole('button', { name: 'Resume' });
    resume.focus();
    fireEvent.click(resume);
    resume.blur();
    // The host stops answering while the write is out: the page reads offline.
    const good = vi.mocked(deliveryPage).getMockImplementation();
    vi.mocked(deliveryPage).mockRejectedValue(new Error('Offline'));
    await qc.invalidateQueries({ queryKey: ['nodes'] });
    await screen.findByText(/Offline — last synced/);
    write.reject(new Error('unreachable'));
    await waitFor(() => expect(deliveryUnpark).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resume' })).toBeDisabled());
    expect(document.body).toHaveFocus();
    // The host answers again: the button is enabled, and focus goes back to it.
    vi.mocked(deliveryPage).mockImplementation(good ?? (() => Promise.reject(new Error('unset'))));
    await qc.invalidateQueries({ queryKey: ['nodes'] });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resume' })).toHaveFocus());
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
    ).toBeDisabled();
  });
});

/** A seed follow-up row with no checklist, in its lifecycle `status`. */
const seedFollowUp = (seq: number, status: string, title: string) => ({
  id: `MMR-s${String(seq)}`,
  items: [],
  status,
  title,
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

  // A seed's `new` and `parked` are lifecycle words that a task status shares; they draw no dot.
  it('a seed follow-up reads its lane in the seed page’s words with no status dot, even new or parked', async () => {
    await openWith(
      {},
      {
        followUps: [
          seedFollowUp(5, 'new', 'Fresh idea'),
          seedFollowUp(6, 'parked', 'Later idea'),
          seedFollowUp(7, 'promoted', 'Taken up'),
        ],
      },
    );
    const followUps = await screen.findByRole('region', { name: /^Follow-ups/ });
    for (const [title, word, href] of [
      ['Fresh idea', 'Untriaged', '/p/MMR/s5'],
      ['Later idea', 'Parked', '/p/MMR/s6'],
      ['Taken up', 'Promoted', '/p/MMR/s7'],
    ] as const) {
      const row = within(followUps).getByRole('link', { name: new RegExp(title) });
      expect(row).toHaveAttribute('href', href);
      expect(row).toHaveTextContent(word);
      expect(row.querySelector('.rounded-full')).toBeNull();
    }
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

  // A failed refresh over loaded rows reads as the page's offline state, as any console read does.
  it('Journal marks its rows stale when a refresh of them fails, and holds the verbs', async () => {
    const { qc } = await openWith({ hold: 'stopped' });
    fireEvent.click(screen.getByRole('tab', { name: /^Journal/ }));
    await expect(screen.findByText('Stopped for your call')).resolves.toBeInTheDocument();
    expect(screen.queryByText(/Offline — last synced/)).toBeNull();

    vi.mocked(deliveryJournal).mockRejectedValue(new ApiError('unreachable', 500));
    await qc.invalidateQueries({ queryKey: ['nodes', 'delivery-journal', 'MMR-d3'] });

    await expect(screen.findByText(/Offline — last synced/)).resolves.toBeInTheDocument();
    expect(screen.getByText('Stopped for your call')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear stop' })).toBeDisabled();
  });

  // V816-2: a first Journal read that fails shows its own line and leaves the page online.
  it('Journal says a first read failed without calling the page offline', async () => {
    vi.mocked(deliveryJournal).mockRejectedValue(new ApiError('unreachable', 500));
    await openWith({});
    fireEvent.click(screen.getByRole('tab', { name: /^Journal/ }));
    await expect(screen.findByText('Couldn’t load the journal.')).resolves.toBeInTheDocument();
    expect(screen.queryByText(/Offline — last synced/)).toBeNull();
  });

  it('Journal keeps a decision once it is settled, and the title of a task that left', async () => {
    const page = deliveryPageFixture();
    const settled = { ...page.decisions[0]!, lifecycle: 'confirmed' as const };
    vi.mocked(deliveryJournal).mockResolvedValue({
      decided: [settled],
      journal: [],
      titles: [{ id: 'MMR-777', title: 'Left early' }],
      transitions: [],
    });
    await openWith(
      {
        history: [
          {
            at: DELIVERY_AT,
            from_value: null,
            kind: 'member',
            reason: null,
            task: 'MMR-777',
            to_value: 'joined',
          },
        ],
      },
      { decisions: [], journalSize: { decisions: 1, history: 1, notes: 0, transitions: 0 } },
    );
    fireEvent.click(screen.getByRole('tab', { name: /^Journal/ }));
    await expect(screen.findByText('Keep the rail?')).resolves.toBeInTheDocument();
    expect(screen.getByText('Decided')).toBeInTheDocument();
    expect(screen.getByText('Joined').closest('p')).toHaveTextContent('Joined MMR-777 Left early');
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

  // A member's abandon reads once, with its reason; the tab counts the rows the Journal shows.
  it('Journal shows an abandoned member once with its reason, and the tab counts that one row', async () => {
    const own = journalFixture();
    const member = (to: 'joined' | 'abandoned', n: number) => ({
      at: minutes(n),
      from_value: null,
      kind: 'member' as const,
      reason: null,
      task: 'MMR-3',
      to_value: to,
    });
    vi.mocked(deliveryJournal).mockResolvedValue({
      ...own,
      decided: [],
      journal: [],
      transitions: [
        {
          at: minutes(2),
          from: 'in_progress',
          kind: 'lifecycle',
          reason: 'not needed',
          task: 'MMR-3',
          to: 'abandoned',
        },
      ],
    });
    await openWith(
      { history: [member('joined', 1), member('abandoned', 2)] },
      { journalSize: { decisions: 0, history: 1, notes: 0, transitions: 1 } },
    );
    // Its creation, the join, and the abandon.
    fireEvent.click(screen.getByRole('tab', { name: 'Journal 3' }));
    const abandoned = await screen.findAllByText('Abandoned');
    expect(abandoned).toHaveLength(1);
    expect(abandoned[0]?.closest('p')).toHaveTextContent(
      'Abandoned MMR-3 Build the page — not needed',
    );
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
  ]);
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/2');
  const tab = await screen.findByRole('tab', { name: 'Deliveries 1' });
  expect(screen.getAllByRole('tab').map((each) => each.textContent?.trim())).toStrictEqual([
    'Work',
    'Deliveries 1',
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
  expect(within(cards).getByText('stopped')).toBeInTheDocument();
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

// A delivery may name no tasks, so a phase with none can still have a live one.
test('a phase with no tasks opens on its Deliveries, with no Work', async () => {
  const page = deliveryPageFixture();
  serveNodes({ nodes: [{ ...page.phase, distribution: {} }] });
  vi.mocked(phaseDeliveries).mockResolvedValue([{ delivery: page.delivery, members: [] }]);
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/2');
  await screen.findByRole('tab', { name: 'Deliveries 1', selected: true });
  expect(screen.queryByRole('tab', { name: 'Work' })).toBeNull();
  await waitFor(() => expect(router.state.location.searchStr).toBe('?tab=deliveries'));
});

test('a URL naming Deliveries on a phase with none falls to Work and is replaced', async () => {
  const page = deliveryPageFixture();
  serveNodes({ nodes: [page.phase] });
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/2?tab=deliveries');
  await screen.findByRole('tab', { name: 'Work', selected: true });
  expect(screen.queryByRole('tab', { name: /Deliveries/ })).toBeNull();
  await waitFor(() => expect(router.state.location.searchStr).toBe(''));
  expect(router.history).toHaveLength(1);
});

// A failed read cannot say whether a delivery is live, so the tab stays to say it failed.
test('keeps the Deliveries tab its URL names when the delivery read fails, and says so', async () => {
  const page = deliveryPageFixture();
  serveNodes({ nodes: [page.phase] });
  vi.mocked(phaseDeliveries).mockRejectedValue(new Error('host down'));
  await renderRoute(
    consoleRoutes,
    '/p/MMR/2?tab=deliveries',
    new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  await screen.findByRole('tab', { name: 'Deliveries', selected: true });
  await expect(screen.findByText('Couldn’t load deliveries.')).resolves.toBeInTheDocument();
  // The tab's own read retries once on mount, and the tab holds through it.
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(vi.mocked(phaseDeliveries).mock.calls.length).toBeLessThanOrEqual(2);
});

// A cached empty list may predate a delivery agreed since; only a current read settles the URL.
test('keeps the URL until the phase’s delivery read is current', async () => {
  const page = deliveryPageFixture();
  serveNodes({ nodes: [{ ...page.phase, distribution: {} }] });
  const answer = Promise.withResolvers<Awaited<ReturnType<typeof phaseDeliveries>>>();
  vi.mocked(phaseDeliveries).mockReturnValue(answer.promise);
  const client = createQueryClient();
  client.setQueryData(['nodes', 'deliveries', 'MMR-2'], [], { updatedAt: Date.now() - 12_000 });
  const { router } = await renderRoute(consoleRoutes, '/p/MMR/2', client);
  await screen.findByRole('tab', { name: 'Details', selected: true });
  await waitFor(() => expect(phaseDeliveries).toHaveBeenCalled());
  expect(router.state.location.searchStr).toBe('');
  answer.resolve([
    { delivery: { ...page.delivery, hold: 'none', lifecycle: 'agreed' }, members: [] },
  ]);
  await screen.findByRole('tab', { name: 'Deliveries 1', selected: true });
  await waitFor(() => expect(router.state.location.searchStr).toBe('?tab=deliveries'));
});
