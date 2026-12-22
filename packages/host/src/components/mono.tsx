import type { ReactNode } from 'react';

/**
 * Machine words beside sans, at its x-height (DESIGN.md, Type). Their line box
 * is the sans line's own, so they add no height to it.
 */
export function Mono({ children }: { children: ReactNode }) {
  return (
    <span className="font-mono leading-none [font-size-adjust:var(--mono-adjust)]">{children}</span>
  );
}
