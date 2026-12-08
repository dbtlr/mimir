import { useQuery } from '@tanstack/react-query';
import type { Ref } from 'react';

import { healthQuery } from '../api/shell-queries';
import { BUILD_VERSION } from '../lib/build-version';
import { usePwaUpdate } from './pwa-update-provider';

/**
 * The always-reachable build signal (MMR-260): a days-old binary serves a
 * baked-in bundle with no other way to tell "stale binary" from "broken
 * design." Renders the host's reported version (falling back to the loaded
 * bundle's own when unreachable) and, when the two disagree, a quiet
 * "update available" hint — the reload/restart is on the operator, this is
 * only the tell. Deliberately achromatic (ADR 0019 §1): a version mismatch is
 * neither a status nor an attention-set member, so it earns no hue of its own.
 * The shell measures it through `ref`, so a desktop Notice clears its strip.
 * It meets the screen's bottom edge, so its text sits above a notched
 * phone's home indicator, upright or sideways (MMR-947).
 */
export function VersionFooter({ ref }: { ref?: Ref<HTMLElement> }) {
  const health = useQuery(healthQuery);
  const update = usePwaUpdate();
  const serverVersion = health.data?.version;
  const stale = serverVersion !== undefined && serverVersion !== BUILD_VERSION;

  return (
    <footer
      ref={ref}
      className="flex items-center justify-center gap-1.5 border-t border-line frame-px-3 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
    >
      <span
        data-testid="console-version"
        className="font-mono text-micro text-ink-dim"
        title={
          serverVersion === undefined
            ? `console ${BUILD_VERSION}`
            : `host ${serverVersion} · console ${BUILD_VERSION}`
        }
      >
        {serverVersion ?? BUILD_VERSION}
      </span>
      {stale && (
        <button
          type="button"
          className="rounded text-micro text-ink-dim underline decoration-ink-ghost underline-offset-2 hover:text-ink-bright focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          title={`This console bundle (${BUILD_VERSION}) doesn't match the running host (${serverVersion}) — reload to converge; if the console is the newer side, update the host instead.`}
          disabled={update.phase === 'applying'}
          onClick={() => void update.refreshNow()}
        >
          · {update.phase === 'applying' ? 'refreshing…' : 'refresh console'}
        </button>
      )}
    </footer>
  );
}
