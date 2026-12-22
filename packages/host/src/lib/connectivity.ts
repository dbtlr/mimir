import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

const subscribeOnline = (onChange: () => void) => onlineManager.subscribe(onChange);
const isOnline = () => onlineManager.isOnline();

/**
 * The browser's own online signal (TanStack's onlineManager), kept apart from
 * the host-read offline state below: a write control holds its commit when
 * either says offline, so nothing queues for reconnect.
 */
export function useBrowserOnline() {
  return useSyncExternalStore(subscribeOnline, isOnline, () => true);
}

/** What a page says when a switch flipped offline did not change. */
export const SWITCH_OFFLINE_TEXT = "You're offline, so the switch didn't change.";

/**
 * The offline read: unreachable-for-any-reason is ONE state,
 * derived from the queries on screen — any errored query means the server
 * didn't answer; the freshest `dataUpdatedAt` is the last-sync time. Queries
 * keep polling, so reconnection heals without ceremony.
 */
export type ConnectivitySource = {
  isError: boolean;
  dataUpdatedAt: number;
};

export type Connectivity = {
  offline: boolean;
  /** ms epoch of the freshest successful read on screen; null = never synced. */
  lastSync: number | null;
};

export function connectivity(queries: readonly ConnectivitySource[]): Connectivity {
  const offline = queries.some((q) => q.isError);
  const synced = queries.map((q) => q.dataUpdatedAt).filter((t) => t > 0);
  return { lastSync: synced.length > 0 ? Math.max(...synced) : null, offline };
}

/**
 * Whether a read has nothing to show and nothing coming: it failed, or it is
 * paused before its first answer while offline, so its place says it could not
 * load. A read paused online (a retry waiting for the tab's focus) resumes.
 */
export function unread(read: {
  isError: boolean;
  isPending: boolean;
  fetchStatus: string;
}): boolean {
  return (
    read.isError || (read.isPending && read.fetchStatus === 'paused' && !onlineManager.isOnline())
  );
}
