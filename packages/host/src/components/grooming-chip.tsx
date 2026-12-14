import type { Grooming } from '@mimir/contract';

import { cn } from '../lib/cn';
import { GROOMING_META, visibleGrooming } from '../lib/grooming';
import type { Groomable } from '../lib/grooming';
import { Badge } from './ui/badge';
import { ChipCheckIcon } from './ui/icons';

/**
 * Grooming describes the record, not where it stands, so no chip takes a
 * state mark or a hue (ADR 0019, MMR-940): Not groomed draws in `ink-dim`,
 * Groomed in `ink` with a drawn check, and Needs answers in `ink-bright` on a
 * `line-bright` edge, so the three part by ink in greyscale too.
 */
const GROOMING_STYLE: Record<Grooming, string> = {
  groomed: 'text-ink inset-ring-line-bright',
  needs_answers: 'text-ink-bright inset-ring-line-bright',
  not_groomed: 'text-ink-dim inset-ring-line',
};

/** A grooming state as a chip. */
export function GroomingBadge({ state }: { state: Grooming }) {
  return (
    <Badge
      variant="outline"
      // font-sans: a Details row sits in a monospace value cell, but the chip reads the same everywhere.
      className={cn('font-sans', GROOMING_STYLE[state])}
      title={GROOMING_META[state].hint}
    >
      {state === 'groomed' && <ChipCheckIcon />}
      {GROOMING_META[state].label}
    </Badge>
  );
}

/**
 * The grooming chip for a node, or nothing when the node shows none (a started,
 * finished, or container node, or a server that sends no state).
 */
export function GroomingChip({ node }: { node: Groomable }) {
  const state = visibleGrooming(node);
  return state === undefined ? null : <GroomingBadge state={state} />;
}
