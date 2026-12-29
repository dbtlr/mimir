import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { focusableMain } from '../../lib/focus-main';
import { focusable, reachable, tabSequence } from './tab-sequence';

/*
 * The console's one rule for where focus goes when the control holding it, or
 * an overlay opened from it, leaves the page, at once or after a refetch. Focus lands on
 * the first of these still on the page that can
 * take focus:
 *
 * 1. the caller's `finalFocus`, while its target is still there;
 * 2. inside a list of rows, the next surviving row's named target
 *    (`ROW_TARGET`), else its first enabled action, else its first link; a
 *    decision row takes focus on the row itself;
 * 3. the list's heading, made focusable for it;
 * 4. the next control Tab would have reached from the control that left, never one in a Notice,
 *    which goes away by itself (`NOTICE_STACK`);
 * 5. the page's `<main>`.
 *
 * Focus the operator has moved elsewhere stays where it is. A list opts in by
 * marking the element that holds both its heading and its rows with
 * `ROW_LIST`, and the heading with `ROW_LIST_HEADING`. Its rows carry
 * `data-row-id`, their actions sit in a `data-row-actions` group, and a
 * decision row carries `data-row-kind="decision"`. A row whose action cannot be
 * undone names its title as its target, so a held key never runs that action
 * on the next row. The feed deck and the
 * desktop tables keep their own forms of this rule.
 */

/** Marks the element that holds a list's heading and its rows. */
export const ROW_LIST = 'data-row-list';

/** Marks a list's heading, where focus lands once no row follows. */
export const ROW_LIST_HEADING = 'data-row-list-heading';

/** The ring of a list's heading while focus rests on it: a button's, 2px clear (DESIGN.md, Radii). */
export const LANDING_RING =
  'rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** Marks the control in a row where focus lands in place of its actions: an inbox entry's title, never its Dismiss. */
export const ROW_TARGET = 'data-row-target';

/** Marks the stack that shows the Notices. */
export const NOTICE_STACK = 'data-notice-stack';

export type LeaveFocusOptions = {
  /** An overlay opened from the control, such as a menu's content: focus inside it counts as the control's. */
  within?: RefObject<HTMLElement | null>;
  /** Where the caller wants focus once the control has left; used only while that target is still there. */
  finalFocus?: (() => HTMLElement | null) | undefined;
};

/**
 * Hands focus on by the rule above when `control` unmounts while it, a control
 * inside it, or `within` holds focus, or when focus fell to the page body
 * because the control that last held it is now disabled (its own pending
 * write). Focus the operator dropped on the page itself stays there. The
 * hook must sit in a component that is an ancestor of the control's element,
 * or the element itself's owner, so its cleanup runs while the leaving row is
 * still in the document.
 */
export function useLeaveFocus(
  control: RefObject<HTMLElement | null>,
  { within, finalFocus }: LeaveFocusOptions = {},
): void {
  // The latest `finalFocus`, read when the control leaves.
  const named = useRef(finalFocus);
  useLayoutEffect(() => {
    named.current = finalFocus;
  });
  // The element of this control, or of `within`, that took focus last, if the last focusin was
  // one of them: focus that falls to the body takes no focusin.
  const heldLast = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const held = (target: EventTarget | null) =>
      target instanceof Element &&
      (control.current?.contains(target) === true || within?.current?.contains(target) === true)
        ? target
        : null;
    heldLast.current = held(document.activeElement);
    const onFocusIn = (event: FocusEvent) => {
      heldLast.current = held(event.target);
    };
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [control, within]);
  useLayoutEffect(
    () => () => {
      const from = control.current;
      const focused = document.activeElement;
      const lost = focused === null || focused === document.body;
      const disabledHolder = heldLast.current?.matches(':disabled') === true;
      const holds =
        from !== null &&
        (from.contains(focused) ||
          within?.current?.contains(focused) === true ||
          (lost && disabledHolder));
      if (!holds) {
        return;
      }
      const land = leaveLanding(from);
      const wanted = named.current;
      queueMicrotask(() => {
        if (document.activeElement !== null && document.activeElement !== document.body) {
          return;
        }
        (takesFocus(wanted?.() ?? null) ?? land())?.focus();
      });
    },
    [control, within],
  );
}

/**
 * Where focus lands by the rule's steps 2 to 5 once `from` has gone. Call it
 * while `from` is still in the document, as it reads where `from` was; the
 * returned function finds the landing later, making a heading or `<main>`
 * focusable for it. An overlay whose opener may leave while it is open, such
 * as a confirm that removes its row, reads it as it opens and gives it as its
 * `finalFocus` once the opener has gone.
 */
export function leaveLanding(from: HTMLElement): () => HTMLElement | null {
  const list = from.closest<HTMLElement>(`[${ROW_LIST}]`);
  const row = from.closest<HTMLElement>('[data-row-id]');
  // The rows above the one that left, and its own id: a row that follows them later, even one
  // that moved up into the place left behind, is a following row.
  const passed = new Set(
    list === null || row === null
      ? []
      : rowsOf(list)
          .filter(
            (other) =>
              other === row ||
              (row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING) !== 0,
          )
          .map(rowId),
  );
  const heading = list?.querySelector<HTMLElement>(`[${ROW_LIST_HEADING}]`) ?? null;
  const after = tabSequence(document).filter(
    (element) =>
      (from.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      element.closest(`[${NOTICE_STACK}]`) === null,
  );
  return () =>
    (row === null ? undefined : nextRow(list, passed)) ??
    headingLanding(heading) ??
    // A control can be disabled or hidden after the read; it must still take focus now.
    after.find((element) => element.isConnected && reachable(element)) ??
    focusableMain();
}

/** A list's rows in document order. */
const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('[data-row-id]')];

const rowId = (row: HTMLElement) => row.dataset.rowId ?? '';

/**
 * The landing of the first row in `list` now after every surviving row in
 * `passed` (those above the one that left, and its own id) that can take focus.
 */
function nextRow(list: HTMLElement | null, passed: ReadonlySet<string>): HTMLElement | undefined {
  if (list?.isConnected !== true) {
    return undefined;
  }
  const rows = rowsOf(list);
  const start = rows.findLastIndex((row) => passed.has(rowId(row))) + 1;
  for (const row of rows.slice(start)) {
    const target = passed.has(rowId(row)) ? undefined : takesFocus(rowTarget(row));
    if (target !== undefined) {
      return target;
    }
  }
  return undefined;
}

/** A decision row itself; otherwise its named target, else its first enabled action, else its first link. */
function rowTarget(row: HTMLElement): HTMLElement | null {
  if (row.dataset.rowKind === 'decision') {
    return row;
  }
  return (
    row.querySelector<HTMLElement>(`[${ROW_TARGET}]`) ??
    row.querySelector<HTMLElement>('[data-row-actions] button:not(:disabled)') ??
    row.querySelector<HTMLElement>('a[href]')
  );
}

/** The list's heading, made focusable, while it is still on the page. */
function headingLanding(heading: HTMLElement | null): HTMLElement | undefined {
  if (heading?.isConnected !== true) {
    return undefined;
  }
  if (!heading.hasAttribute('tabindex')) {
    heading.tabIndex = -1;
  }
  return heading;
}

/** `element`, when it is on the page and can take focus now; a `tabindex` of -1 counts. */
function takesFocus(element: HTMLElement | null): HTMLElement | undefined {
  return element !== null && element.isConnected && focusable(element) ? element : undefined;
}
