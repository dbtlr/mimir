import { MimirError } from '@mimir/contract';
import type { BriefPiece, EngineBrief } from '@mimir/contract';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { connectT3, launchPieceT3, t3Catalog, t3Origin } from '../api/fns/t3';
import type { T3PieceLaunchInput, T3PieceLaunchResult } from '../api/fns/t3';
import { PieceAction } from '../components/brief-piece-action';
import { toast } from '../components/patterns/notice';
import { renderInRouter } from './router';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';
import { stubViewport } from './viewport';

vi.mock('../api/fns/t3');
vi.mock('../lib/leave-for');
vi.mock('../components/patterns/notice', () => ({
  NoticeHost: () => null,
  toast: { error: vi.fn(), success: vi.fn() },
}));

/*
 * A daily brief piece's action (ADR 0040 and ADR 0019, MMR-870 refinements):
 * the button named by the action statement, the drawer that shows the action
 * prompt whole in an editable field beside Launch in T3's settings, and Start
 * thread, which sends exactly the field's text. A start T3 did not answer is
 * retried under the same attempt; a changed text or a refused start is a new
 * attempt. Without T3, the button says what is missing.
 */

const PROMPT =
  'Triage MMR-s178: the store export ran out of memory. Plan an export that writes records as it reads them.';

function piece(extra: Partial<BriefPiece> = {}): BriefPiece {
  return {
    action_prompt: PROMPT,
    action_statement: 'Fix the board export',
    brief: 'Why it matters.',
    related_records: [],
    theme: 'urgent',
    title: 'The export runs out of memory',
    ...extra,
  };
}

/** Saved 07:02 on Friday 4 December 2026 in the pinned zone (New York). */
const BRIEF: EngineBrief = {
  id: 'MMR-b2',
  model: 'Claude Fable 5.2',
  page_read_at: new Date('2026-12-04T11:58:00.000Z'),
  pieces: [piece(), piece({ action_prompt: null, action_statement: null })],
  project_key: 'MMR',
  read_at: null,
  saved_at: new Date('2026-12-04T12:02:00.000Z'),
  seq: 2,
};

const LAUNCHED: T3PieceLaunchResult = {
  environmentId: 'env-1',
  label: 'Valhalla',
  state: 'launched',
  threadId: 'thread-1',
};

const quietClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

async function renderAction(index = 0) {
  return renderInRouter(
    <PieceAction brief={BRIEF} index={index} look="page" attempts={new Map()} />,
    quietClient(),
  );
}

const button = () => screen.findByRole('button', { name: 'Fix the board export' });

async function openDrawer() {
  const opener = await button();
  await waitFor(() => {
    expect(opener).toBeEnabled();
  });
  await userEvent.click(opener);
  return screen.findByRole('dialog', { name: 'Fix the board export' });
}

const prompt = (dialog: HTMLElement) => within(dialog).getByRole('textbox', { name: 'Prompt' });
const startThread = (dialog: HTMLElement) =>
  within(dialog).getByRole('button', { name: 'Start thread' });

const sent = (): T3PieceLaunchInput[] =>
  vi.mocked(launchPieceT3).mock.calls.map(([call]) => (call as { data: T3PieceLaunchInput }).data);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-04T14:00:00.000Z'), toFake: ['Date'] });
  stubViewport('desktop');
  localStorage.clear();
  serveT3Launch(connectedCatalog([reachableSystem()]));
  vi.mocked(launchPieceT3).mockResolvedValue(LAUNCHED);
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a piece's action (MMR-870)", () => {
  it('shows the action statement as a button; a piece with no action shows none', async () => {
    await renderAction(1);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('opens the drawer on the prompt, whole and editable, with the launch settings and what Start does', async () => {
    await renderAction();

    const dialog = await openDrawer();

    expect(dialog).toHaveAccessibleDescription('From the brief MMR-b2, Friday');
    expect(prompt(dialog)).toHaveValue(PROMPT);
    expect(
      within(dialog).getByText('Sent as the thread’s first message, as it reads here.'),
    ).toBeDefined();
    expect(within(dialog).getByText('System')).toBeDefined();
    expect(within(dialog).getByText('Model')).toBeDefined();
    expect(within(dialog).getByText('Runtime')).toBeDefined();
    expect(within(dialog).getByRole('button', { name: /Advanced/ })).toBeDefined();
    expect(startThread(dialog)).toHaveAccessibleDescription(
      'Starts a new T3 thread. Nothing is filed on the board.',
    );
  });

  it('sends exactly the text in the field, as edited, with the piece and the choice, and closes on launch', async () => {
    await renderAction();
    const dialog = await openDrawer();
    const edited = `${PROMPT}\n\nLeave the production host alone.`;
    fireEvent.change(prompt(dialog), { target: { value: edited } });

    await userEvent.click(startThread(dialog));

    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument();
    });
    expect(sent()).toStrictEqual([
      expect.objectContaining({
        brief: 'MMR-b2',
        environmentId: 'env-1',
        message: edited,
        piece: 1,
        projectId: 'proj-1',
      }),
    ]);
    expect(sent()[0]).not.toHaveProperty('task');
    expect(toast.success).toHaveBeenCalledWith('Thread started on Valhalla.', expect.anything());
  });

  it('holds the commit while the prompt is blank', async () => {
    await renderAction();
    const dialog = await openDrawer();

    fireEvent.change(prompt(dialog), { target: { value: '   ' } });

    expect(startThread(dialog)).toBeDisabled();
  });

  it('holds the commit while the prompt holds only characters a reader cannot see', async () => {
    await renderAction();
    const dialog = await openDrawer();

    fireEvent.change(prompt(dialog), { target: { value: '\u200B\u2060\uFEFF\n' } });

    expect(startThread(dialog)).toBeDisabled();
  });

  it('a retry after T3 did not answer sends the same attempt; an edited prompt after it is a new attempt', async () => {
    vi.mocked(launchPieceT3).mockResolvedValue({ state: 'unreachable' });
    await renderAction();
    const dialog = await openDrawer();

    await userEvent.click(startThread(dialog));
    await expect(
      within(dialog).findByText('T3 didn’t answer. Start thread again to retry.'),
    ).resolves.toBeDefined();
    await userEvent.click(startThread(dialog));
    await waitFor(() => {
      expect(sent()).toHaveLength(2);
    });
    fireEvent.change(prompt(dialog), { target: { value: `${PROMPT} Say what a fix takes.` } });
    vi.mocked(launchPieceT3).mockResolvedValue(LAUNCHED);
    await userEvent.click(startThread(dialog));

    await waitFor(() => {
      expect(sent()).toHaveLength(3);
    });
    const [first, retry, edited] = sent();
    expect(retry?.attempt).toBe(first?.attempt);
    expect(edited?.attempt).not.toBe(first?.attempt);
    expect(edited?.message).toBe(`${PROMPT} Say what a fix takes.`);
  });

  it('a refused start keeps the drawer open and says so; starting again is a new attempt', async () => {
    vi.mocked(launchPieceT3).mockResolvedValue({ state: 'refused' });
    await renderAction();
    const dialog = await openDrawer();

    await userEvent.click(startThread(dialog));

    await expect(
      within(dialog).findByText('T3 refused the thread. Change the settings or start again.'),
    ).resolves.toBeDefined();
    expect(prompt(dialog)).toHaveValue(PROMPT);
    await userEvent.click(startThread(dialog));
    await waitFor(() => {
      expect(sent()).toHaveLength(2);
    });
    expect(sent()[1]?.attempt).not.toBe(sent()[0]?.attempt);
  });

  it('an Engine refusal says why in the drawer; starting again is a new attempt', async () => {
    vi.mocked(launchPieceT3).mockRejectedValueOnce(new MimirError('conflict', 'MMR is archived'));
    await renderAction();
    const dialog = await openDrawer();

    await userEvent.click(startThread(dialog));

    await expect(within(dialog).findByText('MMR is archived')).resolves.toBeDefined();
    await userEvent.click(startThread(dialog));
    await waitFor(() => {
      expect(sent()).toHaveLength(2);
    });
    expect(sent()[1]?.attempt).not.toBe(sent()[0]?.attempt);
  });

  it('a refusal keeps the attempt held from a start the host did not answer, so the next start reuses it', async () => {
    vi.mocked(launchPieceT3)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new MimirError('conflict', 'MMR is archived'));
    await renderAction();
    const dialog = await openDrawer();

    await userEvent.click(startThread(dialog));
    await expect(
      within(dialog).findByText('The host didn’t answer. Start thread again to retry.'),
    ).resolves.toBeDefined();
    await userEvent.click(startThread(dialog));
    await expect(within(dialog).findByText('MMR is archived')).resolves.toBeDefined();
    await userEvent.click(startThread(dialog));

    await waitFor(() => {
      expect(sent()).toHaveLength(3);
    });
    const [first, refused, launched] = sent();
    expect(refused?.attempt).toBe(first?.attempt);
    expect(launched?.attempt).toBe(first?.attempt);
  });
});

describe('without a T3 connection, the button says what is missing', () => {
  it('T3 not set up on the host', async () => {
    serveT3Launch(connectedCatalog([]), LAUNCHED, null);
    await renderAction();

    await expect(
      screen.findByText('Starting a thread needs T3, which is not set up on this host.'),
    ).resolves.toBeDefined();
    expect(screen.getByRole('button', { name: 'Fix the board export' })).toBeDisabled();
  });

  it('a lapsed connection, with Reconnect T3', async () => {
    serveT3Launch({ reason: 'expired', state: 'disconnected' });
    vi.mocked(connectT3).mockResolvedValue({ state: 'unconfigured' });
    await renderAction();

    await expect(screen.findByText(/The T3 connection ended\./)).resolves.toBeDefined();
    const opener = screen.getByRole('button', { name: 'Fix the board export' });
    expect(opener).toBeDisabled();
    expect(opener).toHaveAccessibleDescription(/The T3 connection ended\./);
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect T3' }));
    await waitFor(() => {
      expect(connectT3).toHaveBeenCalledOnce();
    });
  });

  it('an origin read that failed says T3 did not answer, and Try again reads it again', async () => {
    vi.mocked(t3Origin).mockRejectedValueOnce(new Error('the host did not answer'));
    await renderAction();

    await expect(screen.findByText(/T3 didn’t answer\./)).resolves.toBeDefined();
    expect(screen.getByRole('button', { name: 'Fix the board export' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Fix the board export' })).toBeEnabled();
    });
    expect(t3Catalog).toHaveBeenCalled();
  });

  it('holds the button offline though the catalog is cached; an open drawer keeps its draft', async () => {
    await renderAction();
    const dialog = await openDrawer();
    await userEvent.type(prompt(dialog), ' Today.');
    onlineManager.setOnline(false);
    // The open drawer is modal, so the page behind it is out of the accessibility tree.
    const opener = screen.getByRole('button', { hidden: true, name: 'Fix the board export' });
    await waitFor(() => {
      expect(opener).toBeDisabled();
    });
    expect(opener).toHaveAccessibleDescription(/You’re offline\./);
    expect(prompt(dialog)).toHaveValue(`${PROMPT} Today.`);
  });

  it('a project with no git remote, or no T3 system that has it', async () => {
    serveT3Launch(connectedCatalog([], true));
    const { unmount } = await renderAction();
    await expect(
      screen.findByText('T3 can’t start a thread: this project has no git remote.'),
    ).resolves.toBeDefined();
    unmount();

    serveT3Launch(connectedCatalog([]));
    await renderAction();
    await expect(
      screen.findByText('T3 can’t start a thread: no T3 system has this project.'),
    ).resolves.toBeDefined();
  });
});
