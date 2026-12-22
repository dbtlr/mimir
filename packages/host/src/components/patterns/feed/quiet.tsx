import { Link } from '@tanstack/react-router';
import { useRef } from 'react';
import type { ReactNode, Ref } from 'react';

import { cn } from '../../../lib/cn';
import { useLeaveFocus } from '../leave-focus';
import { FEED_FOCUS_RING } from './link';
import type { FeedLink } from './link';

/**
 * A quiet state: a plain sentence in body ink
 * with no frame, since it offers nothing to tap. As a quiet line it stands in
 * for one empty section ("Nothing needs you."); as a quiet sentence it says
 * once what the rest of a page's empty sections would have said. A `ref`
 * makes it focusable from script, for a section whose last card left while
 * it held focus (MMR-721).
 */
export function Quiet({ children, ref }: { children: ReactNode; ref?: Ref<HTMLParagraphElement> }) {
  return (
    <p
      ref={ref}
      tabIndex={ref === undefined ? undefined : -1}
      className="mt-8 mb-0 max-w-prose text-body text-ink first:mt-0"
    >
      {children}
    </p>
  );
}

/** Where a quiet line leads, and the words of the link. */
export type QuietDoorTarget = { label: string; to: FeedLink };

/**
 * The door under a quiet line that names something elsewhere ("Nothing on your
 * badge. 10 cards need you."): an underlined link on a line of its own. When it
 * goes while it holds focus, focus moves on by the console's rule.
 */
export function QuietDoor({ label, to }: QuietDoorTarget) {
  const door = useRef<HTMLAnchorElement>(null);
  useLeaveFocus(door);
  return (
    <Link
      {...to}
      ref={door}
      className={cn(
        'flex min-h-11 w-fit items-center text-label font-medium text-accent-foreground underline underline-offset-3 md:min-h-9',
        FEED_FOCUS_RING,
      )}
    >
      {label}
    </Link>
  );
}
