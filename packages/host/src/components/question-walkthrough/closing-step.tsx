import { cn } from '../../lib/cn';
import { CheckGlyph, DashGlyph } from '../decisions-walkthrough/icons';
import { TextButton } from '../decisions-walkthrough/parts';
import {
  WalkthroughBack,
  WalkthroughBar,
  WalkthroughBody,
  WalkthroughCommit,
  WalkthroughHeading,
  WalkthroughRow,
  isRepeatClick,
  useWalkthroughBusy,
} from '../patterns/walkthrough';
import { SENDING, sendLabel } from './copy';
import { answeredCount, isAnswered, outcomeOf } from './model';
import type { QuestionChoice } from './model';
import { GroomingCallBlock, NoLongerWaits, OutcomeWord, SendBox } from './parts';
import { stepHeading } from './split';
import { CommitLine } from './step';
import type { CommitProps } from './step';

/** A question's mark: a check once answered, a dash while left open. */
export function OutcomeMark({ answered }: { answered: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'mt-px grid size-[22px] shrink-0 place-items-center rounded-full',
        answered
          ? 'bg-attention/15 text-attention-foreground'
          : 'text-ink inset-ring-[1.5px] inset-ring-ink-dim',
      )}
    >
      {answered ? <CheckGlyph size={13} /> : <DashGlyph size={13} />}
    </span>
  );
}

/**
 * The closing step (ADR 0019, MMR-958 refinement): "Check your answers" lists
 * each question with its outcome and a Change link back to its step; then the
 * grooming call, the box that says what Send does, and the one Send.
 */
export function ClosingStep({
  task,
  steps,
  choices,
  onChange,
  onBack,
  ...commit
}: CommitProps & {
  task: string;
  steps: readonly string[];
  choices: readonly QuestionChoice[];
  onChange: (index: number) => void;
  onBack: () => void;
}) {
  const { call, gone, offline, ready, onCall, onOpenQuestions, onSend } = commit;
  const busy = useWalkthroughBusy();
  const answered = answeredCount(choices);
  return (
    <section aria-label="Check your answers" className="flex min-h-0 flex-1 flex-col">
      <WalkthroughBody>
        <WalkthroughHeading className="mb-3">Check your answers</WalkthroughHeading>
        <ol aria-label="Your answers" className="mt-2 border-t border-line">
          {steps.map((question, index) => {
            const choice = choices[index]!;
            const outcome = outcomeOf(choice, call.state);
            return (
              // oxlint-disable-next-line react/no-array-index-key -- two questions may read alike; the split's order is their identity
              <li key={index} className="flex items-start gap-3 border-b border-line py-4">
                <OutcomeMark answered={isAnswered(choice)} />
                <div className="min-w-0 flex-1">
                  <p className="text-pretty whitespace-pre-line text-ink-dim wrap-anywhere">
                    {stepHeading(question).heading}
                  </p>
                  <p className="mt-1 text-[15px] leading-[22px] font-medium text-pretty whitespace-pre-line text-ink-bright wrap-anywhere">
                    <OutcomeWord outcome={outcome} />
                    {outcome === 'answered' && choice.answer.trim()}
                  </p>
                </div>
                <TextButton
                  disabled={busy}
                  aria-label={`Change your answer to question ${String(index + 1)}`}
                  onClick={(event) => {
                    if (!isRepeatClick(event)) {
                      onChange(index);
                    }
                  }}
                >
                  Change
                </TextButton>
              </li>
            );
          })}
        </ol>
        {gone ? (
          <NoLongerWaits />
        ) : (
          <>
            <GroomingCallBlock call={call} onCall={onCall} onOpenQuestions={onOpenQuestions} />
            <SendBox task={task} answered={answered} />
          </>
        )}
      </WalkthroughBody>
      <WalkthroughBar>
        <CommitLine choices={choices} call={call} gone={gone} offline={offline} />
        <WalkthroughRow back={<WalkthroughBack onClick={onBack} />}>
          <WalkthroughCommit
            disabled={gone || offline || !ready}
            onCommit={onSend}
            pendingLabel={SENDING}
          >
            {gone ? 'Nothing to send' : sendLabel(answered)}
          </WalkthroughCommit>
        </WalkthroughRow>
      </WalkthroughBar>
    </section>
  );
}
