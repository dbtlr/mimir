import { useQuery } from '@tanstack/react-query';

import { briefInboxQuery } from '../api/brief-queries';
import type { InboxBrief } from '../api/brief-queries';
import { browserTimeZone } from '../api/queries';
import { projectsQuery } from '../api/shell-queries';
import { OfflineBanner } from '../components/offline-banner';
import { Quiet } from '../components/patterns/feed/quiet';
import { RowGroup } from '../components/patterns/feed/row-group';
import type { RowGroupRow } from '../components/patterns/feed/row-group';
import { RecordPending } from '../components/patterns/record-pending';
import { briefDetail, briefSummary } from '../lib/brief-inbox';
import { cn } from '../lib/cn';
import { connectivity } from '../lib/connectivity';
import { PAGE_COLUMN } from '../lib/page-column';

/*
 * `/inbox` — the unread briefs (ADR 0048; ADR 0013 and ADR 0019, MMR-869
 * refinements): each active project's latest unread brief, newest first,
 * under Home's page head, as one framed Row group. A row names its project and
 * how many pieces wait, never a piece, so the inbox marks nothing read; a row
 * opens its brief's page (`/p/KEY/bN`), whose reader marks it. An unread
 * brief is not a needs-you entry: nothing here feeds the needs-you count, the
 * top-bar alert, or the app badge.
 */

/** One row per brief: the project's key and name, and the pieces and when they were written. */
function inboxRows(
  briefs: readonly InboxBrief[],
  names: ReadonlyMap<string, string> | undefined,
): RowGroupRow[] {
  const zone = browserTimeZone();
  return briefs.map((brief) => ({
    count: brief.pieces.length,
    detail: briefDetail({ pieces: brief.pieces.length, savedAt: brief.saved_at }, zone),
    id: brief.id,
    key: brief.project_key,
    // Blank until the project list lands, so the key is never painted twice.
    name: names?.get(brief.project_key) ?? '',
    shows: { kind: 'none' },
    to: briefLink(brief.id),
  }));
}

/**
 * The brief's page, its id split at the hyphen: `MMR-b31` → `/p/MMR/b31`
 * (ADR 0048). Its route is MMR-868's; the record path's target carries the
 * same href until then.
 */
function briefLink(id: string) {
  const dash = id.indexOf('-');
  return {
    params: { key: id.slice(0, dash), seq: id.slice(dash + 1) },
    to: '/p/$key/$seq' as const,
  };
}

export function InboxPage() {
  const inbox = useQuery(briefInboxQuery);
  const projects = useQuery(projectsQuery);
  const conn = connectivity([inbox]);
  const briefs = inbox.data;

  if (briefs === undefined) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={inbox.isError} />
      </>
    );
  }

  const empty = briefs.length === 0;
  const names =
    projects.data === undefined
      ? undefined
      : new Map(projects.data.map((project) => [project.id, project.title]));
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
                {briefSummary(briefs.length)}
              </p>
            )}
          </header>
          {empty ? (
            <Quiet>No unread briefs.</Quiet>
          ) : (
            <RowGroup label="Unread briefs" framed rows={inboxRows(briefs, names)} />
          )}
        </div>
      </main>
    </>
  );
}
