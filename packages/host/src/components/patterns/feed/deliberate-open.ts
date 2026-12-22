import { useNavigate } from '@tanstack/react-router';
import { useRef } from 'react';
import type { KeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';

import { isPlainClick } from '../../../lib/plain-click';
import { SIDEBAR_BESIDE } from '../../../lib/project-sidebar';
import { useMediaQuery } from '../../../lib/use-media-query';
import { awaitDoublePress, pressedControl } from './double-press';
import { isNewTabPress } from './inspector';
import type { FeedLink } from './link';
import { PREVIEW_PANEL } from './preview-panel';
import type { RecordLinkHandlers } from './status-line';

/** What a press previews: a feed card, or a row group's entry. */
const ITEM = '[data-slot="feed-card"], [data-slot="row-entry"]';

/**
 * A press on a control is the item's second press when the control is an
 * item's own, or sits in the preview its first press opened, which can land
 * under the pointer mid-gesture: a press meant to open the record must never
 * work a preview control such as Start (MMR-1028). A control elsewhere keeps
 * its press.
 */
function onItem(target: Element | null): boolean {
  const control = pressedControl(target);
  return (
    control === null || control.closest(ITEM) !== null || control.closest(PREVIEW_PANEL) !== null
  );
}

/**
 * Keeps a key still held from opening the item focus has just landed on, as it
 * does after the item before it was dismissed: only a fresh Enter opens.
 */
export function ignoreHeldEnter(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === 'Enter' && event.repeat) {
    event.preventDefault();
  }
}

/**
 * A card's or an entry row's ways to its record from 1024, beside the sidebar:
 * a press on it or a card's ID previews, and a double press, or Enter on
 * it, opens the record where its preview's Open leads; Space still
 * previews, Enter on the ID follows its link, and Ctrl or Cmd on the item
 * passes the press to `linkRef`'s link, which opens a new tab. A row shows no
 * ID, so its link is hidden. Below 1024 none of it applies: a press or a fresh
 * key previews, and a card's ID is a plain link.
 */
export function useDeliberateOpen(
  to: FeedLink | undefined,
  preview: (opener: HTMLElement) => void,
) {
  const desktop = useMediaQuery(SIDEBAR_BESIDE) && to !== undefined;
  const navigate = useNavigate();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const openRecord = () => {
    if (to !== undefined) {
      void navigate(to);
    }
  };
  const press = (event: ReactMouseEvent<HTMLElement>, opener: HTMLElement) => {
    if (event.detail <= 1) {
      preview(opener);
    }
    if (desktop && event.detail === 1) {
      awaitDoublePress({ item: opener, x: event.clientX, y: event.clientY }, onItem, openRecord);
    }
  };
  const handleTargetClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (desktop && isNewTabPress(event)) {
      // The press goes on to the link with its modifiers, so the browser opens the tab itself.
      linkRef.current?.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          button: 0,
          cancelable: true,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        }),
      );
      return;
    }
    if (!desktop) {
      preview(event.currentTarget);
      return;
    }
    press(event, event.currentTarget);
  };
  const handleTargetKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    ignoreHeldEnter(event);
    // Enter opens the record; Space keeps the button's press, which previews.
    if (event.repeat) {
      return;
    }
    if (desktop && event.key === 'Enter' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      openRecord();
    }
  };
  const idLink: RecordLinkHandlers | undefined = desktop
    ? {
        onClick: (event) => {
          // A plain pointer press previews; a modified one, or Enter (detail 0), follows the link.
          if (!isPlainClick(event) || event.detail === 0) {
            return;
          }
          event.preventDefault();
          const target = event.currentTarget
            .closest('[data-slot="feed-card"]')
            ?.querySelector<HTMLElement>('[data-slot="feed-card-target"]');
          press(event, target ?? event.currentTarget);
        },
        ref: linkRef,
      }
    : undefined;
  return { handleTargetClick, handleTargetKeyDown, idLink, linkRef };
}
