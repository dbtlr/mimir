import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { ActionButton } from '../ui/action-button';
import { FIELD_LABEL_CLASS, FORM_PROSE_CLASS } from '../ui/field';
import { BLOCK_PROPS } from './form-block';

/** How long the button reads Copied. */
const COPIED_MS = 2000;

/** The value's ground: a nested block for a value, the machine ground for a command. */
const GROUND = {
  machine: 'border-line-bright bg-machine text-machine-ink',
  value: 'border-line-bright bg-well-800 text-ink-bright',
} as const;

/**
 * Copy value: use it for text the operator takes somewhere else, such as an
 * access grant's token or the command that connects an agent. The text stands
 * whole in a box, and its button copies it. The answer shows in place, not in a
 * Notice, which would cover the sheet's Close on a phone: the button reads
 * Copied for a moment, and when the browser refuses its clipboard (a console
 * served over plain HTTP has none) the text is selected, ready to copy by hand.
 */
export function CopyValue({
  label,
  value,
  copyLabel,
  ground = 'value',
  solid = false,
  before,
  help,
  copy,
}: {
  /** Names the value. Drawn above it as a field's label, unless `before` leads instead. */
  label: string;
  value: string;
  /** Names what the button copies: "Copy token". */
  copyLabel: string;
  ground?: keyof typeof GROUND;
  /** The button is the surface's one solid. */
  solid?: boolean;
  /** A line to read before the value, in the label's place. */
  before?: ReactNode;
  /** Help 8 under the value. */
  help?: ReactNode;
  /** Writes the clipboard, and answers whether it did. */
  copy: (text: string) => Promise<boolean>;
}) {
  const box = useRef<HTMLElement>(null);
  const [answer, setAnswer] = useState<'copied' | 'refused'>();
  const copied = answer === 'copied';
  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timer = setTimeout(() => setAnswer(undefined), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const press = async () => {
    const landed = await copy(value);
    if (!landed && box.current !== null) {
      getSelection()?.selectAllChildren(box.current);
    }
    setAnswer(landed ? 'copied' : 'refused');
  };

  return (
    <div
      {...BLOCK_PROPS}
      role="group"
      aria-label={label}
      className={cn(BLOCK_PROPS.className, 'flex flex-col gap-4')}
    >
      <div className="flex flex-col gap-2">
        {before === undefined ? (
          <span aria-hidden className={FIELD_LABEL_CLASS}>
            {label}
          </span>
        ) : (
          <p className={FORM_PROSE_CLASS}>{before}</p>
        )}
        <code
          ref={box}
          data-slot="copy-value"
          className={cn(
            'block min-h-[46px] rounded-lg border p-3 font-mono text-meta leading-5 [font-size-adjust:var(--mono-adjust)]',
            ground === 'value' ? 'break-all' : 'wrap-anywhere',
            GROUND[ground],
          )}
        >
          {value}
        </code>
        {help !== undefined && <p className={FORM_PROSE_CLASS}>{help}</p>}
        <p
          role="status"
          className={cn(
            'max-w-[440px] text-meta leading-5 text-pretty text-state-red empty:hidden',
            copied && 'sr-only',
          )}
        >
          {copied && 'Copied'}
          {answer === 'refused' &&
            'Couldn’t copy: the browser refused. The text is selected, so copy it from here.'}
        </p>
      </div>
      <ActionButton
        size="form"
        variant={solid ? 'action' : 'formOutline'}
        className="max-md:w-full md:self-start"
        onClick={() => void press()}
      >
        {/* Both labels hold the button's width, so it stays put as one gives way to the other. */}
        <span className="grid justify-items-center [&>*]:col-start-1 [&>*]:row-start-1">
          <span aria-hidden={copied} className={copied ? 'invisible' : undefined}>
            {copyLabel}
          </span>
          <span aria-hidden={!copied} className={copied ? undefined : 'invisible'}>
            Copied
          </span>
        </span>
      </ActionButton>
    </div>
  );
}
