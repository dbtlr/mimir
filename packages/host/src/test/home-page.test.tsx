import type { EngineNode } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dismissInboxEntry, inboxPage } from '../api/fns/attention';
import { review } from '../api/fns/views';
import type { InboxPageRow, ReviewReport } from '../api/view-queries';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { INBOX_ROWS, serveInbox } from './inbox-fns';
import { blocked, decision, question, report, stopped } from './needs-you-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { failShellReads, serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import type { Viewport } from './viewport';
import {
  engineReview,
  nowRow as makeNowRow,
  shippedRow as makeShippedRow,
  stripRow,
  tagged,
} from './views-fixtures';
import { serveViews } from './views-fns';

/*
 * Home at `/`: one feed column of the page title and summary, Inbox as a deck
 * of the entries on the badge, Now as capped title cards, the Shipped summary,
 * and the spare-minute count rows, with no rail. The words are swept in
 * src/server/inbox-words.test.ts and home-summary.test.ts, the badge's number
 * across surfaces in badge-number.test.tsx, and focus in e2e/home-inbox.test.ts.
 */

vi.mock('../api/fns/attention');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../api/fns/deliveries');
const { toast } = vi.hoisted(() => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock('../components/patterns/notice', () => ({ NoticeHost: () => null, toast }));

// Monday 23 November 2026, 15:00 in New York, the tests' browser zone.
const NOW = Date.parse('2026-11-23T20:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW - m * 60_000);
const daysAgo = (d: number) => new Date(NOW - d * 24 * 60 * 60_000);

beforeEach(() => {
  serveBrowse();
  serveInbox({ rows: [] });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  // jsdom puts every control in one place, so a Dismiss would drop the next test's press as its second.
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

type Counts = Parameters<typeof stripRow>[1];

/** Home's three projects, each with the counts given for its key. */
const projectsWith = (counts: { MMR?: Counts; FLT?: Counts; LM?: Counts } = {}) => [
  stripRow({ key: 'MMR', name: 'Mimir' }, counts.MMR),
  stripRow({ key: 'FLT', name: 'Fleet' }, counts.FLT),
  stripRow({ key: 'LM', name: 'Loom CLI' }, counts.LM),
];

/** A task in Now, started `minutes` ago, tagged with its project as the review read tags it. */
const running = (id: string, minutes: number, extra: Partial<EngineNode> = {}) =>
  tagged(makeNowRow({ id, title: `Running ${id}`, ...extra }, { startedAt: minutesAgo(minutes) }));

const shipped = (id: string, at: Date, status: 'done' | 'abandoned' = 'done') =>
  tagged(makeShippedRow({ id, status, title: `Shipped ${id}` }, at));

/** Nine tasks in Now, most recently started first, as the report orders them. */
const NINE = Array.from({ length: 9 }, (_, index) =>
  running(`MMR-${String(700 + index)}`, (index + 1) * 10),
);

const kindRow = (kind: string) => INBOX_ROWS.find((row) => row.kind === kind)!;

/** The inbox behind `NEEDS`: the stop and the decisions are on the badge, the question is not. */
const ENTRIES: InboxPageRow[] = [
  {
    ...kindRow('delivery_stopped'),
    project: 'FLT',
    project_name: 'Fleet',
    subject: 'FLT-d2',
    title: 'Delivery FLT-d2',
  },
  { ...kindRow('decisions'), decisions: ['MMR-q1', 'MMR-q2'] },
  { ...kindRow('needs_answers'), subject: 'MMR-731', title: 'Task MMR-731' },
];

/** Three cards holding four records: a stop, a project's two decisions, and a question. */
const NEEDS = report(
  [stopped('FLT-d2'), decision('MMR-q1', {}), decision('MMR-q2', {}), question('MMR-731')],
  { names: { FLT: 'Fleet', LM: 'Loom CLI', MMR: 'Mimir' } },
);

/** A busy Home: what needs you, nine running, shipped work, and spare-minute work. */
function busy(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    ...NEEDS,
    now: NINE,
    projects: projectsWith({
      LM: { runnable: 1, waitingOnOthers: 1 },
      MMR: { findings: 2, goingCold: 1, toGroom: 3, untriaged: 2 },
    }),
    shipped: [
      shipped('MMR-1', minutesAgo(30)),
      shipped('MMR-2', daysAgo(1)),
      shipped('LM-3', daysAgo(2)),
      shipped('MMR-4', daysAgo(2), 'abandoned'),
    ],
    ...overrides,
  };
}

/** An empty Home: nothing needs you, runs, or shipped, and only some spare-minute work. */
function quiet(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return busy({
    needsYou: [],
    now: [],
    projects: projectsWith({ MMR: { untriaged: 1 } }),
    queue: [],
    shipped: [],
    ...overrides,
  });
}

/** Opens Home at `viewport`; the returned `resize` moves the viewport as a window resize does. */
async function openHome(
  served: ReviewReport,
  viewport: Viewport | number = 'desktop',
  { path = '/', rows = ENTRIES }: { path?: string; rows?: InboxPageRow[] } = {},
) {
  const resize = stubViewport(viewport);
  const views = serveViews({ review: served });
  const world = serveInbox({ rows });
  serveShell();
  // A fresh read, as the shell's polling keeps it: the focus queue fixes its list from one.
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000 } } });
  const view = await renderRoute(consoleRoutes, path, client);
  await screen.findByRole('heading', { level: 1 });
  return { ...view, client, resize, views, world };
}

const section = (name: RegExp) => screen.getByRole('region', { name });
const heads = () => screen.getAllByRole('heading', { level: 2 }).map((head) => head.textContent);

describe('Home at /', () => {
  it('leads with the day and one sentence, then Inbox, Now, Shipped, and the spare minute', async () => {
    await openHome(busy());

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Monday, 23 November');
    expect(
      screen.getByText(
        '2 entries in your inbox want attention. 9 tasks are running, and 3 have shipped this week.',
      ),
    ).toBeVisible();
    expect(heads()).toEqual([
      'Inbox 2 on your badge',
      'Now 6 of 9',
      'Shipped this week 3',
      'When you have a minute',
    ]);
  });

  it('has no rail, no project health strip, and See all on Inbox and a one-project Now', async () => {
    await openHome(busy());

    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Project health' })).toBeNull();
    const seeAll = screen.getAllByRole('link', { name: /^See all/ });
    expect(seeAll.map((link) => link.getAttribute('aria-label'))).toStrictEqual([
      'See all in Inbox',
      'See all in Now',
    ]);
    expect(seeAll[0]).toHaveAttribute('href', '/inbox');
    expect(seeAll[1]).toHaveAttribute('href', '/p/MMR/tasks?show=in-flight');
  });

  it.each<[Viewport, string, number]>([
    ['desktop', 'Now 6 of 9', 6],
    ['phone', 'Now 4 of 9', 4],
  ])('caps Now on a %s and counts what it shows of the whole', async (viewport, head, shown) => {
    await openHome(busy(), viewport);

    const now = section(/^Now/);
    expect(within(now).getByRole('heading', { level: 2 })).toHaveTextContent(head);
    const titles = within(now)
      .getAllByRole('button')
      .map((card) => card.textContent);
    expect(titles).toEqual(NINE.slice(0, shown).map((row) => row.task.title));
  });

  it.each<[number, number, string]>([
    [767, 9, 'Now 4 of 9'],
    [767, 5, 'Now 4 of 5'],
    [767, 4, 'Now 4'],
    [768, 9, 'Now 6 of 9'],
    [768, 7, 'Now 6 of 7'],
    [768, 6, 'Now 6'],
  ])(
    'caps Now at four below 768 and six from 768 (%ipx, %i running)',
    async (width, total, head) => {
      await openHome(busy({ now: NINE.slice(0, total) }), width);

      expect(within(section(/^Now/)).getByRole('heading', { level: 2 })).toHaveTextContent(head);
    },
  );

  it('counts Now plainly when every card shows', async () => {
    await openHome(busy({ now: NINE.slice(0, 3) }));

    expect(within(section(/^Now/)).getByRole('heading', { level: 2 })).toHaveTextContent('Now 3');
  });

  it('gives each Now card its status, ID, project, and age, and opens its preview on a tap', async () => {
    await openHome(busy({ now: [running('MMR-709', 12)] }));

    const card = screen.getByRole('button', { name: 'Running MMR-709' });
    expect(card).toHaveAccessibleDescription('In progress MMR-709 Mimir 12m');
    await userEvent.click(card);
    const preview = await screen.findByRole('dialog', { name: 'Running MMR-709' });
    expect(within(preview).getByRole('link', { name: 'Open MMR-709' })).toHaveAttribute(
      'href',
      '/p/MMR/709',
    );
    // No status sentence: the status line already gives the status and its age (MMR-873).
    expect(within(preview).queryByText(/Started .* ago\./u)).toBeNull();
  });

  it('summarises the shipped week by day and by project, each project a door to its finished week', async () => {
    await openHome(busy());

    const week = section(/^Shipped this week/);
    expect(within(week).getByRole('img')).toHaveAccessibleName(
      'Shipped each day for the last 7 days: Tuesday 0, Wednesday 0, Thursday 0, Friday 0, Saturday 1, Sunday 1, and 1 so far today.',
    );
    const rows = within(
      within(week).getByRole('list', { name: 'Shipped by project' }),
    ).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(['MMR Mimir 2', 'LM Loom CLI 1']);
    expect(
      within(week)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/p/MMR/tasks?show=shipped-week', '/p/LM/tasks?show=shipped-week']);
  });

  it('puts a shipped task on the day it finished in the browser’s zone', async () => {
    // 23:50 on Sunday in New York is 04:50 on Monday in UTC.
    await openHome(busy({ shipped: [shipped('MMR-1', new Date('2026-11-23T04:50:00.000Z'))] }));

    expect(within(section(/^Shipped this week/)).getByRole('img')).toHaveAccessibleName(
      'Shipped each day for the last 7 days: Tuesday 0, Wednesday 0, Thursday 0, Friday 0, Saturday 0, Sunday 1, and 0 so far today.',
    );
  });

  it('hides Shipped when nothing shipped this week', async () => {
    await openHome(busy({ shipped: [shipped('MMR-4', daysAgo(1), 'abandoned')] }));

    expect(screen.queryByRole('region', { name: /^Shipped/ })).toBeNull();
  });

  it('counts the spare-minute work, led by the door to what needs you, each row but Doctor findings opening its one project’s list, named by its key', async () => {
    await openHome(busy());

    const spare = section(/^When you have a minute/);
    const rows = within(spare).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Everything that needs you 3',
      'MMR To groom 3',
      'MMR Seeds to triage 2',
      'LM Ready to start 1',
      'MMR Going cold 1',
      'LM Waiting on others 1',
      'Doctor findings 2',
    ]);
    expect(
      within(spare)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Everything that needs you 3', '/needs-you'],
      ['MMR To groom 3', '/p/MMR/tasks?show=to-groom'],
      ['MMR Seeds to triage 2', '/p/MMR/seeds?show=to-triage'],
      ['LM Ready to start 1', '/p/LM/tasks?show=ready'],
      ['MMR Going cold 1', '/p/MMR/tasks?show=going-cold'],
      ['LM Waiting on others 1', '/p/LM/tasks?show=waiting-on-others'],
    ]);
  });

  it('keeps an empty key slot on a spare-minute row that spans projects, so every name starts on one edge', async () => {
    await openHome(
      busy({
        projects: projectsWith({
          FLT: { toGroom: 1 },
          MMR: { findings: 2, toGroom: 3, untriaged: 2 },
        }),
      }),
    );

    const rows = within(section(/^When you have a minute/)).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Everything that needs you 3',
      'To groom 4',
      'MMR Seeds to triage 2',
      'Doctor findings 2',
    ]);
    // Every row draws the key column; the spanning rows' slots are empty.
    expect(
      rows.map((row) => row.querySelector('[data-slot="row-key"]')?.textContent ?? null),
    ).toEqual(['', '', 'MMR', '']);
  });

  it('draws no key column when no spare-minute row opens one project', async () => {
    await openHome(
      busy({
        projects: projectsWith({
          FLT: { findings: 1, toGroom: 1 },
          MMR: { findings: 2, toGroom: 3 },
        }),
      }),
    );

    const rows = within(section(/^When you have a minute/)).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Everything that needs you 3',
      'To groom 4',
      'Doctor findings 3',
    ]);
    expect(section(/^When you have a minute/).querySelector('[data-slot="row-key"]')).toBeNull();
  });

  it('leaves out a spare-minute row at zero, and the section when every row is zero', async () => {
    const { unmount } = await openHome(quiet(), 'desktop', { rows: [] });

    expect(
      within(section(/^When you have a minute/))
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual(['MMR Seeds to triage 1']);
    unmount();

    await openHome(quiet({ projects: projectsWith() }), 'desktop', { rows: [] });
    expect(screen.queryByRole('region', { name: /^When you have a minute/ })).toBeNull();
  });

  it('reads a quiet week on an empty page, with only Inbox’s quiet line and the spare minute', async () => {
    await openHome(quiet(), 'desktop', { rows: [] });

    expect(
      screen.getByText('A quiet week: nothing is running, and nothing has shipped this week.'),
    ).toBeVisible();
    expect(screen.getByText('Nothing needs you.')).toBeVisible();
    expect(heads()).toEqual(['When you have a minute']);
  });

  it('keeps focus mode as it was: the queue, with no page title or feed', async () => {
    await openHome(busy(), 'desktop', { path: '/?mode=focus' });

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Work through these');
    expect(screen.queryByText('Monday, 23 November')).toBeNull();
    expect(screen.queryByRole('region', { name: /^Now/ })).toBeNull();
  });
});

/** Each card in Home's Inbox: its title, its detail, and its button. */
const cardsOf = () =>
  [...section(/^Inbox/).querySelectorAll('[data-slot="feed-card"]')].map((card) => {
    const part = (selector: string) => card.querySelector(selector)?.textContent;
    return [
      part('[data-slot="feed-card-target"]'),
      part('p'),
      part('[data-slot="feed-card-action"]'),
    ];
  });

describe('Home’s Inbox', () => {
  /** What needs you behind the fixture's row of each kind. */
  const EVERY = report([
    blocked('MMR-1', 'Needs a key'),
    blocked('MMR-4', 'Waiting on a choice'),
    stopped('MMR-d1', { reason: 'CI down' }),
    decision('MMR-q1', { delivery: 'MMR-d2' }),
    decision('MMR-q2', { delivery: 'MMR-d2' }),
    decision('MMR-q3', {}),
    question('MMR-8'),
  ]);

  it('draws each entry as its needs-you card, a heavy one led by its weight', async () => {
    await openHome(EVERY, 'desktop', { rows: INBOX_ROWS });
    expect(cardsOf()).toStrictEqual([
      ['Task MMR-1', 'Holding up 2 tasks. Needs a key', 'Reply…'],
      ['Task MMR-4', 'Waiting on a choice', 'Reply…'],
      ['Delivery MMR-d1', 'CI down', 'Clear stop'],
      [
        'Decisions on MMR-d2',
        'At milestone. 2 open decisions across 1 task.',
        'Review 2 decisions',
      ],
      ['1 open decision', 'No delivery yet. No tasks linked.', 'Review 1 decision'],
    ]);
  });

  it('draws and dismisses a wait by its row’s words when the review read still has the earlier ones', async () => {
    const next = { ...kindRow('blocked'), reason: 'A new block' };
    await openHome(report([blocked('MMR-4', 'The earlier block')]), 'desktop', { rows: [next] });
    expect(cardsOf()).toStrictEqual([['Task MMR-4', 'A new block', 'Reply…']]);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss Task MMR-4' }));
    await waitFor(() => {
      expect(dismissInboxEntry).toHaveBeenCalledExactlyOnceWith({
        data: { decisions: undefined, id: 'MMR-4' },
      });
    });
  });

  it('dismisses only the decisions its card counts, and keeps a bundle that holds another', async () => {
    const bundle = { ...kindRow('decisions'), decisions: ['MMR-q3', 'MMR-q9'] };
    await openHome(report([decision('MMR-q3', {})]), 'desktop', { rows: [bundle] });
    expect(cardsOf()[0]?.[0]).toBe('1 open decision');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss 1 open decision' }));
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledExactlyOnceWith(
        'Mimir wasn’t dismissed. Its decisions have changed.',
      );
    });
    expect(dismissInboxEntry).not.toHaveBeenCalled();
  });

  it('opens a question’s card with what its task still waits on, before the review read has it too', async () => {
    const asks = { ...kindRow('needs_answers'), badge: true, question: 'Which database?' };
    await openHome(EVERY, 'desktop', { rows: [asks] });
    expect(cardsOf()).toStrictEqual([
      ['Task MMR-8', 'Still waits on MMR-9. Which database?', 'Answer…'],
    ]);
    cleanup();
    await openHome(report([]), 'desktop', { rows: [asks] });
    expect(cardsOf()).toStrictEqual([
      ['Choose a database', 'Still waits on MMR-9. Which database?', undefined],
    ]);
  });

  it('draws a brief on the badge as a card that opens its page', async () => {
    await openHome(EVERY, 'desktop', { rows: [{ ...kindRow('brief'), badge: true }] });
    const brief = within(section(/^Inbox/)).getByRole('link', { name: 'Mimir' });
    expect(brief).toHaveAttribute('href', '/p/MMR/b1');
    expect(brief).toHaveAccessibleDescription(/^Brief MMR/u);
    expect(cardsOf()).toStrictEqual([['Mimir', '3 pieces.', undefined]]);
  });

  it('says what an entry’s own row says until the review read has its card', async () => {
    await openHome(report([]), 'desktop', {
      rows: [kindRow('delivery_stopped'), kindRow('decisions_milestone')],
    });
    expect(cardsOf()).toStrictEqual([
      ['Inbox delivery', 'CI down', undefined],
      ['Milestone delivery', 'At milestone. 2 open decisions across 1 task.', undefined],
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Inbox delivery' }));
    const preview = await screen.findByRole('dialog', { name: 'Inbox delivery' });
    expect(within(preview).getByText('Loading this delivery’s details.')).toBeInTheDocument();
  });

  it('keeps an entry that opening clears until its preview closes', async () => {
    serveNodes();
    const { client, world } = await openHome(EVERY, 'desktop', {
      rows: [kindRow('blocked'), kindRow('delivery_stopped')],
    });
    await userEvent.click(screen.getByRole('button', { name: 'Task MMR-4' }));
    const preview = await screen.findByRole('dialog', { name: 'Task MMR-4' });
    world.rows = world.rows.filter((row) => row.kind !== 'blocked');
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['inbox'] });
    });
    expect(preview).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(heads()[0]).toBe('Inbox 1 on your badge');
    });
  });

  it('keeps an entry whose record changes to a kind off the badge until its preview closes', async () => {
    serveNodes();
    const { client, world } = await openHome(EVERY, 'desktop', {
      rows: [kindRow('blocked'), kindRow('delivery_stopped')],
    });
    await userEvent.click(screen.getByRole('button', { name: 'Task MMR-4' }));
    const preview = await screen.findByRole('dialog', { name: 'Task MMR-4' });
    world.rows = [
      kindRow('blocked_holding'),
      kindRow('delivery_stopped'),
      { ...kindRow('needs_answers'), id: 30, subject: 'MMR-4' },
    ];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['inbox'] });
    });
    // The heavier entry has arrived; the open one keeps its card and leaves the number.
    await waitFor(() => {
      expect(document.querySelectorAll('[data-deck-card]')).toHaveLength(3);
    });
    expect(screen.getByText('2 on your badge')).toBeInTheDocument();
    expect(screen.getByText(/^2 entries in your inbox want attention/u)).toBeInTheDocument();
    expect(preview).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(heads()[0]).toBe('Inbox 2 on your badge');
    });
  });

  it('names the cards still waiting, over the door to them, when no entry is on the badge', async () => {
    await openHome(busy(), 'desktop', { rows: [kindRow('needs_answers')] });
    expect(screen.getByText('Nothing on your badge. 3 cards need you.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Needs you' })).toHaveAttribute(
      'href',
      '/needs-you',
    );
    expect(screen.queryByRole('region', { name: /^Inbox/ })).toBeNull();
    expect(screen.getByText('9 tasks are running, and 3 have shipped this week.')).toBeVisible();
  });

  it('says that nothing needs you once neither has anything', async () => {
    await openHome(quiet(), 'desktop', { rows: [] });
    expect(screen.getByText('Nothing needs you.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open Needs you' })).toBeNull();
  });

  it('claims nothing about what needs you while the inbox read is pending', async () => {
    const pending = Promise.withResolvers<InboxPageRow[]>();
    stubViewport('desktop');
    serveViews({ review: quiet() });
    serveShell();
    vi.mocked(inboxPage).mockReturnValue(pending.promise);
    await renderRoute(consoleRoutes, '/');
    const inbox = await screen.findByRole('region', { name: 'Inbox' });
    expect(inbox.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText(/needs? you|quiet week/u)).toBeNull();
    await act(async () => {
      pending.resolve([]);
      await pending.promise;
    });
    await expect(screen.findByText('Nothing needs you.')).resolves.toBeVisible();
  });

  it('says so when the inbox read failed, with the rest of the feed under it', async () => {
    stubViewport('desktop');
    serveViews({ review: busy() });
    serveShell();
    vi.mocked(inboxPage).mockRejectedValue(new Error('down'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderRoute(consoleRoutes, '/', client);
    await expect(
      within(await screen.findByRole('region', { name: 'Inbox' })).findByText(
        'Couldn’t load your inbox.',
      ),
    ).resolves.toBeVisible();
    expect(section(/^Now/)).toBeVisible();
    expect(screen.queryByText(/Nothing (?:needs you|on your badge)/u)).toBeNull();
  });
});

describe('Home before it has projects', () => {
  it('offers a fresh store its first project', async () => {
    serveViews({ review: engineReview() });
    serveShell();
    await renderRoute(consoleRoutes, '/');

    await expect(screen.findByText('No projects yet.')).resolves.toBeDefined();
    expect(screen.queryByRole('region', { name: /Needs you/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: '+ New project' }).length).toBeGreaterThan(0);
  });

  it('does not claim a fresh store before it knows whether projects are archived', async () => {
    serveViews({ review: engineReview() });
    failShellReads(new Error('archived read failed'));
    await renderRoute(consoleRoutes, '/');

    await screen.findByRole('heading', { level: 1, name: 'Monday, 23 November' });
    expect(screen.queryByText('No projects yet.')).toBeNull();
  });

  it('leads a board whose every project is archived to the archived projects (MMR-791)', async () => {
    serveViews({ review: engineReview() });
    serveShell({
      archived: [
        engineProject({ archivedAt: new Date(), id: 'SKL', title: 'Skald' }),
        engineProject({ archivedAt: new Date(), id: 'GJL', title: 'Gjallarhorn' }),
      ],
    });
    const user = userEvent.setup();
    await renderRoute(consoleRoutes, '/');

    await expect(screen.findByText('Every project is archived.')).resolves.toBeDefined();
    expect(screen.queryByText('No projects yet.')).toBeNull();
    expect(screen.queryByRole('region', { name: /Needs you/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: '+ New project' }).length).toBeGreaterThan(0);
    const door = screen.getByRole('link', { name: 'See 2 archived projects' });
    expect(door).toHaveAttribute('href', '/projects');

    await user.click(door);
    // The Projects page keeps the archive in its Archived fold.
    await user.click(await screen.findByRole('button', { name: 'Archived 2' }));
    const archived = screen.getByRole('list', { name: 'Archived projects' });
    expect(within(archived).getByText('Skald')).toBeInTheDocument();
  });

  it('keeps the focus queue when the last active project is archived from it', async () => {
    serveViews({ review: engineReview() });
    serveShell({
      archived: [engineProject({ archivedAt: new Date(), id: 'SKL', title: 'Skald' })],
    });
    await renderRoute(consoleRoutes, '/?mode=focus');

    await expect(screen.findByRole('main')).resolves.toBeDefined();
    await waitFor(() => {
      expect(screen.queryByText('Every project is archived.')).toBeNull();
    });
    expect(screen.queryByRole('link', { name: /archived project/ })).toBeNull();
  });

  it('names one archived project in the singular', async () => {
    serveViews({ review: engineReview() });
    serveShell({
      archived: [engineProject({ archivedAt: new Date(), id: 'SKL', title: 'Skald' })],
    });
    await renderRoute(consoleRoutes, '/');

    await expect(
      screen.findByRole('link', { name: 'See 1 archived project' }),
    ).resolves.toBeDefined();
  });

  it('offers neither prompt to a board with active projects', async () => {
    await openHome(quiet(), 'desktop', { rows: [] });

    expect(screen.queryByText('No projects yet.')).toBeNull();
    expect(screen.queryByText('Every project is archived.')).toBeNull();
    expect(screen.queryByRole('link', { name: /archived project/ })).toBeNull();
  });

  it('asks for the review in the browser’s time zone', async () => {
    await openHome(quiet(), 'desktop', { rows: [] });

    expect(review).toHaveBeenCalledWith({ data: { timeZone: 'America/New_York' } });
  });
});
