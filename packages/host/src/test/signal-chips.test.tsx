import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { GroomingBadge } from '../components/grooming-chip';
import { StaleBadge } from '../components/signal-badges';

/** The chip's mark, when it has one: a drawn icon, hidden from assistive technology. */
function markOf(chip: Element): SVGElement | null {
  return chip.querySelector('svg');
}

describe('the grooming and stale chips (MMR-919)', () => {
  it.each([
    ['not_groomed', 'Not groomed'],
    ['needs_answers', 'Needs answers'],
    ['groomed', 'Groomed'],
  ] as const)('names %s in sentence case, with no text glyph', (state, label) => {
    const { container } = render(<GroomingBadge state={state} />);
    expect(container.firstElementChild?.textContent).toBe(label);
  });

  it('reads Stale in sentence case, with no text glyph', () => {
    const { container } = render(<StaleBadge />);
    expect(container.firstElementChild?.textContent).toBe('Stale');
  });

  it('leads Groomed and Stale with a drawn mark that assistive technology skips', () => {
    for (const chip of [
      <GroomingBadge key="groomed" state="groomed" />,
      <StaleBadge key="stale" />,
    ]) {
      const { container, unmount } = render(chip);
      const badge = container.firstElementChild!;
      const mark = markOf(badge);
      expect(mark).not.toBeNull();
      expect(mark).toHaveAttribute('aria-hidden', 'true');
      expect(badge.firstElementChild).toBe(mark);
      unmount();
    }
  });

  it('draws no mark on Not groomed or Needs answers', () => {
    for (const state of ['not_groomed', 'needs_answers'] as const) {
      const { container, unmount } = render(<GroomingBadge state={state} />);
      expect(markOf(container.firstElementChild!)).toBeNull();
      unmount();
    }
  });
});
