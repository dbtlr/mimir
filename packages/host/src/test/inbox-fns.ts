// Shared test seam module, not a test body.
// oxlint-disable vitest/require-hook
import { INBOX_KINDS } from '@mimir/contract';
import type { InboxKind, MarkedEntry } from '@mimir/contract';

import { dismissInboxEntry, inboxPage, readInboxEntry } from '../api/fns/attention';
import type { InboxPageRow } from '../api/view-queries';

/*
 * The inbox's server functions served from a small world. setup.ts already
 * mocks `../api/fns/attention` with an empty inbox for every file; a test that
 * needs entries mocks the module itself (`vi.mock('../api/fns/attention')`) and
 * calls `serveInbox`, which marks a row as the Engine does: a dismissed row and
 * a read row that clears on read leave the list, a bundle is named only by one of
 * its decisions and takes no mark while it holds one the caller did not name, and
 * an id or a list the Engine refuses is refused.
 */

const STARTED = '2026-12-20T09:00:00.000Z';

const base = (kind: InboxKind) => ({
  badge: INBOX_KINDS[kind].badge,
  clearing: INBOX_KINDS[kind].clearing,
  kind,
  project: 'MMR',
  project_name: 'Mimir',
  read_at: null,
  started_at: STARTED,
});

/** A guidance change that awaits a ruling, whose place is after the decisions. */
export const GUIDANCE_CHANGE_ROW: InboxPageRow = {
  ...base('guidance_change'),
  id: 8,
  rules: ['MMR-g1', 'MMR-g2'],
  subject: 'MMR-c1',
  title: 'Keep cells whole',
};

/** One row of every kind but a guidance change, in the inbox's order. */
export const INBOX_ROWS: InboxPageRow[] = [
  {
    ...base('blocked_holding'),
    held_up: ['MMR-2', 'MMR-3'],
    id: 1,
    reason: 'Needs a key',
    subject: 'MMR-1',
    title: 'Wire the host',
  },
  {
    ...base('blocked'),
    id: 2,
    reason: 'Waiting on a choice',
    subject: 'MMR-4',
    title: 'Pick a font',
  },
  {
    ...base('delivery_stopped'),
    id: 3,
    reason: 'CI down',
    subject: 'MMR-d1',
    title: 'Inbox delivery',
  },
  {
    ...base('decisions_milestone'),
    decisions: ['MMR-q1', 'MMR-q2'],
    id: 4,
    subject: 'MMR-d2',
    tasks: ['MMR-5'],
    title: 'Milestone delivery',
  },
  {
    ...base('decisions'),
    decisions: ['MMR-q3'],
    id: 5,
    subject: 'MMR',
    tasks: ['MMR-6', 'MMR-7'],
    title: 'Mimir',
  },
  {
    ...base('needs_answers'),
    awaiting: true,
    awaiting_on: ['MMR-9'],
    id: 6,
    question: '1. SQLite?\n2. Or PostgreSQL?',
    questions: 2,
    subject: 'MMR-8',
    title: 'Choose a database',
  },
  {
    ...base('brief'),
    id: 7,
    pieces: 3,
    subject: 'MMR-b1',
    title: 'Mimir',
  },
];

export type InboxWorld = {
  rows: InboxPageRow[];
};

/** Answer the inbox functions from `world`; the returned state is live. */
export function serveInbox(world: Partial<InboxWorld> = {}): InboxWorld {
  const state: InboxWorld = { rows: INBOX_ROWS, ...world };
  const mark = (
    data: { id: string; decisions?: string[] },
    field: 'read_at' | 'dismissed_at',
  ): MarkedEntry | null => {
    const isDecision = /-q\d+$/u.test(data.id);
    if (!data.id.includes('-') || (data.decisions !== undefined && !isDecision)) {
      throw new Error(`${data.id} names no inbox entry this mark can take`);
    }
    const found = state.rows.find((row) =>
      isDecision
        ? row.decisions?.includes(data.id) === true
        : row.subject === data.id && row.decisions === undefined,
    );
    if (found === undefined) {
      return null;
    }
    const { badge: _badge, ...row } = found;
    const entry: MarkedEntry = { ...row, dismissed_at: null };
    const shown = data.decisions;
    if (shown !== undefined && found.decisions?.some((id) => !shown.includes(id)) === true) {
      return entry;
    }
    entry[field] = STARTED;
    state.rows =
      field === 'read_at' && found.clearing === 'persistent'
        ? state.rows.map((other) => (other === found ? { ...other, read_at: STARTED } : other))
        : state.rows.filter((other) => other !== found);
    return entry;
  };
  vi.mocked(inboxPage).mockImplementation(async () => state.rows);
  vi.mocked(readInboxEntry).mockImplementation(async ({ data }) => mark(data, 'read_at'));
  vi.mocked(dismissInboxEntry).mockImplementation(async ({ data }) => mark(data, 'dismissed_at'));
  return state;
}
