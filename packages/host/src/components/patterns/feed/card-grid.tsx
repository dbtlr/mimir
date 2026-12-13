import type { ReactNode } from 'react';

import { cn } from '../../../lib/cn';

/**
 * Stack on phones. On desktop fit two 300px tracks with a 12px gap when the
 * grid has room for them (desktop Tasks is a table instead, ADR 0050's
 * MMR-971 refinement). Empty tracks stay put across status groups. A held
 * grid gives the Needs you deck uniform row heights (MMR-721).
 */
export function CardGrid({ children, held = false }: { children: ReactNode; held?: boolean }) {
  return (
    <div className="@container">
      <div
        data-slot="card-grid"
        data-held={held ? '' : undefined}
        className={cn('grid gap-2 md:gap-3 md:@min-[612px]:grid-cols-2', held && 'auto-rows-fr')}
      >
        {children}
      </div>
    </div>
  );
}
