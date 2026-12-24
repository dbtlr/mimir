import { isPlainClick } from '../../../lib/plain-click';

/** How long after an item's press its double press may follow: the longest usual system setting. */
export const DOUBLE_PRESS_MS = 500;

/** How far, in CSS pixels, a double press's second press may land from its first. */
const DOUBLE_PRESS_SLOP = 8;

/** A control whose press is its own: a second press on one is that control's, not a double press. */
const CONTROL = 'a, button, input, select, textarea, [role="menuitem"], [role="option"]';

/** The control a press on `target` is for, if any. */
export function pressedControl(target: Element | null): Element | null {
  return target?.closest(CONTROL) ?? null;
}

/**
 * Swallow the click and dblclick that follow a press counted as a double
 * press's second, so whatever it landed on never takes it. The next press, or
 * the window passing, ends it: a press a backdrop took sends no click at all.
 */
function swallowClicks() {
  const swallow = (event: MouseEvent) => {
    // A key's click (detail 0) is never the press's own.
    if (event.detail === 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'dblclick') {
      end();
    }
  };
  const end = () => {
    document.removeEventListener('click', swallow, true);
    document.removeEventListener('dblclick', swallow, true);
    document.removeEventListener('pointerdown', end, true);
    clearTimeout(timer);
  };
  document.addEventListener('click', swallow, true);
  document.addEventListener('dblclick', swallow, true);
  // Added after the counted press's own events have run, so only the next press ends it.
  document.addEventListener('pointerdown', end, true);
  const timer = setTimeout(end, DOUBLE_PRESS_MS);
}

/**
 * Take a press as a double press's second, wholly: it neither focuses nor
 * selects what it landed on, nothing else hears it, and its click and
 * dblclick are swallowed.
 */
function claim(event: Event) {
  event.preventDefault();
  event.stopPropagation();
  swallowClicks();
}

/** The target of a press, as an element. */
const targetOf = (event: Event) => (event.target instanceof Element ? event.target : null);

type FirstPress = { item: Element; x: number; y: number };

/** Watch just the next pointerdown, while it could still be part of the gesture. */
function watchPointer(
  first: FirstPress,
  counts: (target: Element | null) => boolean,
  take: (event: PointerEvent) => void,
  slop = DOUBLE_PRESS_SLOP,
) {
  const stand = () => {
    document.removeEventListener('pointerdown', onDown, true);
    clearTimeout(timer);
  };
  const onDown = (event: PointerEvent) => {
    stand();
    const near =
      Math.abs(event.clientX - first.x) <= slop && Math.abs(event.clientY - first.y) <= slop;
    const target = targetOf(event);
    if (near && first.item.isConnected && isPlainClick(event) && counts(target)) {
      take(event);
    }
  };
  document.addEventListener('pointerdown', onDown, true);
  const timer = setTimeout(stand, DOUBLE_PRESS_MS);
  return stand;
}

/**
 * A desktop feed card in Work, Home or Needs you opens its modal preview
 * on the first press (MMR-980). Its backdrop takes the second pointerdown
 * and the browser sends no mouse events after it. Claim a nearby second
 * press while the card is still mounted and call `open` if `counts` accepts
 * the target.
 */
export function awaitDoublePress(
  first: FirstPress,
  counts: (target: Element | null) => boolean,
  open: () => void,
): void {
  watchPointer(first, counts, (event) => {
    claim(event);
    open();
  });
}

/** How far apart, in CSS pixels, two taps of a finger on one 44 target can land. */
const TAP_SLOP = 44;

/**
 * Drop a nearby second press after a press that takes its own item off the
 * page, as a Dismiss does: by then the next item, or its Dismiss, lies there.
 * The press neither focuses nor opens what it landed on.
 */
export function dropSecondPress({ x, y }: { x: number; y: number }): void {
  // The item leaves between the presses, so the page stands for it.
  watchPointer({ item: document.body, x, y }, () => true, claim, TAP_SLOP);
}

/**
 * Wait for the second press of a double click whose first press, on `item`,
 * opened something that can lie where it landed: a table row's inspector
 * (MMR-1016). Nothing takes the press's mouse events there, so the browser
 * counts its clicks, by the system's own interval and distance: the next
 * mousedown is the second press when its count (`detail`) is 2 or more. A
 * listener on the document claims a plain one that `counts` says a press on
 * its target is, and calls `open`. Any other press, or `item` leaving the
 * page, stands it down.
 */
export function awaitSecondClick(
  first: FirstPress,
  counts: (target: Element | null) => boolean,
  open: () => void,
): void {
  // More opens on pointerdown, before the browser reports its click count.
  // Keep that event from the trigger without cancelling mousedown. If this
  // is a new click, the trigger still opens on click.
  const stopWatching = watchPointer(first, counts, (event) => {
    if (targetOf(event)?.closest('[aria-haspopup="menu"]')) {
      event.stopPropagation();
    }
  });
  const onDown = (event: MouseEvent) => {
    stopWatching();
    document.removeEventListener('mousedown', onDown, true);
    if (
      event.detail >= 2 &&
      first.item.isConnected &&
      isPlainClick(event) &&
      counts(targetOf(event))
    ) {
      claim(event);
      open();
    }
  };
  document.addEventListener('mousedown', onDown, true);
}
