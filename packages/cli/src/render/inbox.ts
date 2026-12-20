import type { InboxRow } from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { hangingIndent } from './node';
import type { Presentation } from './presentation';
import { recordViews } from './views';

export type InboxValue = { rows: InboxRow[]; presentation: Presentation };

const EMPTY = 'Inbox is empty.';

/**
 * One entry as it prints: the entry id, kind, record, and title on a line, the
 * marks after it, and a decisions bundle's decision ids beneath. Rows arrive in
 * kind order, so the order here is the Engine's.
 */
function renderRow(row: InboxRow, p: Presentation): string {
  const marks = [
    ...(row.awaiting === true ? ['awaiting'] : []),
    row.read_at === null ? 'unread' : 'read',
    `since ${formatInstant(row.started_at, p.zone)}`,
  ];
  const head = hangingIndent(
    `#${String(row.id)}  ${row.kind}  ${row.subject}  `,
    `${row.title} (${marks.join(', ')})`,
  );
  return row.decisions === undefined || row.decisions.length === 0
    ? head
    : `${head}\n  decisions: ${row.decisions.join(', ')}`;
}

/** The inbox, one entry a line. */
export const renderInbox = (rows: readonly InboxRow[], p: Presentation): string =>
  rows.length === 0 ? EMPTY : rows.map((row) => renderRow(row, p)).join('\n');

export const inboxViews = recordViews<InboxValue>({
  ids: (v) => v.rows.map((row) => String(row.id)).join('\n'),
  json: (v) => ({ entries: v.rows, total: v.rows.length }),
  jsonl: (v) => v.rows,
  records: (v) => renderInbox(v.rows, v.presentation),
});
