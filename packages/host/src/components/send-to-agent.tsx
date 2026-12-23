import { isBlankText } from '@mimir/helpers';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { EngineChange } from '../api/guidance-queries';
import { useLaunchChangeT3 } from '../api/t3-queries';
import { rememberSent, useSentToAgent } from '../lib/sent-to-agent';
import type { SentToAgent } from '../lib/sent-to-agent';
import type { HeldAttempt } from '../lib/t3-attempt';
import { launchDefaults, recallChoice } from '../lib/t3-defaults';
import type { LaunchChoice } from '../lib/t3-defaults';
import type { T3LaunchedThread } from '../server/t3-states';
import type { ActionMenuAction } from './patterns/action-menu';
import { FormField, FormGrowTextArea } from './patterns/form-sheet';
import { T3LaunchForm } from './t3-launch-form';
import { messageTooLong, useStartThread, useThreadStart } from './thread-start';
import type { ThreadStart, ThreadStartWords } from './thread-start';

/*
 * Send to agent: a guidance change's message, exactly as the box holds it, as
 * a new T3 thread's first message. The thread takes the launch choice a task's
 * Start would, and "Send with settings…" opens the same settings a brief
 * piece's start shows. Nothing is filed on the board, so the send is
 * remembered on this device until a check starts (lib/sent-to-agent.ts).
 */

const SEND_WORDS: ThreadStartWords = {
  again: 'Send it again',
  goal: 'send it',
  gone: 'This change has closed, so there is nothing left to check.',
  orAgain: 'send it again',
  text: 'message',
};

export type SendToAgent = {
  /** Whether T3 can take it, and why not: `ThreadStartMissing` draws the line under the button. */
  start: ThreadStart;
  /** Sends the text with the default choice, or opens the settings when T3 offers no default. */
  handleSend: () => void;
  /** Whether `handleSend` would send now: T3 is ready, the text fits and is not blank, and none is in flight. */
  ready: boolean;
  pending: boolean;
  /** Why the text is too long to send, for the field's error. */
  tooLong: string | undefined;
  /** Why the last send started no thread. The text is the caller's, and stays. */
  failure: string | null;
  /** The send this device remembers, until a check starts or the wording moves. */
  sent: SentToAgent | null;
  /** More's row that opens the settings. */
  settings: ActionMenuAction;
  /** The settings sheet, which the caller renders once, outside the menu. */
  sheet: ReactNode;
};

/**
 * Send to agent for one change. The caller owns the text, so a refusal, a
 * drop, or a closed sheet never loses it; `onTextChange` takes an edit made in
 * the settings sheet, which shows the same text.
 */
export function useSendToAgent({
  change,
  text,
  onTextChange,
  onSent,
}: {
  change: EngineChange;
  text: string;
  onTextChange: (text: string) => void;
  /** This page sent the text. A send from another tab only shows in `sent`. */
  onSent: (text: string) => void;
}): SendToAgent {
  const project = change.project_key;
  const threadStart = useThreadStart(project, change.lifecycle === 'open');
  const { origin, shown, state } = threadStart;
  const attempt = useRef<HeldAttempt | null>(null);
  const launch = useLaunchChangeT3();
  const { failure, start } = useStartThread({
    attempts: {
      held: () => attempt.current,
      keep: (next) => {
        attempt.current = next;
      },
    },
    launch: (input) => launch.mutateAsync({ ...input, change: change.id }),
    origin: origin ?? null,
    project,
    words: SEND_WORDS,
  });
  const sent = useSentToAgent(change);
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(0);
  const tooLong = messageTooLong(text, 'message');
  const systems = state.kind === 'ready' ? state.systems : [];
  const remembered = recallChoice(project);
  const defaults = launchDefaults(systems, remembered);
  const sendable = !isBlankText(text) && tooLong === undefined;
  const ready = shown.kind === 'ready' && sendable && !launch.isPending;

  const startWith = async (choice: LaunchChoice): Promise<T3LaunchedThread> => {
    const thread = await start(choice, text);
    onSent(text);
    rememberSent(change, thread);
    return thread;
  };
  const openSettings = () => {
    setOpening((count) => count + 1);
    setOpen(true);
  };
  const handleSend = () => {
    if (!ready) {
      return;
    }
    if (defaults === null) {
      openSettings();
      return;
    }
    void sendQuietly(startWith(defaults));
  };

  return {
    failure,
    handleSend,
    pending: launch.isPending,
    ready,
    sent,
    settings: {
      disabled: shown.kind !== 'ready' || launch.isPending,
      key: 'send-settings',
      kind: 'action',
      label: 'Send with settings…',
      onSelect: openSettings,
    },
    sheet: opening > 0 && state.kind === 'ready' && (
      <T3LaunchForm
        key={opening}
        open={open}
        systems={systems}
        remembered={remembered}
        initialEnvironmentId={defaults?.environmentId}
        onClose={() => {
          setOpen(false);
        }}
        onLaunch={async (choice) => {
          await startWith(choice);
        }}
        sheet={{
          commitLabel: 'Send to agent',
          context: <span className="font-mono">{change.id}</span>,
          lead: (
            <FormField
              label="Message to the agent"
              help="Sent as the thread’s first message, as it reads here."
              error={tooLong}
            >
              <FormGrowTextArea
                value={text}
                onChange={(event) => {
                  onTextChange(event.target.value);
                }}
              />
            </FormField>
          ),
          leadReady: sendable,
          note: failure ?? 'Starts a new T3 thread.',
          noteTone: failure === null ? 'default' : 'error',
          title: 'Send to agent',
        }}
      />
    ),
    start: threadStart,
    tooLong,
  };
}

/** A send from the card, which has no sheet to hold open when it fails. */
async function sendQuietly(sending: Promise<unknown>): Promise<void> {
  try {
    await sending;
  } catch {
    // `useStartThread` has said why, and the text is still in the box.
  }
}
