import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { briefInboxQuery } from '../api/brief-queries';
import { reviewQuery } from '../api/view-queries';
import { cn } from '../lib/cn';
import { INBOX_PATH } from '../lib/record-url';
import { DRAWER_TAP_ROW } from '../lib/touch-target';
import { ROW_CURRENT } from './sidebar-selection';
import { BellIcon, HomeIcon, InboxIcon } from './ui/icons';

/** The pages a sidebar door opens: the console's own pages above the switcher. */
type DoorPath = '/' | '/needs-you' | typeof INBOX_PATH;

/**
 * A door to one of the console's own pages (ADR 0013, MMR-869 refinement;
 * ADR 0050, MMR-970 refinement): a 16 glyph in `ink-dim`, the label in
 * `text-label` 600 `ink-bright`, and a count at the right. 36 tall beside the
 * page and 44 in the drawer. On its own page it takes the selection treatment.
 * `name` is the whole accessible name, so the count's own text is decoration.
 */
function SidebarDoor({
  to,
  icon,
  label,
  count,
  countClassName,
  name,
  className,
  onNavigate,
}: {
  to: DoorPath;
  icon: ReactNode;
  label: string;
  count: number;
  countClassName?: string;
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
          className={cn('ml-auto text-meta leading-5 font-normal text-ink-dim', countClassName)}
        >
          {count.toLocaleString('en-US')}
        </span>
      )}
    </Link>
  );
}

const DOOR_ICON = 'size-4 text-ink-dim';

/**
 * The sidebar's Inbox row (ADR 0013, MMR-869 refinement): the first row after
 * Jump to, in the sidebar and the drawer, a door to `/inbox` with how many
 * briefs wait unread. With none, or before the read lands, it shows no count.
 * On the inbox it takes the container list's selection treatment. An unread
 * brief is not a needs-you entry (ADR 0048), so the count is never the
 * attention hue. Beside a project page it closes the Home, Needs you, and
 * Inbox group (MMR-970).
 */
export function SidebarInbox({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const unread = useQuery(briefInboxQuery).data?.length ?? 0;
  return (
    <SidebarDoor
      to={INBOX_PATH}
      icon={<InboxIcon className={DOOR_ICON} />}
      label="Inbox"
      count={unread}
      // One name, "Inbox, 3 unread".
      name={unread > 0 ? `Inbox, ${unread.toLocaleString('en-US')} unread` : 'Inbox'}
      // 10 below, plus the sidebar's 2 row gap: 12 above the switcher, as below Jump to.
      className="mb-2.5"
      onNavigate={onNavigate}
    />
  );
}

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
 * The Needs you page's door, beside a project page (MMR-970): the count of
 * the needs-you set across projects, as the top-bar alert counts it, in the
 * attention hue. No count at zero or before the review read lands.
 */
export function SidebarNeedsYou() {
  const waiting = useQuery(reviewQuery()).data?.queue.length ?? 0;
  return (
    <SidebarDoor
      to="/needs-you"
      icon={<BellIcon className={DOOR_ICON} />}
      label="Needs you"
      count={waiting}
      countClassName="font-semibold text-attention-foreground"
      name={waiting > 0 ? `Needs you, ${waiting.toLocaleString('en-US')} waiting` : 'Needs you'}
    />
  );
}
