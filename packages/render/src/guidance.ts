/**
 * Guidance as text: a rule, a change, and the lists of both. A reader acts on
 * what is in force, so every version and draft leads with a line that says
 * whether it is. Fields keep the names the writes take.
 */
import type {
  GuidanceChangeRow,
  GuidanceChangeState,
  GuidanceChangeView,
  GuidanceCheckView,
  GuidanceDraftView,
  GuidanceFindingView,
  GuidanceHistory,
  GuidanceLineageRule,
  GuidanceRulesView,
  GuidanceRuleState,
  GuidanceRuleView,
  GuidanceSearchHit,
  GuidanceSearchView,
  GuidanceSnapshot,
  GuidanceVersionView,
} from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { byCaller, followUpLine, hangingIndent } from './node';
import { arrow, bold, countLine, oneLine } from './presentation';
import type { Presentation } from './presentation';

const STATE_WORDS: Record<GuidanceRuleState, string> = {
  in_force: 'in force',
  proposed: 'proposed',
  retired: 'retired',
};

const CHANGE_STATE_WORDS: Record<GuidanceChangeState, string> = {
  approved: 'approved',
  awaiting_operator: "awaits the operator's ruling",
  being_checked: 'being checked',
  changed_since_check: 'changed after its check',
  declined: 'declined',
  needs_check: 'needs a check',
  withdrawn: 'withdrawn',
};

export type Field = readonly [name: string, value: string | readonly string[] | null | undefined];

/** One line per field that holds something; a further line of a value hangs under its first. */
export const fieldLines = (fields: readonly Field[]): string[] =>
  fields.flatMap(([name, value]) => {
    const text = typeof value === 'string' ? value : (value ?? []).join(', ');
    return text === '' ? [] : [hangingIndent(`${name}: `, text)];
  });

export const clauses = (...parts: (string | undefined)[]): string =>
  parts.filter((part) => part !== undefined).join(' · ');

/** An id, with the version of it that is meant. */
export const versioned = (id: string, version: number | null): string =>
  version === null ? id : `${id} v${String(version)}`;

const heldBy = (change: string | null): string | null =>
  change === null ? null : `${change} (its draft is not in force)`;

/** Whether a version is in force, or what stands in its place now. */
function versionLabel(
  rule: { current_version: number | null; state: GuidanceRuleState },
  version: number,
): string {
  return rule.state === 'in_force' && version !== rule.current_version
    ? `replaced by v${String(rule.current_version)}`
    : STATE_WORDS[rule.state];
}

/** The change that retired a rule, and why. An import can carry a retirement without one. */
const retirement = (retired_by: GuidanceRuleView['retired_by']): string | null => {
  if (retired_by === undefined) {
    return null;
  }
  return retired_by === null ? null : `${retired_by.change}: ${retired_by.reason}`;
};

const versionFields = (version: GuidanceVersionView, p: Presentation): Field[] => [
  ['title', version.title],
  ['wording', version.wording],
  ['applies_to', version.applies_to],
  ['why', version.why],
  ['replaces', version.replaces],
  ['settled_at', `${formatInstant(version.settled_at, p.zone)} by ${version.change_id}`],
];

/** What a draft does, and to which version. */
const draftAction = ({
  action,
  base_version,
}: Pick<GuidanceDraftView, 'action' | 'base_version'>): string =>
  base_version === null
    ? action
    : `${action === 'reword' ? 'reword of' : action} v${String(base_version)}`;

const draftFields = (draft: Omit<GuidanceSnapshot['drafts'][number], 'action'>): Field[] => [
  ['title', draft.title],
  ['wording', draft.wording],
  ['applies_to', draft.applies_to],
  ['why', draft.why],
  ['replaces', draft.replaces],
];

/**
 * What became of a draft. An approval settled each one its change closed with: a later
 * change can replace that version, so the label gives its number and not that it is in force.
 */
function draftLabel(
  { action, base_version, state }: GuidanceDraftView,
  lifecycle?: GuidanceChangeView['lifecycle'],
): string {
  if (state === 'removed') {
    return 'removed draft';
  }
  if (lifecycle !== 'approved') {
    return 'draft';
  }
  return action === 'retire' ? 'retired' : `settled as v${String((base_version ?? 0) + 1)}`;
}

/** A draft with the `edit` its next save names. Its first line says whether it took effect. */
function draftText(
  draft: GuidanceDraftView,
  p: Presentation,
  lifecycle?: GuidanceChangeView['lifecycle'],
): string {
  const label = draftLabel(draft, lifecycle);
  return [
    bold(clauses(draft.rule, label, draftAction(draft), `edit ${String(draft.edit)}`), p.plain),
    ...fieldLines([
      ...draftFields(draft),
      ['created_at', formatInstant(draft.created_at, p.zone)],
      ['updated_at', formatInstant(draft.updated_at, p.zone)],
    ]),
  ].join('\n');
}

/** The client a row was written through, and the agent session it named. */
export const byWhom = (caller: string | null, session: string | null): string =>
  `${byCaller(caller)}${session === null ? '' : `, session ${oneLine(session)}`}`;

const inChange = ({ change_id }: GuidanceHistory): string =>
  change_id === null ? '' : ` in ${change_id}`;
const onRule = ({ rule_id }: GuidanceHistory): string => (rule_id === null ? '' : ` ${rule_id}`);

/** Every history row, each naming the record it touched beside the one that was read. */
function historyText(
  history: readonly GuidanceHistory[],
  beside: (row: GuidanceHistory) => string,
  p: Presentation,
): string {
  const lines = history.map((row) => {
    const move =
      row.from_value === null
        ? (row.to_value ?? 'none')
        : `${row.from_value} ${arrow(p.plain)} ${row.to_value ?? 'none'}`;
    const head = `${formatInstant(row.at, p.zone)} ${row.kind}: ${move}${beside(row)}${byWhom(row.caller, row.session)}`;
    return row.reason === null ? head : hangingIndent(`${head}: `, row.reason);
  });
  return ['History', ...lines].join('\n');
}

/**
 * Where the text of a rule that is not in force can be read. The CLI has no
 * flag for an earlier version or for history, so there it names the MCP tool.
 */
function whereToRead({ current_version, held_by }: GuidanceRuleView, p: Presentation): string {
  const dash = p.plain ? '-' : '—';
  const overMcp = p.commands === false;
  if (current_version !== null) {
    return overMcp
      ? `not in force ${dash} pass version ${String(current_version)} to read what it last said`
      : `not in force ${dash} the MCP get tool reads what it last said, with version ${String(current_version)}`;
  }
  if (held_by !== null) {
    return overMcp
      ? `not in force ${dash} read its draft in ${held_by}, or pass draft true`
      : `not in force ${dash} run 'mimir get ${held_by}' to read its draft`;
  }
  return overMcp
    ? `not in force, and no open change drafts it ${dash} pass history true to see which changes did`
    : `not in force, and no open change drafts it ${dash} the MCP get tool shows which changes did, with history true`;
}

/** One rule an earlier one took over from, with each of its versions and why it changed. */
function lineageText(entry: GuidanceLineageRule, p: Presentation): string {
  const current = entry.versions[0]?.version ?? null;
  const head = [
    bold(
      clauses(
        entry.id,
        STATE_WORDS[entry.state],
        `replaced by ${entry.replaced_by}`,
        oneLine(entry.title),
      ),
      p.plain,
    ),
    ...fieldLines([['retired_by', retirement(entry.retired_by)]]),
  ].join('\n');
  const versions = entry.versions.map((version) =>
    [
      clauses(
        versioned(entry.id, version.version),
        versionLabel({ current_version: current, state: entry.state }, version.version),
      ),
      ...fieldLines([...versionFields(version, p), ['reason', version.reason]]),
    ].join('\n'),
  );
  return [head, ...versions].join('\n\n');
}

/** A rule: the version that was read, then the draft and the history when they were asked for. */
export function renderGuidanceRule(rule: GuidanceRuleView, p: Presentation): string {
  const { draft, history, lineage = [], version, versions = [] } = rule;
  const shownReason = versions.find((other) => other.version === version?.version)?.reason;
  const label = version === null ? STATE_WORDS[rule.state] : versionLabel(rule, version.version);
  // A history answers for a rule that no change drafts, even when it has no version to show.
  const answered =
    draft != null || versions.length > 0 || (history !== undefined && rule.held_by === null);
  const record = [
    bold(clauses(versioned(rule.id, version?.version ?? null), label, rule.kind), p.plain),
    ...(version === null && !answered ? [whereToRead(rule, p)] : []),
    ...fieldLines([
      ...(version === null ? [] : versionFields(version, p)),
      ['reason', shownReason],
      ['held_by', heldBy(rule.held_by)],
      ['tags', rule.tags],
      ['related', rule.related],
      ['sources', rule.sources],
      ['retired_at', rule.retired_at === null ? null : formatInstant(rule.retired_at, p.zone)],
      ['retired_by', retirement(rule.retired_by)],
      ['created_at', formatInstant(rule.created_at, p.zone)],
      ['updated_at', formatInstant(rule.updated_at, p.zone)],
      ['guidance_number', String(rule.guidance_number)],
    ]),
  ].join('\n');
  const others = versions
    .filter((other) => other.version !== version?.version)
    .map((other) =>
      [
        bold(
          clauses(versioned(rule.id, other.version), versionLabel(rule, other.version)),
          p.plain,
        ),
        ...fieldLines([...versionFields(other, p), ['reason', other.reason]]),
      ].join('\n'),
    );
  return [
    record,
    ...(draft === undefined ? [] : [draft === null ? 'draft: none' : draftText(draft, p)]),
    ...others,
    ...lineage.map((entry) => lineageText(entry, p)),
    ...(history === undefined ? [] : [historyText(history, inChange, p)]),
  ].join('\n\n');
}

/** The exact text a check read, which a later edit may have moved on from. */
function snapshotText(number: number, { drafts, reason, title }: GuidanceSnapshot): string {
  return [
    `What check ${String(number)} read`,
    ...fieldLines([
      ['title', title],
      ['reason', reason],
    ]),
    ...drafts.flatMap((draft) => [
      clauses(draft.rule, draftAction(draft)),
      ...fieldLines(draftFields(draft).map(([name, value]) => [`  ${name}`, value])),
    ]),
  ].join('\n');
}

const FINDING_WORDS = { fixed: 'fixed', left_open: 'left open' } as const;

/** A finding with its answer, or the word that says the change waits for one. */
function findingLines(finding: GuidanceFindingView, p: Presentation): string[] {
  const { answer, answered_at } = finding;
  const answered =
    answered_at === null
      ? null
      : `${formatInstant(answered_at, p.zone)}${byWhom(finding.answer_caller, finding.answer_session)}`;
  const label = answer === null ? 'needs an answer' : FINDING_WORDS[answer];
  return fieldLines([
    [`finding ${String(finding.number)} (${label})`, finding.text],
    ['  reason', finding.answer_reason],
    ['  answered_at', answered],
  ]);
}

/** One check: what it read, whether it still counts, the cases it tried, and what it found. */
function checkText(check: GuidanceCheckView, p: Presentation): string {
  const { cases, finished_at, findings, number, snapshot } = check;
  const head = clauses(
    `check ${String(number)}`,
    `of revision ${String(check.revision)}`,
    finished_at === null ? 'not finished' : 'finished',
    check.current ? undefined : 'no longer counts',
  );
  return [
    bold(head, p.plain),
    ...fieldLines([
      [
        'started_at',
        `${formatInstant(check.started_at, p.zone)}${byWhom(check.caller, check.session)}`,
      ],
      ['harness', check.harness],
      ['host', check.host],
      ['finished_at', finished_at === null ? null : formatInstant(finished_at, p.zone)],
      ['guidance_number', String(check.guidance_number)],
    ]),
    ...(cases ?? []).flatMap((tried, index) =>
      fieldLines([
        [
          `case ${String(index + 1)} (${tried.as_intended ? 'read as intended' : 'not read as intended'})`,
          tried.case,
        ],
        ['  reading', tried.reading],
      ]),
    ),
    ...(finished_at !== null && findings.length === 0 ? ['findings: none'] : []),
    ...findings.flatMap((finding) => findingLines(finding, p)),
    ...(snapshot === undefined ? [] : [snapshotText(number, snapshot)]),
  ].join('\n');
}

/** Who sent the change back last, and which checks stopped counting. */
const sentBack = ({ sent_back }: GuidanceChangeView, p: Presentation): string | null =>
  sent_back === null
    ? null
    : `${formatInstant(sent_back.at, p.zone)}, which ended check ${String(sent_back.check)} and any before it: ${sent_back.reason}`;

const revisionOf = ({ revision }: { revision: number }): string => `revision ${String(revision)}`;

/**
 * Where a change stands. `needs_check` also covers a change whose text has a finished
 * check with a finding nobody answered, and another check would not move that one on.
 */
const standing = ({ checks, state }: GuidanceChangeView): string =>
  state === 'needs_check' && checks.some(({ current, finished_at }) => current && finished_at)
    ? 'checked, with findings to answer'
    : CHANGE_STATE_WORDS[state];

/**
 * A change with each of its drafts and checks, then its removed drafts and history when
 * they were asked for. Its first line says where it stands and which revision that is.
 */
export function renderGuidanceChange(change: GuidanceChangeView, p: Presentation): string {
  const { drafts, history, removed_drafts = [] } = change;
  const record = [
    bold(clauses(change.id, standing(change), revisionOf(change)), p.plain),
    ...fieldLines([
      ['title', change.title],
      ['reason', change.reason],
      ['outcome_reason', change.outcome_reason],
      ['guidance_number', change.guidance_number === null ? null : String(change.guidance_number)],
      ['sent_back', sentBack(change, p)],
      [
        'approved_since',
        change.approved_since.map(({ change: id, rules }) => `${id} (${rules.join(', ')})`),
      ],
      ['sessions', change.sessions],
      ['settled_checks', String(change.settled_checks)],
      ['created_at', formatInstant(change.created_at, p.zone)],
      ['updated_at', formatInstant(change.updated_at, p.zone)],
    ]),
    ...change.follow_ups.map(followUpLine),
  ].join('\n');
  return [
    record,
    ...drafts.map((draft) => draftText(draft, p, change.lifecycle)),
    ...change.checks.map((check) => checkText(check, p)),
    ...removed_drafts.map((draft) => draftText(draft, p)),
    ...(history === undefined ? [] : [historyText(history, onRule, p)]),
  ].join('\n\n');
}

/** A count, then each row's first line with its fields under it. */
function listText(
  unit: string,
  rows: readonly { fields: Field[]; head: string }[],
  beside?: string,
): string {
  const count = clauses(countLine(rows.length, unit), beside);
  if (rows.length === 0) {
    return count;
  }
  const lines = rows.flatMap(({ fields, head }) => [
    head,
    ...fieldLines(fields.map(([name, value]) => [`  ${name}`, value])),
  ]);
  return [count, '', ...lines].join('\n');
}

const numbered = (guidance_number: number): string => `guidance number ${String(guidance_number)}`;

/** Rules as a list: what each is and whether it is in force, without its wording. */
export const renderGuidanceRules = (
  { guidance_number, rules }: GuidanceRulesView,
  p: Presentation,
): string =>
  listText(
    'rule',
    rules.map((rule) => ({
      fields: [
        ['applies_to', rule.applies_to],
        ['settled_at', rule.settled_at === null ? null : formatInstant(rule.settled_at, p.zone)],
        ['held_by', heldBy(rule.held_by)],
        ['tags', rule.tags],
      ],
      head: clauses(
        versioned(rule.id, rule.current_version),
        STATE_WORDS[rule.state],
        rule.kind,
        oneLine(rule.title),
      ),
    })),
    numbered(guidance_number),
  );

/** What a hit is, in the words every other read labels it with. */
function hitLabel({ current_version, status }: GuidanceSearchHit): string {
  if (status === 'draft') {
    return 'draft';
  }
  if (status === 'replaced') {
    return `replaced by v${String(current_version)}`;
  }
  return STATE_WORDS[status];
}

/** The hits of a search of rules, each with its exact version, without its full wording. */
export function renderGuidanceSearch({
  guidance_number,
  hits,
  rules_in_force,
  total,
}: GuidanceSearchView): string {
  const count = clauses(countLine(total, 'hit'), numbered(guidance_number));
  if (total === 0) {
    const are = rules_in_force === 1 ? 'rule is' : 'rules are';
    return `${count}\nnothing matched; ${String(rules_in_force)} ${are} in force: list with kind rules names them, and with state all the others too`;
  }
  const lines = hits.flatMap((hit) => [
    clauses(versioned(hit.rule, hit.version), hitLabel(hit), hit.kind, oneLine(hit.title)),
    ...fieldLines([
      ['  applies_to', hit.applies_to],
      ['  change', hit.change],
      ['  matched', hit.match],
      ['  snippet', hit.snippet],
    ]),
  ]);
  return [count, '', ...lines].join('\n');
}

/** Where a row says its change stands. A row has no checks to tell the two needs apart. */
const rowStanding = (state: GuidanceChangeRow['state']): string =>
  state === 'needs_check' ? 'needs a check or an answer' : CHANGE_STATE_WORDS[state];

/** Changes as a list, each with the rules it holds. */
export const renderGuidanceChanges = (
  changes: readonly GuidanceChangeRow[],
  p: Presentation,
): string =>
  listText(
    'change',
    changes.map((change) => ({
      fields: [
        ['rules', change.rules],
        ['created_at', formatInstant(change.created_at, p.zone)],
        ['updated_at', formatInstant(change.updated_at, p.zone)],
      ],
      head: clauses(
        change.id,
        rowStanding(change.state),
        revisionOf(change),
        oneLine(change.title),
      ),
    })),
  );
