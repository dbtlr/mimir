import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { seedQuery } from '../api/browse-queries';
import type { EngineSeed } from '../api/browse-queries';
import { isNotFound } from '../api/errors';
import { AuthoringSheet } from './authoring-sheet';
import { toast } from './patterns/notice';
import { SeedKindChip } from './seed-kind-chip';

/**
 * The promote sheet (Meridian 24a, MMR-248) — the authoring sheet arriving full
 * from a seed. A thin adapter: it reads the seed's body (list rows omit
 * `description`) and hands the {@link AuthoringSheet} its promote seam — the
 * prefill (title/description), the context line naming the seed, and the promote context
 * that locks the type, suggests the home, and swaps the submit to the promote
 * endpoint. "Promote & open" routes to the spawned task's page (`/p/KEY/<seq>`).
 *
 * The sheet mounts on the click regardless of the body read — the list-row title
 * shows at once and the description folds in (pending until then) when the detail
 * lands — so a cold or slow read never dead-clicks the promote verb. A read
 * that finds the seed gone toasts and resets the parent's promoting state
 * instead of hanging silent; any other failed read keeps the sheet on its
 * draft with the commit held until the read recovers (ADR 0013 §5).
 */
export function SeedPromoteSheet({
  seed,
  open,
  onOpenChange,
  offline,
  sent,
}: {
  /** The seed as its surface read it; a list row carries no body, the detail read does. */
  seed: Pick<EngineSeed, 'id' | 'project' | 'kind' | 'title' | 'description'>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offline?: boolean;
  /** Told as the promotion is sent and whether it landed (the desktop Seeds inspector, MMR-978). */
  sent?: (seedId: string) => (succeeded: boolean) => void;
}) {
  // Same key the seed page already fetched, so the body is typically warm —
  // but the sheet can open before that read lands.
  const detail = useQuery({ ...seedQuery(seed.id), enabled: open });
  const body = detail.data;
  // The body prose may already ride the seed the caller passes (the seed page
  // hands its detail straight through); only a genuinely missing description
  // is "pending".
  const descriptionPending = detail.isPending && seed.description == null;

  // A seed gone from the host can't be promoted: toast and reset the parent's
  // promoting state. A read that merely failed (offline, a host fault) keeps
  // the draft and holds the commit below.
  const gone = isNotFound(detail.error);
  useEffect(() => {
    if (open && gone) {
      toast.error(`Couldn't find ${seed.id} to promote — it may have been removed.`);
      onOpenChange(false);
    }
  }, [open, gone, seed.id, onOpenChange]);

  return (
    <AuthoringSheet
      open={open}
      onOpenChange={onOpenChange}
      projectKey={seed.project}
      offline={offline === true || detail.isError}
      prefill={{
        description: body?.description ?? seed.description ?? undefined,
        title: body?.title ?? seed.title,
      }}
      descriptionPending={descriptionPending}
      promote={{ kind: seed.kind, seedId: seed.id, ...(sent === undefined ? {} : { sent }) }}
      context={
        <>
          <span className="font-mono">{seed.id}</span> {seed.title}{' '}
          <SeedKindChip kind={seed.kind} className="ml-1 align-[1px]" />
        </>
      }
    />
  );
}
