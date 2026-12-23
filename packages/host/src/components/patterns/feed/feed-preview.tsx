import { useRouterState } from '@tanstack/react-router';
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
import type { ReactNode } from 'react';

import { leaveLanding } from '../leave-focus';
import { cardButton } from './card-button';
import { PreviewPanel, openName } from './preview-panel';
import type { Preview } from './preview-panel';
import type { RecordLink } from './status-line';

/** The selected card: its own identity, since one record can have a card in two sections, and its record's key. */
type Selection = { card: string; key: string };

type FeedPreviewState = {
  selected: string | null;
  open: (selection: Selection, opener: HTMLElement) => void;
  /** A card leaving, or showing another record: it is no longer the selected one. */
  release: (selection: Selection) => void;
  /** A card arriving: it is the selected one when the preview outlasted its record's last card. */
  adopt: (selection: Selection) => void;
  /** The `previewKey` of the open preview's card. */
  openKey: string | null;
  close: () => void;
  /** Where a card's preview's Open leads, and Open's name, for the card's ID link. */
  linkOf: (key: string) => RecordLink | undefined;
};

const FeedPreviewContext = createContext<FeedPreviewState | null>(null);

/**
 * A card's or an entry row's part in its feed's preview: whether this card is the selected one,
 * its tap, and where its preview's Open leads (the card's ID link, MMR-873).
 */
export function useCardPreview(key: string): {
  selected: boolean;
  open: (opener: HTMLElement) => void;
  link: RecordLink | undefined;
} {
  const card = useId();
  const state = useContext(FeedPreviewContext);
  if (state === null) {
    throw new Error('A feed card or entry row opens its preview, so it sits inside a FeedPreview.');
  }
  const { adopt, selected, open, release, linkOf } = state;
  // The selected copy of a card can leave while another copy of its record stays,
  // so the selection follows the card itself, not only its record's preview.
  useLayoutEffect(() => {
    adopt({ card, key });
    return () => {
      release({ card, key });
    };
  }, [adopt, card, key, release]);
  return {
    link: linkOf(key),
    open: (opener) => {
      open({ card, key }, opener);
    },
    selected: selected === card,
  };
}

/**
 * The feed's open preview, for a block that pages its cards (the Needs you
 * deck, MMR-721) or follows them through a refetch: which card's preview is
 * open, and a way to close it.
 */
export function useFeedPreviewControl(): Pick<FeedPreviewState, 'openKey' | 'close'> {
  const state = useContext(FeedPreviewContext);
  if (state === null) {
    throw new Error('A paged block reads its preview, so it sits inside a FeedPreview.');
  }
  return { close: state.close, openKey: state.openKey };
}

/** The card a stretched target belongs to. */
function cardOf(opener: HTMLElement | null): HTMLElement | null {
  return opener?.closest<HTMLElement>('[data-slot="feed-card"]') ?? null;
}

/** Whether an element is still on the page and can take focus. */
function usable(element: HTMLElement | null): element is HTMLElement {
  return element !== null && element.isConnected && element.closest('[inert]') === null;
}

/**
 * A feed whose cards open a preview. It holds which card is selected, and the preview drawer is
 * modal: while it is open the page is inert, so a press outside it only closes
 * it and no other card can open. A navigation, or the selected card leaving
 * (unless its preview `stays`), closes it too, and closing returns focus to the card that opened it.
 * `preview` maps a card's `previewKey` to what its preview shows; its Open is
 * where the card's ID link leads too.
 */
export function FeedPreview({
  preview,
  fallbackFocus,
  onOpenKeyChange,
  className,
  children,
}: {
  preview: (key: string) => Preview | undefined;
  /** Told the open preview's key, and null once it closes: a feed that reads a record only while its preview is open. */
  onOpenKeyChange?: (key: string | null) => void;
  /** Where focus goes when the panel closes and the card that opened it has left (MMR-721). */
  fallbackFocus?: () => HTMLElement | null;
  /**
   * The feed's wrapper classes. A feed that is itself a page's section sets
   * the gap between feed sections here, since its own section is the
   * wrapper's first child (MMR-833).
   */
  className?: string;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState<Selection | null>(null);
  // The record the panel shows, kept through its closing slide.
  const [shown, setShown] = useState<Selection | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  // The card's own button, once the card's action has closed the panel: the next surface's opener.
  const handedTo = useRef<HTMLElement | null>(null);
  // Where the console's rule moves focus should the entry row that opened the panel leave under it.
  const rowLanding = useRef<(() => HTMLElement | null) | null>(null);
  const href = useRouterState({ select: (state) => state.location.href });
  const [seenHref, setSeenHref] = useState(href);
  if (seenHref !== href) {
    setSeenHref(href);
    setSelected(null);
  }
  const given = shown === null ? undefined : preview(shown.key);
  // A selected record that has left the feed has no preview: nothing stays selected.
  if (selected !== null && given === undefined) {
    setSelected(null);
  }
  const isOpen = selected !== null && given !== undefined;

  const close = useCallback(() => {
    setSelected(null);
  }, []);

  // The panel closes for the card's action; the action then runs with the card's own button.
  const content = useMemo(() => {
    const action = given?.action;
    if (given === undefined || action === undefined) {
      return given;
    }
    return {
      ...given,
      action: {
        ...action,
        onAction: (_none: HTMLElement | null, control: HTMLElement) => {
          const own = cardButton(cardOf(opener.current));
          handedTo.current = own;
          action.onAction(own, control);
        },
      },
    };
  }, [given]);

  const open = useCallback(({ card, key }: Selection, button: HTMLElement) => {
    opener.current = button;
    handedTo.current = null;
    rowLanding.current = button.closest('[data-row-id]') === null ? null : leaveLanding(button);
    setSelected({ card, key });
    setShown({ card, key });
  }, []);

  // Read as a card leaves, so it is the last render's, which knew the words the preview holds.
  const latest = useRef(preview);
  useLayoutEffect(() => {
    latest.current = preview;
  });
  // The card that left under a preview that stayed.
  const departed = useRef<string | null>(null);
  const release = useCallback(({ card, key }: Selection) => {
    if (latest.current(key)?.stays === true) {
      departed.current = card;
      return;
    }
    setSelected((current) => (current?.card === card && current.key === key ? null : current));
  }, []);

  const adopt = useCallback(({ card, key }: Selection) => {
    setSelected((current) =>
      current?.key === key && current.card === departed.current ? { card, key } : current,
    );
  }, []);

  const openKey = isOpen ? selected.key : null;
  useEffect(() => {
    onOpenKeyChange?.(openKey);
  }, [onOpenKeyChange, openKey]);
  const state = useMemo(
    () => ({
      adopt,
      close,
      linkOf: (key: string): RecordLink | undefined => {
        const target = preview(key);
        return target === undefined ? undefined : { name: openName(target), to: target.open };
      },
      open,
      openKey,
      release,
      selected: selected?.card ?? null,
    }),
    [adopt, close, open, openKey, preview, release, selected],
  );

  return (
    <FeedPreviewContext.Provider value={state}>
      <div data-slot="feed-preview" className={className}>
        {children}
      </div>
      <PreviewPanel
        open={isOpen}
        onClose={close}
        preview={content}
        shownKey={shown?.card}
        finalFocus={() => {
          if (usable(handedTo.current)) {
            return handedTo.current;
          }
          if (usable(opener.current)) {
            return opener.current;
          }
          return fallbackFocus?.() ?? rowLanding.current?.() ?? null;
        }}
      />
    </FeedPreviewContext.Provider>
  );
}
