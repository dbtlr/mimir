import { QueryClient, onlineManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dismissInboxEntry, inboxPage, readInboxEntry } from '../api/fns/attention';
import { review } from '../api/fns/views';
import type { InboxPageRow, ReviewReport } from '../api/view-queries';
import { toast } from '../components/patterns/notice';
import { keepReplyDraft } from '../lib/reply-drafts';
import { inboxRoute } from '../router';
import { GUIDANCE_CHANGE_ROW, INBOX_ROWS, serveInbox } from './inbox-fns';
import { blocked, decision, guidanceChange, question, report, stopped } from './needs-you-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/attention');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/views');
vi.mock('../api/fns/deliveries');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

/*
 * The inbox at `/inbox`: every kind of entry in two groups, each row opening its
 * Needs you card's preview or, for a brief, its page, and each with its
 * Dismiss. The words are swept in src/server/inbox-words.test.ts, and where
 * focus lands once a row leaves is proved in e2e/inbox-page.test.ts.
 */

/** The needs-you set behind the fixture's rows. */
const REPORT = report([
  blocked('MMR-1'),
  blocked('MMR-4'),
  stopped('MMR-d1', { reason: 'CI down' }),
  decision('MMR-q1', { delivery: 'MMR-d2' }),
  decision('MMR-q2', { delivery: 'MMR-d2' }),
  decision('MMR-q3', {}),
  question('MMR-8'),
]);

const [HOLDING, BLOCKED, STOPPED, MILESTONE, UNDELIVERED, QUESTION, BRIEF] = INBOX_ROWS as [
  InboxPageRow,
  InboxPageRow,
  InboxPageRow,
  InboxPageRow,
  InboxPageRow,
  InboxPageRow,
  InboxPageRow,
];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00.000Z'), shouldAdvanceTime: true });
  serveNodes();
  stubViewport('desktop');
});

afterEach(() => {
  // jsdom puts every control in one place, so a Dismiss would drop the next test's press as its second.
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openInbox({
  rows = INBOX_ROWS,
  reviewed = REPORT,
}: { rows?: InboxPageRow[]; reviewed?: ReviewReport } = {}) {
  const world = serveInbox({ rows });
  const views = serveViews({ review: reviewed });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await renderRoute([inboxRoute], '/inbox', client);
  await screen.findByRole('heading', { level: 1, name: 'Inbox' });
  /** Read again, as the poll does. */
  const refetch = async () =>
    act(async () => {
      await client.invalidateQueries();
    });
  return { ...view, refetch, views, world };
}

/** The rows under a group's heading, each as the line a reader hears. */
const linesOf = (name: RegExp) =>
  within(screen.getByRole('region', { name }))
    .getAllByRole('listitem')
    .map((row) => row.textContent);

const dismissOf = (title: string) => screen.getByRole('button', { name: `Dismiss ${title}` });
/** Preview an entry from the keyboard, since a pointer's next press soon after would be a double press. */
async function previewOf(title: string) {
  (await screen.findByRole('button', { name: title })).focus();
  await userEvent.keyboard('[Space]');
  return screen.findByRole('dialog');
}
const names = () =>
  screen
    .getAllByRole('button', { name: /^Dismiss/u })
    .map((button) => button.getAttribute('aria-label')?.replace('Dismiss ', ''));

describe('the groups', () => {
  it('list one row of each kind, by whether its badge is on, in the read’s order', async () => {
    await openInbox();
    expect(screen.getByText('7 entries, heaviest first.')).toBeVisible();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((head) => head.textContent),
    ).toStrictEqual(['Counts toward your badge 5', 'Everything else 2']);
    expect(linesOf(/^Counts toward your badge/u)).toStrictEqual([
      'MMRWire the hostBlocked, holding up 2 tasks. Needs a key3h',
      'MMRPick a fontBlocked. Waiting on a choice3h',
      'MMRInbox deliveryStopped. CI down3h',
      'MMRMilestone deliveryDecisions, at milestone. 2 open decisions across 1 task.3h',
      'MMR1 open decisionDecisions. No delivery yet. Across 2 tasks.3h',
    ]);
    expect(linesOf(/^Everything else/u)).toStrictEqual([
      'MMRChoose a databaseQuestion. 2 to answer. Still waits on MMR-9.3h',
      'MMRMimirBrief. 3 pieces.3h',
    ]);
    // An ID is mono wherever it appears.
    expect(screen.getByText('MMR-9')).toHaveClass('font-mono');
  });

  it('leaves out the one with no entry, and names no order for one entry', async () => {
    await openInbox({ rows: [QUESTION] });
    expect(screen.getByText('1 entry.')).toBeVisible();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((head) => head.textContent),
    ).toStrictEqual(['Everything else 1']);
  });
});

describe('opening an entry', () => {
  it('shows the preview its card opens on Needs you, with that card’s action', async () => {
    const { router } = await openInbox();
    const panel = await previewOf('Milestone delivery');
    expect(within(panel).getByText('This delivery has 2 provisional decisions.')).toBeVisible();
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Review 2 decisions on MMR-d2' }),
    );
    await waitFor(() => {
      expect(router.state.location.href).toBe('/p/MMR/d2?mode=decisions');
    });
  });

  it('shows a guidance change with how to rule on it, marks it, and opens its project', async () => {
    const reviewed = report([guidanceChange('MMR-c1', { rules: ['MMR-g1', 'MMR-g2'] })]);
    await openInbox({ reviewed, rows: [GUIDANCE_CHANGE_ROW] });
    expect(linesOf(/^Counts toward your badge/u)).toStrictEqual([
      'MMRKeep cells wholeGuidance change. Your call on 2 rules.3h',
    ]);
    const panel = await previewOf('Keep cells whole');
    expect(within(panel).getByText('Your call')).toBeVisible();
    expect(
      within(panel).getByText(
        'Read it with mimir get MMR-c1, then approve, return, or decline it from the CLI.',
      ),
    ).toBeVisible();
    expect(within(panel).getByRole('link', { name: /^Open/u })).toHaveAttribute('href', '/p/MMR');
    await waitFor(() => {
      expect(readInboxEntry).toHaveBeenCalledWith({ data: { id: 'MMR-c1' } });
    });
  });

  it('takes a brief to its own page', async () => {
    await openInbox();
    expect(screen.getByRole('link', { name: 'Mimir' })).toHaveAttribute('href', '/p/MMR/b1');
  });

  it('shows a delivery’s details loading until the review read brings its card', async () => {
    const pending = Promise.withResolvers<ReviewReport>();
    serveInbox();
    serveViews();
    vi.mocked(review).mockReturnValueOnce(pending.promise);
    await renderRoute([inboxRoute], '/inbox');
    const panel = await previewOf('Inbox delivery');
    expect(within(panel).getByText('CI down')).toBeVisible();
    expect(within(panel).getByText('Loading this delivery’s details.')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^Clear stop/u })).toBeNull();
    // Nothing is marked from the row's own words.
    expect(readInboxEntry).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve(REPORT);
      await pending.promise;
    });
    await expect(
      within(panel).findByRole('button', { name: 'Clear stop on MMR-d1' }),
    ).resolves.toBeVisible();
  });

  it('says so when that read failed, and reads again', async () => {
    serveInbox();
    serveViews({ review: REPORT });
    vi.mocked(review).mockRejectedValueOnce(new Error('down'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderRoute([inboxRoute], '/inbox', client);
    const panel = await previewOf('Milestone delivery');
    await expect(
      within(panel).findByText('This delivery’s details did not load.'),
    ).resolves.toBeVisible();
    await userEvent.click(within(panel).getByRole('button', { name: 'Try again' }));
    await expect(
      within(panel).findByRole('button', { name: 'Review 2 decisions on MMR-d2' }),
    ).resolves.toBeVisible();
  });
});

describe('the entry under its open preview', () => {
  const ROWS = [BLOCKED, { ...BLOCKED, id: 20, subject: 'MMR-5', title: 'Second' }, QUESTION];
  const REVIEWED = report([blocked('MMR-4'), blocked('MMR-5'), question('MMR-8')]);

  it('keeps its place once the read drops it, and leaves when the preview closes', async () => {
    const { refetch, world } = await openInbox({ reviewed: REVIEWED, rows: ROWS });
    const panel = await previewOf('Second');
    // Marked read, it is off the list, while a heavier entry arrives.
    world.rows = [HOLDING, BLOCKED, QUESTION];
    await refetch();
    await waitFor(() => {
      expect(names()).toStrictEqual([
        'Wire the host',
        'Pick a font',
        'Second',
        'Choose a database',
      ]);
    });
    // The row stays; the numbers are the inbox's own.
    expect(screen.getByText('3 entries, heaviest first.')).toBeInTheDocument();
    expect(screen.getByText('Counts toward your badge').parentElement).toHaveTextContent(/2$/u);
    expect(panel).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(names()).toStrictEqual(['Wire the host', 'Pick a font', 'Choose a database']);
    });
  });

  it('holds it between the entries it sat between', async () => {
    const { container, refetch, world } = await openInbox({ reviewed: REVIEWED, rows: ROWS });
    await previewOf('Second');
    world.rows = [HOLDING, BLOCKED, { ...HOLDING, id: 21, subject: 'MMR-6', title: 'Later' }];
    await refetch();
    await waitFor(() => {
      expect(
        [...container.querySelectorAll('[data-row-id]')].map((row) =>
          row.getAttribute('data-row-id'),
        ),
      ).toStrictEqual(['MMR-1', 'MMR-4', 'MMR-5', 'MMR-6']);
    });
  });

  it('stays open in its group while its record changes to a kind on the other side of the badge', async () => {
    const { refetch, world } = await openInbox({ reviewed: REVIEWED, rows: ROWS });
    const panel = await previewOf('Choose a database');
    world.rows = [
      BLOCKED,
      { ...BLOCKED, id: 22, reason: 'Prod is down', subject: 'MMR-8', title: 'Choose a database' },
    ];
    await refetch();
    await waitFor(() => {
      expect(screen.getByText('Prod is down')).toBeInTheDocument();
    });
    expect(panel).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: /^Everything else/u })).toBeNull();
    });
    expect(names()).toStrictEqual(['Pick a font', 'Choose a database']);
  });

  it('closes when a persistent entry leaves, which only settling or a dismiss does', async () => {
    const { refetch, world } = await openInbox({ rows: [HOLDING, BLOCKED] });
    await previewOf('Wire the host');
    world.rows = [BLOCKED];
    await refetch();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(names()).toStrictEqual(['Pick a font']);
  });

  it('closes when its record settles, which takes its card off Needs you too', async () => {
    const { refetch, views, world } = await openInbox({ reviewed: REVIEWED, rows: ROWS });
    await previewOf('Second');
    world.rows = [BLOCKED, QUESTION];
    views.review = report([blocked('MMR-4'), question('MMR-8')]);
    await refetch();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(names()).toStrictEqual(['Pick a font', 'Choose a database']);
  });
});

describe('dismissing', () => {
  it('covers the decisions the row shows, held until the read drops the row', async () => {
    await openInbox();
    const landing = Promise.withResolvers<InboxPageRow[]>();
    // The press reads the inbox first; the read after the mark is the one that waits.
    vi.mocked(inboxPage).mockResolvedValueOnce(INBOX_ROWS);
    vi.mocked(inboxPage).mockReturnValueOnce(landing.promise);
    await userEvent.click(dismissOf('Milestone delivery'));
    await waitFor(() => {
      expect(dismissInboxEntry).toHaveBeenCalledExactlyOnceWith({
        data: { decisions: ['MMR-q1', 'MMR-q2'], id: 'MMR-q1' },
      });
    });
    await waitFor(() => {
      expect(inboxPage).toHaveBeenCalledTimes(3);
    });
    expect(dismissOf('Milestone delivery')).toHaveAttribute('aria-disabled', 'true');
    await act(async () => {
      landing.resolve([STOPPED, BRIEF]);
      await landing.promise;
    });
    await waitFor(() => {
      expect(names()).toStrictEqual(['Inbox delivery', 'Mimir']);
    });
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('keeps a refused entry and says so', async () => {
    await openInbox();
    vi.mocked(dismissInboxEntry).mockRejectedValueOnce(new Error('the request did not complete'));
    await userEvent.click(dismissOf('Pick a font'));
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledExactlyOnceWith('Couldn’t dismiss Pick a font.');
    });
    expect(dismissOf('Pick a font')).not.toHaveAttribute('aria-disabled');
    expect(dismissOf('Pick a font')).toHaveFocus();
  });

  it('keeps a bundle a decision has joined, shows it refreshed, and says it changed', async () => {
    const { world } = await openInbox();
    const joined = { ...MILESTONE, decisions: ['MMR-q1', 'MMR-q2', 'MMR-q9'] };
    world.rows = world.rows.map((row) => (row.subject === 'MMR-d2' ? joined : row));
    await userEvent.click(dismissOf('Milestone delivery'));
    await expect(screen.findByText('3 open decisions across 1 task.')).resolves.toBeVisible();
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(
      'Milestone delivery wasn’t dismissed. Its decisions have changed.',
    );
    expect(dismissOf('Milestone delivery')).not.toHaveAttribute('aria-disabled');
  });

  it.each([
    [
      'a heavier kind',
      QUESTION,
      { ...HOLDING, id: 30, reason: 'Prod is down', subject: 'MMR-8', title: 'Choose a database' },
      'Prod is down',
      'Choose a database',
    ],
    [
      'the same kind for a new reason',
      BLOCKED,
      { ...BLOCKED, id: 31, reason: 'Data is leaking' },
      'Data is leaking',
      'Pick a font',
    ],
  ])(
    'leaves an entry the row never showed: its record waits on %s by the press',
    async (_name, shown, next, words, title) => {
      const { world } = await openInbox({ rows: [shown] });
      world.rows = [next];
      await userEvent.click(dismissOf(title));
      await expect(screen.findByText(new RegExp(words, 'u'))).resolves.toBeVisible();
      expect(dismissInboxEntry).not.toHaveBeenCalled();
      expect(toast.info).toHaveBeenCalledExactlyOnceWith(
        `${title} wasn’t dismissed. It has changed.`,
      );
      expect(dismissOf(title)).not.toHaveAttribute('aria-disabled');
    },
  );

  it('leaves the bundle a decision moved to when the row still shows the one it left', async () => {
    const { world } = await openInbox({ rows: [UNDELIVERED] });
    world.rows = [{ ...MILESTONE, decisions: ['MMR-q3'], id: 32 }];
    await userEvent.click(dismissOf('1 open decision'));
    await waitFor(() => {
      expect(names()).toStrictEqual(['Milestone delivery']);
    });
    expect(dismissInboxEntry).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledExactlyOnceWith(
      'Mimir wasn’t dismissed. Its decisions have changed.',
    );
  });

  it.each([
    [
      'moved to another delivery',
      [{ ...MILESTONE, decisions: ['MMR-q1'], id: 33, subject: 'MMR-d3', title: 'Other delivery' }],
      ['Other delivery'],
    ],
    ['was settled', [], []],
  ])(
    'dismisses the bundle its row shows when the first decision %s',
    async (_name, others, left) => {
      const { world } = await openInbox({ rows: [MILESTONE] });
      world.rows = [{ ...MILESTONE, decisions: ['MMR-q2'] }, ...others];
      await userEvent.click(dismissOf('Milestone delivery'));
      await waitFor(() => {
        expect(dismissInboxEntry).toHaveBeenCalledExactlyOnceWith({
          data: { decisions: ['MMR-q2', 'MMR-q1'], id: 'MMR-q2' },
        });
      });
      await waitFor(() => {
        expect(screen.queryByRole('button', { name: 'Dismiss Milestone delivery' })).toBeNull();
      });
      expect(world.rows.map(({ title }) => title)).toStrictEqual(left);
      expect(toast.info).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it('sends nothing, then or on reconnect, when the browser drops before the inbox answers', async () => {
    await openInbox();
    const answer = Promise.withResolvers<InboxPageRow[]>();
    vi.mocked(inboxPage).mockReturnValueOnce(answer.promise);
    await userEvent.click(dismissOf('Pick a font'));
    act(() => {
      onlineManager.setOnline(false);
    });
    act(() => {
      onlineManager.setOnline(true);
    });
    answer.resolve(INBOX_ROWS);
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledExactlyOnceWith('Couldn’t dismiss Pick a font.');
    });
    expect(dismissInboxEntry).not.toHaveBeenCalled();
  });

  it('gives its own reason for a bundle whose last decision was settled as it was read', async () => {
    await openInbox({ rows: [{ ...MILESTONE, decisions: [] }] });
    vi.mocked(dismissInboxEntry).mockRejectedValueOnce(new Error('MMR-d2 is not a decision'));
    await userEvent.click(dismissOf('Milestone delivery'));
    await waitFor(() => {
      expect(toast.info).toHaveBeenCalledExactlyOnceWith(
        'Milestone delivery wasn’t dismissed. Its decisions have changed.',
      );
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('is held while the page’s read fails, over the entries it read last', async () => {
    const { refetch } = await openInbox();
    vi.mocked(inboxPage).mockRejectedValueOnce(new Error('down'));
    await refetch();
    await waitFor(() => {
      expect(dismissOf('Pick a font')).toHaveAttribute('aria-disabled', 'true');
    });
    await userEvent.click(dismissOf('Pick a font'));
    expect(dismissInboxEntry).not.toHaveBeenCalled();
  });
});

describe('with no entry', () => {
  it('counts the cards that still need you, over the way to them', async () => {
    await openInbox({ rows: [] });
    await expect(
      screen.findByText('Nothing in your inbox. 6 cards still need you.'),
    ).resolves.toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Needs you' })).toHaveAttribute(
      'href',
      '/needs-you',
    );
    expect(screen.queryByText(/heaviest first/u)).toBeNull();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  it.each([
    ['is still loading', async () => Promise.withResolvers<ReviewReport>().promise],
    ['failed', async () => Promise.reject(new Error('down'))],
  ])('keeps the way to Needs you, with no count, while that read %s', async (_name, answer) => {
    serveInbox({ rows: [] });
    serveViews({ review: REPORT });
    vi.mocked(review).mockImplementation(answer);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderRoute([inboxRoute], '/inbox', client);
    await expect(screen.findByText('Nothing in your inbox.')).resolves.toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Needs you' })).toBeVisible();
  });

  it('shows the line alone when nothing needs you', async () => {
    await openInbox({ reviewed: report([]), rows: [] });
    expect(screen.getByText('Nothing in your inbox.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open Needs you' })).toBeNull();
  });
});

describe('before the first read', () => {
  it('says the host is unreachable when it fails with nothing cached', async () => {
    serveViews({ review: REPORT });
    vi.mocked(inboxPage).mockRejectedValue(new Error('down'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderRoute([inboxRoute], '/inbox', client);
    await expect(screen.findByText(/^Unreachable, and nothing cached yet/u)).resolves.toBeVisible();
    expect(screen.queryByText(/^Nothing in your inbox/u)).toBeNull();
  });
});

/** The reply's box in an open preview. */
const box = (panel: HTMLElement) => within(panel).getByRole('textbox', { name: /^Your reply/u });

describe('words typed for a blocked task', () => {
  it('stay in an open preview once its block is cleared, before and after the row leaves', async () => {
    const { refetch, views, world } = await openInbox({
      reviewed: report([blocked('MMR-4', 'Waiting on a choice')]),
      rows: [BLOCKED],
    });
    const panel = await previewOf('Pick a font');
    await userEvent.type(box(panel), 'Fraunces');

    views.review = report([]);
    await refetch();
    // The row's stand-in has taken the card's place: it gives the entry's age, not the task's.
    await within(panel).findByText('3h');
    expect(box(panel)).toHaveValue('Fraunces');

    world.rows = [];
    await refetch();
    await within(panel).findByText('This block was cleared without your reply.');
    expect(panel).toBeVisible();
    expect(box(panel)).toHaveValue('Fraunces');
  });

  it('stay in an open preview when a question replaces the block, before the review read says so', async () => {
    const { refetch, views, world } = await openInbox({
      reviewed: report([blocked('MMR-4', 'Waiting on a choice')]),
      rows: [BLOCKED],
    });
    const panel = await previewOf('Pick a font');
    await userEvent.type(box(panel), 'Fraunces');

    views.review = report([]);
    world.rows = [{ ...QUESTION, subject: 'MMR-4', title: 'Pick a font' }];
    await refetch();
    await within(panel).findByText(/^This block was cleared without your reply\./u);
    expect(box(panel)).toHaveValue('Fraunces');
  });

  it('can still be sent while the review read is older than the entry', async () => {
    keepReplyDraft('MMR-4', {
      reason: 'Waiting on a choice',
      text: 'Fraunces',
      title: 'Pick a font',
    });
    await openInbox({ reviewed: report([]), rows: [BLOCKED] });
    const panel = await previewOf('Pick a font');
    expect(box(panel)).toHaveValue('Fraunces');
    expect(box(panel)).not.toHaveAttribute('readonly');
    expect(within(panel).getByRole('button', { name: 'Reply and unblock' })).toBeVisible();
    expect(within(panel).queryByRole('button', { name: 'Discard reply' })).toBeNull();
  });
});
