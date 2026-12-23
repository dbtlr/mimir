import { useInboxEntries } from '../components/inbox-entries';
import { InboxList } from '../components/inbox-list';
import { OfflineBanner } from '../components/offline-banner';
import { RecordPending } from '../components/patterns/record-pending';
import { FrameOffline } from '../components/project-frame';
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

export function InboxPage() {
  const { cards, inbox, listed, onOpenKeyChange, review, rows } = useInboxEntries();
  const conn = connectivity([inbox, review]);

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
                {inboxSentence(listed.length)}
              </p>
            )}
          </header>
          <FrameOffline.Provider value={conn.offline}>
            <InboxList
              rows={rows}
              listed={listed}
              cards={cards}
              review={review}
              offline={conn.offline}
              onOpenKeyChange={onOpenKeyChange}
            />
          </FrameOffline.Provider>
        </div>
      </main>
    </>
  );
}
