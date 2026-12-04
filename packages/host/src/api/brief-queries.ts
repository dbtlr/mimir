import type { ConsoleOutput, EngineBrief } from '@mimir/contract';
import { queryOptions } from '@tanstack/react-query';

import { briefChanges, briefInbox, briefRecords, getBrief, latestBrief } from './fns/briefs';

/*
 * The daily brief's reads (ADR 0048): the inbox, a project's latest brief, one
 * brief by its id, the records a brief's pieces cite, and the strip's counts.
 * Their key root, `briefs`, is one of the write keys, so every write refreshes
 * them: an archive takes a project's brief out of the inbox, a read mark takes
 * it out too, and a cited record's change reaches the brief that cites it.
 * The writes are in brief-mutations.ts.
 */

/** One inbox entry: a project's latest unread brief, as the Engine returns it. */
export type InboxBrief = ConsoleOutput<'briefInbox'>[number];

/** The inbox: each active project's latest unread brief with pieces, newest first. */
export const briefInboxQuery = queryOptions({
  queryFn: () => briefInbox({ data: {} }),
  queryKey: ['briefs', 'inbox'],
});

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
 * project's first brief reads null: it has no strip (ADR 0048). A saved
 * brief's window is fixed, but what it counts can change (a task reopened
 * elsewhere), so the strip polls like the console's other reads.
 */
export const briefChangesQuery = (brief: EngineBrief) =>
  queryOptions({
    queryFn: () => briefChanges({ data: { id: brief.id } }),
    queryKey: ['briefs', 'changes', brief.id],
  });
