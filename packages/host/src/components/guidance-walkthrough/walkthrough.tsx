import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { refusedByHost } from '../../api/errors';
import {
  useApproveChange,
  useDeclineChange,
  useSendBackChange,
} from '../../api/guidance-mutations';
import { guidanceChangeQuery } from '../../api/guidance-queries';
import type { EngineChange } from '../../api/guidance-queries';
import { cn } from '../../lib/cn';
import type { Connectivity } from '../../lib/connectivity';
import { rulesPhrase } from '../../lib/guidance-change';
import { movedSince } from '../../lib/guidance-review';
import type { MovedNext } from '../../lib/guidance-review';
import { useChangeRules } from '../../lib/use-change-rules';
import { CheckGlyph } from '../decisions-walkthrough/icons';
import { useLeaveMode } from '../decisions-walkthrough/sources';
import { DeclineDialog, dialogStop } from '../guidance-change-decline';
import { OfflineBanner } from '../offline-banner';
import { Reason } from '../patterns/reason';
import { StepRail } from '../patterns/step-rail';
import { Walkthrough } from '../patterns/walkthrough';
import { DoneScreen } from './done-screen';
import { MovedScreen } from './moved';
import { CallStep, CheckStep, RuleStep } from './steps';

/** What a ruling leaves the change as. */
type Ruled = 'approved' | 'declined' | 'sent_back';

type ReviewProps = {
  change: EngineChange;
  conn: Connectivity;
  /** Every write is held: the browser or the host is offline. */
  held: boolean;
  /** Leaves for the message that asks an agent for a new check. */
  onSend: () => void;
  /** Leaves for the Check tab, where a gap is answered. */
  onGaps: () => void;
  /** The change was sent back, just before the walkthrough leaves for its page. */
  onSentBack: () => void;
};

/**
 * The walkthrough that rules on a guidance change, the only place to approve
 * one: a layer over its page, on `?mode=review`. It fixes the change it read
 * when it opened and rules on exactly that. An address whose change does not
 * wait on the operator leaves the mode, and the page shows.
 */
export function GuidanceWalkthrough({ change, ...props }: ReviewProps) {
  const navigate = useNavigate();
  // Its own observer, so opening refetches a read gone stale.
  const read = useQuery(guidanceChangeQuery(change.id));
  const now = read.data ?? change;
  // The host's present answer, or a copy that cannot be refreshed: what the walkthrough may be fixed on.
  const settled = read.fetchStatus !== 'fetching';
  const [opened, setOpened] = useState<EngineChange | null>(null);
  // Held above one reading, so reviewing a change again keeps the words typed for it.
  const [note, setNote] = useState('');
  const waits = now.state === 'awaiting_operator';
  if (opened === null && settled && waits) {
    setOpened(now);
  }
  const misses = opened === null && settled && !waits;
  useEffect(() => {
    if (misses) {
      void navigate({ replace: true, search: (prev) => ({ ...prev, mode: undefined }), to: '.' });
    }
  }, [misses, navigate]);
  return opened === null ? null : (
    <Review
      key={`${String(opened.revision)}.${String(opened.settled_checks)}`}
      opened={opened}
      now={now}
      note={note}
      onNote={setNote}
      onAgain={() => setOpened(now)}
      {...props}
    />
  );
}

/** The last step's mark in the rail: the ring the other steps draw, dashed until it can be reached. */
function CallMark({ ready }: { ready: boolean }) {
  return (
    <span
      className={cn(
        'size-[22px] rounded-full',
        ready ? 'inset-ring-[1.5px] inset-ring-attention' : 'border border-dashed border-ink-faint',
      )}
    />
  );
}

function Review({
  opened,
  now,
  note,
  conn,
  held,
  onNote,
  onSend,
  onGaps,
  onSentBack,
  onAgain,
}: Omit<ReviewProps, 'change'> & {
  /** The change as the walkthrough opened it, which every step shows and every ruling names. */
  opened: EngineChange;
  /** The change as the host has it now. */
  now: EngineChange;
  note: string;
  onNote: (note: string) => void;
  onAgain: () => void;
}) {
  const leave = useLeaveMode();
  const { rules } = useChangeRules(opened);
  const [step, setStep] = useState(0);
  const [read, setRead] = useState<ReadonlySet<number>>(new Set());
  const [dialog, setDialog] = useState<'send_back' | 'decline' | null>(null);
  // The last ruling that got no answer, and its words: it may have landed all the same.
  // `as` is null for words that were typed and never sent.
  const [tried, setTried] = useState<{ as: Ruled | null; words: string } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const typed = useRef('');
  // A ruling refetches the change before it answers, so its own result never reads as someone else's.
  const [writing, setWriting] = useState(false);
  const [approved, setApproved] = useState<EngineChange | null>(null);
  const refused = { onConflict: ({ message }: { message: string }) => setRefusal(message) };
  const approve = useApproveChange(refused);
  const sendBack = useSendBackChange(refused);
  const decline = useDeclineChange(refused);

  const moved = writing || approved !== null ? null : movedSince(opened, now);
  const stopped = moved !== null || (refusal !== null && !writing);
  // A dialog keeps the screen under it, and the words in it, until the operator is done with them.
  const shown = dialog === null && stopped;
  const count = rules.length;
  const steps = count + 2;
  const rule = rules[step];

  /** Closes a reason dialog. Words the change moved past go to the screen that says so. */
  const closeDialog = () => {
    if (stopped && typed.current.trim() !== '') {
      setTried({ as: null, words: typed.current.trim() });
    }
    typed.current = '';
    setDialog(null);
  };
  const type = (text: string) => {
    typed.current = text;
  };
  const next = () => {
    setRead((done) => new Set(done).add(step));
    setStep(step + 1);
  };
  /** Runs one ruling, holding what was typed with it until the host has answered. */
  const ruling = async <T,>(as: Ruled, words: string, run: () => Promise<T>): Promise<T> => {
    setWriting(true);
    try {
      return await run();
    } catch (error) {
      // A refused ruling did not land, and its words are still in their box.
      if (!refusedByHost(error)) {
        setTried({ as, words });
      }
      setWriting(false);
      throw error;
    }
  };
  const handleApprove = async () => {
    const text = note.trim();
    const answer = await ruling('approved', text, () =>
      approve.mutateAsync({
        id: opened.id,
        revision: opened.revision,
        settled_checks: opened.settled_checks,
        ...(text === '' ? {} : { note: text }),
      }),
    );
    setApproved(answer);
  };
  const NEXT: Record<MovedNext['kind'], () => void> = {
    again: onAgain,
    gaps: onGaps,
    page: leave,
    send: onSend,
  };
  // Words the record carries were sent, whatever became of the answer.
  const kept = new Set([now.outcome_reason, now.sent_back?.reason]);
  const unsent = [...new Set([tried?.as === 'approved' ? '' : (tried?.words ?? ''), note.trim()])]
    .filter((words) => words !== '' && !kept.has(words))
    .join('\n\n');

  // A ruling that got no answer landed when the record ends as it asked, with its words.
  const ruledHere = tried?.as === now.lifecycle && tried.words === (now.outcome_reason ?? '');

  let body: ReactNode;
  let screen: string;
  if (approved !== null || (shown && moved?.kind === 'closed')) {
    screen = 'done';
    body = (
      <DoneScreen
        change={approved ?? now}
        elsewhere={approved === null && !ruledHere}
        words={approved === null ? unsent : ''}
      />
    );
  } else if (shown) {
    screen = 'moved';
    body = (
      <MovedScreen
        moved={moved?.kind === 'closed' ? null : moved}
        opened={opened}
        now={now}
        refusal={refusal}
        words={unsent}
        onNext={(kind) => NEXT[kind]()}
      />
    );
  } else if (rule !== undefined) {
    screen = `rule-${String(step)}`;
    body = (
      <RuleStep
        key={rule.draft.rule}
        change={opened}
        rule={rule}
        first={step === 0}
        last={step === count - 1}
        onBack={() => setStep(step - 1)}
        onNext={next}
      />
    );
  } else if (step === count) {
    screen = 'check';
    body = (
      <CheckStep
        change={opened}
        follows={now.follow_ups}
        onBack={() => setStep(step - 1)}
        onNext={next}
      />
    );
  } else {
    screen = 'call';
    body = (
      <CallStep
        change={opened}
        rules={rules}
        note={note}
        held={held}
        onNote={onNote}
        onBack={() => setStep(step - 1)}
        onApprove={handleApprove}
        onSendBack={() => setDialog('send_back')}
        onDecline={() => setDialog('decline')}
      />
    );
  }

  const walking = approved === null && !shown;
  const allRead = read.size > count;
  const passed = (index: number) =>
    read.has(index) ? { mark: <CheckGlyph size={13} />, outcome: 'Read' } : undefined;
  return (
    <Walkthrough
      title={
        <span className="min-w-0 truncate max-md:line-clamp-2 max-md:whitespace-normal">
          {opened.title}
        </span>
      }
      progress={walking ? `${String(step + 1)} of ${String(steps)}` : null}
      steps={walking ? { count: steps, current: step } : null}
      closeLabel="Close the walkthrough"
      onClose={leave}
      pending={writing && approved === null}
      screen={screen}
      banner={<OfflineBanner {...conn} />}
      aside={
        walking && (
          <StepRail
            label="Steps"
            step={step}
            onGo={setStep}
            entries={[
              ...rules.map(({ draft, title }, index) => ({
                currentMark: null,
                key: draft.rule,
                passed: passed(index),
                text: title,
              })),
              {
                currentMark: null,
                key: 'check',
                passed: passed(count),
                text: 'What the check found',
              },
            ]}
            closing={{ label: 'Your call', mark: <CallMark ready={allRead} />, ready: allRead }}
          />
        )
      }
    >
      {body}
      <Reason
        open={dialog === 'send_back'}
        required
        roomy
        title="Send this change back?"
        description={
          dialogStop(held, stopped, true) ??
          `${count === 1 ? 'The draft stays' : `${draftsPhrase(count)} stay`} open for more work. The change needs a new check before it returns to you.`
        }
        label="What needs to change"
        commitHeld={held || stopped}
        onClose={closeDialog}
        onType={type}
        commits={[
          {
            label: 'Send back',
            onCommit: async (reason) => {
              await ruling('sent_back', reason, () =>
                sendBack.mutateAsync({ id: opened.id, reason, revision: opened.revision }),
              );
              onSentBack();
              leave();
            },
          },
        ]}
      />
      <DeclineDialog
        change={opened}
        open={dialog === 'decline'}
        held={held}
        moved={stopped}
        keeps
        onClose={closeDialog}
        onType={type}
        onDecline={async (reason) => {
          await ruling('declined', reason, () =>
            decline.mutateAsync({ id: opened.id, reason, revision: opened.revision }),
          );
          leave();
        }}
      />
    </Walkthrough>
  );
}

/** "Both drafts", "All three drafts". */
function draftsPhrase(count: number): string {
  const phrase = rulesPhrase(count).replace('rules', 'drafts');
  return `${phrase.slice(0, 1).toUpperCase()}${phrase.slice(1)}`;
}
