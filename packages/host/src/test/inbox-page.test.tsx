import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markBriefRead } from '../api/fns/briefs';
import { inboxRoute } from '../router';
import { inboxBrief } from './brief-fixtures';
import { serveBriefs } from './briefs-fns';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { blocked, question, report } from './needs-you-fixtures';
import { serveNodes } from './node-fns';
import { renderRoute, renderShell } from './router';
import { serveShell } from './shell-fns';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/views');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

/*
 * The inbox at `/inbox` (ADR 0048; ADR 0013 and ADR 0019, MMR-869
 * refinements): each project's latest unread brief, newest first, as a framed
 * Row group under Home's page head; a row opens its brief's page and the inbox
 * marks nothing read; an empty inbox says so in one line. An unread brief is
 * not a needs-you entry, so the top-bar alert and the app badge never count it.
 */

const PROJECTS = [
  engineProject({ id: 'NORN', title: 'Norn' }),
  engineProject({ id: 'LM', title: 'Loom' }),
  engineProject({ id: 'MMR', title: 'Mimir' }),
];

/** Three briefs, newest first, as the Engine returns them; today is 4 December in New York. */
const UNREAD = [
  inboxBrief('NORN-b7', { pieces: 3, savedAt: new Date('2026-12-04T12:05:00.000Z') }),
  inboxBrief('LM-b12', { pieces: 4, savedAt: new Date('2026-12-04T12:04:00.000Z') }),
  inboxBrief('MMR-b31', { pieces: 1, savedAt: new Date('2026-12-03T12:02:00.000Z') }),
];

/** Two records need the operator, apart from any brief. */
const NEEDS_YOU = report([question('MMR-731'), blocked('MMR-688')], {
  names: { MMR: 'Mimir' },
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-04T14:30:00.000Z'), shouldAdvanceTime: true });
  serveBrowse();
  serveShell({ projects: PROJECTS });
  serveViews({ review: NEEDS_YOU });
  serveNodes({ nodes: PROJECTS });
  stubViewport('desktop');
});

afterEach(() => {
  serveBriefs();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function openInbox() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await renderRoute([inboxRoute], '/inbox', client);
  await screen.findByRole('heading', { level: 1, name: 'Inbox' });
  return view;
}

async function openInboxInShell() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await renderShell('/inbox', client);
  await screen.findByRole('heading', { level: 1, name: 'Inbox' });
  return view;
}

const list = () => screen.findByRole('list', { name: 'Unread briefs' });

describe('the list', () => {
  it('heads the page with how many briefs wait, newest first', async () => {
    serveBriefs({ inbox: UNREAD });
    await openInbox();
    await expect(screen.findByText('3 unread briefs, newest first.')).resolves.toBeVisible();
  });

  it('lists one row per project, newest first, with its key, name, and pieces', async () => {
    serveBriefs({ inbox: UNREAD });
    await openInbox();
    const rows = within(await list()).getAllByRole('link');
    await waitFor(() => {
      expect(rows.map((row) => row.textContent.replaceAll(/\s+/g, ' ').trim())).toStrictEqual([
        'NORN Norn 3 pieces, written 07:05',
        'LM Loom 4 pieces, written 07:04',
        'MMR Mimir 1 piece, written yesterday, 07:02',
      ]);
    });
  });

  it('sits in a frame, the brief’s detail under its name in ink-dim', async () => {
    serveBriefs({ inbox: UNREAD });
    await openInbox();
    const group = await list();
    expect(group.closest('[data-slot="row-group-frame"]')).not.toBeNull();
    const detail = within(group).getByText('3 pieces, written 07:05');
    expect(detail).toHaveAttribute('data-slot', 'row-detail');
    expect(detail.className).toContain('text-ink-dim');
  });

  it('links each row to its brief’s page, named by the brief’s id', async () => {
    serveBriefs({ inbox: UNREAD });
    await openInbox();
    expect(
      within(await list())
        .getAllByRole('link')
        .map((row) => row.getAttribute('href')),
    ).toStrictEqual(['/p/NORN/b7', '/p/LM/b12', '/p/MMR/b31']);
  });

  it('holds a project’s name blank until the project list names it, never repeating its key', async () => {
    serveBriefs({ inbox: [inboxBrief('ZED-b1', { pieces: 2 })] });
    await openInbox();
    await expect(
      within(await list()).findByRole('link', { name: /^ZED 2 pieces/ }),
    ).resolves.toBeVisible();
  });

  it('reads one brief without an order to name', async () => {
    serveBriefs({ inbox: [UNREAD[0]!] });
    await openInbox();
    await expect(screen.findByText('1 unread brief.')).resolves.toBeVisible();
  });
});

describe('the empty inbox', () => {
  it('says so in one line, with no summary and no list', async () => {
    serveBriefs({ inbox: [] });
    await openInbox();
    await expect(screen.findByText('No unread briefs.')).resolves.toBeVisible();
    expect(screen.queryByText(/unread briefs?, newest first|unread brief\./u)).toBeNull();
    expect(screen.queryByRole('list', { name: 'Unread briefs' })).toBeNull();
  });
});

describe('opening a brief', () => {
  it('marks nothing read: the brief’s page does, once it shows the pieces (ADR 0048)', async () => {
    serveBriefs({ inbox: UNREAD });
    const { router } = await openInbox();
    await userEvent.click(within(await list()).getByRole('link', { name: /^LM Loom/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/p/LM/b12');
    });
    expect(markBriefRead).not.toHaveBeenCalled();
  });
});

describe('an unread brief is not a needs-you entry (ADR 0048)', () => {
  const setAppBadge = vi.fn(async (_count: number) => {});
  const clearAppBadge = vi.fn(async () => {});

  beforeEach(() => {
    // jsdom has no Badging API; give its navigator one for the test.
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: setAppBadge });
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: clearAppBadge });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'setAppBadge');
    Reflect.deleteProperty(navigator, 'clearAppBadge');
  });

  it('leaves the top-bar alert and the app badge at the needs-you count', async () => {
    serveBriefs({ inbox: UNREAD });
    await openInboxInShell();
    await expect(screen.findByRole('link', { name: '2 need you' })).resolves.toBeVisible();
    await waitFor(() => {
      expect(setAppBadge).toHaveBeenCalledWith(2);
    });
    await expect(within(await list()).findAllByRole('link')).resolves.toHaveLength(3);
    expect(screen.getByRole('link', { name: '2 need you' })).toBeVisible();
    expect(setAppBadge.mock.calls.every(([count]) => count === 2)).toBe(true);
    expect(clearAppBadge).not.toHaveBeenCalled();
  });
});
