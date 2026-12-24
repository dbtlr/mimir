import type { GuidanceHistory } from '@mimir/contract';

/** What a row of a change's log says about its text and its rules. */
export type ChangeLogRow = Pick<GuidanceHistory, 'from_value' | 'kind' | 'rule_id' | 'to_value'>;

/** The kinds of row an edit writes. */
const EDITS: ReadonlySet<GuidanceHistory['kind']> = new Set(['draft', 'field', 'member']);

/** The fields a `field` row edited. */
function fieldsOf({ to_value }: ChangeLogRow): string[] {
  const edited: unknown = JSON.parse(to_value ?? '{}');
  return typeof edited === 'object' && edited !== null ? Object.keys(edited) : [];
}

/** Whether a row after the opening moved the revision by one: every edit but one of the follow-ups. */
const isRevision = (row: ChangeLogRow): boolean =>
  EDITS.has(row.kind) && !(row.kind === 'field' && fieldsOf(row).includes('follow_ups'));

/** What the rows of one rule come to: whether the change held it before them, and after. */
function ruleOutcome(rows: readonly ChangeLogRow[]): string {
  const moves = rows.filter(({ kind }) => kind === 'member').map(({ to_value }) => to_value);
  const held = moves[0] !== 'added';
  const holds = moves.at(-1) !== 'removed';
  if (held) {
    return holds ? 'edited' : 'removed';
  }
  return holds ? 'added' : 'added and removed again';
}

/** The change's own fields that its `field` rows edited. */
function editedFields(rows: readonly ChangeLogRow[]): string[] {
  return [...new Set(rows.flatMap(fieldsOf))].toSorted();
}

type Span = { named: number; revision: number };

/** The rows that moved the change past the revision `named`. None for a revision it never had. */
const revisionsSince = (log: readonly ChangeLogRow[], { named, revision }: Span): ChangeLogRow[] =>
  revision > named ? log.filter(isRevision).slice(named - revision) : [];

/** The change's own fields edited since the revision `named`: its title, its reason, or both. */
export const wordsEditedSince = (log: readonly ChangeLogRow[], span: Span): string[] =>
  editedFields(revisionsSince(log, span).filter(({ kind }) => kind === 'field'));

/**
 * What moved a change from the revision `named` to its present one: each rule
 * edited, added, or removed, and each of the change's own fields, once. `log` is
 * the change's history in order. Empty for a revision it never had.
 */
export function changedSince(log: readonly ChangeLogRow[], span: Span): string[] {
  const byRule = Map.groupBy(
    revisionsSince(log, span).filter(({ kind }) => kind !== 'field'),
    ({ rule_id }) => rule_id,
  );
  return [
    ...[...byRule].map(([rule, of]) => `${String(rule)} ${ruleOutcome(of)}`),
    ...wordsEditedSince(log, span).map((field) => `${field} edited`),
  ];
}
