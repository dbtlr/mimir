import { useMatch } from '@tanstack/react-router';
import { useEffect, useSyncExternalStore } from 'react';

/*
 * What holds the page you are on, when its path cannot say (MMR-815). A held
 * page, one the project holds that names no node in its path (an artifact, a
 * delivery), knows the record it sits under only once its own read lands, so
 * it publishes that record here and the sidebar rings the container it is or
 * sits in (`projectPlaceOf`, `containerListOf`). The entry is keyed by the
 * page's own path, its route match's, not the location: the router moves the
 * location before the leaving page unmounts, so the next page never reads the
 * last one's.
 */

type Held = { pathname: string; holder: string };

let held: Held | undefined;
const listeners = new Set<() => void>();

function publish(next: Held | undefined): void {
  held = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => held;

/**
 * Name the record that holds this page, a node id, for as long as the page
 * shows it; undefined leaves the project holding it. An artifact's page names
 * the record ending its trail.
 */
export function useHolder(holder: string | undefined): void {
  const pathname = useMatch({ select: (m) => m.pathname, strict: false });
  useEffect(() => {
    if (holder === undefined) {
      return undefined;
    }
    const entry = { holder, pathname };
    publish(entry);
    return () => {
      if (held === entry) {
        publish(undefined);
      }
    };
  }, [holder, pathname]);
}

/** The holder the page at `pathname` named, or undefined when it named none. */
export function useHolderOf(pathname: string): string | undefined {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  return current?.pathname === pathname ? current.holder : undefined;
}
