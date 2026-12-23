import type { EngineChange } from '../api/guidance-queries';
import { rulesPhrase } from '../lib/guidance-change';
import { HELD_REASON, opening } from './guidance-change-parts';
import type { FinalFocus } from './patterns/opener';
import { Reason } from './patterns/reason';

/**
 * Decline's reason dialog, from the walkthrough's last step and from More.
 * The caller declines the revision the operator read. Once the change has moved
 * past it, `moved` holds the dialog and says so, and what was typed stays.
 */
export function DeclineDialog({
  change,
  open,
  held,
  moved,
  finalFocus,
  keeps = false,
  onDecline,
  onClose,
  onType,
}: {
  change: Pick<EngineChange, 'drafts'>;
  open: boolean;
  held: boolean;
  moved: boolean;
  finalFocus?: FinalFocus;
  /** The surface under the dialog shows the typed words once the change has moved. */
  keeps?: boolean;
  /** Declines with the reason. A refusal rejects, which keeps the dialog and its text. */
  onDecline: (reason: string) => Promise<void>;
  onClose: () => void;
  onType?: (text: string) => void;
}) {
  return (
    <Reason
      open={open}
      required
      roomy
      title="Decline this change?"
      description={
        dialogStop(held, moved, keeps) ??
        `It closes, and the wording in force stays. ${opening(rulesPhrase(change.drafts.length))} can be changed again later.`
      }
      commitHeld={held || moved}
      finalFocus={finalFocus}
      onClose={onClose}
      onType={onType}
      commits={[{ label: 'Decline', onCommit: onDecline, variant: 'destructiveOutline' }]}
    />
  );
}

/** Why a ruling's dialog cannot send now, in its description's place; null while it can. */
export function dialogStop(held: boolean, moved: boolean, keeps = false): string | null {
  if (held) {
    return HELD_REASON;
  }
  if (!moved) {
    return null;
  }
  const way = keeps
    ? 'Cancel to see what changed. Your words stay there.'
    : 'Copy your words if you want them, then cancel to see what changed.';
  return `The change moved while you were writing, so this can’t be sent. ${way}`;
}
