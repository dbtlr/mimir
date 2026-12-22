import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { inboxQuery, reviewQuery } from '../api/view-queries';
import type { InboxPageRow } from '../api/view-queries';
import { useHeldEntry } from '../components/inbox-hold';
import { InboxList } from '../components/inbox-list';
import { needsYouCards } from '../components/needs-you-deck-model';
import { OfflineBanner } from '../components/offline-banner';
import { RecordPending } from '../components/patterns/record-pending';
import { cn } from '../lib/cn';
import { connectivity } from '../lib/connectivity';
import { inboxSentence } from '../lib/inbox-words';
import { PAGE_COLUMN } from '../lib/page-column';

/*
 * `/inbox`: every entry the inbox lists, of every kind and project, heaviest first, under Home's
 * page head: the kinds that count toward the badge, then the rest. It reads
 * the review entry the Needs you page reads for its rows' previews and for how
 * many cards still wait once it is empty.
 */

const NO_ROWS: readonly InboxPageRow[] = [];

export function InboxPage() {
  const inbox = useQuery(inboxQuery);
  const review = useQuery(reviewQuery());
  const conn = connectivity([inbox, review]);
  const report = review.data;
  const cards = useMemo(
    () => new Map((report === undefined ? [] : needsYouCards(report)).map((c) => [c.key, c])),
    [report],
  );
  const [openKey, setOpenKey] = useState<string | null>(null);
  const rows = useHeldEntry(inbox.data ?? NO_ROWS, openKey, (key) => cards.has(key));

  if (inbox.data === undefined) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={inbox.isError} />
      </>
    );
  }

  const empty = rows.length === 0;
  return (
    <>
      <OfflineBanner {...conn} />
      {/* tabIndex -1: a focus fallback for a control that unmounts itself (focusMain). */}
      <main
        tabIndex={-1}
        className={cn('min-h-0 flex-1 overflow-y-auto', conn.offline && 'offline-demoted')}
      >
        <div className={cn(PAGE_COLUMN, 'px-3.5 pt-4 pb-10 md:px-5 md:pt-6 md:pb-12')}>
          <header className={cn('mb-8', !empty && 'border-b border-line pb-5')}>
            <h1 className="m-0 text-page leading-9 font-bold text-ink-bright">Inbox</h1>
            {!empty && (
              <p className="mt-1 mb-0 max-w-[62ch] text-body text-pretty text-ink">
                {inboxSentence(rows.length)}
              </p>
            )}
          </header>
          <InboxList
            rows={rows}
            cards={cards}
            review={review}
            offline={conn.offline}
            onOpenKeyChange={setOpenKey}
          />
        </div>
      </main>
    </>
  );
}
