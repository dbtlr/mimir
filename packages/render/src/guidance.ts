/**
 * Guidance as text: a rule, a change, and the lists of both. A reader acts on
 * what is in force, so every version and draft leads with a line that says
 * whether it is. Fields keep the names the writes take.
 */
import type {
  GuidanceChangeRow,
  GuidanceChangeView,
  GuidanceDraftView,
  GuidanceHistory,
  GuidanceRuleRow,
  GuidanceRuleState,
  GuidanceRuleView,
  GuidanceVersionView,
} from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { byCaller, hangingIndent } from './node';
import { arrow, bold, countLine, oneLine } from './presentation';
import type { Presentation } from './presentation';

const STATE_WORDS: Record<GuidanceRuleState, string> = {
  in_force: 'in force',
  proposed: 'proposed',
  retired: 'retired',
};

type Field = readonly [name: string, value: string | readonly string[] | null | undefined];

/** One line per field that holds something; a further line of a value hangs under its first. */
const fieldLines = (fields: readonly Field[]): string[] =>
  fields.flatMap(([name, value]) => {
    const text = typeof value === 'string' ? value : (value ?? []).join(', ');
    return text === '' ? [] : [hangingIndent(`${name}: `, text)];
  });

const clauses = (...parts: (string | undefined)[]): string =>
  parts.filter((part) => part !== undefined).join(' · ');

/** An id, with the version of it that is meant. */
const versioned = (id: string, version: number | null): string =>
  version === null ? id : `${id} v${String(version)}`;

const heldBy = (change: string | null): string | null =>
  change === null ? null : `${change} (its draft is not in force)`;

/** Whether a version is in force, or what stands in its place now. */
function versionLabel(rule: GuidanceRuleView, version: number): string {
  return rule.state === 'in_force' && version !== rule.current_version
    ? `replaced by v${String(rule.current_version)}`
    : STATE_WORDS[rule.state];
}

const versionFields = (version: GuidanceVersionView, p: Presentation): Field[] => [
  ['title', version.title],
  ['wording', version.wording],
  ['applies_to', version.applies_to],
  ['why', version.why],
  ['replaces', version.replaces],
  ['settled_at', `${formatInstant(version.settled_at, p.zone)} by ${version.change_id}`],
];

/** What a draft does, and to which version. */
const draftAction = ({ action, base_version }: GuidanceDraftView): string =>
  base_version === null
    ? action
    : `${action === 'reword' ? 'reword of' : action} v${String(base_version)}`;

/** A draft with the `edit` its next save names. It is never in force, so its first line says draft. */
function draftText(draft: GuidanceDraftView, p: Presentation): string {
  const label = draft.state === 'removed' ? 'removed draft' : 'draft';
  return [
    bold(clauses(draft.rule, label, draftAction(draft), `edit ${String(draft.edit)}`), p.plain),
    ...fieldLines([
      ['title', draft.title],
      ['wording', draft.wording],
      ['applies_to', draft.applies_to],
      ['why', draft.why],
      ['replaces', draft.replaces],
      ['created_at', formatInstant(draft.created_at, p.zone)],
      ['updated_at', formatInstant(draft.updated_at, p.zone)],
    ]),
  ].join('\n');
}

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
    const session = row.session === null ? '' : `, session ${oneLine(row.session)}`;
    const head = `${formatInstant(row.at, p.zone)} ${row.kind}: ${move}${beside(row)}${byCaller(row.caller)}${session}`;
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

/** A rule: the version that was read, then the draft and the history when they were asked for. */
export function renderGuidanceRule(rule: GuidanceRuleView, p: Presentation): string {
  const { draft, history, version, versions = [] } = rule;
  const label = version === null ? STATE_WORDS[rule.state] : versionLabel(rule, version.version);
  // A history answers for a rule that no change drafts, even when it has no version to show.
  const answered =
    draft != null || versions.length > 0 || (history !== undefined && rule.held_by === null);
  const record = [
    bold(clauses(versioned(rule.id, version?.version ?? null), label, rule.kind), p.plain),
    ...(version === null && !answered ? [whereToRead(rule, p)] : []),
    ...fieldLines([
      ...(version === null ? [] : versionFields(version, p)),
      ['held_by', heldBy(rule.held_by)],
      ['tags', rule.tags],
      ['related', rule.related],
      ['sources', rule.sources],
      ['retired_at', rule.retired_at === null ? null : formatInstant(rule.retired_at, p.zone)],
      ['created_at', formatInstant(rule.created_at, p.zone)],
      ['updated_at', formatInstant(rule.updated_at, p.zone)],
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
        ...fieldLines(versionFields(other, p)),
      ].join('\n'),
    );
  return [
    record,
    ...(draft === undefined ? [] : [draft === null ? 'draft: none' : draftText(draft, p)]),
    ...others,
    ...(history === undefined ? [] : [historyText(history, inChange, p)]),
  ].join('\n\n');
}

const revisionOf = ({ revision }: { revision: number }): string => `revision ${String(revision)}`;

/** A change with each of its drafts, then its removed drafts and history when they were asked for. */
export function renderGuidanceChange(change: GuidanceChangeView, p: Presentation): string {
  const { drafts, history, removed_drafts = [] } = change;
  const record = [
    bold(clauses(change.id, change.lifecycle, revisionOf(change)), p.plain),
    ...fieldLines([
      ['title', change.title],
      ['reason', change.reason],
      ['outcome_reason', change.outcome_reason],
      ['sessions', change.sessions],
      ['created_at', formatInstant(change.created_at, p.zone)],
      ['updated_at', formatInstant(change.updated_at, p.zone)],
    ]),
  ].join('\n');
  return [
    record,
    ...[...drafts, ...removed_drafts].map((draft) => draftText(draft, p)),
    ...(history === undefined ? [] : [historyText(history, onRule, p)]),
  ].join('\n\n');
}

/** A count, then each row's first line with its fields under it. */
function listText(unit: string, rows: readonly { fields: Field[]; head: string }[]): string {
  const count = countLine(rows.length, unit);
  if (rows.length === 0) {
    return count;
  }
  const lines = rows.flatMap(({ fields, head }) => [
    head,
    ...fieldLines(fields.map(([name, value]) => [`  ${name}`, value])),
  ]);
  return [count, '', ...lines].join('\n');
}

/** Rules as a list: what each is and whether it is in force, without its wording. */
export const renderGuidanceRules = (rules: readonly GuidanceRuleRow[], p: Presentation): string =>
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
  );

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
      head: clauses(change.id, change.lifecycle, revisionOf(change), oneLine(change.title)),
    })),
  );
