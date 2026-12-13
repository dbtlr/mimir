import type { SeedKind } from '@mimir/contract';

import { cn } from '../lib/cn';

/** A seed chip's pill: the kind's, and the seed page's "From `KEY`" beside it. */
export const SEED_CHIP_CLASS =
  'inline-flex items-center rounded-full bg-well-800 px-2 py-0.5 font-mono text-mono-id text-ink-dim inset-ring inset-ring-line';

/**
 * The kind pill (MMR-247), shared by every seed surface. Kind is a category,
 * not a status, so every kind draws in the same neutral ink and the label
 * carries the meaning (ADR 0019 §1, MMR-626).
 */
export function SeedKindChip({ kind, className }: { kind: SeedKind; className?: string }) {
  return <span className={cn(SEED_CHIP_CLASS, className)}>{kind}</span>;
}

/** "From `KEY`" in the kind's pill: another board filed the seed (MMR-814), its key in mono. */
export function SeedFromChip({ requester }: { requester: string }) {
  return (
    <span className={cn(SEED_CHIP_CLASS, 'font-sans')}>
      From&nbsp;<span className="font-mono">{requester}</span>
    </span>
  );
}
