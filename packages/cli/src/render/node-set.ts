/**
 * The result a node-set read (`next`, `list`, `projects`) hands Loom, and its
 * five views. `unit` names one row: the table's count line, and the `json`
 * envelope's key (`task` becomes `tasks`).
 */
import type { ListFacetName, NodeView, SetResult } from '@mimir/contract';
import { renderNodeSetRecords, renderNodeSetTable } from '@mimir/render';
import type { ExpandedRow, NodeSetShown, Presentation } from '@mimir/render';

import type { Ports } from '../ports';
import { recordViews } from './views';

/** The set, its wire objects, and how the styled views render it. */
export type NodeSetValue = NodeSetShown & {
  /** The `json` envelope: `{ returned, starts_at, total, <unit>s }`. */
  wire: Record<string, unknown>;
  /** One wire object per node, for `jsonl`. */
  rows: Record<string, unknown>[];
};

/** Wrap an Engine set with its wire objects, ready for `out.results`. */
export function nodeSetValue(
  ports: Ports,
  result: SetResult<NodeView>,
  presentation: Presentation,
  unit: string,
  emptyMessage: string,
  tableColumns?: readonly ListFacetName[],
  expand?: ReadonlySet<ExpandedRow>,
): NodeSetValue {
  return {
    emptyMessage,
    expand,
    presentation,
    result,
    rows: result.items.map((node) => ports.wire.node(node)),
    tableColumns,
    unit,
    wire: ports.wire.set(result, `${unit}s`),
  };
}

export const nodeSetViews = recordViews<NodeSetValue>({
  ids: (value) => value.result.items.map((n) => n.id).join('\n'),
  json: (value) => value.wire,
  jsonl: (value) => value.rows,
  records: (value) => renderNodeSetRecords(value),
  table: (value) => renderNodeSetTable(value),
});
