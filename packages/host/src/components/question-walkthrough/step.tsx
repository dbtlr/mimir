import type { Grooming } from '@mimir/contract';

import type { PreviewAbout } from '../patterns/feed/preview-panel';
import {
  WalkthroughBack,
  WalkthroughBar,
  WalkthroughBarLine,
  WalkthroughBody,
  WalkthroughCommit,
  WalkthroughNext,
  WalkthroughRow,
  useWalkthroughBusy,
} from '../patterns/walkthrough';
import {
  OFFLINE_LINE,
  SENDING,
  commitLine,
  oneQuestionCommitLabel,
  questionLine,
  stepButtonLabel,
} from './copy';
import type { StepTarget } from './copy';
import { answeredCount, isChoiceComplete } from './model';
import type { GroomingCall, QuestionChoice } from './model';
import { GroomingCallBlock, QuestionBlock, SendBox } from './parts';
import type { Asked } from './parts';

/** What a question's screen shows: the question, its task, and the note's context. */
export type QuestionView = {
  question: string;
  asked: Asked;
  about: PreviewAbout | undefined;
  context: string | null;
};

/** The step button's label once the question changed: there is nothing to choose, so it only moves on. */
function goneLabel(target: StepTarget): string {
  return target === 'review' ? 'Review' : 'Continue';
}

/**
 * A question step of a walkthrough with two or more questions (ADR 0019,
 * MMR-958 refinement: A question step): the question, then the reply bar,
 * whose button writes nothing and moves on once the choice is complete.
 */
export function QuestionStep({
  view,
  choice,
  gone,
  target,
  first,
  onChange,
  onBack,
  onNext,
}: {
  view: QuestionView;
  choice: QuestionChoice;
  gone: boolean;
  target: StepTarget;
  first: boolean;
  onChange: (patch: Partial<QuestionChoice>) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const label = gone ? goneLabel(target) : stepButtonLabel(choice, target);
  return (
    <section aria-label={`Question of ${view.asked.task}`} className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <QuestionBlock
          {...view}
          choice={choice}
          gone={gone}
          oneQuestion={false}
          onChange={onChange}
        />
      </WalkthroughBody>
      <WalkthroughBar>
        {!gone && <WalkthroughBarLine>{questionLine(choice)}</WalkthroughBarLine>}
        <WalkthroughRow back={<WalkthroughBack disabled={first} onClick={onBack} />}>
          <WalkthroughNext
            aria-label={`${label} (${view.asked.task})`}
            disabled={!gone && !isChoiceComplete(choice)}
            onClick={onNext}
          >
            {label}
          </WalkthroughNext>
        </WalkthroughRow>
      </WalkthroughBar>
    </section>
  );
}

/** What a screen that commits needs: the call, offline, whether the question changed, and the write. */
export type CommitProps = {
  call: GroomingCall;
  gone: boolean;
  offline: boolean;
  /** Whether the choices and the call make a write. */
  ready: boolean;
  onCall: (state: Grooming) => void;
  onOpenQuestions: (open: string) => void;
  /** The one write; its promise holds the layer, and a refusal returns focus to the commit. */
  onSend: () => Promise<void>;
};

/** The reply bar's line over a commit: offline first, since it holds the commit whatever is chosen. */
export function CommitLine({
  choices,
  call,
  gone,
  offline,
}: {
  choices: readonly QuestionChoice[];
  call: GroomingCall;
  gone: boolean;
  offline: boolean;
}) {
  if (gone) {
    return null;
  }
  return (
    <WalkthroughBarLine>{offline ? OFFLINE_LINE : commitLine(choices, call)}</WalkthroughBarLine>
  );
}

/**
 * A task whose question is one step (ADR 0019, MMR-958 refinement: One
 * question): the question step's parts, then the grooming call, on one
 * screen whose commit makes the write.
 */
export function OneQuestion({
  view,
  choice,
  onChange,
  ...commit
}: CommitProps & {
  view: QuestionView;
  choice: QuestionChoice;
  onChange: (patch: Partial<QuestionChoice>) => void;
}) {
  const { call, gone, offline, ready, onCall, onOpenQuestions, onSend } = commit;
  const busy = useWalkthroughBusy();
  const label = gone ? 'Nothing to send' : oneQuestionCommitLabel(choice);
  return (
    <section aria-label={`Question of ${view.asked.task}`} className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <QuestionBlock {...view} choice={choice} gone={gone} oneQuestion onChange={onChange} />
        {!gone && (
          <>
            <GroomingCallBlock call={call} onCall={onCall} onOpenQuestions={onOpenQuestions} />
            <SendBox task={view.asked.task} answered={answeredCount([choice])} />
          </>
        )}
      </WalkthroughBody>
      <WalkthroughBar>
        <CommitLine choices={[choice]} call={call} gone={gone} offline={offline} />
        <WalkthroughRow back={<WalkthroughBack disabled />}>
          <WalkthroughCommit
            // While it writes, the button is named by its pending label alone.
            aria-label={busy ? undefined : `${label} (${view.asked.task})`}
            disabled={gone || offline || !ready}
            onCommit={onSend}
            pendingLabel={SENDING}
          >
            {label}
          </WalkthroughCommit>
        </WalkthroughRow>
      </WalkthroughBar>
    </section>
  );
}
