import type { ReactNode } from 'react';

import { cn } from '../../../lib/cn';

/**
 * Stack on phones. On desktop fit two or, for Tasks, three 300px tracks
 * with 12px gaps (ADR 0050). Empty tracks stay put across status groups.
 * A held grid gives the Needs you deck uniform row heights (MMR-721).
 */
export function CardGrid({
  children,
  held = false,
  maxColumns = 2,
}: {
  children: ReactNode;
  held?: boolean;
  maxColumns?: 2 | 3;
}) {
  return (
    <div className="@container">
      <div
        data-slot="card-grid"
        data-held={held ? '' : undefined}
        className={cn(
          'grid gap-2 md:gap-3 md:@min-[612px]:grid-cols-2',
          maxColumns === 3 && 'md:@min-[924px]:grid-cols-3',
          held && 'auto-rows-fr',
        )}
      >
        {children}
      </div>
    </div>
  );
}
