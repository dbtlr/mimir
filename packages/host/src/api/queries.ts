/*
 * What every area's reads share: the poll interval, the browser's zone, and
 * the key roots the persister treats specially. Each area keeps its reads, as
 * shared `queryOptions`, in its own module beside this one
 * (`shell-queries.ts`, `view-queries.ts`, `node-queries.ts`,
 * `browse-queries.ts`), so work on one area never edits another's file.
 */

/**
 * Polling is the liveness model: ~10s while
 * the document is visible; TanStack Query pauses interval refetches while
 * hidden and refetches on reconnect/focus by default.
 */
export const POLL_MS = 10_000;

/** This browser's IANA timezone — the calendar a bare date is read against.
 * `UTC` is the fallback for a runtime that reports none; the server refuses a
 * bare date with no zone rather than guessing one. */
export function browserTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/**
 * Keep access grants, pairing codes, third-party responses, live agent state, push
 * configuration and the inbox kind settings out of the offline cache. A restored entry could survive
 * repeated reloads for a week.
 */
export const UNPERSISTED_QUERY_KEY_ROOTS: ReadonlySet<string> = new Set([
  'access-grants',
  'agent',
  'devices',
  'kind-settings',
  'push',
  'search',
  't3',
]);
