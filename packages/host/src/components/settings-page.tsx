import { useRef } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../lib/cn';
import { PAGE_COLUMN } from '../lib/page-column';
import { ROW_LIST, ROW_LIST_HEADING, useLeaveFocus } from './patterns/leave-focus';
import { WayLink } from './patterns/way-link';

/**
 * A Settings sub-page's frame: a "← Settings" link back to
 * the index where the sidebar is not beside the page, the title, and one column
 * no wider than 900px. `subtitle` is a line of prose beside the title, in the
 * sans meta voice; `actions` sit at the title's right edge.
 */
export function SettingsPage({
  title,
  subtitle,
  actions,
  back = true,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  /** False on the index itself, which has nowhere to go back to. */
  back?: boolean;
  children: ReactNode;
}) {
  return (
    <main className={cn(PAGE_COLUMN, 'flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-5')}>
      {back && (
        <WayLink
          link={{ to: '/settings' }}
          // On a phone its hit area runs 14 past its 16 line above and below,
          // into the column's padding and the gap under it: a 44 tap.
          className={cn(
            'relative w-fit rounded text-xs text-ink-dim hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-accent lg:hidden',
            "max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-3.5 max-md:after:content-['']",
          )}
        >
          ← Settings
        </WayLink>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="m-0 text-page leading-9 font-bold text-ink-bright">{title}</h1>
        {subtitle !== undefined && <span className="text-meta text-ink-dim">{subtitle}</span>}
        {actions !== undefined && <div className="ml-auto">{actions}</div>}
      </div>
      {children}
    </main>
  );
}

/** The rounded card a group's rows sit in. */
export const SETTINGS_CARD =
  'divide-y divide-line overflow-hidden rounded-xl border border-line bg-well-850';

/** A note under a group's card, saying what the group affects. */
export const SETTINGS_NOTE = 'max-w-110 px-1 text-meta text-pretty text-ink-dim';

/** The live lines under a note: what the group's switches answered. Empty, it takes back the group's gap. */
export const SETTINGS_ANSWER = `flex flex-col gap-1 empty:-mt-1.5 ${SETTINGS_NOTE}`;

/** What stands in a group's place takes the group's own gap from the one above: 32, of which the column gives 14. */
export const SETTINGS_GROUP_GAP = 'mt-4.5';

/**
 * A titled group of a Settings page: the microlabel, then its card and any
 * lines under it, 20 below the page's title and 32 below another group. A group of rows that can leave marks itself a row list
 * (`rows`), so focus on a row that leaves moves to the next row, else this
 * heading.
 */
export function SettingsGroup({
  title,
  rows = false,
  children,
}: {
  title: string;
  rows?: boolean;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The heading of a row list is a landing; should the group itself leave, focus moves on.
  useLeaveFocus(heading);
  return (
    <section
      aria-label={title}
      className="mt-1.5 flex flex-col gap-1.5 [section~&]:mt-4.5"
      {...(rows ? { [ROW_LIST]: '' } : {})}
    >
      <h2
        ref={heading}
        className={cn(
          'microlabel px-1 text-ink-dim',
          rows && 'rounded-sm focus-visible:outline-2 focus-visible:outline-accent',
        )}
        {...(rows ? { [ROW_LIST_HEADING]: '' } : {})}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}
