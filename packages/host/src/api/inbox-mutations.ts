import type { MarkedEntry } from '@mimir/contract';
import { onlineManager, useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { dismissInboxEntry, readInboxEntry } from './fns/attention';
import { inboxQuery } from './view-queries';
import type { InboxPageRow } from './view-queries';

/*
 * The inbox's writes: read and dismiss. A mark changes no work state, so it
 * refreshes only the reads that show marks, not every write's reads.
 */

/**
 * The inbox as it stands, for a mark that rests on it; a cached read counts
 * until it is `staleTime` old. Null when the browser dropped before the answer,
 * as a read that waits out a drop must not send a mark on reconnect.
 */
export async function inboxForMark(
  qc: QueryClient,
  staleTime: number,
): Promise<readonly InboxPageRow[] | null> {
  let dropped = false;
  const stop = onlineManager.subscribe((isOnline) => {
    dropped ||= !isOnline;
  });
  try {
    const rows = await qc.fetchQuery({ ...inboxQuery, staleTime });
    return dropped ? null : rows;
  } finally {
    stop();
  }
}

/** The reads a mark can change: the inbox, whose rows make every badge number, and a brief's read mark. */
const MARK_KEYS = [['inbox'], ['briefs']] as const;

export type InboxMarkAction = 'read' | 'dismiss';

/**
 * The decisions a mark covers, led by one the entry still holds: the first names
 * the bundle, and one that has moved would name the bundle it is in now.
 */
export const markedDecisions = (held: readonly string[], shown: readonly string[]): string[] => [
  ...new Set([...held, ...shown]),
];

/**
 * How a sent mark settled. `withheld` is a bundle the row no longer shows as it
 * stands, so its entry took no mark: it holds a decision the row did not show, or
 * the decision that names it has moved to another bundle. `gone` is a record with
 * no open entry, or a bundle whose naming decision was settled, which may still be
 * listed for the others.
 */
export type InboxMarkOutcome =
  | { state: 'marked'; entry: MarkedEntry }
  | { state: 'withheld'; entry: MarkedEntry }
  | { state: 'gone' }
  | { state: 'failed'; error: Error };

const outcomeOf = (
  action: InboxMarkAction,
  subject: string,
  entry: MarkedEntry | null,
): InboxMarkOutcome => {
  if (entry === null) {
    return { state: 'gone' };
  }
  const mark = action === 'read' ? entry.read_at : entry.dismissed_at;
  return { entry, state: mark === null || entry.subject !== subject ? 'withheld' : 'marked' };
};

/**
 * Mark the entry a row shows read or dismissed, covering the decisions the row
 * shows. While the browser is offline, or the page's host read is (`offline`,
 * from `connectivity`), nothing is sent and nothing waits for reconnect; the
 * returned function says whether the mark was sent. `settled` hears how each
 * sent mark ended. No notice is raised here: the caller decides what to show.
 */
export function useMarkInboxEntry(
  offline: boolean,
): (
  action: InboxMarkAction,
  row: Pick<InboxPageRow, 'subject' | 'decisions'>,
  settled?: (outcome: InboxMarkOutcome) => void,
) => boolean {
  const qc = useQueryClient();
  const mark = useMutation({
    mutationFn: async ({
      action,
      data,
    }: {
      action: InboxMarkAction;
      data: { id: string; decisions?: string[] };
    }) => {
      if (!onlineManager.isOnline()) {
        throw new Error('offline: the mark was not sent');
      }
      return action === 'read' ? readInboxEntry({ data }) : dismissInboxEntry({ data });
    },
    // A drop after the mark starts refuses it rather than pausing it for reconnect.
    networkMode: 'always',
    onSettled: () =>
      void Promise.all(MARK_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  return (action, row, settled) => {
    // Read at call time: the render may predate a drop.
    if (offline || !onlineManager.isOnline()) {
      return false;
    }
    // A bundle is named by one of its decisions, any other record by its own id.
    const data = { decisions: row.decisions, id: row.decisions?.[0] ?? row.subject };
    // Awaited per mark: per-call callbacks reach only the latest of several marks.
    const report = async (): Promise<void> => {
      let entry: MarkedEntry | null;
      try {
        entry = await mark.mutateAsync({ action, data });
      } catch (error) {
        settled?.({
          error: error instanceof Error ? error : new Error(String(error)),
          state: 'failed',
        });
        return;
      }
      settled?.(outcomeOf(action, row.subject, entry));
    };
    void report();
    return true;
  };
}
