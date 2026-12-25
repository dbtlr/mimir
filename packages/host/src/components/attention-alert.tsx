import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { useState } from 'react';

import { badgeCount, inboxQuery } from '../api/view-queries';
import { useAppBadge } from '../lib/app-badge';
import { inboxDoorName } from '../lib/inbox-words';
import { INBOX_PATH } from '../lib/record-url';

// On a phone the pill sits among 44px icon buttons, so it takes their scale:
// 34px tall with a 14px count (MMR-715). Only the count grows with the text, so the
// bar keeps its row (MMR-1164). Its tap target is theirs too: an
// overlay reaches 5px above and below the drawn pill, to 44 (DESIGN.md, Sizes;
// MMR-754). Even a one-digit pill draws about 45 wide.
const PILL =
  'relative inline-flex items-center gap-1.5 rounded-full whitespace-nowrap bg-attention/12 px-[11px] py-[5px] text-tag font-semibold text-attention-foreground inset-ring inset-ring-attention/24 transition-colors hover:bg-attention/16 focus-visible:outline-2 focus-visible:outline-accent max-md:mx-[4px] max-md:min-h-[34px] max-md:gap-[8px] max-md:px-[12px] max-md:py-0 max-md:text-label max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-[5px]';

/**
 * The top-bar alert: the uncleared inbox entries on the badge, across projects,
 * as a violet pill that links to the inbox at every width and reads as the
 * sidebar's Inbox row does. It can be lower than the number of cards that need
 * you. Triage (seeds, going cold, findings) stops no agent and never lights it.
 * Absent at zero, and until the inbox read lands. On the inbox it is the
 * current page, and activating it there changes nothing: the URL stays, so an
 * open preview stays open.
 */
export function AttentionAlert() {
  const badge = useQuery({ ...inboxQuery, select: badgeCount });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // When this console mounted: the badge takes only reads that land after it.
  const [mountedAt] = useState(() => Date.now());

  const count = badge.data ?? 0;
  // The installed app's icon carries the same count as the pill (MMR-710),
  // from this session's reads only: a persisted count may predate a push
  // that has since moved the icon. The persister restores after mount, so
  // only data read since mount counts, not isFetchedAfterMount; a failed
  // refetch keeps the last read's time and so never re-syncs.
  const freshRead = badge.data !== undefined && badge.dataUpdatedAt >= mountedAt;
  useAppBadge(freshRead ? { count, readAt: badge.dataUpdatedAt } : undefined);
  if (count === 0) {
    return null;
  }
  return (
    <Link
      to={INBOX_PATH}
      aria-label={inboxDoorName(count)}
      aria-current={pathname === INBOX_PATH ? 'page' : undefined}
      className={PILL}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-attention max-md:size-[8px]" />
      {/* A phone's top bar has room for the count alone; the label keeps the word. */}
      <span>
        <span className="max-md:hidden">Inbox </span>
        {count.toLocaleString('en-US')}
      </span>
    </Link>
  );
}
