import { MimirError } from '@mimir/contract';
import type { BriefPiece, EngineBrief } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import type { BriefChanges } from '../api/brief-queries';
import { briefRun, startBrief } from '../api/fns/agent';
import type { BriefRunCard, BriefRunView } from '../api/fns/agent';
import { readInboxEntry } from '../api/fns/attention';
import { briefChanges, briefRecords, getBrief, latestBrief } from '../api/fns/briefs';
import { updateProject } from '../api/fns/shell';
import { toast } from '../components/patterns/notice';
import { BriefTab } from '../components/project-brief';
import { claimShown } from '../lib/brief-shown';
import type { CitedRecord } from '../lib/cited-records';
import { serveBrowse } from './browse-fns';
import { engineProject } from './engine-fixtures';
import { renderInRouter } from './router';
import { stubViewport } from './viewport';
import { serveViews } from './views-fns';

vi.mock('../api/fns/briefs');
vi.mock('../api/fns/browse');
vi.mock('../api/fns/nodes');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/t3');
vi.mock('../api/fns/views');
// jsdom has no layout, so a claim is in view unless a case says it is not
// (the geometry is proved in src/test/brief-shown.test.ts and e2e/brief-reader.test.ts).
vi.mock('../lib/brief-shown', () => ({ claimShown: vi.fn(() => true) }));

/*
 * A project's Brief tab: each
 * state of the tab, the margin citation list and its preview, the strip, the
 * switch, the read mark, and the phone's paged reader.
 */

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** A piece with its own claim, citing `records`. */
function piece(title: string, records: string[], extra: Partial<BriefPiece> = {}): BriefPiece {
  return {
    action_prompt: null,
    action_statement: null,
    brief: `Why ${title.toLowerCase()} matters, in a sentence or two.`,
    related_records: records,
    theme: 'momentum',
    title,
    ...extra,
  };
}

const FOUR_PIECES = [
  piece('The export runs out of memory', ['MMR-1', 'MMR-s2', 'MMR-a3', 'MMR-4', 'MMR-5', 'MMR-6'], {
    theme: 'urgent',
  }),
  piece('The foundation is at its milestone', ['MMR-4', 'EMB-1']),
  piece('One device session would settle four questions', ['MMR-5'], { theme: 'opportunity' }),
  piece('The test has failed for a week', ['MMR-6'], { theme: 'forgotten' }),
];

const RECORDS: CitedRecord[] = [
  { id: 'MMR-1', kind: 'task', state: 'found', title: 'Fix the board export' },
  { id: 'MMR-s2', kind: 'seed', state: 'found', title: 'Export runs out of memory' },
  { id: 'MMR-a3', kind: 'artifact', state: 'found', title: 'Export trace' },
  { id: 'MMR-4', kind: 'phase', state: 'found', title: 'Foundation' },
  { id: 'MMR-5', kind: 'task', state: 'found', title: 'Device check' },
  { id: 'MMR-6', kind: 'task', state: 'found', title: 'Push test' },
  { id: 'EMB-1', state: 'missing' },
];

/** A brief saved this morning; 07:02 on Friday 4 December 2026 in the pinned zone (New York). */
function brief(overrides: Partial<EngineBrief> = {}): EngineBrief {
  return {
    id: 'MMR-b2',
    model: 'Claude Fable 5.2',
    page_read_at: new Date('2026-12-04T11:58:00.000Z'),
    pieces: FOUR_PIECES,
    project_key: 'MMR',
    read_at: null,
    saved_at: new Date('2026-12-04T12:02:00.000Z'),
    seq: 2,
    ...overrides,
  };
}

/** What changed since Thursday's brief (saved 07:02 Thursday), with each count's list. */
function changes(counts = { seeds: 5, sessions: 2, tasks: 7 }): BriefChanges {
  const search = { atOrAfter: '2026-12-03T11:58:00.001Z', atOrBefore: '2026-12-04T11:58:00.000Z' };
  const params = { key: 'MMR' };
  return {
    previousBriefId: 'MMR-b1',
    previousSavedAt: new Date('2026-12-03T12:02:00.000Z'),
    seeds: { count: counts.seeds, target: { params, search, to: '/p/$key/seeds' } },
    sessions: {
      count: counts.sessions,
      target: { params, search: { ...search, tag: 'session_summary' }, to: '/p/$key/artifacts' },
    },
    tasks: {
      count: counts.tasks,
      target: { params, search: { ...search, status: 'done' }, to: '/p/$key/tasks' },
    },
  };
}

/**
 * Serve `latest` as the project's latest brief, and each brief served so far
 * by its id. Reading one through the inbox keeps it read, as the Engine does,
 * and answers no entry, as for a brief that is not its project's latest.
 */
function serveBrief(latest: EngineBrief | null, strip: BriefChanges | null = changes()) {
  const saved = new Map(latest === null ? [] : [[latest.id, latest]]);
  let current = latest;
  vi.mocked(latestBrief).mockImplementation(async () => current);
  vi.mocked(getBrief).mockImplementation(async ({ data }) => {
    const found = saved.get(data.id);
    if (found === undefined) {
      throw new MimirError('not_found', `${data.id} doesn't exist`);
    }
    return found;
  });
  vi.mocked(briefRecords).mockResolvedValue(RECORDS);
  vi.mocked(briefChanges).mockResolvedValue(strip);
  vi.mocked(readInboxEntry).mockImplementation(async ({ data }) => {
    const read = { ...(saved.get(data.id) ?? brief()), id: data.id, read_at: new Date() };
    saved.set(data.id, read);
    if (current?.id === data.id) {
      current = read;
    }
    return null;
  });
  return {
    /** Save `next` as the project's latest brief. */
    save(next: EngineBrief) {
      saved.set(next.id, next);
      current = next;
    },
  };
}

const projectNode = (briefed = true) => engineProject({ briefed, id: 'MMR', title: 'Mimir' });

async function renderTab(
  options: { briefed?: boolean; offline?: boolean; client?: QueryClient } = {},
) {
  return renderInRouter(
    // The record column's scroller, which the read mark watches.
    <main>
      <BriefTab project={projectNode(options.briefed ?? true)} offline={options.offline ?? false} />
    </main>,
    options.client ?? quietClient(),
  );
}

/** A brief run of MMR: this morning's, which stopped at its time limit, unless `fields` says otherwise. */
function briefRunView(fields: Partial<BriefRunView> = {}): BriefRunView {
  return {
    endedAt: new Date('2026-12-04T12:12:00.000Z'),
    id: 'run-b',
    outcome:
      'failed: the run did not finish within its time limit (20 minutes) and was stopped; no brief was saved (40 turns; settled 3100000 tokens)',
    stale: false,
    startedAt: new Date('2026-12-04T11:52:00.000Z'),
    state: 'failed',
    trigger: 'schedule',
    ...fields,
  };
}

/** Serve the tab's run read: agent runs set up, with no run yet and nothing holding the slot unless `fields` says otherwise. */
function serveRun(fields: Partial<Omit<Extract<BriefRunCard, { state: 'ready' }>, 'state'>> = {}) {
  vi.mocked(briefRun).mockResolvedValue({
    budget: {
      dailyTokens: 20_000_000,
      remainingTokens: 16_000_000,
      resetsAt: new Date('2026-12-05T23:00:00.000Z'),
      runTokens: 4_000_000,
      timezone: 'UTC',
      usedTokens: 4_000_000,
    },
    latest: null,
    otherRun: null,
    state: 'ready',
    ...fields,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-04T14:00:00.000Z'), toFake: ['Date'] });
  vi.mocked(claimShown).mockReturnValue(true);
  // Agent runs are not set up unless a case serves its own run read.
  vi.mocked(briefRun).mockResolvedValue({ state: 'unconfigured' });
  serveViews();
  serveBrowse();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the Brief tab on a desktop (MMR-868)', () => {
  beforeEach(() => {
    stubViewport('desktop');
  });

  it('reads the brief as one column: its name, when and by whom, and each piece’s lens, claim, and support', async () => {
    serveBrief(brief());
    await renderTab();

    await expect(
      screen.findByRole('heading', { level: 2, name: "Friday's brief" }),
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        'Written at 07:02 by Claude Fable 5.2, from the board as it stood at 06:58.',
      ),
    ).toBeDefined();
    const claims = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(claims).toStrictEqual(FOUR_PIECES.map((p) => p.title));
    expect(screen.getByText('Urgent')).toBeDefined();
    expect(screen.getByText('Opportunity')).toBeDefined();
    expect(screen.getByText(FOUR_PIECES[0]?.brief ?? '')).toBeDefined();
  });

  it('lists four cited records in the margin by ID and title, and opens the rest in place', async () => {
    serveBrief(brief());
    await renderTab();

    const [first] = await screen.findAllByRole('region', { name: 'Rests on' });
    const margin = first as HTMLElement;
    await within(margin).findByRole('button', { name: 'MMR-1 Fix the board export' });
    expect(within(margin).getAllByRole('listitem')).toHaveLength(4);
    const more = within(margin).getByRole('button', { name: '2 more records' });
    expect(more).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(more);

    expect(within(margin).getAllByRole('listitem')).toHaveLength(6);
    expect(within(margin).getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('keeps a record that no longer resolves listed, with no link', async () => {
    serveBrief(brief());
    await renderTab();

    const margins = await screen.findAllByRole('region', { name: 'Rests on' });
    const second = margins[1] as HTMLElement;
    await within(second).findByText('No longer on the board');
    expect(within(second).queryByRole('button', { name: /EMB-1/ })).toBeNull();
    expect(within(second).getByText('EMB-1')).toBeDefined();
  });

  it('says the cited records did not load when their read fails, rather than loading for ever', async () => {
    serveBrief(brief());
    vi.mocked(briefRecords).mockRejectedValue(new Error('the host did not answer'));
    await renderTab();

    const margins = await screen.findAllByRole('region', { name: 'Rests on' });
    const first = margins[0] as HTMLElement;
    expect((await within(first).findAllByText('Didn’t load')).length).toBeGreaterThan(0);
    expect(first.querySelector('[data-state="loading"]')).toBeNull();
  });

  it('opens a cited record in the preview drawer, whose Open leads to its page', async () => {
    serveBrief(brief());
    await renderTab();

    const seed = await screen.findByRole('button', { name: 'MMR-s2 Export runs out of memory' });
    await userEvent.click(seed);

    const drawer = await screen.findByRole('dialog', { name: 'Export runs out of memory' });
    expect(within(drawer).getByRole('link', { name: 'Open MMR-s2' })).toHaveAttribute(
      'href',
      '/p/MMR/s2',
    );
  });

  it('closes with the strip, each count a link to its list over the brief’s window', async () => {
    serveBrief(brief());
    await renderTab();

    const strip = await screen.findByText(/^Since Thursday’s brief:|^Since Thursday's brief:/);
    const tasks = within(strip).getByRole('link', { name: '7 tasks finished' });
    expect(tasks.getAttribute('href')).toContain('/p/MMR/tasks?');
    expect(tasks.getAttribute('href')).toContain('status=done');
    expect(within(strip).getByRole('link', { name: '2 sessions' }).getAttribute('href')).toContain(
      'tag=session_summary',
    );
    expect(within(strip).getByRole('link', { name: '5 new seeds' })).toBeDefined();
    expect(strip.textContent).toMatch(/: 7 tasks finished, 2 sessions, 5 new seeds\.$/);
  });

  it('marks the brief read by its own id once its pieces show', async () => {
    serveBrief(brief());
    const client = quietClient();
    await renderTab({ client });

    await waitFor(() => {
      expect(readInboxEntry).toHaveBeenCalledWith({ data: { id: 'MMR-b2' } });
    });
    // The mark refreshes the brief and the project's latest, which the tab's dot reads.
    await waitFor(() => {
      expect(client.getQueryData<EngineBrief>(['briefs', 'one', 'MMR-b2'])?.read_at).not.toBeNull();
      expect(client.getQueryData<EngineBrief>(['briefs', 'latest', 'MMR'])?.read_at).not.toBeNull();
    });
    expect(readInboxEntry).toHaveBeenCalledTimes(1);
  });

  it('marks nothing while the page’s host read is offline', async () => {
    serveBrief(brief());
    await renderTab({ offline: true });

    await screen.findByRole('heading', { level: 3, name: 'The export runs out of memory' });
    await screen.findByText(/^Since Thursday's brief:/);
    expect(readInboxEntry).not.toHaveBeenCalled();
  });

  it('never marks a brief that is already read', async () => {
    serveBrief(brief({ read_at: new Date('2026-12-04T13:00:00.000Z') }));
    await renderTab();

    await screen.findByRole('heading', { level: 2, name: "Friday's brief" });
    expect(readInboxEntry).not.toHaveBeenCalled();
  });

  it('says how to start briefs while the switch is off and there is none', async () => {
    serveBrief(null);
    await renderTab({ briefed: false });

    await expect(
      screen.findByText('Daily briefs are off. Turn the switch on to get a brief each morning.'),
    ).resolves.toBeDefined();
    expect(screen.getByRole('switch', { name: 'Daily brief' })).not.toBeChecked();
  });

  it('shows a failed run in the state banner over the last good brief, with Try again', async () => {
    serveBrief(brief());
    serveRun({ latest: briefRunView() });
    vi.mocked(startBrief).mockResolvedValue({ runId: 'run-c', state: 'started' });
    await renderTab();

    const banner = await screen.findByRole('region', {
      name: "This morning's brief did not finish",
    });
    expect(within(banner).getByText('07:12')).toBeDefined();
    expect(
      within(banner).getByText(
        'The run did not finish within its time limit (20 minutes) and was stopped. The last good brief stays below.',
      ),
    ).toBeDefined();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4);
    await userEvent.click(within(banner).getByRole('button', { name: 'Try again' }));
    expect(startBrief).toHaveBeenCalledWith({ data: { project: 'MMR' } });
  });

  it('writes the switch on the project as soon as it flips', async () => {
    serveBrief(null);
    vi.mocked(updateProject).mockResolvedValue(projectNode(true));
    await renderTab({ briefed: false });

    await userEvent.click(await screen.findByRole('switch', { name: 'Daily brief' }));

    expect(updateProject).toHaveBeenCalledWith({ data: { briefed: true, id: 'MMR' } });
  });

  it('returns a refused switch to its saved position and says why in a polite line under it', async () => {
    serveBrief(null);
    vi.mocked(updateProject).mockRejectedValue(
      new MimirError('conflict', 'project MMR is archived'),
    );
    const raised = vi.spyOn(toast, 'error');
    await renderTab({ briefed: false });
    const toggle = await screen.findByRole('switch', { name: 'Daily brief' });

    await userEvent.click(toggle);

    const why = await screen.findByText('project MMR is archived');
    expect(why.closest('[aria-live="polite"]')).not.toBeNull();
    // The polite line says why; no Notice repeats it.
    expect(raised).not.toHaveBeenCalled();
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeEnabled();
  });

  it('holds the switch while the page is offline', async () => {
    serveBrief(brief());
    await renderTab({ offline: true });

    await expect(screen.findByRole('switch', { name: 'Daily brief' })).resolves.toBeDisabled();
  });
});
