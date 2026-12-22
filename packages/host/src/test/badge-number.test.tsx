import { QueryClient } from '@tanstack/react-query';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { InboxPageRow } from '../api/view-queries';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { INBOX_ROWS, serveInbox } from './inbox-fns';
import { blocked, decision, question, report, stopped } from './needs-you-fixtures';
import { serveNodes } from './node-fns';
import { renderShell } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

/*
 * One number, wherever the console shows what is on the badge: the top-bar
 * alert, the sidebar's Inbox row, Home's head, and the inbox's first group.
 */

vi.mock('../api/fns/attention');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/deliveries');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/views');

beforeEach(() => {
  localStorage.clear();
  stubViewport('desktop');
  serveBrowse();
  serveNodes();
  serveShell({ projects: [engineProject({ id: 'MMR', title: 'Mimir' })] });
  serveViews({
    review: report([
      blocked('MMR-1'),
      blocked('MMR-4'),
      stopped('MMR-d1'),
      decision('MMR-q1', { delivery: 'MMR-d2' }),
      decision('MMR-q2', { delivery: 'MMR-d2' }),
      decision('MMR-q3', {}),
      question('MMR-8'),
    ]),
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openHome(rows: InboxPageRow[]) {
  serveInbox({ rows });
  // No poll: a number that moves does so on the write alone.
  const client = new QueryClient({
    defaultOptions: { queries: { refetchInterval: false, retry: false } },
  });
  return renderShell('/', client);
}

const numberIn = (text: string | null | undefined) => Number(/\d+/u.exec(text ?? '')?.[0]);

/** The numbers on the alert, then the sidebar's Inbox row, then the page's first section. */
const numbers = () => [
  ...screen
    .getAllByRole('link', { name: /^Inbox, \d+ on your badge$/u })
    .map((door) => numberIn(door.getAttribute('aria-label'))),
  numberIn(screen.getAllByRole('heading', { level: 2 })[0]?.textContent),
];

const headed = async (name: string) => screen.findByRole('heading', { level: 2, name });

/**
 * Every number on Home, then on the inbox, read once the page's own head shows
 * `count`: a number that waited for its own read or a poll would differ here.
 */
async function everyNumber(
  count: number,
  { router }: Awaited<ReturnType<typeof openHome>>,
): Promise<{ home: number[]; inbox: number[] }> {
  await headed(`Inbox ${String(count)} on your badge`);
  const home = numbers();
  await act(async () => router.navigate({ to: '/inbox' }));
  await headed(`Counts toward your badge ${String(count)}`);
  return { home, inbox: numbers() };
}

const everywhere = (count: number) => ({
  home: [count, count, count],
  inbox: [count, count, count],
});

test('is the same everywhere over an inbox of every kind', async () => {
  await expect(everyNumber(5, await openHome(INBOX_ROWS))).resolves.toStrictEqual(everywhere(5));
});

test('counts a brief everywhere once briefs are on the badge', async () => {
  const rows = INBOX_ROWS.map((row) => (row.kind === 'brief' ? { ...row, badge: true } : row));
  await expect(everyNumber(6, await openHome(rows))).resolves.toStrictEqual(everywhere(6));
});

test('drops everywhere when a card is dismissed on Home, and leaves its Needs you card', async () => {
  const view = await openHome(INBOX_ROWS);
  await userEvent.click(await screen.findByRole('button', { name: 'Dismiss Task MMR-4' }));
  await expect(everyNumber(4, view)).resolves.toStrictEqual(everywhere(4));
  await act(async () => view.router.navigate({ to: '/needs-you' }));
  await expect(screen.findByRole('button', { name: 'Task MMR-4' })).resolves.toBeVisible();
});
