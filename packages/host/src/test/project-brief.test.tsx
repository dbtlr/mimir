import { MimirError } from '@mimir/contract';
import type { BriefPiece, EngineBrief } from '@mimir/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';

import type { BriefChanges } from '../api/brief-queries';
import { briefRun, startBrief } from '../api/fns/agent';
import type { BriefRunCard, BriefRunView } from '../api/fns/agent';
import {
  briefChanges,
  briefRecords,
  getBrief,
  latestBrief,
  markBriefRead,
} from '../api/fns/briefs';
import { getSeed } from '../api/fns/browse';
import { getNode } from '../api/fns/nodes';
import { updateProject } from '../api/fns/shell';
import { launchPieceT3 } from '../api/fns/t3';
import { toast } from '../components/patterns/notice';
import { BriefTab } from '../components/project-brief';
import { claimShown } from '../lib/brief-shown';
import type { CitedRecord } from '../lib/cited-records';
import { consoleRoutes } from '../router';
import { engineSeed } from './browse-fixtures';
import { serveBrowse } from './browse-fns';
import { engineNode, engineProject, engineTree } from './engine-fixtures';
import { serveNodes } from './node-fns';
import { renderInRouter, renderRoute } from './router';
import { serveShell } from './shell-fns';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';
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
 * A project's Brief tab (ADR 0019 and ADR 0013, MMR-868 refinements): each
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
 * by its id; marking one read keeps it read, as the Engine does.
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
  vi.mocked(markBriefRead).mockImplementation(async ({ data }) => {
    const read = { ...(saved.get(data.id) ?? brief()), id: data.id, read_at: new Date() };
    saved.set(data.id, read);
    if (current?.id === data.id) {
      current = read;
    }
    return read;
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

/** The tab's Refresh, once the run read has answered. */
const refreshButton = () => screen.findByRole('button', { name: 'Refresh' });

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

  it('leads a cited phase’s preview with its status, read as the preview opens, and an artifact’s with its kind', async () => {
    serveBrief(brief());
    serveNodes({
      nodes: [
        engineNode({ id: 'MMR-4', status: 'in_progress', title: 'Foundation', type: 'phase' }),
      ],
    });
    await renderTab();

    const [cite] = await screen.findAllByRole('button', { name: 'MMR-4 Foundation' });
    await userEvent.click(cite as HTMLElement);
    const phase = await screen.findByRole('dialog', { name: 'Foundation' });
    await expect(within(phase).findByText('In progress')).resolves.toBeDefined();
    expect(within(phase).queryByText('Phase')).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    await userEvent.click(screen.getByRole('button', { name: 'MMR-a3 Export trace' }));
    const artifact = await screen.findByRole('dialog', { name: 'Export trace' });
    expect(within(artifact).getByText('Artifact')).toBeDefined();
  });

  it('reads a cited seed only when its preview opens, then shows its standing, when it was filed, and its lede', async () => {
    serveBrief(brief());
    serveBrowse({
      seeds: [
        engineSeed({
          id: 'MMR-s2',
          lede: 'The export holds the whole board in memory.',
          title: 'Export runs out of memory',
        }),
      ],
    });
    await renderTab();

    const cited = await screen.findByRole('button', { name: 'MMR-s2 Export runs out of memory' });
    expect(getSeed).not.toHaveBeenCalled();
    await userEvent.click(cited);

    const drawer = await screen.findByRole('dialog', { name: 'Export runs out of memory' });
    await expect(within(drawer).findByText(/^To triage\./)).resolves.toBeDefined();
    expect(within(drawer).getByText('The export holds the whole board in memory.')).toBeDefined();
  });

  it('leaves the body out of a preview with no blocks: an artifact’s is its head and Open', async () => {
    serveBrief(brief());
    await renderTab();

    await userEvent.click(await screen.findByRole('button', { name: 'MMR-a3 Export trace' }));

    const drawer = await screen.findByRole('dialog', { name: 'Export trace' });
    expect(within(drawer).getByRole('link', { name: 'Open MMR-a3' })).toBeDefined();
    expect(drawer.querySelector('[data-slot="preview-body"]')).toBeNull();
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

  it('links a zero count to its list too', async () => {
    serveBrief(brief(), changes({ seeds: 0, sessions: 1, tasks: 3 }));
    await renderTab();

    const strip = await screen.findByText(/^Since Thursday's brief:/);
    expect(within(strip).getByRole('link', { name: '1 session' })).toBeDefined();
    expect(within(strip).getByRole('link', { name: '0 new seeds' }).getAttribute('href')).toContain(
      '/p/MMR/seeds?',
    );
  });

  it('names the previous brief by the day it was written, not the day its board was read', async () => {
    // Thursday's brief read the board at 23:30 on Wednesday and was written at 07:02 on Thursday.
    const late = changes();
    const atOrAfter = '2026-12-03T04:30:00.001Z';
    serveBrief(brief(), {
      ...late,
      seeds: {
        ...late.seeds,
        target: { ...late.seeds.target, search: { ...late.seeds.target.search, atOrAfter } },
      },
      sessions: {
        ...late.sessions,
        target: { ...late.sessions.target, search: { ...late.sessions.target.search, atOrAfter } },
      },
      tasks: {
        ...late.tasks,
        target: { ...late.tasks.target, search: { ...late.tasks.target.search, atOrAfter } },
      },
    });
    await renderTab();

    await expect(screen.findByText(/^Since Thursday's brief:/)).resolves.toBeDefined();
  });

  it('draws no strip under a project’s first brief', async () => {
    serveBrief(brief(), null);
    await renderTab();

    await screen.findByRole('heading', { level: 2, name: "Friday's brief" });
    await waitFor(() => {
      expect(briefChanges).toHaveBeenCalledWith({ data: { id: 'MMR-b2' } });
    });
    expect(screen.queryByText(/^Since/)).toBeNull();
  });

  it('marks the brief read by its own id once its pieces show', async () => {
    serveBrief(brief());
    await renderTab();

    await waitFor(() => {
      expect(markBriefRead).toHaveBeenCalledWith({ data: { id: 'MMR-b2' } });
    });
    expect(markBriefRead).toHaveBeenCalledTimes(1);
  });

  it('marks nothing while no claim is in view, and marks the brief once a scroll shows one (MMR-906)', async () => {
    vi.mocked(claimShown).mockReturnValue(false);
    serveBrief(brief());
    const { container } = await renderTab();

    await screen.findByRole('heading', { level: 3, name: 'The export runs out of memory' });
    await screen.findByText(/^Since Thursday's brief:/);
    expect(markBriefRead).not.toHaveBeenCalled();

    vi.mocked(claimShown).mockReturnValue(true);
    container.querySelector('main')?.dispatchEvent(new Event('scroll'));

    await waitFor(() => {
      expect(markBriefRead).toHaveBeenCalledWith({ data: { id: 'MMR-b2' } });
    });
    expect(markBriefRead).toHaveBeenCalledTimes(1);
  });

  it('marks nothing while the page’s host read is offline', async () => {
    serveBrief(brief());
    await renderTab({ offline: true });

    await screen.findByRole('heading', { level: 3, name: 'The export runs out of memory' });
    await screen.findByText(/^Since Thursday's brief:/);
    expect(markBriefRead).not.toHaveBeenCalled();
  });

  it('never marks a brief that is already read', async () => {
    serveBrief(brief({ read_at: new Date('2026-12-04T13:00:00.000Z') }));
    await renderTab();

    await screen.findByRole('heading', { level: 2, name: "Friday's brief" });
    expect(markBriefRead).not.toHaveBeenCalled();
  });

  it('sends a failed mark again on a later render, and stops once it lands', async () => {
    serveBrief(brief());
    vi.mocked(markBriefRead).mockRejectedValueOnce(new Error('the host did not answer'));
    await renderTab();

    // The failed mark's refetch renders the tab again, with its pieces still on screen.
    await waitFor(() => {
      expect(markBriefRead).toHaveBeenCalledTimes(2);
    });
    await screen.findByRole('heading', { level: 2, name: "Friday's brief" });
    // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for any further mark to send
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(markBriefRead).toHaveBeenCalledTimes(2);
  });

  it('sends a mark that keeps failing once more, never in a loop', async () => {
    serveBrief(brief());
    vi.mocked(markBriefRead).mockRejectedValue(new Error('MMR is archived'));
    await renderTab();

    await waitFor(() => {
      expect(markBriefRead).toHaveBeenCalledTimes(2);
    });
    // oxlint-disable-next-line promise/avoid-new -- a few macrotasks for any further mark to send
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(markBriefRead).toHaveBeenCalledTimes(2);
  });

  it('says when the first brief comes while the switch is on and there is none', async () => {
    serveBrief(null);
    await renderTab();

    await expect(
      screen.findByText('The first brief is written tomorrow morning.'),
    ).resolves.toBeDefined();
    expect(screen.getByRole('switch', { name: 'Daily brief' })).toBeChecked();
  });

  it('says how to start briefs while the switch is off and there is none', async () => {
    serveBrief(null);
    await renderTab({ briefed: false });

    await expect(
      screen.findByText('Daily briefs are off. Turn the switch on to get a brief each morning.'),
    ).resolves.toBeDefined();
    expect(screen.getByRole('switch', { name: 'Daily brief' })).not.toBeChecked();
  });

  it('names the day of a brief with no pieces that was not written today, and says the switch is off', async () => {
    serveBrief(
      brief({
        pieces: [],
        read_at: new Date('2026-12-03T12:02:00.000Z'),
        saved_at: new Date('2026-12-03T12:02:00.000Z'),
      }),
    );
    await renderTab({ briefed: false });

    await expect(
      screen.findByText('Nothing on the board stood out on Thursday.'),
    ).resolves.toBeDefined();
    expect(screen.getByText('Daily briefs are off. The last brief stays below.')).toBeDefined();
  });

  it('says nothing stood out for a brief with no pieces, and marks nothing', async () => {
    serveBrief(brief({ pieces: [], read_at: new Date('2026-12-04T12:02:00.000Z') }));
    await renderTab();

    await expect(
      screen.findByText('Nothing on the board stood out this morning.'),
    ).resolves.toBeDefined();
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
    await screen.findByText(/^Since Thursday's brief:/);
    expect(markBriefRead).not.toHaveBeenCalled();
  });

  it('keeps the last brief in the full reader while the switch is off', async () => {
    serveBrief(brief());
    await renderTab({ briefed: false });

    await expect(
      screen.findByText('Daily briefs are off. The last brief stays below.'),
    ).resolves.toBeDefined();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4);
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

/** Start a piece's thread, which T3 does not answer, then close the drawer. */
async function startUnanswered() {
  const opener = await screen.findByRole('button', { name: 'Fix the board export' });
  await waitFor(() => {
    expect(opener).toBeEnabled();
  });
  await userEvent.click(opener);
  const dialog = await screen.findByRole('dialog', { name: 'Fix the board export' });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Start thread' }));
  await within(dialog).findByText('T3 didn’t answer. Start thread again to retry.');
  await userEvent.keyboard('{Escape}');
  await waitFor(() => {
    expect(dialog).not.toBeInTheDocument();
  });
}

describe('the Brief tab on a phone (MMR-868)', () => {
  beforeEach(() => {
    stubViewport('phone');
  });

  it('reads one piece to a screen, with its position, and turns with Previous and Next', async () => {
    serveBrief(brief());
    await renderTab();

    await screen.findByRole('heading', { level: 3, name: FOUR_PIECES[0]?.title });
    expect(screen.getByText('Friday, written 07:02')).toBeDefined();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1);
    const position = screen.getByText(/of 4$/);
    expect(position.textContent).toBe('1 of 4');
    const previous = screen.getByRole('button', { name: 'Previous piece' });
    expect(previous).toHaveAttribute('aria-disabled', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Next piece' }));

    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(FOUR_PIECES[1]?.title);
    expect(position.textContent).toBe('2 of 4');
    expect(previous).not.toHaveAttribute('aria-disabled');
  });

  it('lists three records under the piece, and shows the strip only after the last piece', async () => {
    serveBrief(brief());
    await renderTab();

    const list = await screen.findByRole('region', { name: 'Rests on' });
    await within(list).findByRole('button', { name: 'MMR-1 Fix the board export' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list).getByRole('button', { name: '3 more records' })).toBeDefined();
    expect(screen.queryByText(/^Since Thursday's brief/)).toBeNull();

    const next = screen.getByRole('button', { name: 'Next piece' });
    for (let turn = 0; turn < 3; turn += 1) {
      await userEvent.click(next);
    }

    expect(next).toHaveAttribute('aria-disabled', 'true');
    await expect(screen.findByText(/^Since Thursday's brief/)).resolves.toBeDefined();
  });

  it('keeps its piece position when a newer brief is saved', async () => {
    const served = serveBrief(brief());
    const client = quietClient();
    await renderInRouter(<BriefTab project={projectNode()} offline={false} />, client);
    await screen.findByRole('heading', { level: 3, name: FOUR_PIECES[0]?.title });
    await userEvent.click(screen.getByRole('button', { name: 'Next piece' }));

    served.save(brief({ id: 'MMR-b3', pieces: [piece('A newer claim', ['MMR-1'])], seq: 3 }));
    await client.invalidateQueries({ queryKey: ['briefs', 'latest', 'MMR'] });

    await screen.findByRole('link', { name: 'Read the new brief' });
    expect(screen.getByText(/of 4$/).textContent).toBe('2 of 4');
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe(FOUR_PIECES[1]?.title);
  });

  it('a piece’s retry after T3 did not answer keeps its attempt when the reader pages away and back', async () => {
    const withAction = piece('The export runs out of memory', ['MMR-1'], {
      action_prompt: 'Plan an export that writes records as it reads them.',
      action_statement: 'Fix the board export',
    });
    serveBrief(brief({ pieces: [withAction, ...FOUR_PIECES.slice(1)] }));
    serveT3Launch(connectedCatalog([reachableSystem()]));
    vi.mocked(launchPieceT3).mockResolvedValue({ state: 'unreachable' });
    await renderTab();

    await startUnanswered();
    await userEvent.click(screen.getByRole('button', { name: 'Next piece' }));
    await userEvent.click(screen.getByRole('button', { name: 'Previous piece' }));
    await startUnanswered();

    const attempts = vi.mocked(launchPieceT3).mock.calls.map(([call]) => call.data.attempt);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toBe(attempts[0]);
  });

  it('shows no bar, arrows, or position for a one-piece brief', async () => {
    serveBrief(brief({ pieces: [piece('One thing worth saying', ['MMR-1'])] }));
    await renderTab();

    await screen.findByRole('heading', { level: 3, name: 'One thing worth saying' });
    expect(screen.queryByRole('button', { name: 'Next piece' })).toBeNull();
    expect(screen.queryByText(/of 1$/)).toBeNull();
  });
});

/** The MMR project on the page's shell and node reads, with `latest` as its latest brief. */
function serveProject(latest: EngineBrief | null) {
  const project = projectNode(true);
  serveShell({
    projects: [project],
    trees: {
      MMR: engineTree({ id: 'MMR', status: 'in_progress', title: 'Mimir', type: 'project' }),
    },
  });
  serveNodes({ nodes: [project] });
  serveBrief(latest);
}

describe('the Brief tab on the project page (MMR-868)', () => {
  beforeEach(() => {
    stubViewport('desktop');
  });

  it('carries a dot on the Brief tab while the latest brief is unread', async () => {
    serveProject(brief());
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    await expect(screen.findByRole('tab', { name: 'Brief unread' })).resolves.toBeDefined();
  });

  it('carries no dot for a brief with no pieces', async () => {
    serveProject(brief({ pieces: [] }));
    await renderRoute(consoleRoutes, '/p/MMR', quietClient());

    await screen.findByRole('tab', { name: 'Brief' });
    await waitFor(() => {
      expect(latestBrief).toHaveBeenCalled();
    });
    expect(screen.queryByRole('tab', { name: 'Brief unread' })).toBeNull();
  });

  it('keeps the brief it shows when a newer one is saved, marks only that one, and cues the newer one', async () => {
    serveProject(brief({ id: 'MMR-b2', read_at: new Date('2026-12-04T12:30:00Z') }));
    const client = quietClient();
    await renderRoute(consoleRoutes, '/p/MMR?tab=brief', client);
    await screen.findByRole('heading', { level: 2, name: "Friday's brief" });
    vi.mocked(latestBrief).mockImplementation(async () => brief({ id: 'MMR-b3', seq: 3 }));
    await client.invalidateQueries({ queryKey: ['briefs', 'latest', 'MMR'] });
    await waitFor(() => expect(latestBrief).toHaveBeenCalledTimes(3));
    // The cue renders from the newer read, so any mark it caused has run by then.
    const cue = await screen.findByRole('link', { name: 'Read the new brief' });
    expect(markBriefRead).not.toHaveBeenCalledWith({ data: { id: 'MMR-b3' } });
    expect(cue.getAttribute('href')).toBe('/p/MMR/b3');
    expect(screen.getByText(/^A newer brief was written\./)).toBeDefined();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4);
  });

  it('opens at ?tab=brief, marks the brief read, and drops the dot', async () => {
    serveProject(brief());
    await renderRoute(consoleRoutes, '/p/MMR?tab=brief', quietClient());

    await screen.findByRole('tab', { name: /^Brief/, selected: true });
    await screen.findByRole('heading', { level: 2, name: "Friday's brief" });
    await waitFor(() => {
      expect(markBriefRead).toHaveBeenCalledWith({ data: { id: 'MMR-b2' } });
    });
    await expect(screen.findByRole('tab', { name: 'Brief' })).resolves.toBeDefined();
    expect(getNode).toHaveBeenCalled();
  });
});

describe('a brief’s own page (MMR-868)', () => {
  const EARLIER = brief({
    id: 'MMR-b1',
    pieces: [piece('Yesterday’s one claim', ['MMR-1'])],
    saved_at: new Date('2026-12-03T12:02:00.000Z'),
    seq: 1,
  });

  beforeEach(() => {
    stubViewport('desktop');
    serveProject(brief());
    vi.mocked(getBrief).mockImplementation(async ({ data }) => {
      if (data.id === 'MMR-b1') {
        return EARLIER;
      }
      throw new MimirError('not_found', `${data.id} doesn't exist`);
    });
    vi.mocked(markBriefRead).mockImplementation(async ({ data }) => ({
      ...(data.id === EARLIER.id ? EARLIER : brief()),
      read_at: new Date(),
    }));
  });

  it('renders the brief its id names under the project, Brief selected, and says it is an earlier one', async () => {
    await renderRoute(consoleRoutes, '/p/MMR/b1', quietClient());

    await expect(
      screen.findByRole('heading', { level: 2, name: "Thursday's brief" }),
    ).resolves.toBeDefined();
    expect(screen.getByRole('heading', { level: 3, name: 'Yesterday’s one claim' })).toBeDefined();
    expect(screen.getByRole('tab', { name: /^Brief/, selected: true })).toBeDefined();
    const latest = screen.getByRole('link', { name: 'Read the latest brief' });
    expect(latest.getAttribute('href')).toBe('/p/MMR?tab=brief');
  });

  it('says the latest run failed without promising the last good brief below', async () => {
    serveRun({ latest: briefRunView() });
    await renderRoute(consoleRoutes, '/p/MMR/b1', quietClient());

    const banner = await screen.findByRole('region', {
      name: "This morning's brief did not finish",
    });
    expect(
      within(banner).getByText(
        'The run did not finish within its time limit (20 minutes) and was stopped.',
      ),
    ).toBeDefined();
  });

  it('marks the brief it shows, by its own id, never the latest', async () => {
    await renderRoute(consoleRoutes, '/p/MMR/b1', quietClient());

    await waitFor(() => {
      expect(markBriefRead).toHaveBeenCalledWith({ data: { id: 'MMR-b1' } });
    });
    expect(markBriefRead).not.toHaveBeenCalledWith({ data: { id: 'MMR-b2' } });
  });

  it('reads the strip through the brief it shows, not the latest', async () => {
    await renderRoute(consoleRoutes, '/p/MMR/b1', quietClient());

    await screen.findByRole('heading', { level: 2, name: "Thursday's brief" });
    await waitFor(() => {
      expect(briefChanges).toHaveBeenCalledWith({ data: { id: 'MMR-b1' } });
    });
    expect(briefChanges).not.toHaveBeenCalledWith({ data: { id: 'MMR-b2' } });
  });

  it.each(['/MMR-b1', '/mmr-B1', '/p/mmr/b001'])('moves %s to /p/MMR/b1', async (path) => {
    const { router: testRouter } = await renderRoute(consoleRoutes, path, quietClient());

    await waitFor(() => {
      expect(testRouter.state.location.pathname).toBe('/p/MMR/b1');
    });
  });

  it('is not found for a brief that does not exist', async () => {
    await renderRoute(consoleRoutes, '/p/MMR/b9', quietClient());

    await expect(
      screen.findByText(/not found|doesn’t exist|doesn't exist/i),
    ).resolves.toBeDefined();
    expect(screen.queryByRole('region', { name: 'Rests on' })).toBeNull();
  });
});

describe('Refresh on the Brief tab (MMR-871)', () => {
  beforeEach(() => {
    stubViewport('desktop');
    serveBrief(brief({ read_at: new Date('2026-12-04T12:30:00.000Z') }));
  });

  it('shows no Refresh while agent runs are not set up on the host', async () => {
    await renderTab();
    await screen.findByRole('switch', { name: 'Daily brief' });
    await waitFor(() => {
      expect(briefRun).toHaveBeenCalled();
    });
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('starts a brief run for the project now, and shows that a brief is being written', async () => {
    serveRun();
    vi.mocked(startBrief).mockImplementation(async () => {
      serveRun({
        latest: briefRunView({
          endedAt: null,
          outcome: null,
          startedAt: new Date(),
          state: 'running',
        }),
      });
      return { runId: 'run-b', state: 'started' };
    });
    await renderTab();

    const refresh = await refreshButton();
    expect(refresh.getAttribute('aria-disabled')).toBe('false');
    await userEvent.click(refresh);

    expect(startBrief).toHaveBeenCalledWith({ data: { project: 'MMR' } });
    await screen.findByText('Writing a new brief, started just now.');
    expect(refresh.getAttribute('aria-disabled')).toBe('true');
  });

  it('holds Refresh while the project’s brief run is writing, and a press does nothing', async () => {
    serveRun({
      latest: briefRunView({
        endedAt: null,
        outcome: null,
        startedAt: new Date('2026-12-04T13:52:00.000Z'),
        state: 'running',
        trigger: 'console',
      }),
    });
    await renderTab();

    await screen.findByText('Writing a new brief, started 8m ago.');
    const refresh = await refreshButton();
    expect(refresh.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(refresh);
    expect(startBrief).not.toHaveBeenCalled();
  });

  it('cues the brief a run it watched has written, once, and keeps the brief it shows', async () => {
    const running = briefRunView({ endedAt: null, outcome: null, state: 'running' });
    serveRun({ latest: running });
    const client = quietClient();
    await renderTab({ client });
    await screen.findByText(/^Writing a new brief/);

    serveBrief(brief({ id: 'MMR-b3', saved_at: new Date('2026-12-04T13:59:00.000Z'), seq: 3 }));
    serveRun({
      latest: {
        ...running,
        endedAt: new Date(),
        outcome: 'succeeded: saved MMR-b3',
        state: 'succeeded',
      },
    });
    // The read's next poll, without waiting out its interval.
    await client.invalidateQueries({ queryKey: ['agent'] });

    const link = await screen.findByRole('link', { name: 'Read the new brief' });
    expect(link.getAttribute('href')).toBe('/p/MMR/b3');
    expect(screen.getAllByRole('link', { name: 'Read the new brief' })).toHaveLength(1);
    expect(screen.getByText(/^A newer brief was written\./)).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: "Friday's brief" })).toBeDefined();
  });

  it('cues the brief of a run that ended before any read saw it running', async () => {
    serveRun();
    const client = quietClient();
    await renderTab({ client });
    await refreshButton();

    serveBrief(brief({ id: 'MMR-b3', saved_at: new Date('2026-12-04T13:59:00.000Z'), seq: 3 }));
    serveRun({
      latest: briefRunView({
        endedAt: new Date(),
        id: 'run-c',
        outcome: 'succeeded: saved MMR-b3',
        startedAt: new Date(),
        state: 'succeeded',
      }),
    });
    // The read's next poll, without waiting out its interval.
    await client.invalidateQueries({ queryKey: ['agent'] });

    const link = await screen.findByRole('link', { name: 'Read the new brief' });
    expect(link.getAttribute('href')).toBe('/p/MMR/b3');
  });

  it('holds Refresh while the switch is off', async () => {
    serveRun();
    await renderTab({ briefed: false });

    const refresh = await refreshButton();
    expect(refresh.getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(refresh);
    expect(startBrief).not.toHaveBeenCalled();
  });

  it('names another run holding the slot, and holds Refresh until it ends', async () => {
    serveRun({
      otherRun: {
        id: 'run-g',
        kind: 'groom',
        startedAt: new Date('2026-12-04T13:50:00.000Z'),
        task: 'MMR-12',
      },
    });
    await renderTab();

    await screen.findByText(
      'Agents run one at a time. Refresh can start once the agent grooming MMR-12 finishes.',
    );
    expect((await refreshButton()).getAttribute('aria-disabled')).toBe('true');
  });

  it('holds Refresh and Try again while the page is offline', async () => {
    serveRun({ latest: briefRunView() });
    await renderTab({ offline: true });

    const tryAgain = await screen.findByRole('button', { name: 'Try again' });
    expect(tryAgain.getAttribute('aria-disabled')).toBe('true');
    expect((await refreshButton()).getAttribute('aria-disabled')).toBe('true');
    await userEvent.click(tryAgain);
    expect(startBrief).not.toHaveBeenCalled();
  });

  it('says why the host refused a start', async () => {
    serveRun();
    vi.mocked(startBrief).mockResolvedValue({
      refusal: { reason: 'project-archived' },
      state: 'refused',
    });
    await renderTab();

    await userEvent.click(await refreshButton());

    expect((await screen.findByRole('alert')).textContent).toBe(
      'An archived project gets no brief.',
    );
  });

  it('offers Refresh where there is no brief yet', async () => {
    serveBrief(null);
    serveRun();
    await renderTab();

    await expect(
      screen.findByText('The first brief is written tomorrow morning. Refresh writes one now.'),
    ).resolves.toBeDefined();
  });

  it('keeps the first-brief line but drops the Refresh promise while the writer is unavailable', async () => {
    serveBrief(null);
    vi.mocked(briefRun).mockResolvedValue({ reason: 'disconnected', state: 'unavailable' });
    await renderTab();

    await screen.findByText('The first brief is written tomorrow morning.');
    expect(screen.queryByText(/Refresh writes one now/)).toBeNull();
  });

  it('names why a held Refresh waits', async () => {
    serveBrief(null);
    vi.mocked(briefRun).mockResolvedValue({ reason: 'disconnected', state: 'unavailable' });
    await renderTab();

    const refresh = await refreshButton();
    expect(refresh).toHaveAccessibleDescription(
      'The host’s agent token was refused, so no brief can be written now.',
    );
  });

  it('promises no brief below a failed run when the tab opened before the first brief was saved', async () => {
    const served = serveBrief(null);
    serveRun();
    const client = quietClient();
    await renderTab({ client });
    await screen.findByText(/^The first brief is written tomorrow morning\./);

    // A run saves the first brief, and a later run fails, while the tab stays open.
    served.save(brief());
    serveRun({ latest: briefRunView() });
    await client.invalidateQueries({ queryKey: ['briefs'] });
    await client.invalidateQueries({ queryKey: ['agent'] });

    await screen.findByRole('link', { name: 'Read the new brief' });
    const banner = await screen.findByRole('region', {
      name: "This morning's brief did not finish",
    });
    expect(
      within(banner).getByText(
        'The run did not finish within its time limit (20 minutes) and was stopped.',
      ),
    ).toBeDefined();
  });

  it('lets the status line speak while the first brief is being written', async () => {
    serveBrief(null);
    serveRun({
      latest: briefRunView({
        endedAt: null,
        outcome: null,
        startedAt: new Date(),
        state: 'running',
      }),
    });
    await renderTab();

    await screen.findByText('Writing a new brief, started just now.');
    expect(screen.queryByText(/tomorrow morning/)).toBeNull();
    expect(screen.queryByText(/Refresh writes one now/)).toBeNull();
  });
});
