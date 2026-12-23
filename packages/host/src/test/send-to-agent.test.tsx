import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { launchChangeT3 } from '../api/fns/t3';
import type { T3ChangeLaunchResult } from '../api/fns/t3';
import type { EngineChange } from '../api/guidance-queries';
import { useSendToAgent } from '../components/send-to-agent';
import { ThreadStartMissing } from '../components/thread-start';
import { recallSent } from '../lib/sent-to-agent';
import { change, check } from './guidance-fixtures';
import { renderInRouter } from './router';
import { connectedCatalog, reachableSystem } from './t3-fixtures';
import { serveT3Launch } from './t3-fns';

vi.mock('../api/fns/t3');
const { toast } = vi.hoisted(() => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../components/patterns/notice', () => ({ toast }));

const LAUNCHED: T3ChangeLaunchResult = {
  environmentId: 'env-1',
  label: 'Valhalla',
  state: 'launched',
  threadId: 'thread-1',
};

/** The hook as a card uses it: the caller's text box, the button, the missing line, and More's row. */
function Card({ of }: { of: EngineChange }) {
  const [text, setText] = useState('Check MMR-c1.');
  const send = useSendToAgent({ change: of, onSent: vi.fn(), onTextChange: setText, text });
  return (
    <>
      <textarea
        aria-label="Message"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      <button type="button" disabled={!send.ready} onClick={send.handleSend}>
        Send
      </button>
      <button
        type="button"
        disabled={send.settings.disabled}
        onClick={() => send.settings.onSelect?.()}
      >
        {send.settings.label}
      </button>
      <ThreadStartMissing id="missing" start={send.start} />
      <p data-testid="failure">{send.failure}</p>
      <p data-testid="sent">{send.sent?.threadId}</p>
      {send.sheet}
    </>
  );
}

const sendButton = async () => {
  const button = screen.getByRole('button', { name: 'Send' });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
};

beforeEach(() => {
  serveT3Launch(connectedCatalog([reachableSystem()]));
  vi.mocked(launchChangeT3).mockResolvedValue(LAUNCHED);
});

afterEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe('Send to agent', () => {
  it('sends the box exactly, with the choice a task’s Start would use, and remembers it here', async () => {
    const sent = change();
    await renderInRouter(<Card of={sent} />);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: ' Read it twice. ' } });
    fireEvent.click(await sendButton());

    await waitFor(() => expect(screen.getByTestId('sent')).toHaveTextContent('thread-1'));
    expect(launchChangeT3).toHaveBeenCalledWith({
      data: expect.objectContaining({
        change: 'MMR-c1',
        environmentId: 'env-1',
        message: ' Read it twice. ',
        projectId: 'proj-1',
        runtimeMode: 'full-access',
      }),
    });
    // The board says the rest: a check that starts, or wording that moves, ends it.
    expect(recallSent(sent)).toMatchObject({ environmentId: 'env-1', threadId: 'thread-1' });
    expect(recallSent(change({ revision: 2 }))).toBeNull();
    expect(recallSent(change({ checks: [check({ finished_at: null })] }))).toBeNull();
    expect(recallSent(change({ lifecycle: 'declined', state: 'declined' }))).toBeNull();
  });

  it('keeps the text through a refusal and says why, and a retry reuses the attempt only when T3 may have it', async () => {
    vi.mocked(launchChangeT3)
      .mockResolvedValueOnce({ state: 'unreachable' })
      .mockResolvedValueOnce({ state: 'refused' });
    await renderInRouter(<Card of={change()} />);
    const failure = screen.getByTestId('failure');

    fireEvent.click(await sendButton());
    await waitFor(() =>
      expect(failure).toHaveTextContent('T3 didn’t answer. Send it again to retry.'),
    );
    fireEvent.click(await sendButton());
    await waitFor(() => expect(failure).toHaveTextContent('T3 refused the thread.'));
    fireEvent.click(await sendButton());
    await waitFor(() => expect(screen.getByTestId('sent')).toHaveTextContent('thread-1'));

    expect(screen.getByLabelText('Message')).toHaveValue('Check MMR-c1.');
    expect(failure).toBeEmptyDOMElement();
    const [first, second, third] = vi
      .mocked(launchChangeT3)
      .mock.calls.map(([{ data }]) => data.attempt);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('says why it cannot send without T3, and holds a blank message', async () => {
    serveT3Launch(connectedCatalog([]), undefined, null);
    await renderInRouter(<Card of={change()} />);
    await expect(
      screen.findByText('Starting a thread needs T3, which is not set up on this host.'),
    ).resolves.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('opens the settings on the same text, and a send from there closes them', async () => {
    await renderInRouter(<Card of={change()} />);
    await sendButton();
    fireEvent.click(screen.getByRole('button', { name: 'Send with settings…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Send to agent' });
    const message = within(sheet).getByRole('textbox', { name: 'Message to the agent' });
    expect(message).toHaveValue('Check MMR-c1.');
    fireEvent.change(message, { target: { value: 'Check it slowly.' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Send to agent' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(vi.mocked(launchChangeT3).mock.calls[0]?.[0].data.message).toBe('Check it slowly.');
    expect(screen.getByLabelText('Message')).toHaveValue('Check it slowly.');
  });
});
