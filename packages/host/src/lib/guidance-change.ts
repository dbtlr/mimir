import type {
  EngineChange,
  EngineChangeRow,
  EngineCheck,
  EngineDraft,
  EngineFinding,
} from '../api/guidance-queries';
import type { ChangeStanding } from './state-marks';

/*
 * A guidance change as the console says it: its state in words, the gaps still
 * to answer, which of its rules can be edited, what its check found, and the
 * labels that follow how many rules it holds. Every surface that names a
 * change's state or its buttons takes the words here, so the list, the page,
 * and the walkthrough never disagree.
 */

/** A gap nobody has answered, and the check that found it. */
export type Gap = {
  check: number;
  finding: EngineFinding;
  /**
   * Whether it can be called fixed: the wording has changed since the check
   * read it. The Engine refuses `fixed` until it has.
   */
  fixable: boolean;
};

/** Every gap nobody has answered, whichever check found it, oldest check first. */
export function openGaps(change: Pick<EngineChange, 'checks' | 'revision'>): Gap[] {
  return change.checks
    .toReversed()
    .flatMap((check) =>
      check.findings.flatMap((finding) =>
        finding.answer === null
          ? [{ check: check.number, finding, fixable: change.revision > check.revision }]
          : [],
      ),
    );
}

/** Where a change stands, with a change that waits only on answers told apart from one that needs a check. */
export function changeStanding(
  change: Pick<EngineChange, 'checks' | 'revision' | 'state'>,
): ChangeStanding {
  return change.state === 'needs_check' && openGaps(change).length > 0
    ? 'gaps_to_answer'
    : change.state;
}

const STANDING_WORD: Record<Exclude<ChangeStanding, 'gaps_to_answer'>, string> = {
  approved: 'Approved',
  awaiting_operator: 'Your call',
  being_checked: 'Being checked',
  changed_since_check: 'Changed after its check',
  declined: 'Declined',
  needs_check: 'Needs a check',
  withdrawn: 'Withdrawn',
};

/** "1 gap", "3 gaps". */
const gapsCount = (count: number) => `${String(count)} ${count === 1 ? 'gap' : 'gaps'}`;

/** A change's state in words, as its status line says it. */
export function changeWord(change: Pick<EngineChange, 'checks' | 'revision' | 'state'>): string {
  const standing = changeStanding(change);
  return standing === 'gaps_to_answer'
    ? `${gapsCount(openGaps(change).length)} to answer`
    : STANDING_WORD[standing];
}

/**
 * A list row's state in words. A row holds no checks, so it cannot tell a
 * change that needs a check from one whose check has gaps to answer; a surface
 * that has read the change itself uses {@link changeWord}.
 */
export const changeRowWord = ({ state }: Pick<EngineChangeRow, 'state'>): string =>
  state === 'needs_check' ? 'Needs a check or an answer' : STANDING_WORD[state];

/** The check that ran last and finished, whether or not it still counts. */
export const latestFinishedCheck = (
  change: Pick<EngineChange, 'checks'>,
): EngineCheck | undefined => change.checks.find((check) => check.finished_at !== null);

/** The check an agent is running on the change as it stands; undefined unless the change is Being checked. */
export const runningCheck = (
  change: Pick<EngineChange, 'checks' | 'state'>,
): EngineCheck | undefined =>
  change.state === 'being_checked' ? change.checks.find((check) => check.current) : undefined;

/**
 * Whether the drafts moved since the operator last sent the change back.
 * Revisions only go up, and the last check that stopped counting read the
 * revision the operator ruled on.
 */
export function revisedSinceSentBack(
  change: Pick<EngineChange, 'checks' | 'revision' | 'sent_back'>,
): boolean {
  const ruledOn = change.checks.find((check) => check.number === change.sent_back?.check);
  return ruledOn !== undefined && change.revision > ruledOn.revision;
}

/** The rules whose wording can be edited: an open change's, except the ones it retires, which have none. */
export const editableDrafts = (change: Pick<EngineChange, 'drafts' | 'lifecycle'>): EngineDraft[] =>
  change.lifecycle === 'open' ? change.drafts.filter((draft) => draft.action !== 'retire') : [];

const NUMBER_WORDS = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
] as const;

/** A count as a sentence reads it: a word to nine, then digits. */
export const countWord = (count: number): string =>
  NUMBER_WORDS[count] ?? count.toLocaleString('en-US');

const sentence = (text: string) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;

/** A change's rules as a phrase: "the rule", "both rules", "all three rules". */
export function rulesPhrase(count: number): string {
  if (count === 1) {
    return 'the rule';
  }
  return count === 2 ? 'both rules' : `all ${countWord(count)} rules`;
}

/** The change page's one main action: "Review the rule", "Review both rules", "Review all three rules". */
export const reviewLabel = (count: number): string => `Review ${rulesPhrase(count)}`;

/** The walkthrough's commit: "Approve", "Approve both", "Approve all three". */
export function approveLabel(count: number): string {
  if (count === 1) {
    return 'Approve';
  }
  return count === 2 ? 'Approve both' : `Approve all ${countWord(count)}`;
}

/** The last step's heading: "Approve the rule?", "Approve both rules?". */
export const approveQuestion = (count: number): string => `Approve ${rulesPhrase(count)}?`;

/**
 * The approved screen's heading: "Both rules are in force". A change that also
 * retired a rule names itself, because a retired rule is not in force.
 */
export function inForceTitle(drafts: readonly Pick<EngineDraft, 'action'>[]): string {
  if (drafts.some((draft) => draft.action === 'retire')) {
    return 'The change is in force';
  }
  const verb = drafts.length === 1 ? 'is' : 'are';
  return `${sentence(rulesPhrase(drafts.length))} ${verb} in force`;
}

/** The gap card's heading: "One gap to answer", "Three gaps to answer". */
export const gapsHeading = (count: number): string =>
  `${sentence(countWord(count))} ${count === 1 ? 'gap' : 'gaps'} to answer`;

/** How a check's gaps ended, after their count: ", now fixed", ", left as it is". */
function gapsOutcome(findings: readonly EngineFinding[]): string {
  const open = findings.filter((finding) => finding.answer === null).length;
  const left = findings.filter((finding) => finding.answer === 'left_open').length;
  const one = findings.length === 1;
  if (open === findings.length) {
    return ', still to answer';
  }
  if (open > 0) {
    return `, ${countWord(open)} still to answer`;
  }
  if (left === 0) {
    return one ? ', now fixed' : ', all now fixed';
  }
  if (left === findings.length) {
    return one ? ', left as it is' : ', all left as they are';
  }
  return `, ${countWord(findings.length - left)} fixed and ${countWord(left)} left as ${left === 1 ? 'it is' : 'they are'}`;
}

/** A check's gaps in a phrase: "1 gap, now fixed"; undefined when it found none. */
export const gapsSummary = (check: Pick<EngineCheck, 'findings'>): string | undefined =>
  check.findings.length === 0
    ? undefined
    : `${gapsCount(check.findings.length)}${gapsOutcome(check.findings)}`;

/** What a finished check read: "read it as intended in 2 of 2 cases". */
export function casesSummary({ cases }: Pick<EngineCheck, 'cases'>): string {
  const tried = cases ?? [];
  const intended = tried.filter((each) => each.as_intended).length;
  return `read it as intended in ${String(intended)} of ${String(tried.length)} ${tried.length === 1 ? 'case' : 'cases'}`;
}

/** The checked banner's prose: what the latest finished check read, and the gaps it and earlier checks found. */
export function checkSummary(change: Pick<EngineChange, 'checks'>): string | undefined {
  const [latest, ...earlier] = change.checks.filter((check) => check.finished_at !== null);
  if (latest === undefined) {
    return undefined;
  }
  const found = gapsSummary(latest);
  const before = gapsSummary({ findings: earlier.flatMap((check) => check.findings) });
  return [
    `A fresh agent ${casesSummary(latest)}.`,
    found === undefined ? undefined : `It found ${found}.`,
    before === undefined
      ? undefined
      : `${earlier.length === 1 ? 'An earlier check' : 'Earlier checks'} found ${before}.`,
  ]
    .filter((line) => line !== undefined)
    .join(' ');
}
