import type { ReactNode } from 'react';

import type { RecordRuns } from '../lib/inbox-words';
import { Mono } from './mono';

const runs = (words: RecordRuns, idOf: (id: string, key: number) => ReactNode): ReactNode =>
  words.length === 0
    ? undefined
    : words.map((run, i) => (typeof run === 'string' ? run : idOf(run.id, i)));

/** A detail's runs, its record IDs in mono; nothing when it has none. */
export const recordRuns = (words: RecordRuns): ReactNode =>
  runs(words, (id, key) => (
    <span key={key} className="font-mono">
      {id}
    </span>
  ));

/** A detail lead's runs: an ID sits level with the words and never splits across lines (DESIGN.md, Detail lead). */
export const leadRuns = (words: RecordRuns | undefined): ReactNode =>
  words === undefined
    ? undefined
    : runs(words, (id, key) => (
        <span key={key} className="whitespace-nowrap">
          <Mono>{id}</Mono>
        </span>
      ));
