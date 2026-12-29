import { useMemo } from 'react';

import { cn } from '../lib/cn';
import { SPOKEN, remarkWordMarks } from '../lib/wording-marks';
import type { MarkClasses, WordMark, WordMarkOptions } from '../lib/wording-marks';
import { MarkdownBody } from './markdown-body';
import type { MarkdownSize } from './markdown-body';

/*
 * A rule's wording with its changed words marked (DESIGN.md, Changed words):
 * no hue, since teal, green, and violet each say something else. Every place
 * that shows marks shows the key with them.
 */

/** Each mark's look, on its words and on its name in the key. */
export const MARK_CLASS: MarkClasses = {
  added:
    'box-decoration-clone rounded-[2px] bg-ink-bright/12 px-px text-ink-bright underline decoration-ink-dim decoration-1 underline-offset-3 light:bg-ink-bright/8',
  late: 'box-decoration-clone rounded-[2px] bg-ink-bright/22 px-[3px] font-semibold text-ink-bright underline decoration-ink-bright decoration-wavy decoration-1 underline-offset-2 light:bg-ink-bright/18',
  removed: 'text-ink-dim line-through decoration-ink-dim',
};

/** `late` where it marks what was edited since a text was opened, not since a check. */
export const JUST_ADDED = {
  name: 'Just added',
  spoken: { ...SPOKEN, late: { end: 'end of just added', start: 'just added' } },
} as const;

/** Fenced code is dark in both themes, so its marks take the dark theme's inks. */
const CODE_MARK_INK =
  '[&_pre]:[--color-ink-bright:var(--color-machine-ink-bright)] [&_pre]:[--color-ink-dim:var(--color-machine-ink-dim)]';

/**
 * One text with its changes marked against another. `show` says which of the
 * two it is: the later text with what it adds, the earlier one with what it
 * loses, or the later one with both in place. `cut` quotes only what changed.
 */
export function MarkedWording({
  children,
  against,
  show,
  checked,
  cut = false,
  spoken,
  size = 'body',
  className,
}: Omit<WordMarkOptions, 'classes'> & {
  children: string;
  size?: MarkdownSize;
  className?: string;
}) {
  const plugins = useMemo(
    () => [() => remarkWordMarks({ against, checked, classes: MARK_CLASS, cut, show, spoken })],
    [against, checked, cut, show, spoken],
  );
  return (
    <MarkdownBody size={size} className={cn(CODE_MARK_INK, className)} remarkPlugins={plugins}>
      {children}
    </MarkdownBody>
  );
}

const MARK_NAME: Record<WordMark, string> = {
  added: 'Added',
  late: 'Edited after the check',
  removed: 'Removed',
};

/** The marks a comparison of two texts can hold. */
const CHANGE_MARKS: readonly WordMark[] = ['added', 'removed'];

/** Names each mark in its own look, above the text that carries them. `marks` lists only the ones the text can hold. */
export function MarkKey({
  marks = CHANGE_MARKS,
  late = MARK_NAME.late,
  className,
}: {
  marks?: readonly WordMark[];
  /** What `late` is called here, when it is not an edit after a check (`JUST_ADDED`). */
  late?: string;
  className?: string;
}) {
  return (
    <ul
      aria-label="Marks"
      className={cn('flex flex-wrap gap-x-4 gap-y-1 text-meta leading-5', className)}
    >
      {marks.map((mark) => (
        <li key={mark}>
          <span className={MARK_CLASS[mark]}>{mark === 'late' ? late : MARK_NAME[mark]}</span>
        </li>
      ))}
    </ul>
  );
}
