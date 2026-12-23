import { seedLane } from '@mimir/contract';
import type {
  DECISION_LIFECYCLE_VALUES,
  DeliveryHold,
  DeliveryLifecycle,
  GuidanceChangeState,
  GuidanceRuleState,
  SeedLifecycle,
  StatusWord,
} from '@mimir/contract';

/*
 * The state marks (DESIGN.md, State marks): the
 * one map from every state the console draws to its mark. A mark's shape says
 * where the state stands, and its family hue what it means and who holds the
 * work. Every surface that draws a state's hue reads this map; none keeps a
 * map of its own.
 */

/** Where a state stands: on the path a circle fills as work advances; off it, bars, a dash, or a diamond. */
export type MarkShape =
  | 'ring'
  | 'centre'
  | 'half'
  | 'solid'
  | 'bars'
  | 'dash'
  | 'diamond'
  | 'diamond-outline';

/** What a state means and who holds the work. Violet is the `attention` token. */
export type MarkFamily = 'grey' | 'blue' | 'amber' | 'green' | 'red' | 'violet';

export type StateMark = { readonly shape: MarkShape; readonly family: MarkFamily };

/** A seed's state: its lane, with a settled seed's outcome in place of Settled. */
export type SeedState = 'untriaged' | 'ready' | 'promoted' | 'parked' | 'resolved' | 'rejected';

/**
 * A delivery's lifecycle, or the hold that leads its status line over it. A
 * stop on `others` is a state of its own: it waits on them, not the operator.
 */
export type DeliveryState = DeliveryLifecycle | Exclude<DeliveryHold, 'none'> | 'waiting-on-others';

export type DecisionState = (typeof DECISION_LIFECYCLE_VALUES)[number];

/** A question's outcome in the question walkthrough. */
export type QuestionState = 'answered' | 'left-open' | 'dropped';

/**
 * Where a guidance change stands: the Engine's state, with one it tells apart
 * only by its checks. `gaps_to_answer` is a change checked as it stands, whose
 * check found something nobody has answered.
 */
export type ChangeStanding = GuidanceChangeState | 'gaps_to_answer';

/** What a check says: that it ran and counts, and how one of its cases was read. */
export type CheckState = 'checked' | 'as_intended' | 'not_as_intended';

/** A settled version of a rule: the one agents work from, or one it replaced. */
export type RuleVersionState = 'in_force' | 'replaced';

/**
 * A state no record's lifecycle holds: the needs-you set, a pairing request,
 * the success, warning, and error signals, a device or grant never used, and a
 * grant past its expiry.
 */
export type SignalState =
  | 'needs-you'
  | 'pairing'
  | 'success'
  | 'warning'
  | 'error'
  | 'unused'
  | 'expired';

const mark = (shape: MarkShape, family: MarkFamily): StateMark => ({ family, shape });

/** Every state's mark, by the kind of record or signal that holds it (DESIGN.md's grammar table). */
export const STATE_MARKS = {
  change: {
    approved: mark('solid', 'green'),
    awaiting_operator: mark('solid', 'violet'),
    being_checked: mark('half', 'amber'),
    changed_since_check: mark('diamond-outline', 'red'),
    declined: mark('dash', 'grey'),
    gaps_to_answer: mark('diamond-outline', 'red'),
    needs_check: mark('ring', 'blue'),
    withdrawn: mark('dash', 'grey'),
  },
  check: {
    as_intended: mark('solid', 'green'),
    checked: mark('centre', 'green'),
    not_as_intended: mark('diamond-outline', 'red'),
  },
  decision: {
    confirmed: mark('solid', 'green'),
    overturned: mark('dash', 'grey'),
    provisional: mark('solid', 'violet'),
  },
  delivery: {
    abandoned: mark('dash', 'grey'),
    agreed: mark('ring', 'blue'),
    landed: mark('solid', 'green'),
    milestone: mark('centre', 'green'),
    paused: mark('bars', 'grey'),
    running: mark('half', 'amber'),
    stopped: mark('bars', 'violet'),
    'waiting-on-others': mark('bars', 'amber'),
  },
  question: {
    answered: mark('solid', 'green'),
    dropped: mark('dash', 'grey'),
    'left-open': mark('bars', 'violet'),
  },
  rule: {
    in_force: mark('solid', 'green'),
    proposed: mark('ring', 'grey'),
    retired: mark('dash', 'grey'),
  },
  ruleVersion: {
    in_force: mark('solid', 'green'),
    replaced: mark('dash', 'grey'),
  },
  seed: {
    parked: mark('bars', 'grey'),
    promoted: mark('half', 'green'),
    ready: mark('solid', 'violet'),
    rejected: mark('dash', 'grey'),
    resolved: mark('solid', 'green'),
    untriaged: mark('ring', 'grey'),
  },
  signal: {
    error: mark('diamond', 'red'),
    expired: mark('dash', 'grey'),
    'needs-you': mark('solid', 'violet'),
    pairing: mark('solid', 'violet'),
    success: mark('solid', 'green'),
    unused: mark('ring', 'grey'),
    warning: mark('diamond-outline', 'red'),
  },
  task: {
    abandoned: mark('dash', 'grey'),
    awaiting: mark('bars', 'amber'),
    blocked: mark('diamond', 'red'),
    done: mark('solid', 'green'),
    in_progress: mark('half', 'amber'),
    new: mark('ring', 'grey'),
    parked: mark('bars', 'grey'),
    queued: mark('centre', 'blue'),
    ready: mark('ring', 'blue'),
    staged: mark('half', 'green'),
    under_review: mark('centre', 'green'),
  },
} as const satisfies {
  change: Record<ChangeStanding, StateMark>;
  check: Record<CheckState, StateMark>;
  decision: Record<DecisionState, StateMark>;
  delivery: Record<DeliveryState, StateMark>;
  question: Record<QuestionState, StateMark>;
  rule: Record<GuidanceRuleState, StateMark>;
  ruleVersion: Record<RuleVersionState, StateMark>;
  seed: Record<SeedState, StateMark>;
  signal: Record<SignalState, StateMark>;
  task: Record<StatusWord, StateMark>;
};

/** Each family's colour, as the CSS custom property its token sets per theme. */
export const FAMILY_COLOR: Record<MarkFamily, string> = {
  amber: 'var(--color-state-amber)',
  blue: 'var(--color-state-blue)',
  green: 'var(--color-state-green)',
  grey: 'var(--color-state-grey)',
  red: 'var(--color-state-red)',
  violet: 'var(--color-attention)',
};

/** A task status's mark. */
export const statusMark = (status: StatusWord): StateMark => STATE_MARKS.task[status];

/** The one mark that moves: the amber half pulses. */
export const markPulses = (m: StateMark): boolean => m.shape === 'half' && m.family === 'amber';

/** A seed's state: its lane from the contract's one classifier, a settled seed's outcome for Settled. */
export function seedState(seed: { lifecycle: SeedLifecycle; readyToResolve: boolean }): SeedState {
  const lane = seedLane(seed);
  if (lane === 'settled') {
    return seed.lifecycle === 'rejected' ? 'rejected' : 'resolved';
  }
  return lane;
}

/** The state a seed's history move lands in; a move back to `new` is To triage. */
export function seedMoveState(to: SeedLifecycle): SeedState {
  return to === 'new' ? 'untriaged' : to;
}
