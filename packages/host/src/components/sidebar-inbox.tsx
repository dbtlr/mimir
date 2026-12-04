import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';

import { briefInboxQuery } from '../api/brief-queries';
import { cn } from '../lib/cn';
import { INBOX_PATH } from '../lib/record-url';
import { DRAWER_TAP_ROW } from '../lib/touch-target';
import { ROW_CURRENT } from './sidebar-selection';
import { InboxIcon } from './ui/icons';

/** The inbox's path (ADR 0048). */

/**
 * The sidebar's Inbox row (ADR 0013, MMR-869 refinement): the first row after
 * Jump to, in the sidebar and the drawer, a door to `/inbox` with how many
 * briefs wait unread. With none, or before the read lands, it shows no count.
 * On the inbox it takes the container list's selection treatment. An unread
 * brief is not a needs-you entry (ADR 0048), so the count is never the
 * attention hue.
 */
export function SidebarInbox({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const unread = useQuery(briefInboxQuery).data?.length ?? 0;
  return (
    <Link
      to={INBOX_PATH}
      onClick={onNavigate}
      aria-current={pathname === INBOX_PATH ? 'page' : undefined}
      // One name, "Inbox, 3 unread": the count's own text is decoration.
      aria-label={unread > 0 ? `Inbox, ${unread.toLocaleString('en-US')} unread` : 'Inbox'}
      className={cn(
        // 10 below, plus the sidebar's 2 row gap: 12 above the switcher, as below Jump to.
        'mb-2.5 flex min-h-9 items-center gap-2 rounded-lg px-3 text-label font-semibold text-ink-bright transition-colors hover:bg-well-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        DRAWER_TAP_ROW,
        ROW_CURRENT,
      )}
    >
      <InboxIcon className="size-4 text-ink-dim" />
      <span>Inbox</span>
      {unread > 0 && (
        <span aria-hidden="true" className="ml-auto text-meta leading-5 font-normal text-ink-dim">
          {unread.toLocaleString('en-US')}
        </span>
      )}
    </Link>
  );
}
