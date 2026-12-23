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

/**
 * What moved a change from the revision `named` to its present one: each rule
 * edited, added, or removed, and each of the change's own fields, once. `log` is
 * the change's history in order. Empty for a revision it never had.
 */
export function changedSince(
  log: readonly ChangeLogRow[],
  { named, revision }: { named: number; revision: number },
): string[] {
  const steps = revision - named;
  if (steps <= 0) {
    return [];
  }
  const rows = log.filter(isRevision).slice(-steps);
  const byRule = Map.groupBy(
    rows.filter(({ kind }) => kind !== 'field'),
    ({ rule_id }) => rule_id,
  );
  return [
    ...[...byRule].map(([rule, of]) => `${String(rule)} ${ruleOutcome(of)}`),
    ...editedFields(rows.filter(({ kind }) => kind === 'field')).map((field) => `${field} edited`),
  ];
}
