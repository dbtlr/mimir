import type { EngineNode } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useState } from 'react';

import { browserTimeZone } from '../api/queries';
import { archivedProjectsQuery } from '../api/shell-queries';
import { badgeCount, onBadge, reviewQuery } from '../api/view-queries';
import type { ReviewReport } from '../api/view-queries';
import { InboxUnread } from '../components/deck-unread';
import { FocusQueue } from '../components/focus-queue';
import {
  MinuteSection,
  NowSection,
  ShippedByProject,
  ShippedSection,
} from '../components/home-sections';
import { InboxDeck } from '../components/inbox-deck';
import { useInboxEntries } from '../components/inbox-entries';
import { NewProjectSheet } from '../components/new-project-sheet';
import { OfflineBanner } from '../components/offline-banner';
import { FEED_FOCUS_RING, FEED_LINK_TEXT } from '../components/patterns/feed/link';
import { RecordPending } from '../components/patterns/record-pending';
import { WayLink } from '../components/patterns/way-link';
import { FrameOffline } from '../components/project-frame';
import { PushSuggestion } from '../components/push-suggestion';
import { ActionButton } from '../components/ui/action-button';
import { cn } from '../lib/cn';
import { connectivity } from '../lib/connectivity';
import { homeDay, homeSummary, minuteRows, oneProject, shippedWeek } from '../lib/home';
import { PAGE_COLUMN } from '../lib/page-column';
import { presetLink } from '../lib/task-list';
import { reviewRoute } from '../router';

/*
 * `/` — Home: one feed column. The page title
 * names the day and one sentence under it says what is on your badge, what
 * runs, and what shipped this week. Then the one-time notifications card when
 * it applies (MMR-734), Inbox as a deck of the entries on the badge with See
 * all to the inbox, Now as capped title cards, the Shipped week, and what can
 * wait for a spare minute, which leads with the door to everything that needs
 * you. Projects live in the sidebar, so the page has no rail. The inbox read
 * feeds the first section, and `console.review` the rest and that section's
 * cards. `?mode=focus` is the
 * focus queue, unchanged. With no active project, Home is one prompt instead:
 * New project, and in a board whose every project is archived, a link to them
 * on `/projects` (MMR-791).
 */

/** The page title and the summary sentence, over a hairline. */
function HomeHead({ summary, zone }: { summary: string; zone: string }) {
  return (
    <header className="mb-8 border-b border-line pb-5">
      <h1 className="m-0 text-page leading-9 font-bold text-ink-bright">{homeDay(zone)}</h1>
      <p className="mt-1 mb-0 max-w-[62ch] text-body text-pretty text-ink">{summary}</p>
    </header>
  );
}

export function ReviewPage() {
  const { mode } = reviewRoute.useSearch();
  const [creating, setCreating] = useState(false);
  const review = useQuery(reviewQuery());
  const archived = useQuery(archivedProjectsQuery);
  const conn = connectivity([review, archived]);
  const sheet = <NewProjectSheet open={creating} onOpenChange={setCreating} />;

  if (review.data === undefined) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={review.isError} />
      </>
    );
  }
  const report = review.data;

  // Only a confirmed archive decides a board with no active project: an
  // archived read still in flight, or failed, may yet hold every project. The
  // focus queue keeps its own end, so archiving the last project from it does
  // not swap the queue for this prompt.
  const archivedCount = archived.data?.length;
  if (mode !== 'focus' && report.projects.length === 0 && archivedCount !== undefined) {
    // A fresh store's one useful action is creating a project; a board whose
    // every project is archived also leads to the archive, as the shell frames
    // no sidebar to reach it from (MMR-791).
    return (
      <>
        <OfflineBanner {...conn} />
        <main className={cn(PAGE_COLUMN, 'flex flex-1 flex-col items-start gap-3 p-5')}>
          <p className="text-xs text-ink-dim">
            {archivedCount === 0 ? 'No projects yet.' : 'Every project is archived.'}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <ActionButton
              className="min-h-11 px-3.5 py-1.5 md:min-h-9"
              disabled={conn.offline}
              onClick={() => setCreating(true)}
            >
              + New project
            </ActionButton>
            {archivedCount > 0 && (
              <WayLink
                link={{ to: '/projects' }}
                className={cn(
                  'inline-flex min-h-11 items-center rounded-md px-1 text-meta leading-5 font-medium md:min-h-9',
                  FEED_LINK_TEXT,
                  FEED_FOCUS_RING,
                )}
              >
                See {archivedCount.toLocaleString('en-US')} archived{' '}
                {archivedCount === 1 ? 'project' : 'projects'}
              </WayLink>
            )}
          </div>
        </main>
        {sheet}
      </>
    );
  }

  if (mode === 'focus') {
    return (
      <>
        <OfflineBanner {...conn} />
        <FrameOffline.Provider value={conn.offline}>
          <FocusQueue offline={conn.offline} />
        </FrameOffline.Provider>
      </>
    );
  }

  return <HomeFeed report={report} archived={archived} />;
}

/** Home's feed. The archived read only tells it whether the host answers. */
function HomeFeed({
  report,
  archived,
}: {
  report: ReviewReport;
  archived: UseQueryResult<EngineNode[]>;
}) {
  const { cards, inbox, listed, onOpenKeyChange, review, rows } = useInboxEntries();
  const conn = connectivity([review, archived, inbox]);
  const count = badgeCount(listed);
  const zone = browserTimeZone();
  // One pass over the shipped rows feeds the summary's total and the Shipped section.
  const week = shippedWeek({ projects: report.projects, rows: report.shipped, zone });
  const names = new Map(report.projects.map((project) => [project.key, project.name]));
  // Now opens its project's In flight only when every task in it is one project's (MMR-724).
  const nowProject = oneProject(report.now.map((row) => row.project));
  const summary = homeSummary({
    cards: cards.size,
    entries: inbox.data === undefined ? undefined : count,
    running: report.now.length,
    shipped: week.total,
  });
  return (
    <>
      <OfflineBanner {...conn} />
      {/* tabIndex -1: a focus fallback for a control that unmounts itself (focusMain). */}
      <main
        tabIndex={-1}
        className={cn('min-h-0 flex-1 overflow-y-auto', conn.offline && 'offline-demoted')}
      >
        <div className={cn(PAGE_COLUMN, 'px-3.5 pt-4 pb-10 md:px-5 md:pt-6 md:pb-12')}>
          <HomeHead summary={summary} zone={zone} />
          <PushSuggestion offline={conn.offline} />
          {inbox.data === undefined ? (
            <InboxUnread failed={inbox.isError} />
          ) : (
            <FrameOffline.Provider value={conn.offline}>
              <InboxDeck
                rows={onBadge(rows)}
                count={count}
                cards={cards}
                review={review}
                offline={conn.offline}
                onOpenKeyChange={onOpenKeyChange}
              />
            </FrameOffline.Provider>
          )}
          <NowSection
            rows={report.now}
            names={names}
            seeAll={nowProject === undefined ? undefined : presetLink(nowProject, 'in-flight')}
          />
          <ShippedSection
            days={week.days}
            total={week.total}
            breakdown={<ShippedByProject week={week} />}
          />
          <MinuteSection rows={minuteRows(report, cards.size)} />
        </div>
      </main>
    </>
  );
}
