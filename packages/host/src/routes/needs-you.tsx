import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { reviewQuery } from '../api/view-queries';
import { useConsoleNeedsYouWrites } from '../components/needs-you-deck';
import { needsYouSections } from '../components/needs-you-deck-model';
import type { NeedsYouSection } from '../components/needs-you-deck-model';
import { NeedsYouListView, counted } from '../components/needs-you-list';
import type { NeedsYouListHandle } from '../components/needs-you-list';
import { OfflineBanner } from '../components/offline-banner';
import { RecordPending } from '../components/patterns/record-pending';
import { FrameOffline } from '../components/project-frame';
import { actionButtonVariants } from '../components/ui/action-button';
import { cn } from '../lib/cn';
import { connectivity } from '../lib/connectivity';
import { PAGE_COLUMN } from '../lib/page-column';
import { NEEDS_YOU_PATH } from '../lib/record-url';
import { RETURN_TARGET_ATTRIBUTE } from '../lib/return-target';
import { markState } from '../lib/walkthrough-mark';

/*
 * `/needs-you` — the Needs you page: the whole needs-you set, the deck's cards grouped by project,
 * under Home's page head, and a bar at the bottom for Work through all. It
 * reads the review entry Home reads, so the two never disagree. The inbox's
 * count leaves out what the operator cleared, so it can read lower.
 * The page's area is its scroller with the bar under it, so nothing scrolls
 * beneath the bar, and the shell's version footer stays under both.
 */

/** The return-target name of Work through all, which the focus queue's return lands on (MMR-714). */
export const WORK_THROUGH_ENTRY = 'needs-you:work-through';

/** "4 cards, 5 items in 2 projects." */
function summary(sections: readonly NeedsYouSection[], records: number): string {
  const cards = sections.reduce((sum, section) => sum + section.cards.length, 0);
  return `${counted(cards, 'card')}, ${counted(records, 'item')} in ${counted(sections.length, 'project')}.`;
}

/**
 * Whether the scroller has more below its view: the bar's top edge is then the
 * overflow cue. It takes the element itself, not a ref, because the scroller
 * mounts only once the read lands, and a ref's change re-runs no effect.
 */
function useContinues(element: HTMLElement | null): boolean {
  const [continues, setContinues] = useState(false);
  useLayoutEffect(() => {
    if (element === null) {
      return undefined;
    }
    const report = () => {
      setContinues(element.scrollTop + element.clientHeight < element.scrollHeight - 1);
    };
    report();
    element.addEventListener('scroll', report, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(report);
    observer?.observe(element);
    const content = element.firstElementChild;
    if (content !== null) {
      observer?.observe(content);
    }
    return () => {
      element.removeEventListener('scroll', report);
      observer?.disconnect();
    };
  }, [element]);
  return continues;
}

/**
 * The bar under the scroller: on desktop the note, then the page's one solid,
 * which stacks under the note full width when they cannot share a line; on a
 * phone the solid alone, full width. It is navigation, so it stays live offline.
 * Its ground and hairline run past the page's side insets to the screen's
 * edges, its content inset once (`frame-bleed-*`, DESIGN.md, The frame's side insets).
 */
function WorkThroughBar({
  records,
  continues,
  onFocusChange,
}: {
  records: number;
  continues: boolean;
  onFocusChange: (focused: boolean) => void;
}) {
  return (
    <div
      data-slot="work-through-bar"
      data-continues={continues ? '' : undefined}
      className="shrink-0 border-t border-line bg-well-850 frame-bleed-mx-0 frame-bleed-px-0 transition-[box-shadow,border-color] data-continues:border-ink-ghost data-continues:elevation-edge-up light:data-continues:border-line-bright"
    >
      <div
        className={cn(
          PAGE_COLUMN,
          'flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3 md:px-5 md:py-4',
        )}
      >
        {/* The note takes the line's spare room, so the button keeps its width beside it and fills the line alone once it wraps under it. */}
        <p className="m-0 grow-9999 text-meta text-ink-dim max-md:hidden">
          One item at a time, in queue order across projects, then back here.
        </p>
        <Link
          to="/"
          search={{ mode: 'focus' }}
          state={markState({ entry: WORK_THROUGH_ENTRY, opener: NEEDS_YOU_PATH })}
          {...{ [RETURN_TARGET_ATTRIBUTE]: WORK_THROUGH_ENTRY }}
          onFocus={() => {
            onFocusChange(true);
          }}
          onBlur={(event) => {
            // Focus lost to the bar's own removal is still the bar's, for the quiet line to take.
            const link = event.currentTarget;
            queueMicrotask(() => {
              if (link.isConnected) {
                onFocusChange(false);
              }
            });
          }}
          className={cn(actionButtonVariants({ size: 'form', variant: 'action' }), 'grow')}
        >
          {records === 1
            ? 'Work through 1 item'
            : `Work through all ${records.toLocaleString('en-US')}`}
        </Link>
      </div>
    </div>
  );
}

export function NeedsYouPage() {
  const review = useQuery(reviewQuery());
  const conn = connectivity([review]);
  const writes = useConsoleNeedsYouWrites();
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const list = useRef<NeedsYouListHandle>(null);
  // Work through all holds focus: when it leaves with the last card, the quiet line takes it.
  const barFocused = useRef(false);
  const report = review.data;
  const continues = useContinues(scroller);
  const records = report?.queue.length ?? 0;
  const sections = useMemo(() => (report === undefined ? [] : needsYouSections(report)), [report]);
  const empty = sections.length === 0;

  useLayoutEffect(() => {
    if (empty && barFocused.current) {
      barFocused.current = false;
      list.current?.focusQuiet();
    }
  }, [empty]);

  if (report === undefined) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={review.isError} />
      </>
    );
  }

  return (
    <>
      <OfflineBanner {...conn} />
      {/* tabIndex -1: a focus fallback for a control that unmounts itself (focusMain). */}
      <main
        ref={setScroller}
        tabIndex={-1}
        className={cn('min-h-0 flex-1 overflow-y-auto', conn.offline && 'offline-demoted')}
      >
        <div className={cn(PAGE_COLUMN, 'px-3.5 pt-4 pb-10 md:px-5 md:pt-6 md:pb-12')}>
          <header className={cn('mb-8', !empty && 'border-b border-line pb-5')}>
            <h1 className="m-0 text-page leading-9 font-bold text-ink-bright">Needs you</h1>
            {!empty && (
              <p className="mt-1 mb-0 max-w-[62ch] text-body text-pretty text-ink">
                {summary(sections, records)}
              </p>
            )}
          </header>
          <FrameOffline.Provider value={conn.offline}>
            <NeedsYouListView
              ref={list}
              sections={sections}
              writes={writes}
              offline={conn.offline}
            />
          </FrameOffline.Provider>
        </div>
      </main>
      {!empty && (
        <WorkThroughBar
          records={records}
          continues={continues}
          onFocusChange={(focused) => {
            barFocused.current = focused;
          }}
        />
      )}
    </>
  );
}
