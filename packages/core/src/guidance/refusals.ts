import type { GuidanceChangeLifecycle, GuidanceChangeState } from '@mimir/contract';
import { ago } from '@mimir/helpers';

import { conflict, notFound, validation } from '../errors';
import type { DraftText, StoredChange, StoredCheck, StoredDraft, StoredRule } from './store';

/* The refusals the guidance contract documents (docs/output/guidance.md), each in one place. */

export const missing = (id: string) => notFound(`${id} doesn't exist`);

export const heldElsewhere = (rule: string, holder: NonNullable<StoredRule['holder']>) =>
  conflict(
    `${rule} is held by ${holder.id}, opened ${ago(holder.created_at, Date.now())}`,
    `add the edit to ${holder.id}, or wait until it closes`,
  );

export const closedChange = (id: string, lifecycle: GuidanceChangeLifecycle) =>
  conflict(`${id} is ${lifecycle}`, 'open a new change');

/** A rule's text in full, a field to a line, so a refused write can be made again without a read. */
const textInFull = ({ applies_to, replaces, title, why, wording }: DraftText): string[] => [
  `title: ${title ?? ''}`,
  `applies_to: ${applies_to ?? ''}`,
  `why: ${why ?? ''}`,
  `replaces: ${replaces ?? 'none'}`,
  `wording: ${wording ?? ''}`,
];

function draftInFull(draft: StoredDraft): string {
  const { action, edit } = draft;
  const text = action === 'retire' ? [] : textInFull(draft);
  return [`save over edit ${String(edit)}, which reads:`, `action: ${action}`, ...text].join('\n');
}

const draftName = (draft: StoredDraft) => `the draft of ${draft.rule_id} in ${draft.change_id}`;

export const staleEdit = (draft: StoredDraft, edit: number) =>
  conflict(
    `${draftName(draft)} is at edit ${String(draft.edit)}, not ${String(edit)}`,
    draftInFull(draft),
  );

export const unnamedEdit = (draft: StoredDraft) =>
  validation(
    `${draftName(draft)} is at edit ${String(draft.edit)}, and the save names no edit`,
    draftInFull(draft),
  );

type Version = NonNullable<StoredRule['current']>;

const versionInFull = (current: Version): string =>
  [
    `draft it over base_version ${String(current.version)}, which reads:`,
    ...textInFull(current),
  ].join('\n');

export const staleBase = (rule: string, current: Version, base: number) =>
  conflict(
    `${rule} is in force at v${String(current.version)}, not v${String(base)}`,
    versionInFull(current),
  );

export const unnamedBase = (rule: string, current: Version) =>
  validation(
    `${rule} is in force at v${String(current.version)}, and the draft names no base_version`,
    versionInFull(current),
  );

export const unusedBase = (subject: string) =>
  validation(
    `${subject} takes no base_version`,
    'leave out base_version; only a reword or a retire that joins a change names one',
  );

export const notHeld = (rule: string, change: string, hint?: string) =>
  validation(`${change} holds no draft of ${rule}`, hint);

export const onlyRule = (rule: string, change: string) =>
  validation(`${rule} is the only rule in ${change}`, 'withdraw the change instead');

export const retiredRule = (rule: string) =>
  validation(`${rule} is retired`, 'add a rule that replaces it');

export const proposedRule = (rule: string, action: 'reword' | 'retire') =>
  validation(
    `${rule} is proposed, so there is no version to ${action}`,
    'draft it with add, or take it out of the change',
  );

export const closedToAdd = (rule: string) =>
  validation(`${rule} is in force, so it cannot be added`, 'draft it with reword or retire');

export const stillReplaced = (rule: string, by: string) =>
  validation(
    `the draft of ${by} replaces ${rule}, so ${rule} must stay retired by this change`,
    `clear replaces on the draft of ${by} first`,
  );

export const staysInForce = (rule: string) =>
  validation(
    `${rule} stays in force, so no rule can replace it`,
    `retire ${rule} in the same change`,
  );

export const neverInForce = (rule: string) =>
  validation(`${rule} is proposed, so no rule can replace it`, 'replaces names a retired rule');

export const sessionFromConsole = () =>
  validation('a write from the console names no session', 'leave session out');

export const sessionMissing = () =>
  validation('a write to a guidance change must name the session that made it', 'pass session');

/* Checks. */

const FRESH_SESSION = 'check it from a fresh agent session, one that did not edit it';

export const checkFromConsole = () =>
  validation('the console names no session, so it cannot check a change', FRESH_SESSION);

export const ownWork = (id: string, session: string) =>
  validation(`session ${session} edited ${id}, so it cannot check it`, FRESH_SESSION);

/** A check by its change, and a finding by its check. */
const checkName = (id: string, check: number) => `${id} check ${String(check)}`;
const findingName = (id: string, check: number, finding: number) =>
  `finding ${String(finding)} of ${checkName(id, check)}`;

export const missingCheck = (id: string, check: number) =>
  notFound(`${checkName(id, check)} doesn't exist`);

export const missingFinding = (id: string, check: number, finding: number) =>
  notFound(`${findingName(id, check, finding)} doesn't exist`);

export const othersCheck = (id: string, { caller, number, session }: StoredCheck) =>
  validation(
    `${checkName(id, number)} was started by ${caller === null ? '' : `${caller}, `}session ${session}`,
    'only that session, through the same grant or device, can finish it; start a check of your own',
  );

export const finishedAlready = (id: string, check: number, at: string) =>
  conflict(`${checkName(id, check)} finished at ${at}`, 'start a new check to add to it');

export const unansweredCase = (place: number) =>
  validation(
    `case ${String(place)} was not read as intended, and the check has no finding`,
    'add a finding, so the problem has an answer before the change reaches the operator',
  );

export const answeredAlready = (id: string, check: number, finding: number, at: string) =>
  conflict(
    `${findingName(id, check, finding)} was answered at ${at}`,
    'an answer is given once; read the change',
  );

export const notYetFixed = (id: string, check: number, finding: number) =>
  validation(
    `${findingName(id, check, finding)} cannot be fixed: the text it read is unchanged`,
    'edit the draft first, or leave the finding open with a reason',
  );

/** Where a change stands against the revision a write named, and what moved it there. */
const revisionMoved = (
  id: string,
  { named, revision }: { named: number; revision: number },
  changes: readonly string[],
) =>
  `${id} is at revision ${String(revision)}, not ${String(named)}${changes.length === 0 ? '' : `: ${changes.join(', ')}`}`;

/** The change's own words are newer than the ones an edit was made over. */
export const staleWords = (
  { id, reason, revision, title }: StoredChange,
  named: number,
  edited: readonly string[],
) =>
  conflict(
    revisionMoved(
      id,
      { named, revision },
      edited.map((field) => `${field} edited`),
    ),
    [
      `edit it over revision ${String(revision)}, which reads:`,
      `title: ${title}`,
      `reason: ${reason}`,
    ].join('\n'),
  );

/* Rulings. */

export const movedOn = (
  id: string,
  at: { named: number; revision: number },
  changes: readonly string[],
) => conflict(revisionMoved(id, at, changes), `read ${id} again before ruling on it`);

const STATE_WORDS: Record<GuidanceChangeState, string> = {
  approved: 'is approved',
  awaiting_operator: 'awaits the operator',
  being_checked: 'is being checked',
  changed_since_check: 'changed after its check',
  declined: 'is declined',
  needs_check: 'needs a check',
  withdrawn: 'is withdrawn',
};

/** What an open change lacks before the operator can approve it or send it back. */
export function notAwaiting(
  id: string,
  state: GuidanceChangeState,
  { checked, checks }: { checked: boolean; checks: readonly StoredCheck[] },
) {
  const unanswered = checks.flatMap(({ findings, number }) =>
    findings
      .filter(({ answered_at }) => answered_at === null)
      .map((finding) => `finding ${String(finding.number)} of check ${String(number)}`),
  );
  const needs = [
    ...(checked ? [] : ['a finished check of its present text']),
    ...(unanswered.length === 0 ? [] : [`an answer to ${unanswered.join(', ')}`]),
  ];
  const stands =
    state === 'needs_check' && checked ? 'is checked, with findings to answer' : STATE_WORDS[state];
  return conflict(`${id} ${stands}`, `it still needs ${needs.join(', and ')}`);
}

export function otherChecks(id: string, named: number, settled: readonly StoredCheck[]) {
  const since = settled.slice(named).map(({ number }) => `check ${String(number)}`);
  const count = `${String(settled.length)} settled ${settled.length === 1 ? 'check' : 'checks'}`;
  return conflict(
    `${id} has ${count}, not ${String(named)}${since.length === 0 ? '' : `: ${since.join(', ')} settled since`}`,
    `read ${id} again before ruling on it`,
  );
}

export const awaitsRuling = (id: string) =>
  conflict(
    `${id} awaits the operator, so it cannot be withdrawn`,
    'ask the operator to decline it or send it back',
  );
