/**
 * The views a write prints. Most echo the record they wrote, under a one-line
 * note of what happened on the styled formats (`table`, `records`); the rest
 * (`create project`, `attach`, `tag`, `untag`, `groom`) print a small notice of
 * their own, as the old CLI did. `ids`, `json`, and `jsonl` carry no note.
 */
import { intentEncoders } from '@mimir/contract';
import { nodeEchoRecords, nodeEchoTable, renderNotice } from '@mimir/render';
import type { NodeReceipt, NoticeReceipt, Presentation } from '@mimir/render';

import type { Ports } from '../ports';
import { recordViews } from './views';

/** A written record, its note, and its wire object. */
export type NodeEcho = NodeReceipt & { wire: Record<string, unknown> };

/** The views of a written record; the default is `records`. */
export const nodeEchoViews = recordViews<NodeEcho>({
  ids: (echo) => echo.node.id,
  json: (echo) => echo.wire,
  records: (echo) => nodeEchoRecords(echo),
  table: (echo) => nodeEchoTable(echo),
});

/**
 * The echo of an Engine write's node view. `note` words what happened from the
 * record's rendered id, and shows on the styled formats when given.
 */
export function nodeEcho(
  ports: Ports,
  written: unknown,
  presentation: Presentation,
  note?: (id: string) => string,
): NodeEcho {
  // Only `done` can carry reports alongside the node.
  const { agreement_changes, rule_changes, ...node } = intentEncoders.done.parse(written);
  return {
    agreement_changes,
    node,
    note: note?.(node.id),
    presentation,
    rule_changes,
    wire: {
      ...ports.wire.node(node),
      ...(agreement_changes === undefined ? {} : { agreement_changes }),
      ...(rule_changes === undefined ? {} : { rule_changes }),
    },
  };
}

/** A write's own notice: its `ids` text, its JSON object, and its styled line. */
export type Notice = NoticeReceipt & {
  /** What the `ids` view prints. */
  ids: string;
  /** The object `json` and `jsonl` print on one line. */
  json: Record<string, unknown>;
};

/** The views of a notice; the default is `records`. */
export const noticeViews = recordViews<Notice>({
  compact: true,
  ids: (notice) => notice.ids,
  json: (notice) => notice.json,
  records: (notice) => renderNotice(notice),
});
