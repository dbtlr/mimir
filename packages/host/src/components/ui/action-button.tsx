import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';

import { cn } from '../../lib/cn';

/*
 * The one-solid-button-per-surface primitive (radius 8). `action` is THE teal
 * fill (slate on light, where teal reads wrong); `attention` is the violet
 * fill for an ask only the operator can settle (approving a pairing request);
 * `attentionOutline` is its hairline sibling (a decision row's Answer…); `outline` is the quiet hairline
 * alternate; `destructiveOutline` is the hairline with a red ring and label for a
 * risky action (Unpair, Deny, Stop), since a status hue never fills a button. Solid fills
 * carry `text-well-950`, which flips near-black in dark
 * and near-white in light so the label stays legible on either theme's fill.
 */
/**
 * The red hairline and label of a control that ends or removes something, on a neutral
 * hover. A menu item that removes wears it too.
 */
export const DESTRUCTIVE_OUTLINE =
  'inset-ring inset-ring-state-red/35 text-state-red hover:bg-line/50';

/*
 * A disabled solid is a quiet button, not a faded one (DESIGN.md, Color roles):
 * well-800 with an ink-dim label (4.5:1 or better in both themes) and an inset
 * edge that keeps its shape on a well-850 footer, where the fill alone differs
 * by about 1.1:1. The outline variants are hairlines already: theirs keep their
 * own edge faded to 40% (`DISABLED_OUTLINE_LABEL` with the variant's edge).
 * `aria-disabled` looks the same: a write that keeps focus while it cannot run.
 */
export const QUIET_DISABLED =
  'disabled:bg-well-800 disabled:text-ink-dim disabled:inset-ring disabled:inset-ring-ink-ghost aria-disabled:bg-well-800 aria-disabled:text-ink-dim aria-disabled:inset-ring aria-disabled:inset-ring-ink-ghost aria-disabled:hover:bg-well-800';

/**
 * A disabled outline's label: `ink-dim` at full opacity, so it still meets 4.5:1
 * on a card (MMR-936), and a hover changes neither the label nor the ground.
 * Each outline variant adds its own edge at 40% beside it, the fade that marks
 * it disabled (DESIGN.md, Color roles).
 */
const DISABLED_OUTLINE_LABEL =
  'disabled:text-ink-dim aria-disabled:text-ink-dim aria-disabled:hover:bg-transparent aria-disabled:hover:text-ink-dim';

/**
 * An outline write that cannot run now, held in the quiet disabled look at full
 * strength rather than faded, so its label meets 4.5:1 and a focus ring keeps its
 * full contrast; no hover change and no pointer while held (DESIGN.md, Color roles).
 * For an outline whose label is the content (a brief's Refresh, a piece's action).
 */
export const HELD_OUTLINE = `${QUIET_DISABLED} aria-disabled:cursor-default aria-disabled:hover:inset-ring-ink-ghost`;

/**
 * Why a held button does nothing, for its `aria-describedby`. It is read, never
 * drawn: the page shows the same reason where the button's press leads.
 */
export function HeldWhy({ id, children }: { id: string; children: string }) {
  return (
    <span id={id} hidden>
      {children}
    </span>
  );
}

export const actionButtonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none',
  {
    compoundVariants: [
      { className: QUIET_DISABLED, variant: ['action', 'attention'] },
      {
        className: DISABLED_OUTLINE_LABEL,
        variant: [
          'attentionOutline',
          'destructiveOutline',
          'formOutline',
          'outline',
          'pageOutline',
        ],
      },
      // Each outline's own edge at 40% of its strength.
      {
        className: 'disabled:inset-ring-attention/18 aria-disabled:inset-ring-attention/18',
        variant: 'attentionOutline',
      },
      {
        className: 'disabled:inset-ring-state-red/14 aria-disabled:inset-ring-state-red/14',
        variant: 'destructiveOutline',
      },
      {
        className:
          'disabled:inset-ring-ink-faint/40 aria-disabled:inset-ring-ink-faint/40 aria-disabled:hover:inset-ring-ink-faint/40',
        variant: ['formOutline', 'outline'],
      },
      {
        className: 'disabled:inset-ring-ink-dim/40 aria-disabled:inset-ring-ink-dim/40',
        variant: 'pageOutline',
      },
    ],
    defaultVariants: { size: 'default', variant: 'action' },
    variants: {
      // `sm` is the dialog-footer density that the form/dialog submit buttons
      // route through; `default` is the primary surface button (radius 8);
      // `form` is a Form sheet's footer button, 44 tall like the controls above it.
      size: {
        default: 'rounded-lg px-3 py-1.5 text-label',
        form: 'h-11 rounded-lg px-5 text-label',
        /** Labelled record header and focus queue actions, 44 tall on a phone and 36 from md. */
        header: 'min-h-11 rounded-lg px-4 text-label md:min-h-9 md:px-3.5',
        /** The desktop inspector footer's actions: 36 at least, labels wrap centred. */
        panel: 'min-h-9 min-w-0 rounded-lg px-3 py-2 text-center text-label whitespace-normal',
        sm: 'rounded-md px-3 py-1.5 text-xs',
      },
      variant: {
        action: 'bg-action text-action-foreground hover:bg-action/90',
        attention: 'bg-attention-solid text-well-950 hover:bg-attention-solid/90',
        attentionOutline:
          'inset-ring inset-ring-attention/45 text-attention-foreground hover:bg-attention/10',
        destructiveOutline: DESTRUCTIVE_OUTLINE,
        /** A Form sheet's Cancel and Archive: an outline whose edge meets 3:1 (DESIGN.md). */
        formOutline: 'inset-ring inset-ring-ink-faint text-ink-bright hover:inset-ring-ink-dim',
        outline:
          'inset-ring inset-ring-ink-faint text-ink hover:bg-line/50 hover:text-ink-bright hover:inset-ring-ink-dim',
        /**
         * An outline on the page surface (well-900), as a record header's Send back…:
         * keep the stronger ink-dim edge on the page (DESIGN.md).
         */
        pageOutline: 'inset-ring inset-ring-ink-dim text-ink-bright hover:bg-line/50',
      },
    },
  },
);

export type ActionButtonProps = ComponentProps<'button'> &
  VariantProps<typeof actionButtonVariants>;

/**
 * `data-variant` names the button's look, so a surface that restyles the
 * buttons it holds can leave one look alone (a selected feed card keeps Stop's
 * red hairline, MMR-805) without matching class strings.
 */
export function ActionButton({ className, size, variant, type, ...props }: ActionButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      data-variant={variant ?? 'action'}
      className={cn(actionButtonVariants({ size, variant }), className)}
      {...props}
    />
  );
}
