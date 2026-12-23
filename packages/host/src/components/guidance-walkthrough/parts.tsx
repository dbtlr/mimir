import type { ReactNode } from 'react';

import { copyText } from '../../lib/clipboard';
import { cn } from '../../lib/cn';
import { RULE_KIND_WORD } from '../../lib/guidance-list';
import type { ChangeRule } from '../../lib/use-change-rules';
import { MetaDot, Quote, TextButton } from '../guidance-change-parts';

/* Small pieces the walkthrough's screens share. */

/** A label over one part of a screen. `ruled` sets the part apart with a hairline. */
export function Part({
  label,
  ruled = false,
  className,
  children,
}: {
  label: string;
  ruled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className={cn('mt-6', ruled && 'border-t border-line pt-6', className)}
    >
      <h3 className="mb-2 text-meta leading-5 font-semibold text-ink-dim">{label}</h3>
      {children}
    </section>
  );
}

/** The line over a rule: its kind, its ID, and what it applies to. */
export function RuleLine({ rule: { base, draft, kind } }: { rule: ChangeRule }) {
  const applies = draft.applies_to ?? base?.applies_to ?? '';
  return (
    <p className="mb-3 text-meta leading-5 text-pretty text-ink-dim wrap-anywhere">
      {kind !== undefined && (
        <>
          {RULE_KIND_WORD[kind]}
          <MetaDot />
        </>
      )}
      <span className="font-mono">{draft.rule}</span>
      {applies !== '' && (
        <>
          <MetaDot />
          {applies}
        </>
      )}
    </p>
  );
}

/** Words the operator typed that a refusal kept from being sent, to copy. */
export function UnsentWords({ words }: { words: string }) {
  return (
    <Part label="What you wrote, which wasn’t sent" ruled>
      <Quote className="text-body text-pretty whitespace-pre-line text-ink">{words}</Quote>
      <TextButton
        className="mt-3 block"
        onClick={() => {
          void copyText(words, {
            copied: 'Copied what you wrote.',
            failed: 'Couldn’t copy it. Select the words to copy them.',
          });
        }}
      >
        Copy it
      </TextButton>
    </Part>
  );
}
