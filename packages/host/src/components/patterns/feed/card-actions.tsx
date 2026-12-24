import { useCallback, useId, useMemo, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { cn } from '../../../lib/cn';
import { RETURN_TARGET_ATTRIBUTE } from '../../../lib/return-target';
import { ActionButton, HELD_OUTLINE, HeldWhy } from '../../ui/action-button';
import type { Preview } from './preview-panel';

/*
 * A feed card's one action, shared by the surfaces that show the needs-you
 * cards: the Needs you deck
 * and the Needs you page's grouped list. It holds the writes in flight,
 * offline's `aria-disabled`, the card's outline button, the preview's footer
 * action, and a refused write's return to the pressed control. A surface
 * finds its cards by an identity attribute it passes in.
 */

/**
 * A write's progress, reported by the action that runs it. While it is in
 * flight the card's button and its preview's action are `aria-disabled`.
 * `landed` settles it: the card leaves only when the refreshed set drops it.
 * `refused` settles it too, and returns focus to the pressed control while
 * focus is still in that card or its preview.
 */
export type CardWrite = { start: () => void; landed: () => void; refused: () => void };

/** A press on a card's action, from the card or from its preview's footer. */
export type CardPress = {
  from: 'card' | 'preview';
  /** The card's own button: the opener a next surface returns focus to. */
  button: HTMLElement | null;
  write: CardWrite;
};

/**
 * A card's one action. A `write` runs in place (_Clear stop_), so its preview
 * stays open while it is in flight; a `dialog` opens a dialog, which no feed
 * card does today; both are `aria-disabled` offline and in flight. `navigate`
 * opens another surface (_Answer…_, _Review N decisions_) and stays live
 * offline. `preview` opens the card's own preview, which answers in its place
 * (_Reply…_), and stays live offline too.
 */
export type CardAction = {
  kind: 'write' | 'dialog' | 'navigate' | 'preview';
  label: string;
  /** The accessible name, when the label alone does not say what it acts on. */
  name?: string;
  /**
   * The name of the return target the button carries (`data-walkthrough-return`,
   * MMR-714), so a walkthrough's return finds it in the document.
   */
  returnTarget?: string;
  /** Held by a write on the card's record sent elsewhere, as one in flight from the card holds it. */
  held?: boolean;
  /** Why a `navigate` action's own verb is held; the press leads to the reason (`PreviewAction.heldFor`). */
  heldFor?: string;
  /** What the press runs; one of kind `preview` opens the preview and runs nothing. */
  run?: (press: CardPress) => void;
};

/** What the hook needs of a card: its identity, its preview's key, and its action. */
export type ActionCard = { key: string; previewKey: string; action?: CardAction };

const PANEL = '[data-slot="drawer-content"]';

/** The stretched target of the card a button sits on: what opens its preview. */
function previewTarget(button: HTMLElement): HTMLElement | null {
  return (
    button
      .closest('[data-slot="feed-card"]')
      ?.querySelector<HTMLElement>('[data-slot="feed-card-target"]') ?? null
  );
}

/** A surface's card element for an identity, found by the surface's identity attribute. */
export function cardElement(
  root: HTMLElement | null,
  identity: string,
  key: string,
): HTMLElement | null {
  for (const element of root?.querySelectorAll<HTMLElement>(`[${identity}]`) ?? []) {
    if (element.getAttribute(identity) === key) {
      return element;
    }
  }
  return null;
}

/**
 * The actions of a surface's cards. `identity` is the attribute that carries a
 * card's key on its element inside `root` (`data-deck-card` on the deck).
 * `button` draws a card's outline button; `preview` adds the card's action to
 * its preview; `dialogCard` is the card whose dialog is open, from the press
 * that opened it, which in Safari focuses nothing, until `dialogReturned`.
 */
export function useCardActions<Card extends ActionCard>({
  cards,
  preview,
  offline,
  root,
  identity,
}: {
  cards: readonly Card[];
  preview: (previewKey: string) => Omit<Preview, 'action'> | undefined;
  offline: boolean;
  root: RefObject<HTMLElement | null>;
  identity: string;
}) {
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [dialogCard, setDialogCard] = useState<string | null>(null);

  const settle = useCallback((key: string) => {
    setPending((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }, []);

  const blocked = useCallback(
    (card: Card) =>
      card.action !== undefined &&
      card.action.kind !== 'navigate' &&
      card.action.kind !== 'preview' &&
      (offline || card.action.held === true || pending.has(card.key)),
    [offline, pending],
  );

  // `pressed` is the control that ran, from the press: a click in Safari focuses no button.
  const press = useCallback(
    (card: Card, from: CardPress['from'], button: HTMLElement | null, pressed: HTMLElement) => {
      const write: CardWrite = {
        landed: () => {
          settle(card.key);
        },
        refused: () => {
          settle(card.key);
          const active = document.activeElement;
          const panel = pressed.closest(PANEL);
          // Focus left on the page body (a Safari click focuses nothing) is taken by no one,
          // so the pressed control takes it back; focus moved to another control stays.
          const stillThere =
            active === null ||
            active === document.body ||
            cardElement(root.current, identity, card.key)?.contains(active) === true ||
            panel?.contains(active) === true;
          if (stillThere && pressed.isConnected) {
            pressed.focus();
          }
        },
        start: () => {
          setPending((current) => new Set(current).add(card.key));
        },
      };
      if (card.action?.kind === 'dialog') {
        setDialogCard(card.key);
      }
      if (card.action?.kind === 'preview') {
        previewTarget(pressed)?.click();
      }
      card.action?.run?.({ button, from, write });
    },
    [identity, root, settle],
  );

  const byPreview = useMemo(() => new Map(cards.map((card) => [card.previewKey, card])), [cards]);

  const previewOf = useCallback(
    (previewKey: string): Preview | undefined => {
      const card = byPreview.get(previewKey);
      // A preview can outlast its card (`stays`), so it is asked for with or without one.
      const base = preview(previewKey);
      const action = card?.action;
      if (
        card === undefined ||
        base === undefined ||
        action === undefined ||
        // A preview with a reply answers with it: the reply's button is its one solid.
        base.reply !== undefined
      ) {
        return base;
      }
      return {
        ...base,
        action: {
          disabled: blocked(card),
          heldFor: action.heldFor,
          keepsOpen: action.kind === 'write',
          label: action.label,
          name: action.name,
          onAction: (button, control) => {
            press(card, 'preview', button, control);
          },
        },
      };
    },
    [blocked, byPreview, preview, press],
  );

  const button = (card: Card): ReactNode => {
    const { action } = card;
    if (action === undefined) {
      return undefined;
    }
    return (
      <CardButton
        action={action}
        off={blocked(card)}
        onPress={(pressed) => {
          press(card, 'card', pressed, pressed);
        }}
      />
    );
  };

  const dialogReturned = useCallback((key: string) => {
    setDialogCard((open) => (open === key ? null : open));
  }, []);

  return { button, dialogCard, dialogReturned, preview: previewOf };
}

/** A card's outline button. Held for a reason of its own, it keeps its label at full strength and says why. */
function CardButton({
  action,
  off,
  onPress,
}: {
  action: CardAction;
  /** A press does nothing: offline, or a write in flight. */
  off: boolean;
  onPress: (button: HTMLElement) => void;
}) {
  const why = useId();
  const { heldFor, label, name, returnTarget } = action;
  return (
    <>
      <ActionButton
        size="form"
        variant="formOutline"
        className={cn('md:h-9', heldFor !== undefined && HELD_OUTLINE)}
        aria-label={name}
        aria-disabled={off || heldFor !== undefined ? true : undefined}
        aria-describedby={heldFor === undefined ? undefined : why}
        {...(returnTarget === undefined ? {} : { [RETURN_TARGET_ATTRIBUTE]: returnTarget })}
        onClick={(event) => {
          if (!off) {
            onPress(event.currentTarget);
          }
        }}
      >
        {label}
      </ActionButton>
      {heldFor !== undefined && <HeldWhy id={why}>{heldFor}</HeldWhy>}
    </>
  );
}
