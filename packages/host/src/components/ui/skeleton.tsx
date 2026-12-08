import type { HTMLAttributes } from 'react';

import { cn } from '../../lib/cn';

/*
 * Vendored shadcn-style skeleton: a static placeholder. No pulse: the mover
 * budget is spent (dot pulse, panel slide, note expand), so loading placeholders
 * hold still and read as absent content by tone alone.
 *
 * - `card` stands in for a loading card on the page, so it takes the
 *   placeholder-card idiom (`bg-well-850` + `inset-ring inset-ring-line`): a
 *   recessed well reads *raised* on the page ground in dark, where
 *   well-recessed is lighter than the page.
 * - `line` stands in for a line of text loading on a `well-850` card, panel, or
 *   drawer, where the card fill vanishes into the ground. It fills `ink-ghost`,
 *   2.46:1 on `well-850` in dark and 2.27:1 in light (Chromium, MMR-912): it
 *   reads as loading and stays quieter than text.
 */
const SKELETON_CLASS = {
  card: 'rounded bg-well-850 inset-ring inset-ring-line',
  line: 'rounded-full bg-ink-ghost',
} as const;

export type SkeletonProps = HTMLAttributes<HTMLDivElement> & {
  variant?: keyof typeof SKELETON_CLASS;
};

export function Skeleton({ className, variant = 'card', ...props }: SkeletonProps) {
  return (
    <div
      data-slot="skeleton"
      data-variant={variant}
      className={cn(SKELETON_CLASS[variant], className)}
      {...props}
    />
  );
}
