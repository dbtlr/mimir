import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, Ref } from 'react';

import { cn } from '../lib/cn';
import { PAGE_COLUMN } from '../lib/page-column';
import { CONTINUES_FOOT } from './patterns/scroll-cue';
import { ActionButton } from './ui/action-button';

/** While the bar shows, says on the root how tall it is, so a desktop Notice clears it (`NoticeHost`). */
const BAR_VARIABLE = '--page-bar-height';

/**
 * The one bar for the whole draft, under the page's scroller while there is
 * anything to save: what waits, Cancel, and Preview, which holds the save. It
 * takes no room from the scroller's end, so it covers no field.
 */
export function WorkflowDraftBar({
  wrong,
  continues,
  onCancel,
  onPreview,
  previewRef,
  children,
}: {
  /** What the bar says is a fault or a failure. */
  wrong: boolean;
  /** The page runs on under the bar (`useScrollCue`). */
  continues: boolean;
  onCancel: () => void;
  onPreview: () => void;
  previewRef: Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = bar.current;
    if (node === null) {
      return undefined;
    }
    const root = node.ownerDocument.documentElement;
    const measure = () => {
      root.style.setProperty(BAR_VARIABLE, `${String(node.offsetHeight)}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty(BAR_VARIABLE);
    };
  }, []);
  return (
    <section
      ref={bar}
      aria-label="Draft"
      data-continues={continues ? '' : undefined}
      className={cn(
        'relative z-10 shrink-0 border-t border-line bg-well-850 frame-bleed-mx-0 frame-bleed-px-0',
        CONTINUES_FOOT,
      )}
    >
      <div
        className={cn(
          PAGE_COLUMN,
          'flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3 md:px-5 md:py-4',
        )}
      >
        <p
          role="status"
          className={cn(
            'm-0 text-meta leading-5 text-pretty max-md:basis-full md:min-w-40 md:flex-1',
            // A link in the note takes a 44 target, which ends where the buttons start.
            'max-md:has-[button]:mb-1',
            wrong ? 'text-state-red' : 'text-ink-dim',
          )}
        >
          {children}
        </p>
        <ActionButton
          size="form"
          variant="formOutline"
          className="max-md:flex-1 max-md:px-3"
          onClick={onCancel}
        >
          Cancel
        </ActionButton>
        <ActionButton
          ref={previewRef}
          size="form"
          aria-haspopup="dialog"
          className="max-md:flex-2 max-md:px-3"
          onClick={onPreview}
        >
          Preview
        </ActionButton>
      </div>
    </section>
  );
}
