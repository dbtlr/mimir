import type { ConsoleOutput } from '@mimir/contract';
import { queryOptions } from '@tanstack/react-query';

import { briefInbox } from './fns/briefs';

/*
 * The daily brief's reads (ADR 0048). Their key root, `briefs`, is one of the
 * write keys, so every write refreshes them: an archive takes a project's
 * brief out of the inbox, and a read mark takes it out too.
 */

/** One inbox entry: a project's latest unread brief, as the Engine returns it. */
export type InboxBrief = ConsoleOutput<'briefInbox'>[number];

/** The inbox: each active project's latest unread brief with pieces, newest first. */
export const briefInboxQuery = queryOptions({
  queryFn: () => briefInbox({ data: {} }),
  queryKey: ['briefs', 'inbox'],
});
