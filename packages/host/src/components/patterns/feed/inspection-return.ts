import { useRouter, useRouterState } from '@tanstack/react-router';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import type { FoldsView } from './day-fold';

/*
 * Back to a desktop feed (ADR 0050, MMR-973 refinement). When a row's or the
 * inspector's own control leaves the list for a record, the list keeps its
 * view in its own history entry's state, as a walkthrough's opener keeps its
 * mark (`lib/walkthrough-mark.ts`): the selected key, whether the inspector
 * was open, the page's scroll, the Show more windows, the day folds it had
 * opened and expanded (MMR-1017) and the control focus goes back to. It is written once, as the list is left, by replacing the
 * current entry, so moving the selection adds no history. Back to that entry
 * restores the view once the rows show; any other visit to the list, even at
 * the same address, is a fresh entry and starts clean. A filter, a sort or a
 * search replaces the entry without it, since the view it kept is gone.
 */

const STATE_KEY = 'feedReturn';

/** Where focus goes back to: a control of a row, by its key, or of the inspector, by its place in document order. */
export type ReturnFocus =
  | { within: 'row'; key: string; index: number }
  | { within: 'inspector'; index: number };

/** What a list's history entry keeps for Back. */
export type FeedReturn = {
  /** The selected row's key, or null for none. */
  selected: string | null;
  /** Whether the inspector was open. */
  open: boolean;
  /** How many Show more windows the list had shown. */
  windows: number;
  /** The page scroller's offset. */
  scrollTop: number;
  /** Which day folds were open and which had shown all their rows. */
  folds?: FoldsView;
  focus?: ReturnFocus;
};

/** What the list knows of its own view when it is left; the scroll and focus are read from the page. */
export type FeedReturnView = Pick<FeedReturn, 'selected' | 'open' | 'windows' | 'folds'>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function readFocus(value: unknown): ReturnFocus | undefined {
  if (!isRecord(value) || !isCount(value.index)) {
    return undefined;
  }
  if (value.within === 'row' && typeof value.key === 'string') {
    return { index: value.index, key: value.key, within: 'row' };
  }
  return value.within === 'inspector' ? { index: value.index, within: 'inspector' } : undefined;
}

const isKeys = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((key) => typeof key === 'string');

function readFolds(value: unknown): FoldsView | undefined {
  if (!isRecord(value) || !isKeys(value.open) || !isKeys(value.expanded)) {
    return undefined;
  }
  return { expanded: [...value.expanded], open: [...value.open] };
}

/** The view a history entry's state kept, or undefined when it kept none or the state is not one. */
export function readFeedReturn(state: unknown): FeedReturn | undefined {
  const kept: unknown = isRecord(state) ? state[STATE_KEY] : undefined;
  if (
    !isRecord(kept) ||
    !(kept.selected === null || typeof kept.selected === 'string') ||
    typeof kept.open !== 'boolean' ||
    !isCount(kept.windows) ||
    kept.windows < 1 ||
    !isCount(kept.scrollTop)
  ) {
    return undefined;
  }
  const focus = readFocus(kept.focus);
  const folds = readFolds(kept.folds);
  return {
    open: kept.open,
    ...(folds === undefined ? {} : { folds }),
    scrollTop: kept.scrollTop,
    selected: kept.selected,
    windows: Math.floor(kept.windows),
    ...(focus === undefined ? {} : { focus }),
  };
}

/** The controls focus can go back to, in document order. */
const CONTROLS = 'a[href], button';

/** A row focus can go back to: a table's, or a day fold's (`DayFold`), each carrying its record's key. */
const ROW = '[data-slot="feed-table-row"], [data-slot="fold-row"]';
const INSPECTOR = '[data-slot="feed-inspector"]';

/** Where focus goes back to for a control that leaves the list: its row's or the inspector's. */
export function returnFocusOf(from: Element | null): ReturnFocus | undefined {
  const control = from?.closest(CONTROLS);
  const row = control?.closest<HTMLElement>(ROW);
  const holder = row ?? control?.closest(INSPECTOR);
  if (control === null || control === undefined || holder === null || holder === undefined) {
    return undefined;
  }
  const index = [...holder.querySelectorAll(CONTROLS)].indexOf(control);
  if (index === -1) {
    return undefined;
  }
  return row?.dataset.key === undefined
    ? { index, within: 'inspector' }
    : { index, key: row.dataset.key, within: 'row' };
}

/** The control a kept focus names, if it shows. */
function returnControl(focus: ReturnFocus): HTMLElement | null {
  let holder: Element | null = null;
  if (focus.within === 'row') {
    holder =
      [...document.querySelectorAll<HTMLElement>(ROW)].find(
        (row) => row.dataset.key === focus.key,
      ) ?? null;
  } else {
    holder = document.querySelector(INSPECTOR);
  }
  const control = holder?.querySelectorAll(CONTROLS)[focus.index];
  return control instanceof HTMLElement ? control : null;
}

/** The page's scroller: its `<main>`, which `focusMain` also takes. */
const pageScroller = () => document.querySelector('main');

/**
 * A desktop list's return: `kept`, the view its history entry kept, read once
 * as the list mounts, and `keep`, which keeps the view in the current entry
 * just before a control leaves the list. `useRestoreFeedReturn` puts the
 * kept scroll and focus back once the rows show.
 */
export function useFeedReturn(): {
  kept: FeedReturn | undefined;
  keep: (view: FeedReturnView, from: Element | null) => void;
} {
  const router = useRouter();
  const entryState = useRouterState({ select: (s) => s.location.state });
  const [kept] = useState(() => readFeedReturn(entryState));

  // Consume the saved view on arrival. Leaving later through the sidebar
  // must not replay this record trip on Back or reload.
  useLayoutEffect(() => {
    const { href, state } = router.history.location;
    if (kept !== undefined && STATE_KEY in state) {
      const next = { ...state };
      Reflect.deleteProperty(next, STATE_KEY);
      router.history.replace(href, next);
    }
  }, [kept, router]);

  const keep = useCallback(
    (view: FeedReturnView, from: Element | null) => {
      const { href, state } = router.history.location;
      const focus = returnFocusOf(from);
      const value: FeedReturn = {
        ...view,
        scrollTop: pageScroller()?.scrollTop ?? 0,
        ...(focus === undefined ? {} : { focus }),
      };
      router.history.replace(href, { ...state, [STATE_KEY]: value });
      // The browser history batches a replace and a push made in one turn into the push alone, so the replace lands first.
      router.history.flush();
    },
    [router],
  );

  return { keep, kept };
}

/**
 * A saved fold view belongs only to the first list shown on Back. Once the
 * folds report their own view, a later mount starts fresh. Only the mounted
 * folds supply a view when leaving the list.
 */
export function useFoldReturn(kept: FeedReturn | undefined) {
  const [initial, setInitial] = useState(kept?.folds);
  const viewRef = useRef<FoldsView>(undefined);
  const onViewChange = useCallback((view: FoldsView | undefined) => {
    viewRef.current = view;
    setInitial(undefined);
  }, []);
  return {
    foldProps: { onViewChange, ...(initial === undefined ? {} : { kept: initial }) },
    snapshot: () => (viewRef.current === undefined ? {} : { folds: viewRef.current }),
  };
}

/** Restore a kept scroll and focus, once, as soon as `ready` (the list's rows show). */
export function useRestoreFeedReturn(kept: FeedReturn | undefined, ready: boolean): void {
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (kept === undefined || restored.current || !ready) {
      return undefined;
    }
    // The compact project header measures its actions in a layout effect. Restore
    // after that reflow so browser scroll anchoring doesn't shift the saved row.
    const frame = requestAnimationFrame(() => {
      restored.current = true;
      const scroller = pageScroller();
      if (scroller !== null) {
        scroller.scrollTop = kept.scrollTop;
      }
      if (kept.focus !== undefined) {
        // The task can finish while its record is open and leave the live list.
        (returnControl(kept.focus) ?? scroller)?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [kept, ready]);
}
