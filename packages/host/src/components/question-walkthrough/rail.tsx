import type { Grooming } from '@mimir/contract';

import { CheckGlyph, DashGlyph, SendGlyph } from '../decisions-walkthrough/icons';
import { StepRail } from '../patterns/step-rail';
import { isAnswered, outcomeOf } from './model';
import type { QuestionChoice } from './model';
import { OutcomeWord } from './parts';
import { stepHeading } from './split';

/**
 * The rail of a question walkthrough: the questions, then the closing step when there is one. A question
 * moved past shows a check, "Answered", and its answer clamped to two lines,
 * or a dash and "Left open", which reads "Dropped" while the call drops it.
 */
export function QuestionRail({
  steps,
  choices,
  passed,
  state,
  step,
  closing,
  onGo,
}: {
  steps: readonly string[];
  choices: readonly QuestionChoice[];
  /** The questions moved past in this opening. */
  passed: ReadonlySet<number>;
  state: Grooming | null;
  step: number;
  closing: { ready: boolean } | null;
  onGo: (step: number) => void;
}) {
  return (
    <StepRail
      label="Questions"
      step={step}
      closing={
        closing && { label: 'Check and send', mark: <SendGlyph size={12} />, ready: closing.ready }
      }
      onGo={onGo}
      entries={steps.map((question, index) => {
        const choice = choices[index]!;
        const answered = isAnswered(choice);
        return {
          currentMark: <span className="size-[7px] rounded-full bg-attention" />,
          key: String(index),
          passed: passed.has(index)
            ? {
                mark: answered ? <CheckGlyph size={13} /> : <DashGlyph size={13} />,
                outcome: (
                  <span className="line-clamp-2">
                    <OutcomeWord outcome={outcomeOf(choice, state)} />
                    {answered && choice.answer.trim()}
                  </span>
                ),
                outline: !answered,
              }
            : undefined,
          text: stepHeading(question).heading,
        };
      })}
    />
  );
}
