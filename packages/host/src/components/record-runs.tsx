import type { ReactNode } from 'react';

import type { RecordRuns } from '../lib/inbox-words';

const runs = (words: RecordRuns, idClass: string): ReactNode =>
  words.length === 0
    ? undefined
    : words.map((run, i) =>
        typeof run === 'string' ? (
          run
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- a sentence's runs never reorder
          <span key={i} className={idClass}>
            {run.id}
          </span>
        ),
      );

/** A detail's runs, its record IDs in mono; nothing when it has none. */
export const recordRuns = (words: RecordRuns): ReactNode => runs(words, 'font-mono');

/** A detail lead's runs: an ID takes the words' x-height, and never splits across lines (DESIGN.md, Detail lead). */
export const leadRuns = (words: RecordRuns | undefined): ReactNode =>
  words === undefined
    ? undefined
    : runs(words, 'font-mono whitespace-nowrap [font-size-adjust:var(--mono-adjust)]');
