import type { Grooming } from '@mimir/contract';
import { useEffect, useState } from 'react';

import type { Connectivity } from '../../lib/connectivity';
import {
  openQuestionDraft,
  removeQuestionDraft,
  writeQuestionDraft,
} from '../../lib/question-drafts';
import type { Instant } from '../../lib/time';
import { useMarkOpened } from '../../lib/use-mark-opened';
import type { OpenedRead } from '../../lib/use-mark-opened';
import { OfflineBanner } from '../offline-banner';
import type { PreviewAbout } from '../patterns/feed/preview-panel';
import { Walkthrough, WalkthroughBody, WalkthroughHeading } from '../patterns/walkthrough';
import { ClosingStep } from './closing-step';
import { BackToTask, QuestionDone } from './done-screen';
import type { NextQuestion } from './done-screen';
import { NO_CALL, NO_CHOICE, groomWrite, isChoiceComplete, openQuestions } from './model';
import type { GroomWrite, GroomingCall, QuestionChoice } from './model';
import { QuestionRail } from './rail';
import { splitQuestion } from './split';
import { OneQuestion, QuestionStep } from './step';
import type { QuestionView } from './step';

/**
 * What the walkthrough reads: the task's live question, whether that read has
 * settled, and the next question waiting elsewhere.
 */
export type QuestionRead = {
  /**
   * The task's latest question while it needs answers; null when it no longer
   * does; undefined until a read lands.
   */
  question: string | null | undefined;
  /** When the question was asked, as the needs-you reads date it. */
  at: Instant | undefined;
  /** The read is fresh, or cannot be refreshed (failed, or paused offline), so the question may be fixed on it. */
  settled: boolean;
  /** The read succeeded and is not stale, so what it lacks can be trusted to be gone. */
  fresh: boolean;
  /** No read has landed and the last one failed. */
  failed: boolean;
  conn: Connectivity;
  /** The read the question came from, which marks its inbox entry read. */
  source: OpenedRead;
  /** The first question in the needs-you order on another task, or null when none waits. */
  next: NextQuestion | null;
};

/** The question the walkthrough opened with, split once. */
type Fixed = {
  question: string;
  steps: [string, ...string[]];
  columns: number[];
  context: string | null;
};

/** A Send that was recorded: the choices it sent and the call it set. */
type Sent = { choices: readonly QuestionChoice[]; state: Grooming };

/** Which screen shows, so focus moves to its heading when it changes. */
function screenOf(state: {
  sent: boolean;
  fixed: Fixed | null | 'none';
  place: number;
  closing: boolean;
}): string {
  if (state.sent) {
    return 'done';
  }
  if (state.fixed === null) {
    return 'loading';
  }
  if (state.fixed === 'none') {
    return 'empty';
  }
  return state.closing ? 'closing' : `question-${String(state.place)}`;
}

/**
 * The question walkthrough: a layer over the
 * whole console that answers one task's question, one listed question per
 * screen, then makes the grooming call and records both with one `groom`
 * write. It owns the place, the choices, the call, and the drafts; `groom`
 * makes the write and rejects when it is refused, and `onClose` leaves the mode.
 */
export function QuestionWalkthrough({
  task,
  title,
  about,
  read,
  groom,
  pending,
  onClose,
}: {
  task: string;
  title: string;
  about: PreviewAbout | undefined;
  read: QuestionRead;
  groom: (write: GroomWrite) => Promise<unknown>;
  /** The write is in flight. */
  pending: boolean;
  onClose: () => void;
}) {
  const [fixed, setFixed] = useState<Fixed | null | 'none'>(null);
  const [askedAt, setAskedAt] = useState<Instant | undefined>(undefined);
  const [choices, setChoices] = useState<readonly QuestionChoice[]>([]);
  const [call, setCall] = useState<GroomingCall>(NO_CALL);
  const [step, setStep] = useState(0);
  const [passed, setPassed] = useState<ReadonlySet<number>>(new Set());
  const [sent, setSent] = useState<Sent | null>(null);
  // The question a Send is writing stays unchanged until its result shows: its own refetch lands first.
  const [sending, setSending] = useState(false);

  // The question is fixed once, from a settled read, and split when it is.
  if (fixed === null && read.question !== undefined && read.settled) {
    if (read.question === null) {
      // No question waits, so any draft is for a question that is gone; only a fresh read says so.
      if (read.fresh) {
        removeQuestionDraft(task);
      }
      setFixed('none');
    } else {
      const { steps, columns, context } = splitQuestion(read.question);
      const draft = openQuestionDraft(task, read.question);
      setFixed({ columns, context, question: read.question, steps });
      setAskedAt(read.at);
      setChoices(steps.map((_, index) => draft?.choices[index] ?? NO_CHOICE));
      setCall(draft?.call ?? NO_CALL);
    }
  }

  const ready = fixed !== null && fixed !== 'none';
  const steps = ready ? fixed.steps : [];
  const count = steps.length;
  const hasClosing = count > 1;
  const place = Math.min(step, hasClosing ? count : 0);
  const closing = hasClosing && place === count;
  const gone =
    ready &&
    !sending &&
    read.question !== undefined &&
    (read.question === null || read.question !== fixed.question);

  // The walkthrough opens the question it was fixed on, not one asked while it stays open.
  useMarkOpened(
    ready && !gone && sent === null
      ? { says: { question: fixed.question }, subject: task }
      : undefined,
    [read.source],
  );

  // The draft follows every change, so closing or losing the tab keeps it.
  useEffect(() => {
    if (ready && sent === null) {
      writeQuestionDraft(task, { call, choices: [...choices], question: fixed.question });
    }
    // Only the operator's choices move the draft.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [choices, call]);

  /**
   * The Still needs answers box fills once, with the questions left open, as
   * soon as it is open and empty and a question is left open, whichever came
   * first; text in it is never replaced.
   */
  const fillOpen = (current: GroomingCall, next: readonly QuestionChoice[]): GroomingCall => {
    if (current.state !== 'needs_answers' || current.filled !== null || current.open !== '') {
      return current;
    }
    const open = openQuestions(steps, next, ready ? fixed.columns : []);
    if (open === '') {
      return current;
    }
    return { ...current, filled: next.filter((choice) => choice.choice === 'open').length, open };
  };
  const change = (index: number, patch: Partial<QuestionChoice>) => {
    const next = choices.map((choice, at) => (at === index ? { ...choice, ...patch } : choice));
    setChoices(next);
    setCall((current) => fillOpen(current, next));
  };
  const changeCall = (state: Grooming) => {
    setCall((current) => fillOpen({ ...current, state }, choices));
  };
  const write = ready ? groomWrite(steps, choices, call) : null;

  /**
   * The one write. The Walkthrough's commit runs it once at a time and holds
   * the layer on its promise; a refusal rejects, which keeps every answer and
   * the call and returns focus to the commit. The write's own toast says why.
   */
  const send = async () => {
    if (write === null || gone) {
      return;
    }
    setSending(true);
    try {
      await groom(write);
      removeQuestionDraft(task);
      setSent({ choices, state: write.state });
    } finally {
      setSending(false);
    }
  };

  const next = () => {
    setPassed((current) => new Set(current).add(place));
    setStep(place + 1);
  };

  const heading = (
    <>
      {/* On a phone the title may take a second line, since the segmented bar carries the progress. */}
      <span className="min-w-0 truncate max-md:line-clamp-2 max-md:whitespace-normal">{title}</span>{' '}
      <span className="shrink-0 font-mono text-meta font-normal whitespace-nowrap text-ink-dim">
        {task}
      </span>
    </>
  );

  const commit = {
    call,
    gone,
    offline: read.conn.offline,
    onCall: changeCall,
    onOpenQuestions: (open: string) => {
      setCall((current) => ({ ...current, open }));
    },
    onSend: send,
    ready: write !== null,
  };

  let body;
  if (sent !== null) {
    body = (
      <QuestionDone
        task={task}
        steps={steps}
        choices={sent.choices}
        state={sent.state}
        next={read.next}
      />
    );
  } else if (fixed === null) {
    body = (
      <WalkthroughBody>
        <WalkthroughHeading aria-busy={!read.failed}>
          {read.failed ? 'Couldn’t load the question' : 'Loading the question'}
        </WalkthroughHeading>
      </WalkthroughBody>
    );
  } else if (fixed === 'none') {
    body = (
      <WalkthroughBody>
        <WalkthroughHeading className="mb-3">Nothing waits on you here</WalkthroughHeading>
        <p className="text-body">
          <BackToTask task={task} />
        </p>
      </WalkthroughBody>
    );
  } else {
    const view = (index: number): QuestionView => ({
      about,
      asked: { at: askedAt, task },
      context: fixed.context,
      question: steps[index]!,
    });
    if (!hasClosing) {
      body = (
        <OneQuestion
          {...commit}
          view={view(0)}
          choice={choices[0]!}
          onChange={(patch) => change(0, patch)}
        />
      );
    } else if (closing) {
      body = (
        <ClosingStep
          {...commit}
          task={task}
          steps={steps}
          choices={choices}
          onChange={setStep}
          onBack={() => setStep(count - 1)}
        />
      );
    } else {
      body = (
        <QuestionStep
          key={place}
          view={view(place)}
          choice={choices[place]!}
          gone={gone}
          target={place === count - 1 ? 'review' : 'continue'}
          first={place === 0}
          onChange={(patch) => change(place, patch)}
          onBack={() => setStep(place - 1)}
          onNext={next}
        />
      );
    }
  }

  const showRail = ready && sent === null;
  let progress: string | null = null;
  if (showRail && hasClosing) {
    progress = closing ? 'Check and send' : `${String(place + 1)} of ${String(count)}`;
  }
  const closingReady =
    gone || choices.every((choice, index) => isChoiceComplete(choice) && passed.has(index));
  return (
    <Walkthrough
      title={heading}
      progress={progress}
      steps={showRail ? { count: hasClosing ? count + 1 : count, current: place } : null}
      closeLabel="Close the walkthrough"
      onClose={onClose}
      pending={pending}
      screen={screenOf({ closing, fixed, place, sent: sent !== null })}
      banner={<OfflineBanner {...read.conn} />}
      aside={
        showRail && (
          <QuestionRail
            steps={steps}
            choices={choices}
            passed={passed}
            state={call.state}
            step={place}
            closing={hasClosing ? { ready: closingReady } : null}
            onGo={setStep}
          />
        )
      }
    >
      {body}
    </Walkthrough>
  );
}
