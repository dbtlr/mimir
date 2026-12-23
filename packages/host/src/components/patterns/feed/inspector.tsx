import { Link } from '@tanstack/react-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react';

import { cn } from '../../../lib/cn';
import { useFocusHandoff } from '../../../lib/focus-main';
import { isPlainClick } from '../../../lib/plain-click';
import { HELD_OUTLINE } from '../../ui/action-button';
import { cardVariants } from '../../ui/card';
import { IconButton } from '../../ui/icon-button';
import { CloseIcon, PanelIcon } from '../../ui/icons';
import { CONTINUES_FOOT } from '../scroll-cue';
import { nextAfterRemoval } from './inspection-advance';
import { FEED_FOCUS_RING, FEED_LINK_TEXT } from './link';
import { PreviewFrame } from './preview-panel';
import type { Preview } from './preview-panel';
import { FeedStatusLine } from './status-line';

/*
 * The desktop inspector: a feed table's
 * selected row, read beside the list in a panel that is not modal. A single
 * press on a row selects it and shows it there; a press on another row
 * switches it in place. Nothing goes inert, focus stays where the press left
 * it, and the panel reads its task's record as the drawer preview does.
 * Escape, Close or the toolbar's toggle puts it away and keeps the selection
 * by key, so the toggle shows the same row again. ↑ and ↓ move the
 * selection, and a write from the panel that removes its row moves the
 * selection to the next row. The feature opens a row's full record when
 * asked; the view it leaves is kept for Back (`inspection-return.ts`). The
 * list page places it: beside the table from 44.5rem of list, over the list's
 * right edge below that (`styles.css`, the desktop Tasks workspace). A phone
 * keeps the preview sheet (`FeedPreview`).
 */

/** What a row reads of its feed's inspection, and what it asks of it. */
type InspectionRows = {
  selected: string | null;
  shown: string | null;
  /** Takes focus from a removed row or panel while the desktop toolbar remains mounted. */
  toggleRef: RefObject<HTMLButtonElement | null>;
  select: (key: string) => void;
  /** Move the selection a row up or down from `from`, focusing it; false when there is no row there. */
  move: (from: string, step: 1 | -1) => boolean;
  /** Open a row's full record, from the control `from` (MMR-973); `double` for a double press, whose first press selected it. */
  open: (key: string, from: Element, double: boolean) => void;
  /** A row's or the panel's link is about to leave the list, from the control `from`. */
  leave: (from: Element) => void;
};

const InspectionContext = createContext<InspectionRows | null>(null);

/** The rows' and toolbar's handle on a feed's inspection, from `useFeedInspection`. */
export type FeedInspection = InspectionRows & {
  /** Put the panel away, keeping the selection; `refocus` returns focus to the selected row. */
  close: (refocus: boolean) => void;
  /** Show the selection, or the first row when nothing listed is selected; or put the panel away. */
  toggle: () => void;
  /**
   * A write to the row `key` is being sent from the panel (MMR-976). Until it
   * settles the panel keeps showing that row, even once the row has left the
   * list. Call what it returns with whether the write succeeded.
   */
  sent: (key: string) => (succeeded: boolean) => void;
};

/** The selection and whether the panel is open, as a list keeps them for Back. */
export type InspectionView = { selected: string | null; open: boolean };

/** What a feed does when a row is opened in full or a link leaves the list. */
export type InspectionOptions = {
  /** The view to start from: the one the list's history entry kept. */
  initial?: InspectionView;
  /** Open the row's full record, once; `view` is the inspection as it was left. */
  onOpen?: (key: string, from: Element, view: InspectionView) => void;
  /** A link of a row or the panel leaves the list; keep `view` for Back. */
  onLeave?: (from: Element, view: InspectionView) => void;
  /**
   * When the rows on screen were read, and when the newest read of them
   * landed (MMR-976). A write that succeeded waits until the rows on screen
   * are at least as new as the read that landed with it, then keeps its row
   * or moves the selection on. Without them a write never moves it.
   */
  listedAt?: number;
  freshAt?: () => number;
  /** Whether the panel must stay on a row that has left the list, as while it holds unsent words. */
  keeps?: (key: string) => boolean;
  /** The view's filters, sort and search; a change while a write is pending cancels its advance. */
  scope?: string;
};

/** A write sent from the panel: its row, the rows' order and the view at the send, and, once it succeeded, how new a read must be to judge it. */
type Landing = {
  acted: string;
  order: readonly string[];
  scope: string | undefined;
  freshAt: number | null;
};

const ROW = '[data-slot="feed-table-row"]';

/** A press that asks for a new tab: Ctrl or Cmd with the primary button. */
export function isNewTabPress(event: MouseEvent | ReactMouseEvent): boolean {
  return event.button === 0 && (event.metaKey || event.ctrlKey);
}

/** A row's own press target, found by its key. */
function rowTarget(key: string): HTMLElement | null {
  for (const row of document.querySelectorAll<HTMLElement>(ROW)) {
    if (row.dataset.key === key) {
      return row.querySelector<HTMLElement>('[data-slot="feed-table-target"]');
    }
  }
  return null;
}

/** An Escape the inspector leaves alone: one a text field, a menu or a dialog handles itself. */
function handledElsewhere(event: KeyboardEvent): boolean {
  const { target } = event;
  return (
    event.defaultPrevented ||
    (target instanceof Element &&
      target.closest(
        'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
      ) !== null)
  );
}

/**
 * A feed's inspection, over `keys`, its rows' keys in list order. The
 * selection is a key, not a position, so a sort, a filter or a refetch that
 * moves the row keeps it; while the selected row is not listed, the panel
 * shows nothing, and it shows the row again once it is, except that a write
 * sent from the panel (`sent`) holds its row there until the write settles,
 * and so does a row the feed `keeps`.
 * After it succeeds the selection stays while the row is listed, or moves to
 * the row that followed it at the send (MMR-976). ↑ and ↓ on a row move
 * the selection by key and update an open panel, leaving a closed one closed
 * (MMR-973). `enabled` is whether the table shows (from 768): on a phone
 * nothing is shown and Escape is left to the page, and the panel returns with
 * the table.
 */
export function useFeedInspection(
  keys: readonly string[],
  enabled: boolean,
  options: InspectionOptions = {},
): FeedInspection {
  const [selected, setSelected] = useState<string | null>(options.initial?.selected ?? null);
  const [open, setOpen] = useState(options.initial?.open ?? false);
  const [landing, setLanding] = useState<Landing | null>(null);
  // Another selection or a view change while a write is pending cancels its advance, even
  // once undone.
  if (landing !== null && (landing.acted !== selected || landing.scope !== options.scope)) {
    setLanding(null);
  }
  const toggleRef = useRef<HTMLButtonElement>(null);
  // A write sent from the panel holds its row there until it settles.
  const holding = landing !== null && landing.acted === selected && landing.scope === options.scope;
  const listed =
    selected !== null && (holding || keys.includes(selected) || options.keeps?.(selected) === true);
  const shown = enabled && open && listed ? selected : null;
  const first = keys[0];
  // A filter can hide the panel while we remember its task. A new gesture
  // inherits only the panel state the user can see.
  const latest = useRef({ keys, options, view: { open: shown !== null, selected } });
  useLayoutEffect(() => {
    latest.current = { keys, options, view: { open: shown !== null, selected } };
  });

  // Whether the panel was open before the last press selected a row: a double press's first press
  // opens it, and the list kept for Back is the one the double press began on.
  const openBeforePress = useRef(open);
  const select = useCallback((key: string) => {
    openBeforePress.current = latest.current.view.open;
    setSelected(key);
    setOpen(true);
  }, []);

  const move = useCallback((from: string, step: 1 | -1) => {
    const order = latest.current.keys;
    const at = order.indexOf(from);
    const next = at === -1 ? undefined : order[at + step];
    if (next === undefined) {
      return false;
    }
    setOpen(latest.current.view.open);
    setSelected(next);
    const target = rowTarget(next);
    target?.focus({ preventScroll: true });
    target?.closest(ROW)?.scrollIntoView({ block: 'nearest' });
    return true;
  }, []);

  const openRecord = useCallback((key: string, from: Element, double: boolean) => {
    const { view } = latest.current;
    latest.current.options.onOpen?.(
      key,
      from,
      double ? { open: openBeforePress.current, selected: key } : view,
    );
  }, []);

  const leave = useCallback((from: Element) => {
    latest.current.options.onLeave?.(from, latest.current.view);
  }, []);

  const close = useCallback(
    (refocus: boolean) => {
      setOpen(false);
      if (refocus) {
        // Explicit close returns to the row. The panel hands off its own focus on removal.
        const row = selected === null ? null : rowTarget(selected);
        (row ?? toggleRef.current)?.focus({ preventScroll: true });
      }
    },
    [selected],
  );

  const toggle = useCallback(() => {
    if (shown !== null) {
      close(true);
    } else if (listed) {
      setOpen(true);
    } else if (first !== undefined) {
      select(first);
    }
  }, [close, first, listed, select, shown]);

  const sent = useCallback((key: string) => {
    const sending: Landing = {
      acted: key,
      freshAt: null,
      // A copy of its own, by which its settling is told from another's.
      order: [...latest.current.keys],
      scope: latest.current.options.scope,
    };
    setLanding(sending);
    return (succeeded: boolean) => {
      const freshAt = latest.current.options.freshAt;
      setLanding((now) => {
        if (now?.acted !== key || now.order !== sending.order) {
          return now;
        }
        return succeeded && freshAt !== undefined ? { ...now, freshAt: freshAt() } : null;
      });
    };
  }, []);

  // A write that succeeded is judged once the rows on screen are as new as its read: its row
  // stays selected while listed, or the selection moves on.
  const [moved, setMoved] = useState<{ to: string | null; seq: number } | null>(null);
  if (landing !== null && landing.freshAt !== null && (options.listedAt ?? 0) >= landing.freshAt) {
    setLanding(null);
    if (!keys.includes(landing.acted)) {
      const next = nextAfterRemoval(landing.order, landing.acted, keys);
      setSelected(next);
      if (next === null) {
        setOpen(false);
      }
      setMoved({ seq: (moved?.seq ?? 0) + 1, to: next });
    }
  }

  // Focus follows a move only when it would otherwise be lost: it was in the panel or its
  // dialog, which the move replaced, or on the row that left. Focus moved elsewhere stays.
  const focusedMove = useRef(0);
  useLayoutEffect(() => {
    if (moved === null || focusedMove.current === moved.seq) {
      return;
    }
    focusedMove.current = moved.seq;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) {
      return;
    }
    if (moved.to === null) {
      toggleRef.current?.focus({ preventScroll: true });
      return;
    }
    const target = rowTarget(moved.to);
    target?.focus({ preventScroll: true });
    target?.closest(ROW)?.scrollIntoView({ block: 'nearest' });
  }, [moved]);

  useEffect(() => {
    if (shown === null) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || handledElsewhere(event)) {
        return;
      }
      event.preventDefault();
      close(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [close, shown]);

  return {
    close,
    leave,
    move,
    open: openRecord,
    select,
    selected,
    sent,
    shown,
    toggle,
    toggleRef,
  };
}

/** The rows of a feed under its inspection. */
export function FeedInspectionRows({
  inspection,
  children,
}: {
  inspection: FeedInspection;
  children: ReactNode;
}) {
  const { selected, shown, select, move, open, leave, toggleRef } = inspection;
  const value = useMemo(
    () => ({ leave, move, open, select, selected, shown, toggleRef }),
    [leave, move, open, select, selected, shown, toggleRef],
  );
  return <InspectionContext.Provider value={value}>{children}</InspectionContext.Provider>;
}

/** A row's part in its feed's inspection: whether it is selected, whether the panel shows it, and what it asks of it. */
export function useInspectedRow(key: string): {
  rowRef: RefObject<HTMLLIElement | null>;
  selected: boolean;
  shown: boolean;
  select: () => void;
  move: (step: 1 | -1) => boolean;
  open: (from: Element, double: boolean) => void;
  leave: (from: Element) => void;
} {
  const state = useContext(InspectionContext);
  if (state === null) {
    throw new Error('A feed table row is inspected, so it sits inside FeedInspectionRows.');
  }
  const { selected, shown, select, move, open, leave, toggleRef } = state;
  const rowRef = useRef<HTMLLIElement>(null);
  useFocusHandoff({ block: rowRef, to: toggleRef });
  return {
    leave,
    move: (step) => move(key, step),
    open: (from, double) => {
      open(key, from, double);
    },
    rowRef,
    select: () => {
      select(key);
    },
    selected: selected === key,
    shown: shown === key,
  };
}

/** A link inside a row: it tells the feed's inspection the list is being left, so it is kept for Back. */
export function useInspectionLeave(): (from: Element) => void {
  const state = useContext(InspectionContext);
  if (state === null) {
    throw new Error('A feed table link sits in a row, so inside FeedInspectionRows.');
  }
  return state.leave;
}

/**
 * The toolbar's toggle, which shows and hides the inspector: a 36 outline
 * square that takes the chips' selected treatment, the accent wash and edge,
 * while the panel shows.
 */
export function InspectorToggle({
  inspection,
  disabled = false,
}: {
  inspection: FeedInspection;
  disabled?: boolean;
}) {
  return (
    <IconButton
      ref={inspection.toggleRef}
      variant="pageOutline"
      aria-label="Inspector"
      aria-pressed={inspection.shown !== null}
      aria-disabled={disabled}
      onClick={disabled ? undefined : inspection.toggle}
      className={cn(TOOLBAR_PRESSED, disabled && HELD_OUTLINE)}
    >
      <PanelIcon className="size-4.5" />
    </IconButton>
  );
}

/** A toolbar square's pressed state: the selected chip's wash, edge and foreground. */
export const TOOLBAR_PRESSED =
  'aria-pressed:bg-accent/12 aria-pressed:text-accent-foreground aria-pressed:inset-ring-accent aria-pressed:hover:bg-accent/18';

/** The room the split's panel leaves under itself, in px: the page's 16 above and below it. */
const PANEL_GAP = 16;

/** The nearest ancestor that scrolls, whose scrolling moves the panel until it sticks. */
function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let at = element.parentElement; at !== null; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return at;
    }
  }
  return null;
}

/** Where the scroller's own content ends, in view coordinates: its in-flow children's lowest edge. */
function contentBottom(scroller: HTMLElement): number {
  let bottom = -Infinity;
  for (const child of scroller.children) {
    bottom = Math.max(bottom, child.getBoundingClientRect().bottom);
  }
  return bottom;
}

/** The overlay slot's place in the page's scroller, in view coordinates, and the least the panel needs. */
export type OverlayRoom = {
  /** The visible scroller's top and bottom. */
  top: number;
  bottom: number;
  /** How far the scroller has scrolled. */
  scrollTop: number;
  /** The slot's top where it rests in the list, before any lift. */
  slotTop: number;
  /** The panel's least useful height: its bar, the body's least and its footer. */
  least: number;
};

/**
 * The overlay panel's height and how far its slot lifts (DESIGN.md, Desktop
 * Tasks, Short window; MMR-1015). Level with the list, the panel runs from its
 * top, or the scroller's once the list scrolls past it, to the scroller's
 * bottom. When the room below the toolbar at the page's top is less than the
 * panel's least, the slot lifts to the top of the scroller's content, so the
 * panel sticks at the top of the visible scroller and fills it, whatever the
 * scroll. The room is weighed at the page's top, so scrolling never flips the
 * panel between the two places, and opening it scrolls nothing.
 */
export function overlayFit({ top, bottom, scrollTop, slotTop, least }: OverlayRoom): {
  height: number;
  lift: number;
} {
  const restingTop = slotTop + scrollTop;
  if (bottom - restingTop < least) {
    return { height: Math.max(Math.floor(bottom - top), 0), lift: Math.max(restingTop - top, 0) };
  }
  return { height: Math.max(Math.floor(bottom - Math.max(top, slotTop)), 0), lift: 0 };
}

/** The pinned bar, in rem: its 36 Close and 8 above and below (52); its 1px rule is added apart. */
const BAR_REM = 3.25;
/** The body's least view, in rem: its padding and two 25 lines of the lead (86). */
const BODY_LEAST_REM = 5.375;
/** The scroller's floor beside a footer, in rem: the panel's `min-h-24` (96), above the body's least. */
const SCROLLER_FLOOR_REM = 6;

/**
 * The panel's least useful height, in px: the bar and its rule, the body's
 * least, or the scroller's floor beside a footer, and the footer, if any.
 */
function leastOf(panel: HTMLElement): number {
  const parsed = Number.parseFloat(getComputedStyle(panel.ownerDocument.documentElement).fontSize);
  const rem = Number.isNaN(parsed) ? 16 : parsed;
  const footer = panel.querySelector<HTMLElement>('[data-slot="inspector-actions"]');
  if (footer === null) {
    return (BAR_REM + BODY_LEAST_REM) * rem + 1;
  }
  return (BAR_REM + SCROLLER_FLOOR_REM) * rem + 1 + footer.offsetHeight;
}

/**
 * Fits the panel to the page's scroller, which ends above the version
 * footer. Beside the list (the split) the panel keeps its content's height,
 * capped at the room between its top and the scroller's bottom, less the
 * page's 16; at rest it starts level with the toolbar, lower than where it
 * sticks, so a CSS cap alone would let its body run under a short window's
 * bottom. Over the list (the overlay, whose slot is absolute) the panel
 * reaches the scroller's bottom however short the list, and its slot runs to
 * the end of the page's content, so the panel rests there at the end of a
 * long list too; when the room below the toolbar is too short, the slot lifts
 * so the panel fills the visible scroller (`overlayFit`). Each row the panel
 * shows (`shown`) mounts its own footer, so the fit runs again and watches the
 * new one. Returns the panel's ref.
 */
function useFitToScroller(shown: string, hasActions: boolean): RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    const slot = panel?.parentElement;
    if (panel === null || panel === undefined || slot === null || slot === undefined) {
      return undefined;
    }
    const scroller = scrollerOf(panel);
    let frame = 0;
    let lift = 0;
    const fit = () => {
      frame = 0;
      const top = scroller?.getBoundingClientRect().top ?? 0;
      const bottom =
        scroller?.getBoundingClientRect().bottom ??
        window.visualViewport?.height ??
        window.innerHeight;
      if (getComputedStyle(slot).position === 'absolute') {
        // Where the slot rests in the list: its top, less the lift this fit gave it.
        const slotTop = slot.getBoundingClientRect().top + lift;
        const end = scroller === null ? bottom : Math.max(contentBottom(scroller), bottom);
        const fitted = overlayFit({
          bottom,
          least: leastOf(panel),
          scrollTop: scroller?.scrollTop ?? 0,
          slotTop,
          top,
        });
        lift = fitted.lift;
        slot.style.setProperty('--inspector-lift', `${String(lift)}px`);
        slot.style.setProperty(
          '--inspector-reach',
          `${String(Math.floor(end - slotTop + lift))}px`,
        );
        panel.style.maxHeight = '';
        panel.style.height = `${String(fitted.height)}px`;
      } else {
        lift = 0;
        slot.style.removeProperty('--inspector-lift');
        slot.style.removeProperty('--inspector-reach');
        panel.style.height = '';
        panel.style.maxHeight = `${String(Math.max(bottom - panel.getBoundingClientRect().top - PANEL_GAP, 0))}px`;
      }
    };
    const schedule = () => {
      if (frame === 0) {
        frame = requestAnimationFrame(fit);
      }
    };
    fit();
    // The list changing under the panel (a filter, a refetch, Show more) moves the content's end.
    const resized = new ResizeObserver(schedule);
    for (const child of scroller?.children ?? []) {
      resized.observe(child);
    }
    // The footer's height sets the panel's least view.
    const footer = panel.querySelector('[data-slot="inspector-actions"]');
    if (footer !== null) {
      resized.observe(footer);
    }
    scroller?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      slot.style.removeProperty('--inspector-lift');
      resized.disconnect();
      scroller?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
    // Another row, or actions arriving, mounts a new footer: fit again and watch that one.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [shown, hasActions]);
  return ref;
}

/**
 * The inspector's footer: the task's actions in
 * two equal columns on `well-850`, pinned under the scrolling content. While
 * the content continues below, its top edge takes the upward shadow and the
 * brighter line; at the end only the `line` hairline remains. Under a pinned
 * reply it reads as one footer with it, 16 below the help. A reply's button
 * takes the row's room beside More, which keeps its own width.
 */
function InspectorActions({
  continues,
  reply,
  replyPinned,
  children,
}: {
  continues: boolean;
  reply: boolean;
  replyPinned: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="inspector-actions"
      data-continues={continues && !replyPinned ? '' : undefined}
      className={cn(
        'relative z-10 grid shrink-0 gap-3 bg-well-850 px-4 pb-3',
        reply ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-2',
        // As tall in both, or unpinning would make room to pin again (PreviewContent's footer).
        replyPinned ? 'pt-[13px]' : 'border-t border-line pt-3',
        CONTINUES_FOOT,
      )}
    >
      {children}
    </div>
  );
}

/**
 * The inspector's panel: the preview's status line with the plain ID, Open
 * task (or `openLabel`) and Close in its header, the title and where the task
 * sits or the item's chips under it,
 * then the preview's blocks, which scroll while the header stays, and the
 * task's `actions` pinned below them. It is a complementary region named by
 * its title, so the list beside it stays the page's main content. When the
 * header would crowd the body (a large text size in a short window), a bar
 * pinned at the top keeps the plain ID, Open task and Close, and the status,
 * title and where it sits scroll with the body between the bar and the
 * actions. A panel too short even for that
 * scrolls as a whole, so Close and every action stay reachable.
 */
export function FeedInspectorPanel({
  preview,
  context,
  chips,
  openLabel = 'Open task',
  shownKey,
  toggleRef,
  actions,
  onClose,
  onLeave,
}: {
  preview: Preview;
  /** Where the item sits, under its title ("In Push Notifications"). */
  context?: string;
  /** The chips under the title, 8 below it, 4 apart: a seed's kind and where it was filed from (MMR-978). */
  chips?: ReactNode;
  /** The header's link to the full record, by the item's kind: "Open task", "Open seed". */
  openLabel?: string;
  /** Which row the panel shows; each mounts its content afresh, so a read for another row never shows here. */
  shownKey: string;
  toggleRef: FeedInspection['toggleRef'];
  /** The task's actions, in the footer's reading order; none leaves the footer out. */
  actions?: ReactNode;
  onClose: () => void;
  /** Open task is about to leave the list, from the link `from`; a modified press opens a new tab and leaves nothing. */
  onLeave?: (from: Element) => void;
}) {
  const titleId = useId();
  const hasActions = actions !== undefined && actions !== null && actions !== false;
  const ref = useFitToScroller(shownKey, hasActions);
  useFocusHandoff({ block: ref, to: toggleRef });
  const openLink = (
    <Link
      {...preview.open}
      onClick={(event) => {
        if (isPlainClick(event)) {
          onLeave?.(event.currentTarget);
        }
      }}
      aria-label={preview.id === undefined ? undefined : `${openLabel} ${preview.id}`}
      data-bar-control="open"
      className={cn(
        'inline-flex min-h-9 items-center rounded-md px-1 text-label font-semibold whitespace-nowrap',
        FEED_LINK_TEXT,
        FEED_FOCUS_RING,
      )}
    >
      {openLabel}
    </Link>
  );
  const closeButton = (bar: boolean) => (
    <IconButton
      aria-label="Close inspector"
      data-bar-control="close"
      onClick={() => onClose()}
      // The bar keeps its 36 target at any text size, so it stays 52 tall (MMR-1015).
      className={bar ? 'size-9 rounded-md' : undefined}
    >
      <CloseIcon className="size-4.5" />
    </IconButton>
  );
  const title = (
    <h2
      id={titleId}
      className="m-0 mt-1 pr-1.5 text-dossier leading-6 font-semibold text-pretty text-ink-bright wrap-anywhere"
    >
      {preview.title}
    </h2>
  );
  const chipRow = chips !== undefined && (
    <div data-slot="inspector-chips" className="mt-2 flex flex-wrap gap-1">
      {chips}
    </div>
  );
  return (
    <aside
      ref={ref}
      aria-labelledby={titleId}
      data-slot="feed-inspector"
      className={cn(
        cardVariants(),
        'feed-inspector flex flex-col',
        hasActions ? 'overflow-y-auto overscroll-contain' : 'overflow-hidden',
      )}
    >
      <PreviewFrame
        key={shownKey}
        compact
        preview={preview}
        scrollerClassName={hasActions ? 'min-h-24' : undefined}
        renderFooter={(continues, replyPinned) =>
          hasActions ? (
            <InspectorActions
              continues={continues}
              reply={preview.reply !== undefined && preview.reply.kept !== true}
              replyPinned={replyPinned}
            >
              {actions}
            </InspectorActions>
          ) : (
            continues && (
              <div
                aria-hidden="true"
                data-slot="inspector-overflow"
                className="pointer-events-none absolute inset-x-0 bottom-0 z-10 border-t border-ink-ghost elevation-edge-up light:border-line-bright"
              />
            )
          )
        }
        headerClassName="pt-2.5 pr-2.5 pb-3.5 pl-4"
        header={
          <>
            {/* Open task and Close wrap under the status line when a large text size leaves no room beside it. */}
            <div className="flex flex-wrap items-center justify-end gap-x-2">
              <FeedStatusLine
                lead={preview.lead}
                recordId={preview.id}
                className="min-w-0 flex-[1_1_8rem] items-center leading-5"
              />
              <span className="flex shrink-0 items-center gap-2">
                {openLink}
                {closeButton(false)}
              </span>
            </div>
            {title}
            {context !== undefined && (
              <p className="m-0 mt-0.5 text-meta text-ink-dim">{context}</p>
            )}
            {chipRow}
          </>
        }
        crowded={{
          bar: (
            <>
              <span
                data-slot="inspector-id"
                className="min-w-0 flex-1 font-mono text-meta text-ink-dim wrap-anywhere"
              >
                {preview.id}
              </span>
              {openLink}
              {closeButton(true)}
            </>
          ),
          className: 'p-4',
          header: (
            <>
              <FeedStatusLine lead={preview.lead} className="leading-5" />
              {title}
              {context !== undefined && (
                <p className="m-0 mt-2 text-meta text-ink-dim">{context}</p>
              )}
              {chipRow}
            </>
          ),
        }}
      />
    </aside>
  );
}
