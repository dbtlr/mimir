import { useId } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { Radio, RadioGroup } from '../ui/radio';
import { useFormSheetBusy } from './form-sheet';

/** One version to keep: its value as it reads, and whose it is ("Your draft", "Revision 4"). */
export type Version<Id extends string> = { id: Id; shown: ReactNode; whose: string };

/**
 * A choice between versions of one value that two people changed: a Radio per
 * version, its value whole over whose it is, on rows a `line` hairline divides.
 * Nothing is chosen until the operator chooses. It holds while its Form sheet commits.
 */
export function VersionChoice<Id extends string>({
  label,
  versions,
  value,
  onChange,
}: {
  label: string;
  versions: readonly Version<Id>[];
  value: Id | null;
  onChange: (id: Id) => void;
}) {
  const group = useId();
  const busy = useFormSheetBusy();
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      disabled={busy}
      onValueChange={(next) => {
        const chosen = versions.find(({ id }) => id === next);
        if (chosen !== undefined) {
          onChange(chosen.id);
        }
      }}
      onKeyDownCapture={(event) => {
        // UI SDK's radios send the form around them on Enter, which here would save the draft.
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      className="mt-3 flex flex-col border-t border-line"
    >
      {versions.map(({ id, shown, whose }) => (
        <label
          key={id}
          className={cn(
            'flex min-h-11 items-start gap-3 border-b border-line py-3 last:border-b-0 last:pb-0 has-[:focus-visible]:rounded-md has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
            busy ? 'cursor-not-allowed' : 'cursor-pointer',
          )}
        >
          <Radio
            value={id}
            aria-labelledby={`${group}-${id}`}
            aria-describedby={`${group}-${id}-whose`}
            // The row draws the focus ring, so the radio's own would frame inside a frame.
            className="mt-[0.1875rem] focus-visible:outline-none"
          />
          <span className="min-w-0 flex-1">
            <span
              id={`${group}-${id}`}
              className={cn(
                'block text-[0.9375rem] leading-[1.375rem] whitespace-pre-wrap wrap-anywhere',
                value === id ? 'text-ink-bright' : 'text-ink',
              )}
            >
              {shown}
            </span>
            <span id={`${group}-${id}-whose`} className="block text-meta leading-5 text-ink-dim">
              {whose}
            </span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}
