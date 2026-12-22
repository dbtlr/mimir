import { useState } from 'react';

import type { InboxPageRow } from '../api/view-queries';
import { inboxEntryKey } from './inbox-cards';

/*
 * The entry whose preview is open, held on its list. Opening an entry of a kind
 * that clears on read marks it read, so the next inbox read no longer lists
 * it, and an entry that leaves its list closes the preview over it. The list
 * keeps that entry until the preview closes. A record can also change kind
 * under its preview, to one whose badge setting differs; the list keeps it in
 * the group it was opened from for as long.
 */

/**
 * `after` with the open entry in the group it was in `before`, and put back
 * when that read dropped it, under the entry it followed. A persistent entry
 * leaves only settled or dismissed, never read, so it is not put back.
 */
export function withOpenEntry(
  before: readonly InboxPageRow[],
  after: readonly InboxPageRow[],
  openKey: string | null,
): readonly InboxPageRow[] {
  const listed = new Map(after.map((row, at) => [inboxEntryKey(row), at]));
  const at = before.findIndex((row) => inboxEntryKey(row) === openKey);
  const open = before[at];
  if (open === undefined || openKey === null) {
    return after;
  }
  const still = listed.get(openKey);
  if (still !== undefined) {
    const row = after[still];
    return row === undefined || row.badge === open.badge
      ? after
      : after.with(still, { ...row, badge: open.badge });
  }
  if (open.clearing === 'persistent') {
    return after;
  }
  const above = before.slice(0, at).findLast((row) => listed.has(inboxEntryKey(row)));
  const place = above === undefined ? 0 : (listed.get(inboxEntryKey(above)) ?? 0) + 1;
  return after.toSpliced(place, 0, open);
}

/**
 * The rows a list of entries shows: the read's, and the open entry the read
 * dropped (`withOpenEntry`), until `openKey` moves on. `hasCard` answers
 * whether the review read has a card for an entry: once the open entry's card
 * has shown and gone, its record is settled, so the entry is let go and its
 * preview closes with it.
 */
export function useHeldEntry(
  rows: readonly InboxPageRow[],
  openKey: string | null,
  hasCard: (key: string) => boolean,
): readonly InboxPageRow[] {
  const carded = openKey !== null && hasCard(openKey);
  const [seen, setSeen] = useState({ cardSeen: carded, carded, openKey, rows, shown: rows });
  if (seen.rows === rows && seen.openKey === openKey && seen.carded === carded) {
    return seen.shown;
  }
  const cardSeen = carded || (seen.openKey === openKey && seen.cardSeen);
  const settled = cardSeen && !carded;
  const shown = settled ? rows : withOpenEntry(seen.shown, rows, openKey);
  setSeen({ cardSeen, carded, openKey, rows, shown });
  return shown;
}
