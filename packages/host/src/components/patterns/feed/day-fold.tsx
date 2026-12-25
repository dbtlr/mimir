import type { StatusWord as Status } from '@mimir/contract';
import { Link } from '@tanstack/react-router';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { ComponentProps, ReactElement, ReactNode, Ref } from 'react';

import { onColumn } from '../../../lib/artifacts';
import { cn } from '../../../lib/cn';
import { isPlainClick } from '../../../lib/plain-click';
import { STATUS_META } from '../../../lib/status';
import { Badge } from '../../ui/badge';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '../../ui/collapsible';
import { StatusMark } from '../../ui/state-mark';
import { StatusWord } from '../../ui/status-badge';
import { FEED_FOCUS_RING } from './link';
import type { FeedLink } from './link';
import { ShowMoreButton } from './show-more';

/*
 * Day folds: finished work grouped by day,
 * newest first, each day a disclosure on the Collapsible primitive that opens
 * at once, with only the latest day open. A day shows `cap` rows, then a Show N
 * more that reveals the rest in place; a row that holds focus stays shown when
 * a refetch pushes it past the cap.
 *
 * A list that keeps its view for Back gives
 * `DayFolds` the view it kept, which days were open and which showed all their
 * rows, and hears of every change to it and of a plain press on a row that
 * leaves the list.
 */

/** What every finished row has: its link, title, and time. */
type FinishedRowBase = {
  to: FeedLink;
  title: string;
  /** When it finished, or was frozen ("08:06"). */
  time: string;
};

/** An abandoned row's second line: its bright status word, then the reason; other rows have none. */
function abandonedLine(status: Status, reason: ReactNode): ReactNode {
  if (status !== 'abandoned') {
    return undefined;
  }
  return reason === undefined ? (
    <StatusWord>{STATUS_META[status].label}</StatusWord>
  ) : (
    <>
      <StatusWord>{STATUS_META[status].label}</StatusWord>: {reason}
    </>
  );
}

/**
 * One finished row: the status dot, the title (demoted to ink-dim, two lines
 * at most on a phone and one on desktop), and the time in mono. The row draws
 * its own dot from `status`, and the status's display label leads its
 * accessible name on every row, so done and abandoned rows read alike. An
 * abandoned row's second line is the bright StatusWord, then the `reason`.
 *
 * The `artifact` option (MMR-725) is a record frozen that day rather than work
 * that finished: no dot, its title in ink-bright, wrapping, and `meta` as a
 * second line that keeps to one (the kind, then the records it is on; see
 * `ArtifactLine`).
 */
export function FinishedRow(
  props: FinishedRowBase &
    (
      | {
          variant?: 'finished';
          /** The finished status: it sets the mark and the label read before the title. */
          status: Status;
          /** Why an abandoned row was abandoned, after its status word on the second line. */
          reason?: ReactNode;
        }
      | {
          variant: 'artifact';
          /** The one meta line; the caller keeps it to one line's content. */
          meta?: ReactNode;
          /** The wide row's parts, from 1024 on the Artifacts list, in a window of 48rem or more (MMR-979); `meta` is then unused. */
          wide?: WideArtifact;
        }
    ),
) {
  const wide = props.variant === 'artifact' ? props.wide : undefined;
  const artifact = props.variant === 'artifact';
  const second = artifact ? props.meta : abandonedLine(props.status, props.reason);
  // One link for every layout, so a row that changes its layout keeps the focus on it.
  return (
    <Link
      {...props.to}
      className={cn(
        // -mx-1 with px-1: the text sits on the column's edge while the hover
        // fill and focus ring reach 4 past it; the hairlines stay in the column.
        '-mx-1 rounded-md px-1 py-2.5 no-underline transition-colors hover:bg-well-800',
        wide === undefined
          ? 'flex min-h-11 items-start gap-2 md:min-h-9 md:py-1.5'
          : '@container block',
        FEED_FOCUS_RING,
      )}
    >
      {wide === undefined ? (
        <>
          {/* The 10 mark sits in a 16 column, centred on the title's first 22 line, as the fold's chevron does, so the title
          lines up with the day label. It is hidden: the status is in words. */}
          <span aria-hidden className="mt-1.5 flex w-4 shrink-0 justify-center">
            {artifact ? null : <StatusMark status={props.status} />}
          </span>
          <span className="min-w-0 flex-1">
            {!artifact && (
              <>
                <span className="sr-only">{STATUS_META[props.status].label}:</span>{' '}
              </>
            )}
            <span
              data-slot="finished-title"
              className={cn(
                'block text-title font-medium wrap-anywhere',
                artifact
                  ? 'text-ink-bright'
                  : 'truncate text-ink-dim max-md:line-clamp-2 max-md:whitespace-normal',
              )}
            >
              {props.title}
            </span>
            {second !== undefined && (
              <>
                {' '}
                <span
                  className={cn(
                    'mt-0.5 block text-meta leading-5 text-ink-dim',
                    // An abandon reason may be one long unbroken token: it wraps
                    // rather than pushing the time out of the row, two lines at most
                    // on a phone, where the task page holds it whole.
                    artifact
                      ? 'flex min-w-0 items-baseline gap-2 whitespace-nowrap'
                      : 'text-pretty wrap-anywhere max-md:line-clamp-2',
                  )}
                >
                  {second}
                </span>
              </>
            )}
          </span>{' '}
          <span
            data-slot="finished-time"
            className="shrink-0 font-mono text-meta leading-[1.375rem] text-ink-dim"
          >
            {props.time}
          </span>
        </>
      ) : (
        <WideArtifactRow title={props.title} time={props.time} wide={wide} />
      )}
    </Link>
  );
}

/** A record an artifact is on, as a wide row names it: its ID, and its title when known. */
export type OnRecord = { id: string; title?: string };

/** What a wide Artifact row shows beside its title (MMR-979). */
export type WideArtifact = {
  /** The kind as a word ("Session summary"), when it has one. */
  kind?: string;
  /** Its other tags, each a chip after the kind. */
  tags: readonly string[];
  /** The records it is attached to, in the order to name them. */
  on: readonly OnRecord[];
};

/**
 * What the Artifact row's link holds in its wide option, for the
 * desktop Artifacts list: four tracks, the empty 16 column so the title stays
 * on the day label's edge, the title (wrapping) over the kind as a word and the
 * tags as chips, the On column, and the time. The On column names two records
 * by ID and title, then "and N more", or all three when three are on it, each
 * on its own line and truncated. Below 47.5rem of row the On column and the
 * time narrow and the tags step aside, so the title keeps its room. The tracks
 * are in rem, so what they hold still fits as the text grows.
 */
function WideArtifactRow({
  title,
  time,
  wide,
}: Omit<FinishedRowBase, 'to'> & { wide: WideArtifact }) {
  const { named, more } = onColumn(wide.on);
  const kindLine = wide.kind !== undefined || wide.tags.length > 0;
  return (
    <span className="grid grid-cols-[1rem_minmax(0,1fr)_13.25rem_3.25rem] items-start gap-x-2 @min-[47.5rem]:grid-cols-[1rem_minmax(0,1fr)_19.75rem_4rem]">
      <span aria-hidden />
      <span className="min-w-0">
        <span
          data-slot="artifact-title"
          className="block text-title font-medium text-pretty wrap-anywhere text-ink-bright"
        >
          {title}
        </span>
        {kindLine && (
          <>
            {' '}
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-meta leading-5 text-ink-dim">
              {wide.kind !== undefined && (
                <span className="min-w-0 wrap-anywhere text-ink">{wide.kind}</span>
              )}
              {wide.tags.map((tag) => (
                // A flex item drops the space from the layout; the accessible name keeps it.
                <Fragment key={tag}>
                  {' '}
                  <Badge className="hidden max-w-full truncate font-sans @min-[47.5rem]:inline-flex">
                    {tag}
                  </Badge>
                </Fragment>
              ))}
            </span>
          </>
        )}
      </span>{' '}
      {named.length > 0 ? (
        <span
          data-slot="artifact-on"
          className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 pl-4 text-meta leading-[1.375rem] text-ink-dim"
        >
          <span>On</span>{' '}
          <span className="min-w-0">
            {named.map((record) => (
              <span key={record.id} className="block truncate">
                <span className="font-mono text-ink">{record.id}</span>
                {record.title !== undefined && ` ${record.title}`}{' '}
              </span>
            ))}
            {more > 0 && <span className="block">and {more} more</span>}
          </span>
        </span>
      ) : (
        <span aria-hidden />
      )}{' '}
      <span className="text-right font-mono text-meta leading-[1.375rem] text-ink-dim">{time}</span>
    </span>
  );
}

/** What may take focus in a revealed row, before `focusFirst` tries each. */
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]';

/**
 * Moves focus to the first element in `root` that is in the tab order and
 * actually takes focus. Each candidate is tried in turn, so whatever makes an
 * element refuse focus (disabled, a disabled fieldset, hidden, `display:
 * none`) passes it over without being listed here.
 */
function focusFirst(root: Element | undefined): boolean {
  for (const element of root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []) {
    if (element.tabIndex < 0 || element.matches(':disabled')) {
      continue;
    }
    element.focus();
    if (document.activeElement === element) {
      return true;
    }
  }
  return false;
}

/**
 * A thread's list: 4 under the trigger, 12 before the next fold, and a
 * `line-bright` line from 14 below the list's top to 14 above its bottom,
 * through the middle of the rows' 16 dot column.
 */
const THREAD_CLASS =
  'relative mt-1 mb-3 before:absolute before:top-3.5 before:bottom-3.5 before:left-[7.5px] before:w-px before:bg-line-bright';

/** One day's fold: its trigger row and its rows, capped with an in-place Show N more. */
export function DayFold({
  label,
  count,
  rows,
  cap,
  open,
  onOpenChange,
  expanded,
  onExpand,
  thread = false,
}: {
  label: string;
  /**
   * How many finished that day. It may exceed `rows` when a page loads only
   * part of the day; Show N more counts only the rows it was given.
   */
  count: number;
  /**
   * The day's finished rows, newest first, each an element keyed by its
   * record's ID, so a refetch that adds a row keeps every other row (and the
   * focus on it) attached to its own record.
   */
  rows: readonly ReactElement[];
  /**
   * Rows shown before Show N more. A row that holds focus, pushed past the cap
   * by a refetch, stays shown with the rows above it until focus leaves the
   * fold.
   */
  cap: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Whether Show N more has revealed every row. */
  expanded: boolean;
  /** Show N more was pressed. */
  onExpand: () => void;
  /** The rows hang on one thread through their dots, a record's timeline (MMR-728). */
  thread?: boolean;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // How many rows were shown when Show N more was pressed, until the effect
  // below moves focus past them; null otherwise.
  const shownWhenPressed = useRef<number | null>(null);
  // The key of the row that holds focus. A refetch that adds newer rows pushes
  // the rest down; the shown rows reach as far as the focused one, so it stays
  // mounted and focus stays on it rather than falling to the page.
  const [focusedKey, setFocusedKey] = useState<ReactElement['key']>(null);
  const focusedAt = rows.findIndex((row) => focusedKey !== null && row.key === focusedKey);
  // A refetch that drops the focused row ends its hold, so the record's return
  // in a later refetch does not show it past the cap with nothing focused.
  if (focusedKey !== null && focusedAt === -1) {
    setFocusedKey(null);
  }
  const shown = expanded ? rows : rows.slice(0, Math.max(cap, focusedAt + 1));
  const hidden = rows.length - shown.length;
  // Show N more unmounts as it is pressed, which would drop focus to the page;
  // hand it to the first row it revealed.
  useEffect(() => {
    if (expanded && shownWhenPressed.current !== null) {
      // The first revealed row that holds something focusable; when none
      // does, the fold's trigger, so focus never falls to the page.
      const revealed = [...(listRef.current?.children ?? [])].slice(shownWhenPressed.current);
      shownWhenPressed.current = null;
      if (!revealed.some((row) => focusFirst(row))) {
        triggerRef.current?.focus();
      }
    }
  }, [expanded]);
  return (
    <Fold
      label={label}
      count={count}
      open={open}
      onOpenChange={onOpenChange}
      triggerRef={triggerRef}
      panel={{
        // The hold lasts while focus stays in the fold: moving to Show N more
        // keeps the row, so the button neither shifts under a press nor
        // changes its label under focus.
        onBlur: (event) => {
          // The window losing focus (switching apps or tabs) blurs the link
          // with no relatedTarget; keep the row, so focus returns to it when
          // the window does.
          if (event.relatedTarget === null && !document.hasFocus()) {
            return;
          }
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setFocusedKey(null);
          }
        },
      }}
    >
      <ul
        ref={listRef}
        className={cn('m-0 list-none p-0', thread ? THREAD_CLASS : 'divide-y divide-line')}
      >
        {shown.map((row) => (
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- it only notes which row holds focus; the row's own link stays the control
          <li
            key={row.key}
            // Back finds the row by its record's key to give its link focus again (`inspection-return.ts`).
            data-slot="fold-row"
            data-key={row.key ?? undefined}
            className={cn(thread && 'py-1.5 md:py-[5px]')}
            onFocus={() => {
              setFocusedKey(row.key);
            }}
          >
            {row}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <ShowMoreButton
          // A mouse press leaves focus where it is. Otherwise the press
          // blurs a held row (to the page in Safari and Firefox, or out of
          // another day's fold), the row lets go, and the button moves up
          // a row before the click lands. The reveal moves focus after.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          onClick={() => {
            shownWhenPressed.current = shown.length;
            onExpand();
          }}
          // Indented to the titles' left edge: 4 of padding, the 16 dot
          // column, and its 8 gap.
          className="pr-1 pl-7"
        >
          Show {hidden} more
        </ShowMoreButton>
      )}
    </Fold>
  );
}

/**
 * A fold: a trigger row, the Collapsible
 * primitive's 16 chevron, the label, and its count, 44 tall on a phone and 36
 * on desktop, over what it holds. It opens at once, with none of the
 * primitive's height animation or chevron turn. A day's fold
 * holds its rows; the Seeds list's Parked and Settled lanes hold their cards
 * (MMR-725).
 */
export function Fold({
  label,
  count,
  open,
  onOpenChange,
  triggerRef,
  panel,
  section = false,
  children,
}: {
  label: string;
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef?: Ref<HTMLButtonElement>;
  /** Handlers on the panel that holds `children`. */
  panel?: Pick<ComponentProps<typeof CollapsiblePanel>, 'onBlur'>;
  /** A part of a record's page rather than a row of a list: its label is a section heading, its chevron after it. */
  section?: boolean;
  children: ReactNode;
}) {
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
      className="border-line not-first:border-t"
    >
      <CollapsibleTrigger
        ref={triggerRef}
        animated={false}
        chevron={section ? 'end' : 'start'}
        className={
          section
            ? 'min-h-11 w-fit py-0 text-base leading-6 hover:text-ink-bright md:min-h-9'
            : // Like a row: the ring drawn inside, and a fill on hover.
              '-mx-1 min-h-11 w-[calc(100%+0.5rem)] gap-2 px-1 py-0 text-label font-medium text-ink hover:bg-well-800 hover:text-ink-bright focus-visible:-outline-offset-2 md:min-h-9'
        }
      >
        {label}{' '}
        <span className="text-meta font-normal text-ink-dim">{count.toLocaleString('en-US')}</span>
      </CollapsibleTrigger>
      <CollapsiblePanel animated={false} {...panel}>
        {children}
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** Which days' folds are open, and which have shown all their rows, by day key. */
export type FoldsView = { open: string[]; expanded: string[] };

/** A day's fold in a list of days. */
export type FoldDay = {
  /** A stable key, such as the day's date. */
  key: string;
  label: string;
  count: number;
  /** The day's rows, each an element keyed by its record's ID. */
  rows: readonly ReactElement[];
};

/**
 * Days of finished work, newest first; only the latest day starts open. When a
 * new latest day arrives (the day rolls over and a refetch adds it), the folds
 * start over: the new day opens and the others close. `thread` hangs each
 * day's rows on one thread, as a record's timeline does (MMR-728). `ruled`
 * draws a hairline above the first day, closing off what sits above the days,
 * such as the Timeline's composer; with nothing above them, the tab row's own
 * rule is the only one (MMR-847).
 *
 * `kept` starts the folds as a list's history entry left them, `onViewChange`
 * reports which are open and expanded, then clears the view on unmount.
 * `onLeave` hears a plain press on a row's link before navigation (MMR-1017).
 */
export function DayFolds({
  days,
  cap,
  thread = false,
  ruled = false,
  kept,
  onViewChange,
  onLeave,
}: {
  days: readonly FoldDay[];
  cap: number;
  thread?: boolean;
  ruled?: boolean;
  kept?: FoldsView;
  onViewChange?: (view: FoldsView | undefined) => void;
  onLeave?: (from: Element) => void;
}) {
  const latest = days[0]?.key;
  const [openFor, setOpenFor] = useState(latest);
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(kept?.open ?? (latest === undefined ? [] : [latest])),
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(kept?.expanded));
  useEffect(() => {
    onViewChange?.({ expanded: [...expanded], open: [...open] });
  }, [open, expanded, onViewChange]);
  useEffect(() => () => onViewChange?.(undefined), [onViewChange]);
  // Adjusting state while rendering, React's pattern for state derived from a
  // prop: a new latest day resets which folds are open.
  if (openFor !== latest) {
    setOpenFor(latest);
    setOpen(new Set(latest === undefined ? [] : [latest]));
  }
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- it only notes a row's link leaving, in the capture phase before the link navigates; the links stay the controls
    <div
      className={cn('flex flex-col', ruled && 'border-t border-line')}
      onClickCapture={(event) => {
        if (onLeave === undefined || !isPlainClick(event) || !(event.target instanceof Element)) {
          return;
        }
        const link = event.target.closest('[data-slot="fold-row"] a[href]');
        if (link !== null && event.currentTarget.contains(link)) {
          onLeave(link);
        }
      }}
    >
      {days.map((day) => (
        <DayFold
          key={day.key}
          label={day.label}
          count={day.count}
          rows={day.rows}
          cap={cap}
          thread={thread}
          expanded={expanded.has(day.key)}
          onExpand={() => {
            setExpanded((current) => new Set([...current, day.key]));
          }}
          open={open.has(day.key)}
          onOpenChange={(next) => {
            setOpen((current) => {
              const updated = new Set(current);
              if (next) {
                updated.add(day.key);
              } else {
                updated.delete(day.key);
              }
              return updated;
            });
          }}
        />
      ))}
    </div>
  );
}
