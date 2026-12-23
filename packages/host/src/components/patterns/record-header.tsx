import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { flushSync } from 'react-dom';

import { cn } from '../../lib/cn';
import { useMediaQuery } from '../../lib/use-media-query';
import { DRAWER_DESKTOP_QUERY } from '../ui/drawer';
import { FEED_FOCUS_RING } from './feed/link';
import type { FeedLink } from './feed/link';
import { FeedStatusLine } from './feed/status-line';
import { useLeaveFocus } from './leave-focus';
import { WayLink } from './way-link';

/*
 * The record header: what a project, initiative, phase, task, seed, artifact, or
 * delivery is, in one shape. It shows the trail, title, status line, summary
 * clamped to three lines, optional chips, and a delivery's run strip. On
 * desktop the actions sit beside the title while the title keeps at least
 * 440px. They drop 16px below the summary on a phone or when space is tight.
 * Tabs follow the header. Beside the record margin, from 1024 (MMR-980), it
 * has no trail and its summary stops at the reading column.
 */

/** One ancestor in the trail: its name and where it leads. */
export type TrailStep = { label: string; to: FeedLink };

const NO_TRAIL: readonly TrailStep[] = [];

/** The width the title keeps before the actions drop below the summary. */
const TITLE_MIN = 440;
/** The gap between the title and the actions beside it. */
const TITLE_GAP = 24;
/** The gap between two actions. */
const ACTION_GAP = 12;
/** A middle ancestor gives way to this width before the trail folds it into "…". */
const MIDDLE_MIN = 120;

/**
 * A tap target of at least 44 × 44 on a phone and 36 tall on desktop, centred
 * on a short link or text button without moving its text: the box around the
 * text is what you see, the pseudo-element is what you hit.
 */
const HIT_AREA =
  "relative after:absolute after:top-1/2 after:left-1/2 after:h-11 after:w-[max(100%,44px)] after:-translate-1/2 after:content-[''] md:after:h-9 md:after:w-full";

const TRAIL_LINK = cn(
  HIT_AREA,
  'inline-flex min-w-0 rounded-sm text-ink-dim transition-colors hover:text-accent-foreground',
  FEED_FOCUS_RING,
);

/** The first ancestor the fold stands for, once the trail shows it. */
const firstMiddle = (trail: HTMLElement) => trail.querySelector<HTMLElement>('[data-middle]');

/** Whether a trail showing every step squeezes a middle one past its floor, or runs over. */
function trailOverflows(trail: HTMLElement) {
  const squeezed = [...trail.querySelectorAll<HTMLElement>('[data-middle] > span')].some(
    (label) => label.clientWidth + 1 < Math.min(MIDDLE_MIN, label.scrollWidth),
  );
  return squeezed || trail.scrollWidth > trail.clientWidth + 1;
}

/**
 * Whether a desktop trail's middle ancestors have given way past their floor,
 * so the trail folds them. Only a whole trail can be measured, so a folded one
 * unfolds, measures, and folds again in one task, before the next paint. A
 * whole trail measures on every resize and a folded one only when it gains
 * room. Both measure when a web font swaps in and resizes every step but not
 * the trail (MMR-1010), and when its `names` change under it: a record moved to
 * another parent, or a renamed ancestor (MMR-1038).
 */
function useTrailOverflow(trail: RefObject<HTMLElement | null>, measured: boolean, names: string) {
  const [folded, setFolded] = useState(false);
  useLayoutEffect(() => {
    const element = trail.current;
    if (!measured || element === null) {
      return undefined;
    }
    let foldedAt: number | null = null;
    let left = false;
    const measure = () => {
      const width = element.clientWidth;
      if (left || width === 0) {
        return;
      }
      // Measuring removes the fold's button, even when the trail still overflows, and folding
      // removes the middle steps: focus on either goes to what stands in its place.
      const held = element.contains(document.activeElement) ? document.activeElement : null;
      flushSync(() => {
        setFolded(false);
      });
      const overflows = trailOverflows(element);
      foldedAt = overflows ? width : null;
      flushSync(() => {
        setFolded(overflows);
      });
      if (held?.isConnected === false) {
        (element.querySelector('button') ?? firstMiddle(element))?.focus({ preventScroll: true });
      }
    };
    // React cannot flush inside this effect; a microtask still runs before the paint.
    queueMicrotask(measure);
    const { fonts } = document;
    fonts?.addEventListener('loadingdone', measure);
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            if (foldedAt === null || element.clientWidth > foldedAt) {
              measure();
            }
          });
    observer?.observe(element);
    return () => {
      left = true;
      fonts?.removeEventListener('loadingdone', measure);
      observer?.disconnect();
    };
    // `names` is not read: a change of them is what asks for a new measurement.
    // oxlint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [trail, measured, names]);
  return measured && folded;
}

function TrailSeparator() {
  return (
    <span aria-hidden className="shrink-0 text-ink-faint">
      /
    </span>
  );
}

/**
 * One place in the trail and what stands in it. A place that goes, as when a
 * record moves up a level, hands the focus it held to the trail's parent.
 */
function TrailPlace({
  trail,
  children,
}: {
  trail: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const place = useRef<HTMLSpanElement>(null);
  useLeaveFocus(place, {
    finalFocus: () => [...(trail.current?.querySelectorAll('a') ?? [])].at(-1) ?? null,
  });
  return (
    <span ref={place} className="contents">
      {children}
    </span>
  );
}

/**
 * How the project step gives way. While middle steps show, it holds: they give
 * way and fold first. Beside the parent alone it truncates first: its basis is
 * 120px, capped at its own width, so it starts at whichever is less, grows
 * back toward its whole name while the line has room, and never shrinks below
 * that start, leaving only the parent to shrink once it alone overflows. An
 * expanded trail wraps, so the project truncates only when it alone overflows
 * its line.
 */
function projectStep(middlesShown: boolean, expanded: boolean) {
  if (expanded) {
    return 'shrink';
  }
  return middlesShown ? 'shrink-0' : 'max-w-max shrink-0 grow basis-[120px]';
}

/**
 * The trail of ancestors, outermost first, in one dim line with no type labels.
 * On a phone the ones between the project and the parent fold into "…"; on
 * desktop they give way first, each to 120px, then fold. Beside the parent
 * alone, the project truncates first, to 120px. The parent keeps its whole
 * name until it alone overflows. "…" shows the folded ones and hands the focus
 * to the first of them.
 */
function RecordTrail({ steps }: { steps: readonly TrailStep[] }) {
  const desktop = useMediaQuery(DRAWER_DESKTOP_QUERY);
  const [expanded, setExpanded] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const middles = steps.length - 2;
  const names = steps.map((step) => step.label).join('\n');
  const overflowing = useTrailOverflow(nav, desktop && middles > 0 && !expanded, names);
  const folded = middles > 0 && !expanded && (!desktop || overflowing);
  const first = steps[0];
  const last = steps.at(-1);
  const shown = folded && first !== undefined && last !== undefined ? [first, last] : steps;
  return (
    <nav
      ref={nav}
      aria-label="Ancestors"
      className={cn(
        'col-span-full mb-2 flex min-w-0 items-center gap-2 text-meta whitespace-nowrap text-ink-dim',
        // A wrapped line sits a tap target's height below the last (20 of
        // text and 24 of gap make 44; 36 from md), so each step's target is
        // its own rather than overlapping the next line's.
        expanded && 'flex-wrap gap-y-6 md:gap-y-4',
      )}
    >
      {shown.map((step, index) => {
        const middle = index > 0 && index < shown.length - 1;
        const parent = index === shown.length - 1 && index > 0;
        // Keyed by its place, not its record, so an ancestor that replaces another keeps the focus.
        const place = parent ? 'parent' : `step-${String(index)}`;
        return (
          <TrailPlace key={place} trail={nav}>
            {index > 0 && <TrailSeparator />}
            {folded && parent && (
              <>
                <button
                  type="button"
                  aria-label={`Show ${String(middles)} more ${middles === 1 ? 'ancestor' : 'ancestors'}`}
                  onClick={() => {
                    // The button leaves with the fold, so the focus goes to the first step it showed.
                    flushSync(() => {
                      setExpanded(true);
                    });
                    if (nav.current !== null) {
                      firstMiddle(nav.current)?.focus();
                    }
                  }}
                  className={cn(HIT_AREA, 'shrink-0 rounded-sm text-ink-dim', FEED_FOCUS_RING)}
                >
                  …
                </button>
                <TrailSeparator />
              </>
            )}
            <WayLink
              link={step.to}
              data-middle={middle ? '' : undefined}
              className={cn(
                TRAIL_LINK,
                index === 0 && projectStep(middles > 0 && !folded, expanded),
                middle && 'shrink',
                // A sliver of shrink would already ellipsize the parent, so it
                // holds while a middle step can still give way.
                parent && (middles > 0 && !folded && !expanded ? 'shrink-0' : 'shrink'),
              )}
            >
              <span className="truncate">{step.label}</span>
            </WayLink>
          </TrailPlace>
        );
      })}
    </nav>
  );
}

/** The summary, clamped to three lines, with "more" when it runs past them. */
function RecordSummary({ text, reading }: { text: string; reading: boolean }) {
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);
  const body = useRef<HTMLParagraphElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const element = body.current;
    if (element === null || open) {
      return undefined;
    }
    const measure = () => {
      setClamped(element.scrollHeight > element.clientHeight + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [open]);
  return (
    <div className="col-span-full mt-3 flex flex-col items-start">
      <p
        id={id}
        ref={body}
        className={cn(
          'text-body text-pretty wrap-anywhere whitespace-pre-line text-ink',
          // Beside a margin it stops where the reading column stops: the margin and its 48 gap are 288.
          reading ? 'max-w-[min(70ch,calc(100%-288px))]' : 'max-w-[70ch]',
          !open && 'line-clamp-3',
        )}
      >
        {text}
      </p>
      {(clamped || open) && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            setOpen((now) => !now);
          }}
          className={cn(
            HIT_AREA,
            'mt-1 rounded-sm text-label font-medium text-accent-foreground hover:underline',
            FEED_FOCUS_RING,
          )}
        >
          {open ? 'less' : 'more'}
        </button>
      )}
    </div>
  );
}

/**
 * Whether the actions fit beside the title with the title keeping 440px. Only
 * on desktop; a header with no layout (a DOM without one) keeps them below.
 */
function useActionsBeside(
  header: RefObject<HTMLElement | null>,
  actions: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const [beside, setBeside] = useState(false);
  useLayoutEffect(() => {
    const element = header.current;
    if (!enabled || element === null) {
      return undefined;
    }
    let needed = 0;
    const measure = () => {
      const group = actions.current;
      if (group !== null) {
        const children = [...group.children];
        const total = children.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0);
        needed = total + ACTION_GAP * Math.max(0, children.length - 1);
      }
      setBeside(needed > 0 && element.clientWidth >= TITLE_MIN + TITLE_GAP + needed);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (actions.current !== null) {
      observer.observe(actions.current);
    }
    return () => {
      observer.disconnect();
    };
  }, [header, actions, enabled]);
  return enabled && beside;
}

/** A record page's title: the record title, at its desktop size from 768. */
export const RECORD_TITLE_CLASS =
  'min-w-0 text-dossier leading-6 font-bold tracking-[-0.01em] text-pretty wrap-anywhere text-ink-bright md:text-header md:leading-7';

/**
 * A view's heading while its record has not arrived, where the sidebar names
 * the record. Once it arrives, `RecordHeader`'s
 * `view` takes over with the record's actions.
 */
export function ViewHeader({ title }: { title: string }) {
  return (
    <header>
      <h1 className={RECORD_TITLE_CLASS}>{title}</h1>
    </header>
  );
}

export function RecordHeader({
  trail = NO_TRAIL,
  title,
  status,
  type,
  recordId,
  summary,
  chips,
  strip,
  actions,
  view,
  margin = false,
  className,
}: {
  /** The record's ancestors, outermost first, ending with its parent; none for a project. */
  trail?: readonly TrailStep[];
  title: string;
  /** The status: a dot in its hue, then its word in bright ink. */
  status: ReactNode;
  /** The record's type in words ("Task", "Project"). */
  type: string;
  recordId: string;
  summary?: string | null;
  /** Chips about the record that sit with its summary (a task's grooming state). */
  chips?: ReactNode;
  /** A run's strip (`RunStrip`), 12 under what is above it and 16 over the actions below. */
  strip?: ReactNode;
  /** The main action, then More. */
  actions?: ReactNode;
  /**
   * A view's name ("Tasks") heading the page in place of the record's title,
   * trail, status line, summary, chips, and strip, where the sidebar names the
   * record. Only beside the sidebar, so only on
   * desktop: the actions sit beside it.
   */
  view?: string | undefined;
  /**
   * The record reads beside its margin (`RecordMargin`, from 1024): no trail, since the
   * sidebar beside the page names the
   * project and rings the container, and the summary stops at the reading
   * column's edge rather than running over the margin.
   */
  margin?: boolean;
  className?: string;
}) {
  const desktop = useMediaQuery(DRAWER_DESKTOP_QUERY);
  const header = useRef<HTMLElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const viewed = view !== undefined;
  const measured = useActionsBeside(header, group, desktop && !viewed && actions !== undefined);
  const beside = viewed ? actions !== undefined : measured;
  const text = viewed ? '' : (summary?.trim() ?? '');
  const steps = viewed || margin ? NO_TRAIL : trail;
  // One action subtree, last in reading order and placed by the grid, so a
  // change of place, or between the record's head and a view's, keeps an open
  // sheet. Beside the title it takes the second column of the title's row;
  // the 36px buttons centre on the title's 28px first line and lend the row
  // only those 28, so the status line stays 8 below the title.
  return (
    <header
      ref={header}
      className={cn(
        'grid min-w-0 items-start',
        beside ? 'grid-cols-[minmax(0,1fr)_auto] gap-x-6' : 'grid-cols-1',
        className,
      )}
    >
      {steps.length > 0 && <RecordTrail steps={steps} />}
      <h1 className={RECORD_TITLE_CLASS}>{view ?? title}</h1>
      {!viewed && (
        <FeedStatusLine
          className="col-span-full mt-2"
          lead={status}
          type={type}
          recordId={recordId}
        />
      )}
      {/* Keyed by the text, so a new summary measures its own clamp afresh. */}
      {text !== '' && <RecordSummary key={text} text={text} reading={margin} />}
      {!viewed && chips !== undefined && chips !== null && (
        <div className="col-span-full mt-2 flex flex-wrap items-center gap-1">{chips}</div>
      )}
      {!viewed && strip !== undefined && strip !== null && (
        <div className="col-span-full mt-3">{strip}</div>
      )}
      {actions !== undefined && (
        <div
          ref={group}
          data-slot="record-actions"
          data-beside={beside ? '' : undefined}
          className={cn(
            'flex flex-wrap items-center gap-3',
            !beside && 'mt-4',
            beside && 'col-start-2 -my-1',
            beside && (steps.length > 0 ? 'row-start-2' : 'row-start-1'),
          )}
        >
          {actions}
        </div>
      )}
    </header>
  );
}
