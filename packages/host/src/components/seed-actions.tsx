import type { SeedLane } from '@mimir/contract';
import { onlineManager, useIsMutating, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { EngineSeed } from '../api/browse-queries';
import {
  promoteSeedKey,
  seedVerbKey,
  useParkSeed,
  useRejectSeed,
  useResolveSeed,
  useUnparkSeed,
} from '../api/seed-mutations';
import { copyText } from '../lib/clipboard';
import { useBrowserOnline } from '../lib/connectivity';
import { seedPath } from '../lib/record-url';
import { laneOf } from '../lib/seed-lanes';
import type { SeedStanding } from '../lib/seed-lanes';
import type { ActionMenuAction } from './patterns/action-menu';
import { Reason } from './patterns/reason';

/*
 * A seed's actions, shared by its page's Your call card and More (ADR 0019,
 * MMR-814 refinement) and the desktop Seeds inspector (ADR 0050, MMR-978
 * refinement): the lane's verbs in order, the Reason dialogs they open, and
 * More's Edit and Copy link.
 */

/** The verb that waits on a reason, while its Reason dialog is open. */
type PendingVerb = 'park' | 'reject' | 'resolve' | null;

/** A seed verb: what it does, and whether it asks for a reason first. */
export type SeedVerbKey = 'park' | 'promote' | 'reject' | 'resolve' | 'unpark';

const VERB_LABEL: Record<SeedVerbKey, string> = {
  park: 'Park…',
  promote: 'Promote',
  reject: 'Reject…',
  resolve: 'Resolve…',
  unpark: 'Unpark',
};

/**
 * A live seed's verbs, by lane, in reading order: untriaged, Promote,
 * Reject…, and Park…; promoted, Promote and Reject… (the lifecycle machine
 * takes a promoted seed only to resolved or rejected, so it cannot park);
 * parked, Unpark and Promote; ready, Resolve… and Promote. The first is the
 * solid button. A settled seed has none.
 */
export function seedVerbOrder(lane: SeedLane): SeedVerbKey[] {
  switch (lane) {
    case 'untriaged': {
      return ['promote', 'reject', 'park'];
    }
    case 'promoted': {
      return ['promote', 'reject'];
    }
    case 'parked': {
      return ['unpark', 'promote'];
    }
    case 'ready': {
      return ['resolve', 'promote'];
    }
    case 'settled': {
      return [];
    }
    default: {
      const _exhaustive: never = lane;
      return _exhaustive;
    }
  }
}

/** One of a seed's verbs as a surface places it: its label, and its press, given the button pressed. */
export type SeedVerb = {
  key: SeedVerbKey;
  label: string;
  /** It opens a dialog: the Reason dialog, or Promote's sheet. */
  asks: boolean;
  run: (opener: HTMLElement) => void;
};

/**
 * A seed's verbs and the Reason dialogs they open, bound to the seed they
 * were opened for, for the Your call card and the desktop Seeds inspector
 * (ADR 0050, MMR-978 refinement) to place. Reject…, Park…, and Resolve…
 * take their reason through the Reason dialog, which holds until the write
 * lands and holds its commit while the console is offline, so nothing queues
 * for reconnect (ADR 0013 §5). Every verb stays off while one runs, read from
 * the mutation cache so a surface that remounts finds it held, or while the
 * console is offline. `sent` hears each lifecycle write as it goes and
 * whether it landed (ADR 0050, MMR-976 refinement). A dialog closing hands
 * focus back to the verb that opened it while it shows, else `fallbackFocus`.
 */
export function useSeedVerbs({
  seed,
  offline,
  onPromote,
  fallbackFocus,
  sent,
}: {
  seed: SeedStanding & { id: string };
  offline: boolean;
  /** Open Promote's sheet, from the button pressed. */
  onPromote: (opener: HTMLElement) => void;
  fallbackFocus: () => HTMLElement | null;
  sent?: (key: string) => (succeeded: boolean) => void;
}): {
  verbs: SeedVerb[];
  /** The console is offline: nothing is sent. */
  held: boolean;
  /** A verb's write to this seed is in flight: every verb holds until it lands. */
  writing: boolean;
  /** Either: the verbs are off. */
  off: boolean;
  dialogs: ReactNode;
} {
  // The verb whose Reason dialog is open, and the lane its decision was drafted in.
  const [pending, setPending] = useState<{
    verb: Exclude<PendingVerb, null>;
    lane: SeedLane;
  } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  // Set once the open dialog's write succeeds: every such write moves the seed out of its
  // lane, so the verb that opened the dialog leaves and focus goes to the fallback.
  const landed = useRef(false);
  const reject = useRejectSeed(seed.id);
  const resolve = useResolveSeed(seed.id);
  const park = useParkSeed(seed.id);
  const unpark = useUnparkSeed(seed.id);
  const writing =
    useIsMutating({ mutationKey: seedVerbKey(seed.id) }) +
      useIsMutating({ mutationKey: promoteSeedKey(seed.id) }) >
    0;
  const browserOnline = useBrowserOnline();
  const commitHeld = offline || !browserOnline;
  const off = commitHeld || writing;
  const qc = useQueryClient();
  // Read at the press, not the render: a second press can land before the hold renders.
  const sendable = () =>
    !commitHeld &&
    onlineManager.isOnline() &&
    qc.isMutating({ mutationKey: seedVerbKey(seed.id) }) +
      qc.isMutating({ mutationKey: promoteSeedKey(seed.id) }) ===
      0;
  const lane = laneOf(seed);
  // A dialog whose seed moved to another lane while it was open (elsewhere, or a refetch)
  // closes, unless its own write is what moved it: a decision drafted for one lane never
  // commits in another, even where the verb is still offered (Reject on a promoted seed).
  const writes = { park, reject, resolve };
  if (pending !== null && lane !== pending.lane && !writes[pending.verb].isPending) {
    setPending(null);
  }
  // Send a write, telling `sent` as it goes and whether it landed; a refusal is already toasted.
  const send = async (write: () => Promise<unknown>) => {
    const settle = sent?.(seed.id);
    try {
      await write();
      settle?.(true);
    } catch (error) {
      settle?.(false);
      throw error;
    }
  };
  const ask = (verb: Exclude<PendingVerb, null>) => (el: HTMLElement) => {
    opener.current = el;
    landed.current = false;
    setPending({ lane, verb });
  };
  const runs: Record<SeedVerbKey, (el: HTMLElement) => void> = {
    park: ask('park'),
    promote: onPromote,
    reject: ask('reject'),
    resolve: ask('resolve'),
    unpark: () => {
      void (async () => {
        try {
          await send(() => unpark.mutateAsync());
        } catch {
          // The write's own error handler has shown the refusal.
        }
      })();
    },
  };
  const verbs = seedVerbOrder(lane).map((key) => ({
    asks: key !== 'unpark',
    key,
    label: VERB_LABEL[key],
    run: (el: HTMLElement) => {
      if (sendable()) {
        runs[key](el);
      }
    },
  }));
  // The dialogs sit beside the verbs, not among them: a park or a reject swaps the card for the
  // outcome banner while its dialog is open, and a dialog inside it would unmount and drop focus.
  const returnTo = () =>
    !landed.current && opener.current?.isConnected === true ? opener.current : fallbackFocus();
  const close = () => {
    setPending(null);
  };
  const commit = (write: (reason: string) => Promise<unknown>) => async (reason: string) => {
    await send(() => write(reason));
    landed.current = true;
  };
  const dialogs = (
    <>
      <Reason
        title="Park seed"
        commitHeld={commitHeld}
        open={pending?.verb === 'park'}
        onClose={close}
        finalFocus={returnTo}
        commits={[{ label: 'Park', onCommit: commit((reason) => park.mutateAsync(reason)) }]}
      />
      <Reason
        title="Reject seed"
        commitHeld={commitHeld}
        required
        open={pending?.verb === 'reject'}
        onClose={close}
        finalFocus={returnTo}
        commits={[
          {
            label: 'Reject',
            onCommit: commit((reason) => reject.mutateAsync(reason)),
            // Rejecting ends the seed, so its confirm wears the red hairline (ADR 0019, MMR-635).
            variant: 'destructiveOutline',
          },
        ]}
      />
      <Reason
        title="Resolve seed"
        commitHeld={commitHeld}
        required
        open={pending?.verb === 'resolve'}
        onClose={close}
        finalFocus={returnTo}
        commits={[{ label: 'Resolve', onCommit: commit((reason) => resolve.mutateAsync(reason)) }]}
      />
    </>
  );
  return { dialogs, held: commitHeld, off, verbs, writing };
}

/**
 * More's rows for a seed: Edit while the seed is live, then Copy link. Edit
 * holds while `editable` is false: offline, or before the seed's body is
 * read, since the edit sheet saves the body it was opened on.
 */
export function seedMoreActions(
  seed: Pick<EngineSeed, 'id' | 'lifecycle' | 'readyToResolve'>,
  editable: boolean,
  onEdit: () => void,
): ActionMenuAction[][] {
  const edit: ActionMenuAction[] =
    laneOf(seed) === 'settled'
      ? []
      : [{ disabled: !editable, key: 'edit', kind: 'action', label: 'Edit', onSelect: onEdit }];
  const copy: ActionMenuAction = {
    key: 'copy-link',
    kind: 'action',
    label: 'Copy link',
    onSelect: () =>
      void copyText(`${globalThis.location.origin}${seedPath(seed.id)}`, {
        copied: `Copied the link to ${seed.id}`,
        failed: `Couldn't copy the link to ${seed.id}.`,
      }),
  };
  return [edit, [copy]];
}
