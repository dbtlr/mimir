import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readInboxEntry } from '../api/fns/attention';
import { deliveryPage, review } from '../api/fns/views';
import type { InboxPageRow, ReviewReport } from '../api/view-queries';
import { consoleRoutes } from '../router';
import { serveBrowse } from './browse-fns';
import { deliveryPageFixture } from './delivery-fixtures';
import { engineProject } from './engine-fixtures';
import { INBOX_ROWS, serveInbox } from './inbox-fns';
import type { InboxWorld } from './inbox-fns';
import { decision, question, report, stopped } from './needs-you-fixtures';
import { engineNote, engineTask } from './node-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { engineWork } from './views-fixtures';
import { serveViews } from './views-fns';

/*
 * Every view that opens a record marks its inbox entry read, and no view that
 * lists records marks any. When a mark is sent is use-mark-opened.test.tsx's;
 * the brief's page has its own in project-brief.test.tsx.
 */

vi.mock('../api/fns/attention');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/deliveries');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/views');

const TASK = 'MMR-8';

/** An unread entry on `subject`, of the kind a fixture row has. */
const entry = (id: number, kind: string, subject: string, decisions?: string[]): InboxPageRow => ({
  ...INBOX_ROWS.find((row) => row.kind === kind)!,
  id,
  subject,
  ...(decisions === undefined ? {} : { decisions }),
});

const STOP = 'CI is down.';
const ASKED = 'Where does the pin live?';

/** A question, a stopped delivery and its two decisions, and a project's decision with no delivery. */
const ENTRIES = [
  { ...entry(1, 'delivery_stopped', 'MMR-d3'), reason: STOP },
  entry(2, 'decisions', 'MMR-d3', ['MMR-q1', 'MMR-q2']),
  entry(3, 'decisions', 'MMR', ['MMR-q5']),
  { ...entry(4, 'needs_answers', TASK), question: ASKED },
];
const Q1 = decision('MMR-q1', { delivery: 'MMR-d3' });
const Q2 = decision('MMR-q2', { delivery: 'MMR-d3' });
const Q5 = decision('MMR-q5', {});
const NEEDS = [stopped('MMR-d3', { reason: STOP }), Q1, Q2, Q5, question(TASK, ASKED)];

let inbox: InboxWorld;

beforeEach(() => {
  localStorage.clear();
  stubViewport('desktop');
  const task = engineTask({
    grooming: 'needs_answers',
    id: TASK,
    status: 'ready',
    title: `Task ${TASK}`,
  });
  inbox = serveInbox({ rows: ENTRIES });
  serveBrowse({ tasks: [task] });
  serveNodes({
    nodes: [engineProject({ id: 'MMR', title: 'Mimir' }), task],
    notes: { [TASK]: [engineNote(ASKED)] },
  });
  serveShell({ projects: [engineProject({ id: 'MMR', title: 'Mimir' })] });
  serveViews({
    projects: { MMR: engineWork({ needsYou: NEEDS }) },
    review: report(NEEDS, { names: { MMR: 'Mimir' } }),
  });
  const page = deliveryPageFixture();
  vi.mocked(deliveryPage).mockResolvedValue({
    ...page,
    decisions: [
      { ...Q1.decision, history: [] },
      { ...Q2.decision, history: [] },
    ],
    delivery: { ...page.delivery, hold: 'stopped', hold_reason: STOP },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function open(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5000 } },
  });
  return { ...(await renderRoute(consoleRoutes, path, client)), client };
}

/** Let reads and marks in flight land. */
const settle = async () =>
  act(async () => {
    // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for the reads and the mark to run
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

/** Every mark sent, once at least `count` were and everything in flight has landed. */
async function marks(count = 1) {
  const sent = vi.mocked(readInboxEntry).mock.calls;
  await waitFor(() => {
    expect(sent.length).toBeGreaterThanOrEqual(count);
  });
  await settle();
  return sent.map(([{ data }]) => data);
}

/** Skip the focus queue's current card. */
const skip = async () => userEvent.click(screen.getByRole('button', { name: 'Skip' }));

describe('opening a record marks its entry', () => {
  it('in a task’s feed preview', async () => {
    await open('/needs-you');
    await userEvent.click(await screen.findByRole('button', { name: `Task ${TASK}` }));
    await expect(marks()).resolves.toEqual([{ id: TASK }]);
  });

  it('in a stopped delivery’s preview, its stop and not its decisions', async () => {
    await open('/needs-you');
    await userEvent.click(await screen.findByRole('button', { name: 'Delivery MMR-d3' }));
    await expect(marks()).resolves.toEqual([{ id: 'MMR-d3' }]);
  });

  it('in a bundle’s preview, with the decisions its card holds', async () => {
    await open('/needs-you');
    await userEvent.click(await screen.findByRole('button', { name: 'Decisions on MMR-d3' }));
    await expect(marks()).resolves.toEqual([{ decisions: ['MMR-q1', 'MMR-q2'], id: 'MMR-q1' }]);
  });

  it('in the desktop task inspector', async () => {
    await open('/p/MMR/tasks');
    await userEvent.click(await screen.findByRole('button', { name: `Task ${TASK}` }));
    await expect(marks()).resolves.toEqual([{ id: TASK }]);
  });

  it('on a task’s page, on the tabs that say what it waits on', async () => {
    await open('/p/MMR/8');
    const asked = await screen.findByRole('region', { name: 'Question' });
    expect(within(asked).getByText(ASKED)).toBeVisible();
    expect(within(asked).getByRole('link', { name: 'Answer…' })).toHaveAttribute(
      'href',
      '/p/MMR/8?mode=questions',
    );
    await expect(marks()).resolves.toEqual([{ id: TASK }]);
  });

  it('on a delivery’s page, its stop and not the decisions it only counts', async () => {
    await open('/p/MMR/d3');
    await expect(marks()).resolves.toEqual([{ id: 'MMR-d3' }]);
  });

  it('in the focus queue, card by card, a bundle once its last decision has shown', async () => {
    await open('/?mode=focus');
    await expect(marks()).resolves.toEqual([{ id: 'MMR-d3' }]);
    await skip();
    await screen.findByRole('heading', { name: 'Question MMR-q1?' });
    await expect(marks()).resolves.toEqual([{ id: 'MMR-d3' }]);
    await skip();
    const bundle = { decisions: ['MMR-q1', 'MMR-q2'], id: 'MMR-q1' };
    await expect(marks(2)).resolves.toEqual([{ id: 'MMR-d3' }, bundle]);
    await skip();
    const own = { decisions: ['MMR-q5'], id: 'MMR-q5' };
    await expect(marks(3)).resolves.toEqual([{ id: 'MMR-d3' }, bundle, own]);
    await skip();
    await expect(marks(4)).resolves.toEqual([{ id: 'MMR-d3' }, bundle, own, { id: TASK }]);
  });

  it('in the question walkthrough once its question loads, not on the page it covers', async () => {
    const answer = Promise.withResolvers<ReviewReport>();
    vi.mocked(review).mockReturnValue(answer.promise);
    await open('/p/MMR/8?mode=questions');
    await screen.findByRole('heading', { name: 'Loading the question' });
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    answer.resolve(report(NEEDS));
    await expect(marks()).resolves.toEqual([{ id: TASK }]);
  });

  it('in a delivery’s decisions walkthrough, not the stop on the page under it', async () => {
    await open('/p/MMR/d3?mode=decisions');
    await expect(marks()).resolves.toEqual([{ decisions: ['MMR-q1', 'MMR-q2'], id: 'MMR-q1' }]);
  });

  it('in a project’s decisions walkthrough, the ones that name no delivery', async () => {
    await open('/p/MMR?mode=decisions');
    await expect(marks()).resolves.toEqual([{ decisions: ['MMR-q5'], id: 'MMR-q5' }]);
  });
});

/** The task asks something new, and the inbox and the review read both say so. */
function askAgain(): string {
  const next = 'Who pays for it?';
  inbox.rows = [{ ...entry(9, 'needs_answers', TASK), question: next }];
  vi.mocked(review).mockResolvedValue(report([question(TASK, next)]));
  return next;
}

describe('a view that still shows the words of an earlier wait', () => {
  it('leaves a question asked under its open walkthrough, which keeps the one it opened with', async () => {
    const { client } = await open('/p/MMR/8?mode=questions');
    await expect(marks()).resolves.toEqual([{ id: TASK }]);
    const next = askAgain();
    await act(async () => client.refetchQueries());
    await expect(screen.findByText('This question no longer waits on you')).resolves.toBeVisible();
    await settle();
    expect(screen.queryByText(next)).toBeNull();
    expect(readInboxEntry).toHaveBeenCalledTimes(1);
  });

  it('leaves it in the focus queue until the review read brings its words', async () => {
    vi.mocked(review).mockResolvedValue(report([question(TASK, ASKED)]));
    inbox.rows = [];
    const { client } = await open('/?mode=focus');
    await screen.findByText(ASKED);
    const next = askAgain();
    await act(async () => client.refetchQueries({ queryKey: ['inbox'] }));
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    await act(async () => client.refetchQueries());
    await screen.findByText(next);
    await expect(marks()).resolves.toEqual([{ id: TASK }]);
  });
});

describe('a view that leaves out what the record waits on', () => {
  const REASON = 'Pay the invoice first.';
  const block = {
    at: new Date('2026-06-01T12:00:00.000Z'),
    caller: null,
    from: 'none',
    kind: 'hold' as const,
    reason: REASON,
    to: 'blocked',
  };

  /** The task is blocked on you, with `after` notes added since. */
  function serveBlocked(after: number) {
    const task = engineTask({
      artifacts: [{ createdAt: block.at, id: 'MMR-a1', tags: [], title: 'Notes' }],
      history: [block],
      hold: 'blocked',
      holdReason: REASON,
      id: TASK,
      status: 'blocked',
      title: `Task ${TASK}`,
    });
    inbox.rows = [{ ...entry(9, 'blocked', TASK), reason: REASON }];
    serveBrowse({ tasks: [task] });
    serveNodes({
      nodes: [engineProject({ id: 'MMR', title: 'Mimir' }), task],
      notes: {
        [TASK]: Array.from({ length: after }, (_, i) =>
          engineNote(`Note ${String(i)}`, `2026-06-0${String(i + 2)}T00:00:00.000Z`),
        ),
      },
    });
  }

  it('leaves a block while the task’s page is on Artifacts, until Work shows its reason', async () => {
    serveBlocked(0);
    await open('/p/MMR/8?tab=artifacts');
    const work = await screen.findByRole('tab', { name: /^Work/u });
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
    await userEvent.click(work);
    await expect(screen.findByText(REASON)).resolves.toBeVisible();
    await expect(marks()).resolves.toEqual([{ id: TASK }]);
  });

  it.each([
    ['marks a block whose line the inspector still shows', 4, [{ id: TASK }]],
    ['leaves one that newer notes pushed out of it', 5, []],
  ])('%s', async (_name, after, sent) => {
    serveBlocked(after);
    await open('/p/MMR/tasks');
    await userEvent.click(await screen.findByRole('button', { name: `Task ${TASK}` }));
    await screen.findByText(`Note ${String(after - 1)}`);
    await settle();
    expect(screen.queryAllByText(new RegExp(REASON, 'u')).length > 0).toBe(sent.length > 0);
    await expect(marks(sent.length)).resolves.toEqual(sent);
  });
});

describe('listing records marks nothing', () => {
  it.each([
    ['Home', '/', 'Delivery MMR-d3'],
    ['the inbox', '/inbox', 'Inbox'],
    ['the Needs you page', '/needs-you', `Task ${TASK}`],
    ['the Tasks table', '/p/MMR/tasks', `Task ${TASK}`],
  ])('on %s', async (_name, path, shown) => {
    await open(path);
    const [record] = await screen.findAllByText(shown);
    await userEvent.hover(record!);
    await settle();
    expect(readInboxEntry).not.toHaveBeenCalled();
  });
});
