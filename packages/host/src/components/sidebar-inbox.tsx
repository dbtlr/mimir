import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { badgeCount, inboxQuery } from '../api/view-queries';
import { cn } from '../lib/cn';
import { inboxDoorName } from '../lib/inbox-words';
import { INBOX_PATH, NEEDS_YOU_PATH } from '../lib/record-url';
import { DRAWER_TAP_ROW } from '../lib/touch-target';
import { useNeedsYouCounts } from './needs-you-counts';
import { ROW_CURRENT } from './sidebar-selection';
import { BellIcon, HomeIcon, InboxIcon } from './ui/icons';

/** The pages a sidebar door opens: the console's own pages above the switcher. */
type DoorPath = '/' | typeof NEEDS_YOU_PATH | typeof INBOX_PATH;

/**
 * A door to one of the console's own pages: a 16 glyph in `ink-dim`, the label in
 * `text-label` 600 `ink-bright`, and a count at the right. 36 tall beside the
 * page and 44 in the drawer. On its own page it takes the selection treatment.
 * `name` is the whole accessible name, so the count's own text is decoration.
 */
function SidebarDoor({
  to,
  icon,
  label,
  count,
  attention = false,
  name,
  className,
  onNavigate,
}: {
  to: DoorPath;
  icon: ReactNode;
  label: string;
  count: number;
  /** The count is the badge's, in the attention pill; any other count is plain. */
  attention?: boolean;
  name: string;
  className?: string;
  onNavigate?: (() => void) | undefined;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <Link
      to={to}
      onClick={onNavigate}
      aria-current={pathname === to ? 'page' : undefined}
      aria-label={name}
      className={cn(
        'flex min-h-9 items-center gap-2 rounded-lg px-3 text-label font-semibold text-ink-bright transition-colors hover:bg-well-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        DRAWER_TAP_ROW,
        ROW_CURRENT,
        className,
      )}
    >
      {icon}
      <span>{label}</span>
      {count > 0 && (
        <span
          aria-hidden="true"
          className={cn(
            'ml-auto',
            attention
              ? 'rounded-full bg-attention/12 px-[7px] text-tag leading-[1.125rem] font-semibold text-attention-foreground inset-ring inset-ring-attention/24'
              : 'text-meta leading-5 font-normal text-ink-dim',
          )}
        >
          {count.toLocaleString('en-US')}
        </span>
      )}
    </Link>
  );
}

const DOOR_ICON = 'size-4 text-ink-dim';

/** The space under the last of the global doors: 10, plus the sidebar's 2 row gap, to the switcher. */
const LAST_DOOR = 'mb-2.5';

/** Home's door, beside a project page (MMR-970). */
export function SidebarHome() {
  return (
    <SidebarDoor
      to="/"
      icon={<HomeIcon className={DOOR_ICON} />}
      label="Home"
      count={0}
      name="Home"
    />
  );
}

/**
 * Inbox follows Jump to, or Home beside a desktop project page (MMR-970). It
 * carries the one count in the attention hue: the entries on the badge, the
 * top-bar alert's number. No count at zero or before the inbox read lands.
 */
export function SidebarInbox({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const count = useQuery({ ...inboxQuery, select: badgeCount }).data ?? 0;
  return (
    <SidebarDoor
      to={INBOX_PATH}
      icon={<InboxIcon className={DOOR_ICON} />}
      label="Inbox"
      count={count}
      attention
      name={inboxDoorName(count)}
      onNavigate={onNavigate}
    />
  );
}

/**
 * The Needs you page's door, under Inbox: the cards that need you across
 * projects, a plain count that can read higher than the inbox's. No count at
 * zero or before the review read lands.
 */
export function SidebarNeedsYou({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const waiting = useNeedsYouCounts()?.total ?? 0;
  return (
    <SidebarDoor
      to={NEEDS_YOU_PATH}
      icon={<BellIcon className={DOOR_ICON} />}
      label="Needs you"
      count={waiting}
      name={waiting > 0 ? `Needs you, ${waiting.toLocaleString('en-US')} waiting` : 'Needs you'}
      className={LAST_DOOR}
      onNavigate={onNavigate}
    />
  );
}
