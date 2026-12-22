import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { inboxQuery, reviewQuery } from '../api/view-queries';
import type { InboxPageRow } from '../api/view-queries';
import { useHeldEntry } from './inbox-hold';
import { needsYouCards } from './needs-you-deck-model';

const NO_ROWS: readonly InboxPageRow[] = [];

/**
 * What a list of inbox entries reads, for the inbox page and Home's deck: the
 * entries, the open one held among them (`useHeldEntry`), and the needs-you
 * cards behind them by key, as far as the review read has brought them. A
 * number counts `listed`, what the read holds: the held entry is already off
 * the badge, and every surface that shows the number must agree.
 */
export function useInboxEntries() {
  const inbox = useQuery(inboxQuery);
  const review = useQuery(reviewQuery());
  const report = review.data;
  const cards = useMemo(
    () => new Map((report === undefined ? [] : needsYouCards(report)).map((c) => [c.key, c])),
    [report],
  );
  const [openKey, setOpenKey] = useState<string | null>(null);
  const listed = inbox.data ?? NO_ROWS;
  const rows = useHeldEntry(listed, openKey, (key) => cards.has(key));
  return { cards, inbox, listed, onOpenKeyChange: setOpenKey, review, rows };
}
