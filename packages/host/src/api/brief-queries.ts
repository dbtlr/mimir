import type { ConsoleOutput, EngineBrief } from '@mimir/contract';
import { queryOptions } from '@tanstack/react-query';

import { briefChanges, briefRecords, getBrief, latestBrief } from './fns/briefs';

/*
 * The daily brief's reads: a project's latest brief, one brief by its id, the
 * records a brief's pieces cite, and the strip's counts. Their key root,
 * `briefs`, is one of the write keys, so every write refreshes them: a read
 * mark clears the Brief tab's dot, and a cited record's change reaches the brief
 * that cites it. The inbox lists an unread brief through its own read
 * (`inboxQuery`). The brief switch's write is in brief-mutations.ts, and the read
 * mark is the inbox's own (inbox-mutations.ts).
 */

/** A project's latest brief, or null when it has none. The frame reads it for the tab's dot. */
export const latestBriefQuery = (project: string) =>
  queryOptions({
    queryFn: () => latestBrief({ data: { project } }),
    queryKey: ['briefs', 'latest', project],
  });

/** One brief by its id, for its own page (`/p/KEY/bN`). */
export const briefQuery = (id: string) =>
  queryOptions({
    queryFn: () => getBrief({ data: { id } }),
    queryKey: ['briefs', 'one', id],
  });

/** The records a brief cites, by its id, with their kinds and titles. They change rarely, so polling stops. */
export const briefRecordsQuery = (id: string) =>
  queryOptions({
    queryFn: () => briefRecords({ data: { id } }),
    queryKey: ['briefs', 'records', id],
    refetchInterval: false,
  });

/** The strip's read: what changed on the project through a brief. */
export type BriefChanges = NonNullable<ConsoleOutput<'briefChanges'>>;

/**
 * The strip's counts for one brief, read by its id, so the Brief tab and an
 * earlier brief's own page each count through the brief they show. A
 * project's first brief reads null: it has no strip. A saved
 * brief's window is fixed, but what it counts can change (a task reopened
 * elsewhere), so the strip polls like the console's other reads.
 */
export const briefChangesQuery = (brief: EngineBrief) =>
  queryOptions({
    queryFn: () => briefChanges({ data: { id: brief.id } }),
    queryKey: ['briefs', 'changes', brief.id],
  });
