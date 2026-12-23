import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { isRepeatClick, useWalkthroughBusy } from './walkthrough';

const BUTTON_CLASS =
  'flex w-full items-start gap-3 border-b border-line px-3 py-3 text-left disabled:cursor-default focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent enabled:hover:bg-well-850';

/** A rail entry's text: bright and bold when current, ink when reachable, dim when not (still 4.5:1). */
function tone(current: boolean, reachable: boolean): string {
  if (current) {
    return 'font-semibold text-ink-bright';
  }
  return reachable ? 'text-ink' : 'text-ink-dim';
}

/**
 * One step of a walkthrough's rail. `passed` is set once the operator moved
 * past it in this opening, with its mark (a check, a dash) and the outcome
 * under its text; `current` marks the step shown.
 */
export type StepRailEntry = {
  key: string;
  text: ReactNode;
  passed?: { mark: ReactNode; outline?: boolean; outcome: ReactNode };
  /** The mark of the step while it is current and not yet passed. */
  currentMark: ReactNode;
};

/**
 * A walkthrough's rail beside its steps (md and up): a step moved past shows
 * its mark and outcome, and opens its step again; the current one is marked
 * in attention violet; later ones are dimmed and disabled. The last entry is
 * the closing step, when there is one, which the caller names and marks. A Send holds the rail with the layer.
 */
export function StepRail({
  label,
  entries,
  step,
  closing,
  onGo,
}: {
  /** Names the rail's navigation, such as "Decisions". */
  label: string;
  entries: readonly StepRailEntry[];
  step: number;
  /** The closing step's entry, when there is one: its words, its mark, and whether it can be reached. */
  closing: { label: string; mark: ReactNode; ready: boolean } | null;
  onGo: (step: number) => void;
}) {
  const disabled = useWalkthroughBusy();
  const onCheck = step === entries.length;
  return (
    <nav
      aria-label={label}
      className="w-[300px] flex-none overflow-y-auto border-r border-line bg-well-recessed frame-pl-3 pr-3 py-2 max-md:hidden"
    >
      <ol>
        {entries.map(({ key, text, passed, currentMark }, index) => {
          const current = index === step;
          const reachable = passed !== undefined || current;
          return (
            <li key={key} className={cn(current && 'bg-attention/[0.07]')}>
              <button
                type="button"
                className={BUTTON_CLASS}
                disabled={!reachable || disabled}
                aria-current={current ? 'step' : undefined}
                onClick={(event) => {
                  if (!isRepeatClick(event)) {
                    onGo(index);
                  }
                }}
              >
                <span
                  aria-hidden
                  className={cn(
                    'mt-px grid size-[22px] shrink-0 place-items-center rounded-full',
                    passed !== undefined &&
                      (passed.outline === true
                        ? 'text-ink inset-ring-[1.5px] inset-ring-ink-dim'
                        : 'bg-attention/15 text-attention-foreground'),
                    current &&
                      passed === undefined &&
                      'text-attention-foreground inset-ring-[1.5px] inset-ring-attention',
                    !reachable && 'border border-dashed border-ink-faint',
                  )}
                >
                  {passed === undefined ? current && currentMark : passed.mark}
                </span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span
                    className={cn(
                      'text-meta leading-5 text-pretty wrap-anywhere',
                      tone(current, reachable),
                    )}
                  >
                    {text}
                  </span>
                  {passed !== undefined && (
                    <span className="text-meta leading-5 text-ink-bright wrap-anywhere">
                      {passed.outcome}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
        {closing !== null && (
          <li className={cn(onCheck && 'bg-attention/[0.07]')}>
            <button
              type="button"
              className={BUTTON_CLASS}
              disabled={!closing.ready || disabled}
              aria-current={onCheck ? 'step' : undefined}
              onClick={(event) => {
                if (!isRepeatClick(event)) {
                  onGo(entries.length);
                }
              }}
            >
              <span
                aria-hidden
                className={cn(
                  'mt-px grid size-[22px] shrink-0 place-items-center',
                  closing.ready ? 'text-attention-foreground' : 'text-ink-faint',
                )}
              >
                {closing.mark}
              </span>
              <span className={cn('text-meta leading-5', tone(onCheck, closing.ready))}>
                {closing.label}
              </span>
            </button>
          </li>
        )}
      </ol>
    </nav>
  );
}
