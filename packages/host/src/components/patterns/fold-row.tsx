import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '../ui/collapsible';

/*
 * A row of a framed group that opens in place, to edit what it shows (a step of
 * a project's workflow). The whole head is the target: it runs to the frame's
 * 16 insets, so a row in a `FoldFrame` needs no padding of its own. Closing it
 * keeps what was typed, which the caller holds.
 */

/** The frame around the rows: a card with 16 at its sides, a `line` hairline between rows. */
export function FoldFrame({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-[10px] border border-line bg-well-850 px-4 light:shadow-card">
      {children}
    </div>
  );
}

export function FoldRow({
  name,
  detail,
  note,
  open,
  onOpenChange,
  triggerRef,
  closed,
  children,
}: {
  name: string;
  /** A line under the name while the row is closed. */
  detail: string;
  /** At the head's end, before the chevron: "Default", "Changed". */
  note: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef?: (trigger: HTMLButtonElement | null) => void;
  /** What stands under the head while the row is closed. */
  closed?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
      className="border-t border-line first:border-t-0"
    >
      <h3 className="m-0">
        <CollapsibleTrigger
          ref={triggerRef}
          chevron="end"
          animated={false}
          className="-mx-4 w-[calc(100%+2rem)] items-start gap-3 rounded-[9px] px-4 py-3 font-normal hover:text-ink-bright focus-visible:-outline-offset-3 [&>svg]:mt-[0.1875rem] data-[open]:[&>svg]:mt-1"
        >
          {/* Where large text leaves the name too little beside it, the note takes the line under. */}
          <span className="flex min-w-0 flex-1 flex-wrap gap-x-3">
            <span className="min-w-0 flex-[1_1_7rem]">
              <span
                className={cn(
                  'block wrap-anywhere text-ink-bright',
                  open
                    ? 'text-dossier leading-6 font-semibold'
                    : 'text-base leading-[1.375rem] font-medium',
                )}
              >
                {name}
              </span>{' '}
              {!open && (
                <span className="block text-meta leading-5 text-pretty text-ink-dim">
                  {detail}{' '}
                </span>
              )}
            </span>
            <span className={cn('shrink-0 text-meta leading-5', open ? 'mt-0.5' : 'mt-px')}>
              {note}
            </span>
          </span>
        </CollapsibleTrigger>
      </h3>
      {!open && closed}
      {/* At once: a height animation would clip the fields' focus rings. */}
      <CollapsiblePanel animated={false} className="max-w-[600px] pt-2 pb-10">
        {children}
      </CollapsiblePanel>
    </Collapsible>
  );
}
