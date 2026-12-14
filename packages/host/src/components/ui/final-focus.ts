import type { DialogFinalFocus } from '@ui-sdk/react/dialog';
import { useCallback, useRef } from 'react';
import type { Ref, RefCallback } from 'react';

/**
 * A popup content's `finalFocus` and `ref`, where a `finalFocus` function that
 * finds nothing leaves focus where the page already moved it, outside the
 * popup, such as an outcome that takes focus as the confirm closes (MMR-585).
 * UI SDK runs `finalFocus` on a close that starts with focus inside the popup.
 * From 0.1.0-beta.25, when the app closes the popup through `open`, it resolves
 * `finalFocus` again in a microtask, after the page's own focus effects have
 * run, and a function that finds nothing then falls back to its chain (the
 * trigger, else the nearest control after it), which would take focus back
 * from that handoff. Focus still inside the popup gets UI SDK's own fallback. Dialog, Alert Dialog, Drawer and Menu content share the type.
 */
export function useKeptHandoff(
  finalFocus: DialogFinalFocus | undefined,
  ref: Ref<HTMLElement> | undefined,
): { finalFocus: DialogFinalFocus | undefined; ref: RefCallback<HTMLElement> } {
  const content = useRef<HTMLElement | null>(null);
  const contentRef = useCallback(
    (element: HTMLElement | null) => {
      content.current = element;
      return passRef(ref, element);
    },
    [ref],
  );
  if (typeof finalFocus !== 'function') {
    return { finalFocus, ref: contentRef };
  }
  return { finalFocus: () => finalFocus() ?? handedOff(content.current), ref: contentRef };
}

/** Gives `element` to a caller's ref, returning a callback ref's cleanup. */
function passRef(ref: Ref<HTMLElement> | undefined, element: HTMLElement | null) {
  if (typeof ref === 'function') {
    return ref(element);
  }
  if (ref !== null && ref !== undefined) {
    ref.current = element;
  }
  return undefined;
}

/** The element the page focused outside `content`, if any. */
function handedOff(content: HTMLElement | null): HTMLElement | null {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || focused === document.body || !focused.isConnected) {
    return null;
  }
  return content?.contains(focused) === true ? null : focused;
}
