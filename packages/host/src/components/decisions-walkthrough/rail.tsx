import { StepRail } from '../patterns/step-rail';
import { AgentGlyph, CheckGlyph, SendGlyph } from './icons';
import { answerText, verdictOf } from './model';
import type { Selection, WalkDecision } from './model';
import { Outcome } from './parts';

/** The rail's view of one decision. */
export type RailEntry = {
  decision: WalkDecision;
  selection: Selection;
  answered: boolean;
  gone: boolean;
};

/**
 * The decisions walkthrough's rail: an answered decision shows a check, its
 * outcome, and its answer; the current one carries the agent's mark.
 */
export function Rail({
  entries,
  step,
  hasCheck,
  checkReady,
  onGo,
}: {
  entries: readonly RailEntry[];
  step: number;
  hasCheck: boolean;
  checkReady: boolean;
  onGo: (step: number) => void;
}) {
  return (
    <StepRail
      label="Decisions"
      step={step}
      closing={
        hasCheck
          ? { label: 'Check and send', mark: <SendGlyph size={12} />, ready: checkReady }
          : null
      }
      onGo={onGo}
      entries={entries.map(({ decision, selection, answered, gone }) => ({
        currentMark: <AgentGlyph size={12} />,
        key: decision.id,
        passed: answered
          ? {
              mark: <CheckGlyph size={13} />,
              outcome: gone ? (
                'No longer waits on you'
              ) : (
                <>
                  <Outcome confirmed={verdictOf(decision, selection) === 'confirm'} />
                  {answerText(decision, selection)}
                </>
              ),
            }
          : undefined,
        text: decision.question,
      }))}
    />
  );
}
