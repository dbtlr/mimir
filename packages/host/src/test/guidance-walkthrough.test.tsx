import { MimirError } from '@mimir/contract';
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getGuidanceChange,
  guidanceApprove,
  guidanceDecline,
  guidanceSendBack,
} from '../api/fns/guidance';
import type { EngineChange } from '../api/guidance-queries';
import { POLL_MS } from '../api/queries';
import { createQueryClient } from '../api/query-client';
import { changeRoute } from '../router';
import { change, check, draft, finding, rule } from './guidance-fixtures';
import { serveGuidance } from './guidance-fns';
import { renderRoute } from './router';
import { serveShell } from './shell-fns';
import { connectedCatalog } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';

vi.mock('../api/fns/guidance');
vi.mock('../api/fns/shell');
vi.mock('../api/fns/t3');
const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}));
vi.mock('../components/patterns/notice', () => ({ toast }));

const NEXT = rule({ id: 'MMR-g6', kind: 'principle', seq: 6 });
const waiting = (over: Partial<EngineChange> = {}): EngineChange =>
  change({
    checks: [
      check({
        findings: [finding({ answer: 'fixed', answer_reason: 'It names both now.' })],
        number: 2,
        revision: 4,
      }),
    ],
    drafts: [draft(), draft({ rule: 'MMR-g6', title: 'Next steps' })],
    follow_ups: [{ id: 'MMR-12', status: 'ready', title: 'Stop unpaired CLIs' }],
    revision: 4,
    settled_checks: 2,
    state: 'awaiting_operator',
    ...over,
  });
const serve = (now: EngineChange) => serveGuidance({ changes: [now], rules: [rule(), NEXT] });

async function open(now = waiting()) {
  serve(now);
  const view = await renderRoute([changeRoute], '/p/MMR/c1?mode=review', createQueryClient());
  await screen.findByRole('dialog', { name: now.title });
  await waitFor(() => expect(button('Next rule')).toBeEnabled());
  return view;
}
/** The walkthrough's layer, over the page, which names the same rules. */
const layer = () => within(screen.getByRole('dialog', { name: change().title }));
const button = (name: string | RegExp) => layer().getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const toCall = () => {
  press('Next rule');
  press('Go to the check');
  press('Go to your call');
};
/** The change as the host has it now, read by the next poll. */
const poll = async (now: EngineChange) => {
  serve(now);
  await act(async () => vi.advanceTimersByTimeAsync(POLL_MS));
};

beforeEach(() => {
  serveShell();
  serveT3Launch(connectedCatalog([]), undefined, null);
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('the steps', () => {
  it('reads each rule, then the check, then asks, and approves exactly what it opened with', async () => {
    vi.mocked(guidanceApprove).mockImplementation(async () => {
      const done = waiting({ lifecycle: 'approved', state: 'approved' });
      serve(done);
      return done;
    });
    const { router } = await open();
    expect(layer().getByRole('heading', { name: 'One board across clients' })).toHaveFocus();
    expect(button('Back')).toBeDisabled();
    expect(screen.getByText('1 of 4')).toBeInTheDocument();
    const rail = screen.getByRole('navigation', { name: 'Steps' });
    expect(within(rail).getByRole('button', { name: /^Your call/u })).toBeDisabled();

    press('Next rule');
    expect(layer().getByRole('heading', { name: 'Next steps' })).toHaveFocus();
    press('Go to the check');
    expect(screen.getByRole('region', { name: 'One gap, now fixed' })).toHaveTextContent(
      'It names PostgreSQL alone.Fixed. It names both now.',
    );
    expect(screen.getByRole('list', { name: 'Work that follows' })).toHaveTextContent('Ready');
    press('Go to your call');
    expect(screen.getByRole('heading', { name: 'Approve both rules?' })).toHaveFocus();
    expect(within(rail).getByRole('button', { current: 'step' })).toHaveTextContent('Your call');

    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Tell the CLI team. ' } });
    press('Approve both');
    const done = await screen.findByRole('heading', { name: 'Both rules are in force' });
    await waitFor(() => expect(done).toHaveFocus());
    expect(guidanceApprove).toHaveBeenCalledWith({
      data: { id: 'MMR-c1', note: 'Tell the CLI team.', revision: 4, settled_checks: 2 },
    });
    expect(screen.queryByText(/while you were reading/u)).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Back to guidance' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/MMR/guidance'));
  });

  it('shows the page, and drops the mode, when the change does not wait on a ruling', async () => {
    serve(waiting({ settled_checks: 0, state: 'needs_check' }));
    const { router } = await renderRoute(
      [changeRoute],
      '/p/MMR/c1?mode=review&tab=check',
      createQueryClient(),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'check' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Check', selected: true })).toBeInTheDocument();
  });

  it('names what an added, a retired, and a retitled rule gain or lose', async () => {
    await open(
      waiting({
        drafts: [
          draft({ title: 'One owner', wording: rule().version?.wording ?? '' }),
          draft({ action: 'retire', rule: 'MMR-g6', title: null, why: null, wording: null }),
        ],
      }),
    );
    expect(screen.getByRole('region', { name: 'Title, also changing' })).toBeInTheDocument();
    toCall();
    expect(screen.getByRole('list', { name: 'What approving does' })).toHaveTextContent(
      'One ownerChecked · Changes its title.One board across clientsChecked · Retired. It stays in history.',
    );
  });
});

describe('a rule’s step', () => {
  it('says only the layout changed when no words did, and shows both texts', async () => {
    const now = rule().version?.wording ?? '';
    await open(waiting({ drafts: [draft({ wording: `> ${now}` }), draft({ rule: 'MMR-g6' })] }));
    const says = screen.getByRole('region', { name: 'It says now' });
    expect(says).toHaveTextContent(`Only its layout changes. The words are the same.${now}`);
    // Nothing is marked, so no key names a mark.
    expect(layer().queryByRole('list', { name: 'Marks' })).toBeNull();
  });

  it('names the mark on the words a retirement strikes', async () => {
    const retire = { action: 'retire', title: null, why: null, wording: null } as const;
    await open(waiting({ drafts: [draft(retire), draft({ rule: 'MMR-g6' })] }));
    expect(layer().getByRole('list', { name: 'Marks' })).toHaveTextContent(/^Removed$/u);
  });
});

/** The change once another session has saved one word over the first rule. */
const edited = (over: Partial<EngineChange> = {}) =>
  waiting({
    drafts: [
      draft({ edit: 2, wording: 'Each store has one owner, the host that starts it.' }),
      draft({ rule: 'MMR-g6', title: 'Next steps' }),
    ],
    revision: 5,
    state: 'changed_since_check',
    ...over,
  });

/** The change once it was sent back, which its page answers with the message to the agent. */
const sentBack = () =>
  waiting({
    sent_back: { at: new Date(), check: 2, reason: 'Say more.' },
    settled_checks: 0,
    state: 'needs_check',
  });
/** Send the change back; `then` sets what the host answers to the reads after it. */
async function sendBack(then: () => void) {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(guidanceSendBack).mockImplementation(async () => {
    then();
    return sentBack();
  });
  await open();
  toCall();
  press('Send back…');
  const dialog = within(await screen.findByRole('dialog', { name: 'Send this change back?' }));
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Say more.' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Send back' }));
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}
const failReads = () => {
  vi.mocked(getGuidanceChange).mockRejectedValue(new Error('Failed to fetch'));
};
/** The message once a poll has read the change as sent back. */
const drawnLate = async () => {
  await poll(sentBack());
  return screen.findByRole('textbox', { name: 'Message to the agent' });
};

describe('a send back whose message is drawn late', () => {
  it('gives the message focus', async () => {
    await sendBack(failReads);
    const box = await drawnLate();
    expect(box).toHaveFocus();
  });

  it('leaves focus where the operator has moved it since', async () => {
    await sendBack(failReads);
    const more = screen.getByRole('button', { name: /^More actions/u });
    act(() => more.focus());
    await drawnLate();
    expect(more).toHaveFocus();
  });

  it('asks for no focus once the page has shown another check at work', async () => {
    const running = check({ finished_at: null, number: 3, started_at: new Date() });
    await sendBack(() =>
      serve(waiting({ checks: [running], settled_checks: 0, state: 'being_checked' })),
    );
    await poll(waiting({ checks: [running], settled_checks: 0, state: 'being_checked' }));
    const box = await drawnLate();
    expect(box).not.toHaveFocus();
  });
});

describe('a change that moves under it', () => {
  it('shows the words that moved, approves nothing, and hands over to the message', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { router } = await open();
    await poll(edited());
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      'Nothing was approved. One word changed while you were reading',
    );
    expect(layer().getByRole('heading', { name: 'One board across clients' })).toHaveFocus();
    expect(screen.queryByRole('navigation', { name: 'Steps' })).toBeNull();
    expect(layer().queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.getByRole('region', { name: 'It would now say' })).toHaveTextContent(
      /edited after the check\s*starts\s*end of edit/u,
    );
    press('Send for a new check');
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    const box = await screen.findByRole('textbox', { name: 'Message to the agent' });
    await waitFor(() => expect(box).toHaveFocus());
    expect(guidanceApprove).not.toHaveBeenCalled();
  });

  it('shows the same screen for a conflict, with the note that was not sent', async () => {
    vi.mocked(guidanceApprove).mockImplementation(async () => {
      serve(edited());
      throw new MimirError('conflict', 'MMR-c1 is at revision 5, not 4');
    });
    await open();
    toCall();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Tell the CLI team.' } });
    press('Approve both');
    await screen.findByRole('alert');
    expect(
      screen.getByRole('region', { name: 'What you wrote, which wasn’t sent' }),
    ).toHaveTextContent('Tell the CLI team.');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('starts the reading again on wording that was checked again, and keeps the note', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(guidanceApprove).mockResolvedValue(waiting({ lifecycle: 'approved' }));
    await open();
    toCall();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Mine.' } });
    await poll(edited({ settled_checks: 3, state: 'awaiting_operator' }));
    press('Review it again');
    expect(screen.getByText('1 of 4')).toBeInTheDocument();
    toCall();
    expect(screen.getByRole('textbox')).toHaveValue('Mine.');
    press('Approve both');
    await waitFor(() =>
      expect(guidanceApprove).toHaveBeenCalledWith({
        data: { id: 'MMR-c1', note: 'Mine.', revision: 5, settled_checks: 3 },
      }),
    );
  });

  it('shows how it ended when it is ruled on elsewhere', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    await poll(waiting({ lifecycle: 'approved', state: 'approved' }));
    expect(screen.getByRole('heading', { name: 'Both rules are in force' })).toHaveFocus();
    expect(screen.getByText(/It was approved while you were reading\./u)).toBeInTheDocument();
  });

  it('says an approval refused because another landed first was not its own, with the note', async () => {
    vi.mocked(guidanceApprove).mockImplementation(async () => {
      serve(
        waiting({ lifecycle: 'approved', outcome_reason: 'From my phone.', state: 'approved' }),
      );
      throw new MimirError('conflict', 'MMR-c1 is approved');
    });
    await open();
    toCall();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Tell the CLI team.' } });
    press('Approve both');
    const result = await screen.findByRole('region', { name: 'Result' });
    expect(result).toHaveTextContent('It was approved while you were reading.');
    expect(result).toHaveTextContent('From my phone.');
    expect(
      within(result).getByRole('region', { name: 'What you wrote, which wasn’t sent' }),
    ).toHaveTextContent('Tell the CLI team.');
  });

  it('holds a reason being typed, says why, and keeps its words for the screen under it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    toCall();
    press('Send back…');
    const dialog = await screen.findByRole('dialog', { name: 'Send this change back?' });
    const box = within(dialog).getByRole('textbox', { name: 'What needs to change' });
    fireEvent.change(box, { target: { value: 'Say which stores.' } });
    await poll(edited());
    expect(dialog).toHaveTextContent('The change moved while you were writing');
    const commit = within(dialog).getByRole('button', { name: 'Send back' });
    fireEvent.click(commit);
    expect(commit).toHaveAttribute('aria-disabled', 'true');
    expect(box).toHaveValue('Say which stores.');
    expect(guidanceSendBack).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await expect(screen.findByRole('alert')).resolves.toBeInTheDocument();
    expect(screen.getByText('Say which stores.')).toBeInTheDocument();
  });
});

describe('the ways out', () => {
  it.each([
    ['Send back…', 'Send back', guidanceSendBack],
    ['Decline this change…', 'Decline', guidanceDecline],
  ] as const)('%s asks why, then leaves for the page', async (way, commit, write) => {
    vi.mocked(write).mockResolvedValue(waiting());
    const { router } = await open();
    toCall();
    press(way);
    const dialog = await screen.findByRole('dialog', { name: /this change/u });
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Not yet.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: commit }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(write).toHaveBeenCalledWith({
      data: { id: 'MMR-c1', reason: 'Not yet.', revision: 4 },
    });
  });

  it('holds every ruling offline with the reason, and sends none on reconnect', async () => {
    await open();
    toCall();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Mine.' } });
    act(() => onlineManager.setOnline(false));
    for (const name of ['Approve both', 'Send back…', 'Decline this change…']) {
      expect(button(name)).toHaveAttribute('aria-disabled', 'true');
      expect(button(name)).toHaveAccessibleDescription(/offline/u);
      press(name);
    }
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(button('Approve both')).not.toHaveAttribute('aria-disabled'));
    expect(screen.getByRole('textbox')).toHaveValue('Mine.');
    expect(guidanceApprove).not.toHaveBeenCalled();
  });

  it('keeps the note and gives Approve its focus back when the host refuses for another reason', async () => {
    vi.mocked(guidanceApprove).mockRejectedValue(new Error('The host is away.'));
    await open();
    toCall();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Mine.' } });
    button('Approve both').focus();
    press('Approve both');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The host is away.'));
    await waitFor(() => expect(button('Approve both')).toHaveFocus());
    expect(screen.getByRole('textbox')).toHaveValue('Mine.');
  });
});
