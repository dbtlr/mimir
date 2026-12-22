import type { InboxRow, MarkedEntry } from '@mimir/contract';
import { formatInstant } from '@mimir/helpers';

import { hangingIndent } from './node';
import type { Presentation } from './presentation';
import { recordViews } from './views';

export type InboxValue = { rows: InboxRow[]; presentation: Presentation };

const EMPTY = 'Inbox is empty.';

/**
 * The id `read` and `dismiss` take for a row: its subject, or for a decisions
 * bundle (whose subject is a delivery or project) its first decision id.
 */
export const markableIdOf = (row: InboxRow): string => row.decisions?.[0] ?? row.subject;

/** A decisions bundle's decision ids on their own line beneath the entry, else nothing. */
const decisionsLine = (row: InboxRow): string =>
  row.decisions === undefined || row.decisions.length === 0
    ? ''
    : `\n  decisions: ${row.decisions.join(', ')}`;

/**
 * One entry as it prints: its kind, the id `read` and `dismiss` take, and its
 * title on a line, the marks after it, and a decisions bundle's decision ids
 * beneath. A bundle leads with its first decision id, never its delivery's id,
 * which names the delivery's own stopped entry. Rows arrive in kind order, so
 * the order here is the Engine's.
 */
function renderRow(row: InboxRow, p: Presentation): string {
  const marks = [
    ...(row.awaiting === true ? ['awaiting'] : []),
    row.read_at === null ? 'unread' : 'read',
    `since ${formatInstant(row.started_at, p.zone)}`,
  ];
  const head = hangingIndent(
    `${row.kind}  ${markableIdOf(row)}  `,
    `${row.title} (${marks.join(', ')})`,
  );
  return `${head}${decisionsLine(row)}`;
}

/** The inbox, one entry a line. */
export const renderInbox = (rows: readonly InboxRow[], p: Presentation): string =>
  rows.length === 0 ? EMPTY : rows.map((row) => renderRow(row, p)).join('\n');

export const inboxViews = recordViews<InboxValue>({
  ids: (v) => v.rows.map((row) => markableIdOf(row)).join('\n'),
  json: (v) => ({ entries: v.rows, total: v.rows.length }),
  jsonl: (v) => v.rows,
  records: (v) => renderInbox(v.rows, v.presentation),
});

/** What `read` or `dismiss` marked: the entry, or null when the record has none. */
export type MarkValue = {
  verb: 'read' | 'dismissed';
  id: string;
  entry: MarkedEntry | null;
  presentation: Presentation;
};

export const renderMark = (v: MarkValue): string =>
  v.entry === null
    ? `${v.id} has no inbox entry.`
    : `Marked ${v.verb}: ${v.entry.kind}  ${markableIdOf(v.entry)}  ${v.entry.title}${decisionsLine(v.entry)}`;

export const markViews = recordViews<MarkValue>({
  ids: (v) => v.id,
  json: (v) => ({ entry: v.entry, id: v.id }),
  records: renderMark,
});
