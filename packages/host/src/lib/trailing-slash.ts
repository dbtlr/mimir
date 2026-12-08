import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';

/** `pathname` without its trailing slashes (`/p/MMR/d4/` → `/p/MMR/d4`); the root `/` stays. */
export function withoutTrailingSlash(pathname: string): string {
  return pathname.replace(/(?<=.)\/+$/, '');
}

/**
 * One record, one URL (MMR-915): an address with a trailing slash moves to the
 * same address without it, keeping the search and hash. The router counts the
 * two as one location, so its redirects cannot make this move, and a route's
 * canonical check compares the unslashed pathname. The move replaces the
 * history entry, as every canonicalizing move does, so Back skips it and the
 * Navigation drawer, which closes on a push, stays as it was.
 */
export function useDropTrailingSlash(): void {
  const router = useRouter();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  useEffect(() => {
    if (withoutTrailingSlash(pathname) === pathname) {
      return;
    }
    // The router's location lags a replace until its load settles, and the
    // router drops the slash itself when a search follows it, so the history,
    // which a replace updates at once, decides whether the move is still due.
    const { hash, pathname: current, search, state } = router.history.location;
    const canonical = withoutTrailingSlash(current);
    if (canonical !== current) {
      router.history.replace(`${canonical}${search}${hash}`, state);
    }
  }, [pathname, router]);
}
