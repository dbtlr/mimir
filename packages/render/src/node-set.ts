/** The text of a node-set read (`next`, `list`, `projects`). */
import type { ListFacetName, NodeView, SetResult } from '@mimir/contract';

import { renderRecords, renderTable } from './node';
import type { ExpandedRow } from './node';
import type { Presentation } from './presentation';

/** A node set, and how the styled views render it. `unit` names one row. */
export type NodeSetShown = {
  result: SetResult<NodeView>;
  unit: string;
  presentation: Presentation;
  /** What a terminal prints for an empty set. */
  emptyMessage: string;
  tableColumns?: readonly ListFacetName[] | undefined;
  /** The rows `--col` expands in `records` from a count into one line per entry. */
  expand?: ReadonlySet<ExpandedRow> | undefined;
};

/** A set's `records`: each node's, a blank line apart. */
export function renderNodeSetRecords(value: Readonly<NodeSetShown>): string {
  if (value.result.items.length === 0 && value.presentation.isTTY) {
    return value.emptyMessage;
  }
  return value.result.items
    .map((n) => renderRecords(n, value.presentation, value.expand, true))
    .join('\n\n');
}

/** A set's `table`: the count line, then one row per node. */
export const renderNodeSetTable = (value: Readonly<NodeSetShown>): string =>
  renderTable(value.result, value.presentation, value.unit, value.emptyMessage, value.tableColumns);
