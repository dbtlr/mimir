import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { EngineChange } from '../api/guidance-queries';
import { browserTimeZone } from '../api/queries';
import { copyText } from '../lib/clipboard';
import { momentPhrase } from '../lib/day-folds';
import { openGaps } from '../lib/guidance-change';
import { agentAsk, agentMessage } from '../lib/guidance-message';
import { REVIEW_ENTRY } from '../lib/guidance-review';
import { RETURN_TARGET_ATTRIBUTE } from '../lib/return-target';
import { HELD_REASON } from './guidance-change-parts';
import { OpenInT3 } from './open-in-t3';
import { FormField, FormGrowTextArea } from './patterns/form-sheet';
import { BannerActions } from './patterns/state-banner';
import { useSendToAgent } from './send-to-agent';
import type { SendToAgent } from './send-to-agent';
import { ThreadStartMissing } from './thread-start';
import { ActionButton } from './ui/action-button';
import { CopyIcon } from './ui/icons';

/*
 * The message that sends a change to an agent, in its state's card: the box
 * holds exactly what is sent, and between the send and the check the card says
 * so on this device.
 */

export type AgentMessageState = {
  text: string;
  onText: (text: string) => void;
  send: SendToAgent;
};

/**
 * The page's one message to an agent, held above the tabs so typed words
 * outlast a change of tab. Until it is edited it follows what the change
 * needs. Edited words stay until they have been sent and the agent has
 * started, or the wording moved: the next message is a new one.
 */
export function useAgentMessage(change: EngineChange): AgentMessageState {
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? agentMessage(change);
  // What this page sent last, so an edit made after it, or beside another tab's send, is kept.
  const [sentText, setSentText] = useState<string | null>(null);
  const send = useSendToAgent({ change, onSent: setSentText, onTextChange: setTyped, text });
  const sentAt = send.sent?.at ?? null;
  const [lastAt, setLastAt] = useState(sentAt);
  if (lastAt !== sentAt) {
    setLastAt(sentAt);
    if (sentAt === null) {
      setSentText(null);
      if (typed === sentText) {
        setTyped(null);
      }
    }
  }
  return { onText: setTyped, send, text };
}

/** The box, what sending it did, and its buttons. */
export function AgentMessage({
  change,
  message: { onText, send, text },
  label = 'Send to agent',
  focused = false,
  onFocused,
  held,
  beside,
}: {
  change: EngineChange;
  message: AgentMessageState;
  label?: string;
  /** The operator just asked for the box, so it takes focus once; `onFocused` spends the ask. */
  focused?: boolean;
  onFocused?: () => void;
  held: boolean;
  /** A link beside the buttons until a send brings its own. */
  beside?: ReactNode;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const missing = useId();
  const { failure, pending, ready, sent, start } = send;
  useEffect(() => {
    if (focused) {
      box.current?.focus();
      onFocused?.();
    }
  }, [focused, onFocused]);
  const stopped = held || !ready;
  const why = held || start.shown.kind === 'missing' ? missing : undefined;
  const waits =
    agentAsk(change) === 'revise'
      ? 'It hasn’t changed the wording yet.'
      : 'It hasn’t started the check yet.';
  return (
    <>
      <div className="mt-4 max-w-[600px]">
        <FormField label="Message to the agent" error={send.tooLong}>
          <FormGrowTextArea
            ref={box}
            value={text}
            readOnly={pending}
            onChange={(event) => onText(event.target.value)}
            {...{ [RETURN_TARGET_ATTRIBUTE]: REVIEW_ENTRY }}
          />
        </FormField>
      </div>
      <p role="status" className="mt-4 text-body text-pretty text-ink empty:hidden">
        {sent !== null &&
          `Sent to an agent ${momentPhrase(new Date(sent.at), browserTimeZone())}. ${waits}`}
      </p>
      {failure !== null && (
        <p role="alert" className="mt-4 text-meta leading-5 text-pretty text-state-red">
          {failure}
        </p>
      )}
      <BannerActions>
        <ActionButton
          size="header"
          variant={sent === null && openGaps(change).length === 0 ? 'action' : 'formOutline'}
          aria-busy={pending}
          aria-disabled={stopped ? true : undefined}
          aria-describedby={why}
          onClick={() => {
            if (!stopped) {
              send.handleSend();
            }
          }}
        >
          {sent === null ? label : 'Send again'}
        </ActionButton>
        {sent === null ? (
          beside
        ) : (
          <OpenInT3 look="card" harness="t3" host={sent.environmentId} session={sent.threadId} />
        )}
        <ActionButton
          size="header"
          variant="formOutline"
          onClick={() => {
            void copyText(text, {
              copied: 'Copied the message.',
              failed: 'Couldn’t copy the message. Select it in the box to copy it.',
            });
          }}
        >
          <CopyIcon className="size-4 md:size-4" />
          Copy message
        </ActionButton>
      </BannerActions>
      {held && start.shown.kind !== 'missing' ? (
        <p id={missing} className="mt-2 text-meta leading-5 text-pretty text-ink-dim">
          {HELD_REASON}
        </p>
      ) : (
        <ThreadStartMissing id={missing} start={start} className="mt-2" />
      )}
    </>
  );
}
