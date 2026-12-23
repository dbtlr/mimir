import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { guidanceAnswer, guidanceDecline, guidanceFollowUps } from '../api/fns/guidance';
import { launchChangeT3 } from '../api/fns/t3';
import type { EngineChange, EngineRule } from '../api/guidance-queries';
import { POLL_MS } from '../api/queries';
import { createQueryClient } from '../api/query-client';
import { rememberSent } from '../lib/sent-to-agent';
import { changeRoute } from '../router';
import { change, check, draft, finding, rule } from './guidance-fixtures';
import { serveGuidance } from './guidance-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';

vi.mock('../api/fns/guidance');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/t3');
const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}));
vi.mock('../components/patterns/notice', () => ({ toast }));

const DRAFTED = rule();
const show = async (
  over: Partial<EngineChange>,
  { rules = [DRAFTED], tab = '' }: { rules?: EngineRule[]; tab?: string } = {},
) => {
  serveGuidance({ changes: [change(over)], rules });
  const view = await renderRoute([changeRoute], `/p/MMR/c1${tab}`, createQueryClient());
  await screen.findByRole('heading', { level: 1 });
  return view;
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const goOffline = () => act(() => onlineManager.setOnline(false));

beforeEach(() => {
  serveShell();
  serveT3Launch(connectedCatalog([reachableSystem()]));
});

afterEach(() => {
  onlineManager.setOnline(true);
  localStorage.clear();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('the Wording tab', () => {
  it('sends the message the box holds, and says so until the agent starts', async () => {
    vi.mocked(launchChangeT3).mockResolvedValue({
      environmentId: 'env-1',
      label: 'Valhalla',
      state: 'launched',
      threadId: 'thread-1',
    });
    await show({});
    const box = screen.getByRole('textbox', { name: 'Message to the agent' });
    expect(box).toHaveDisplayValue(/^Check guidance change MMR-c1/u);
    fireEvent.change(box, { target: { value: 'Read it twice.' } });
    await waitFor(() => expect(button('Send to agent')).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(button('Send to agent'));

    await expect(
      screen.findByText(/^Sent to an agent at .* It hasn’t started the check yet\.$/u),
    ).resolves.toBeInTheDocument();
    expect(vi.mocked(launchChangeT3).mock.calls[0]?.[0].data.message).toBe('Read it twice.');
    expect(button('Send again')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in T3' })).toHaveAttribute(
      'href',
      't3code://threads/env-1/thread-1',
    );
  });

  it('pairs a reworded rule, and shows the text it leaves out on request', async () => {
    const wording =
      'First, one rule. Then a second one. Now each store has two owners. It ends here.';
    const base = { ...DRAFTED.version, wording: wording.replace('two owners', 'one owner') };
    await show(
      { drafts: [draft({ wording })] },
      { rules: [rule({ version: { ...base } as NonNullable<EngineRule['version']> })] },
    );
    const section = await screen.findByRole('region', { name: 'One board across clients' });
    await within(section).findByRole('heading', { name: 'In force, v1' });
    expect(within(section).getByRole('heading', { name: 'Proposed, v2' })).toBeInTheDocument();
    expect(within(section).queryByText(/First, one rule/u)).toBeNull();
    fireEvent.click(button('Show all of it'));
    expect(within(section).getAllByText(/First, one rule/u)).toHaveLength(2);
    expect(button('Show only what changed')).toBeInTheDocument();
  });

  it('shows a draft that only moves words into another layout, and says so', async () => {
    const wording = '- Never write to a store.\n- Tests may.';
    const version = { ...DRAFTED.version, wording } as NonNullable<EngineRule['version']>;
    await show(
      { drafts: [draft({ wording: wording.replace('- Tests', '  - Tests') })] },
      { rules: [rule({ version })] },
    );
    const section = await screen.findByRole('region', { name: 'One board across clients' });
    await within(section).findByText('Only its layout changed. The words are the same.');
    expect(within(section).getAllByText('Tests may.')).toHaveLength(2);
    expect(within(section).queryByText('The wording stays the same.')).toBeNull();
    // Both texts are whole and unmarked, so nothing says otherwise.
    expect(screen.queryByText('Text that stays the same is left out.')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Marks' })).toBeNull();
  });

  it('heads an added and a retired rule with what approving does, and a declined change with what stayed', async () => {
    const drafts = [
      draft({ action: 'add', base_version: null, rule: 'MMR-g13', title: 'Marks' }),
      draft({ action: 'retire', title: null, why: null, wording: null }),
    ];
    const rules = [DRAFTED, rule({ id: 'MMR-g13', state: 'proposed', version: null })];
    const open = await show({ checks: [check()], drafts, state: 'awaiting_operator' }, { rules });
    await screen.findByRole('heading', { name: 'In force, v1. Approving retires it' });
    expect(
      screen.getByRole('heading', { name: 'New rule. Approving puts it in force' }),
    ).toBeInTheDocument();
    // The key names the one mark on the page: the retired rule's words are struck out.
    expect(screen.getByRole('list', { name: 'Marks' })).toHaveTextContent(/^Removed$/u);
    expect(screen.getByRole('link', { name: 'Review both rules' })).toBeInTheDocument();
    open.unmount();

    const closed = { drafts, lifecycle: 'declined', outcome_reason: 'Not yet.' } as const;
    await show({ ...closed, state: 'declined' }, { rules });
    await screen.findByRole('heading', { name: 'Still in force, v1' });
    expect(screen.getByRole('heading', { name: 'Proposed, never in force' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Marks' })).toBeNull();
    expect(screen.getByRole('region', { name: 'You declined it' })).toHaveTextContent(
      'Not yet.Nothing here took effect. Both rules can be changed again.',
    );
  });

  it('opens the message from the header after a late edit, and gives it focus', async () => {
    const read = {
      drafts: [{ ...draft(), wording: 'Each store has one owner, the host that starts it.' }],
      reason: change().reason,
      title: change().title,
    };
    await show({
      checks: [check({ current: false, snapshot: read })],
      revision: 2,
      state: 'changed_since_check',
    });
    await expect(screen.findByText(/It now says “runs it\.”/u)).resolves.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Message to the agent' })).toBeNull();
    fireEvent.click(button('Send for a new check'));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Message to the agent' })).toHaveFocus(),
    );
  });

  it('says a check that comes back without moving focus, and offers another agent for one that does not', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const started = new Date(Date.now() - 22 * 60 * 60_000);
    const running = check({ finished_at: null, started_at: started });
    await show({ checks: [running], state: 'being_checked' });
    const banner = screen.getByRole('region', { name: 'No answer yet' });
    expect(banner).toHaveTextContent('An agent has had this for 22 hours.');
    fireEvent.click(within(banner).getByRole('button', { name: 'Send to another agent' }));
    expect(within(banner).getByRole('textbox')).toBeInTheDocument();

    const tab = screen.getByRole('tab', { name: 'Check' });
    act(() => tab.focus());
    serveGuidance({
      changes: [change({ checks: [check()], state: 'awaiting_operator' })],
      rules: [DRAFTED],
    });
    await act(async () => vi.advanceTimersByTimeAsync(POLL_MS));
    expect(screen.getByText('Now: Your call.')).toHaveAttribute('role', 'status');
    expect(tab).toHaveFocus();
  });
});

/** A change whose one check found `findings`. */
const gapped = (findings: ReturnType<typeof finding>[], over: Partial<EngineChange> = {}) => ({
  checks: [check({ findings })],
  ...over,
});

/** A first check left a gap, and a second has been out for two hours. */
const overdueWithGap = (): Partial<EngineChange> => ({
  checks: [
    check({ finished_at: null, number: 2, started_at: new Date(Date.now() - 2 * 60 * 60_000) }),
    check({ findings: [finding()] }),
  ],
  state: 'being_checked',
});

/** The names of the solid buttons on the page. */
const solid = () =>
  screen
    .getAllByRole('button')
    .filter((each) => each.dataset.variant === 'action')
    .map((each) => each.textContent);

describe('the Check tab', () => {
  it('leaves one gap as it is with a reason, named by its gap, and keeps the reason through a refusal', async () => {
    vi.mocked(guidanceAnswer).mockRejectedValueOnce(new Error('The host is away.'));
    await show(gapped([finding()]), { tab: '?tab=check' });
    expect(screen.getByRole('region', { name: 'One gap to answer' })).toBeInTheDocument();
    expect(button('Edit the wording')).toBeInTheDocument();
    fireEvent.click(button('Leave it as is… It names PostgreSQL alone.'));
    const dialog = await screen.findByRole('dialog', { name: 'Leave this gap as it is?' });
    const box = within(dialog).getByRole('textbox', { name: 'Reason' });
    fireEvent.change(box, { target: { value: 'SQLite is out of scope.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave it as is' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The host is away.'));
    expect(box).toHaveValue('SQLite is out of scope.');
    expect(guidanceAnswer).toHaveBeenCalledWith({
      data: {
        answer: 'left_open',
        check: 1,
        finding: 1,
        id: 'MMR-c1',
        reason: 'SQLite is out of scope.',
      },
    });
  });

  it('keeps the reason being typed for a gap that is answered elsewhere, and holds it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show(gapped([finding()]), { tab: '?tab=check' });
    fireEvent.click(button(/^Leave it as is/u));
    const dialog = await screen.findByRole('dialog', { name: 'Leave this gap as it is?' });
    const box = within(dialog).getByRole('textbox', { name: 'Reason' });
    fireEvent.change(box, { target: { value: 'SQLite is out of scope.' } });
    serveGuidance({
      changes: [change(gapped([finding({ answer: 'left_open' })], { state: 'awaiting_operator' }))],
      rules: [DRAFTED],
    });
    await act(async () => vi.advanceTimersByTimeAsync(POLL_MS));

    expect(screen.queryByRole('region', { name: 'One gap to answer' })).toBeNull();
    expect(box).toBeInTheDocument();
    expect(box).toHaveValue('SQLite is out of scope.');
    expect(dialog).toHaveTextContent('The change moved while you were writing');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave it as is' }));
    expect(guidanceAnswer).not.toHaveBeenCalled();
  });

  it('leaves the gap its one solid button while another check is overdue', async () => {
    await show(overdueWithGap(), { tab: '?tab=check' });
    expect(solid()).toStrictEqual(['Edit the wording']);
    fireEvent.click(button('Send to another agent'));
    await screen.findByRole('textbox', { name: 'Message to the agent' });
    expect(solid()).toStrictEqual(['Edit the wording']);
  });

  it('offers Send with settings while the message shows beside an open gap', async () => {
    await show(overdueWithGap(), { tab: '?tab=check' });
    fireEvent.click(button('Send to another agent'));
    fireEvent.click(button('More actions for MMR-c1'));
    await expect(
      screen.findByRole('button', { name: 'Send with settings…' }),
    ).resolves.toBeInTheDocument();
  });

  it('asks whether an edit fixed the gap, and calls it fixed only then', async () => {
    vi.mocked(guidanceAnswer).mockResolvedValue(change());
    await show(gapped([finding()], { revision: 2, state: 'changed_since_check' }), {
      tab: '?tab=check',
    });
    expect(screen.getByRole('region', { name: 'Did your edit fix this gap?' })).toBeInTheDocument();
    expect(button('Edit again')).toBeInTheDocument();
    // The card holds the one solid button, so the header offers no second.
    expect(screen.queryByRole('button', { name: 'Send for a new check' })).toBeNull();
    fireEvent.click(button(/^Mark it fixed/u));
    await waitFor(() =>
      expect(guidanceAnswer).toHaveBeenCalledWith({
        data: { answer: 'fixed', check: 1, finding: 1, id: 'MMR-c1' },
      }),
    );
  });

  it('holds several gaps in one card, and lists the rules when a gap could be in any', async () => {
    await show(
      gapped([finding(), finding({ number: 2, text: 'It says nothing of hosts.' })], {
        drafts: [draft(), draft({ rule: 'MMR-g6', title: 'Next steps' })],
      }),
      { rules: [DRAFTED, rule({ id: 'MMR-g6' })], tab: '?tab=check' },
    );
    const card = screen.getByRole('region', { name: 'Two gaps to answer' });
    expect(card).toHaveTextContent('If you leave both, the change comes to you for your call.');
    expect(within(card).getAllByRole('button', { name: /^Leave it as is/u })).toHaveLength(2);
    fireEvent.click(within(card).getByRole('button', { name: 'Edit a rule' }));
    await expect(screen.findByRole('button', { name: 'Next steps' })).resolves.toBeInTheDocument();
  });

  it('leads with the result once nothing waits, over the checks before it', async () => {
    await show(
      {
        checks: [
          check({ number: 2, revision: 2, session: 'review-8' }),
          check({
            current: false,
            findings: [finding({ answer: 'fixed', answer_reason: 'It names both.' })],
          }),
        ],
        revision: 2,
        state: 'awaiting_operator',
      },
      { tab: '?tab=check' },
    );
    expect(
      screen.getByRole('heading', { name: 'Read as intended in 1 of 1 case' }),
    ).toBeInTheDocument();
    expect(screen.getByText('review-8')).toBeInTheDocument();
    expect(screen.queryByText('It names both.')).toBeNull();
    fireEvent.click(button('Earlier checks 1'));
    expect(screen.getByText(/One gap, now fixed$/u)).toBeInTheDocument();
    expect(screen.getByText(/It names both\./u)).toBeInTheDocument();
  });
});

describe('Work that follows', () => {
  const linked = { follow_ups: [{ id: 'MMR-s3', status: 'new', title: 'Keep the entry?' }] };

  it('unlinks a record from its row, with a way back', async () => {
    vi.mocked(guidanceFollowUps).mockResolvedValue(change());
    await show(linked, { tab: '?tab=follows' });
    expect(screen.getByRole('link', { name: /Keep the entry\?/u })).toHaveTextContent('Untriaged');
    fireEvent.click(button('More actions for MMR-s3'));
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
    await waitFor(() =>
      expect(guidanceFollowUps).toHaveBeenCalledWith({
        data: { id: 'MMR-c1', unfollow_ups: ['MMR-s3'] },
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });
});

describe('offline and other tabs', () => {
  it('keeps an unsent edit when another tab sends its own message', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show({});
    fireEvent.change(screen.getByRole('textbox', { name: 'Message to the agent' }), {
      target: { value: 'Mine.' },
    });
    act(() => rememberSent(change(), { environmentId: 'env-1', threadId: 'thread-1' }));
    const started = new Date(Date.now() - 22 * 60 * 60_000);
    const running = check({ finished_at: null, started_at: started });
    serveGuidance({
      changes: [change({ checks: [running], state: 'being_checked' })],
      rules: [DRAFTED],
    });
    await act(async () => vi.advanceTimersByTimeAsync(POLL_MS));
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another agent' }));
    expect(screen.getByRole('textbox', { name: 'Message to the agent' })).toHaveValue('Mine.');
  });

  it('holds every write with its reason, keeps the message, and sends nothing on reconnect', async () => {
    const view = await show({});
    const box = screen.getByRole('textbox', { name: 'Message to the agent' });
    fireEvent.change(box, { target: { value: 'Mine.' } });
    await waitFor(() => expect(button('Send to agent')).not.toHaveAttribute('aria-disabled'));
    goOffline();
    expect(button('Send to agent')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Send to agent')).toHaveAccessibleDescription(/offline/u);
    fireEvent.click(button('Send to agent'));
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(button('Send to agent')).not.toHaveAttribute('aria-disabled'));
    expect(box).toHaveValue('Mine.');
    expect(launchChangeT3).not.toHaveBeenCalled();
    view.unmount();

    await show({ checks: [check({ findings: [finding()] })] }, { tab: '?tab=check' });
    goOffline();
    fireEvent.click(button(/^Leave it as is/u));
    expect(button(/^Leave it as is/u)).toHaveAccessibleDescription(/offline/u);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Decline from More', () => {
  it('declines the revision on screen as the dialog opened, and holds once the change moves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(guidanceDecline).mockResolvedValue(change());
    await show({});
    fireEvent.click(button('More actions for MMR-c1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Decline this change…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Decline this change?' });
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Too broad.' } });
    serveGuidance({ changes: [change({ revision: 2 })], rules: [DRAFTED] });
    await act(async () => vi.advanceTimersByTimeAsync(POLL_MS));

    const commit = within(dialog).getByRole('button', { name: 'Decline' });
    expect(commit).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(commit);
    expect(within(dialog).getByRole('textbox')).toHaveValue('Too broad.');
    expect(guidanceDecline).not.toHaveBeenCalled();
  });
});
