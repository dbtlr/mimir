import type { StatusWord } from '@mimir/contract';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import type { EngineSeedDetail } from '../api/browse-queries';
import { browserTimeZone } from '../api/queries';
import { useParkSeed, useRejectSeed, useResolveSeed, useUnparkSeed } from '../api/seed-mutations';
import { useBrowserOnline } from '../lib/connectivity';
import { dayAndTime } from '../lib/day-folds';
import { nodeLink } from '../lib/record-url';
import { laneOf } from '../lib/seed-lanes';
import { becameSummary, seedOutcome } from '../lib/seed-page';
import type { SeedOutcome } from '../lib/seed-page';
import { STATUS_META } from '../lib/status';
import { ago } from '../lib/time';
import { LinkifiedText } from './linkified-text';
import { Fact, Facts } from './patterns/facts';
import { Reason } from './patterns/reason';
import { BannerActions, BannerFacts, BannerText, StateBanner } from './patterns/state-banner';
import { ActionButton } from './ui/action-button';
import { LaneDot } from './ui/status-badge';

/*
 * The one card that leads a seed's Work (ADR 0019, MMR-814 refinement), on
 * the state banner's surface. While the seed waits on a decision it is the
 * Your call card: the lane's dot, "Your call", the seed's age, one sentence
 * on what each verb does, then the lane's verbs, the first of them the page's
 * one solid button. A ready seed takes the attention tone, as Blocked on you
 * does. Once the seed settles, or parks with a reason, the outcome banner
 * stands in its place: the lane, its date, the reason its history recorded,
 * and the tasks it became.
 */

/** The verb that waits on a reason, while its Reason dialog is open. */
type PendingVerb = 'park' | 'reject' | 'resolve' | null;

/** A spawned task's status, once its read has landed. */
export type SpawnedTask = { id: string; status: StatusWord | undefined };

/** The one sentence the Your call card opens with, by lane. */
function decisionPrompt(
  seed: EngineSeedDetail,
  ownerTitle: string,
  spawned: readonly SpawnedTask[],
): string {
  const lane = laneOf(seed);
  if (lane === 'untriaged') {
    return `Promote it into work on the ${ownerTitle} board, reject it with a reason, or park it for later.`;
  }
  if (lane === 'parked') {
    return `It is set aside, so it no longer counts as untriaged. Unpark it to decide now, or promote it into work on the ${ownerTitle} board.`;
  }
  if (lane === 'ready') {
    const only = spawned.length === 1 ? spawned[0]?.status : undefined;
    const settled =
      only === undefined
        ? 'Every task it spawned has settled.'
        : `Its only task was ${STATUS_META[only].label.toLowerCase()}.`;
    return `${settled} Resolve the seed, or promote it again.`;
  }
  return 'Its work is under way. Promote it again for more, or reject it with a reason.';
}

/**
 * A live seed's verbs, by lane: untriaged, Promote, Reject…, and Park…;
 * promoted, Promote and Reject… (the lifecycle machine takes a promoted seed
 * only to resolved or rejected, so it cannot park); parked, Unpark and
 * Promote; ready, Resolve… and Promote. The first is the solid button.
 * Reject…, Park…, and Resolve… take their reason through the Reason dialog,
 * which holds until the write lands and holds its commit while the console is
 * offline, so nothing queues for reconnect (ADR 0013 §5). Every verb stays off
 * while one runs, or while the console is offline.
 */
function SeedCallVerbs({
  lane,
  off,
  onAsk,
  onUnpark,
  onPromote,
}: {
  lane: ReturnType<typeof laneOf>;
  off: boolean;
  /** Open the Reason dialog for a verb, naming the button that asked. */
  onAsk: (which: Exclude<PendingVerb, null>, opener: HTMLElement) => void;
  onUnpark: () => void;
  onPromote: () => void;
}) {
  const verb = (
    key: string,
    label: string,
    onClick: (opener: HTMLElement) => void,
    solid = false,
  ): ReactNode => (
    <ActionButton
      key={key}
      size="header"
      variant={solid ? 'action' : 'formOutline'}
      disabled={off}
      onClick={(event) => {
        onClick(event.currentTarget);
      }}
    >
      {label}
    </ActionButton>
  );
  const promote = (solid: boolean) => verb('promote', 'Promote', onPromote, solid);
  if (lane === 'ready') {
    return (
      <BannerActions>
        {verb('resolve', 'Resolve…', (el) => onAsk('resolve', el), true)}
        {promote(false)}
      </BannerActions>
    );
  }
  if (lane === 'parked') {
    return (
      <BannerActions>
        {verb('unpark', 'Unpark', onUnpark, true)}
        {promote(false)}
      </BannerActions>
    );
  }
  return (
    <BannerActions>
      {promote(true)}
      {verb('reject', 'Reject…', (el) => onAsk('reject', el))}
      {lane === 'untriaged' && verb('park', 'Park…', (el) => onAsk('park', el))}
    </BannerActions>
  );
}

/** "Became": how many tasks the seed spawned and where they stand, then each as a link. */
function BecameFact({ spawned }: { spawned: readonly SpawnedTask[] }) {
  return (
    <Fact label="Became">
      {becameSummary(spawned.map((task) => task.status))}
      {/* Each link a 44 target on a phone (36 from md), pulled back below so the list keeps its rhythm. */}
      <span className="-mb-3 flex flex-wrap gap-x-3 md:-mb-2">
        {spawned.map((task) => (
          <Link
            key={task.id}
            {...nodeLink(task.id)}
            className="inline-flex min-h-11 min-w-11 items-center font-mono text-accent-foreground [font-size-adjust:var(--mono-adjust)] hover:underline focus-visible:outline-2 focus-visible:outline-accent md:min-h-9 md:min-w-0"
          >
            {task.id}
          </Link>
        ))}
      </span>
    </Fact>
  );
}

/** A settled seed, or one parked with a reason: its lane, its date, the reason, and what it became. */
function OutcomeBanner({
  outcome,
  spawned,
  children,
}: {
  outcome: SeedOutcome;
  spawned: readonly SpawnedTask[];
  children?: ReactNode;
}) {
  return (
    <StateBanner
      title={outcome.word}
      dot={<LaneDot lane={outcome.lane} />}
      age={dayAndTime(outcome.at, browserTimeZone())}
    >
      {outcome.reason !== null && (
        <BannerText>
          <p>
            <LinkifiedText>{outcome.reason}</LinkifiedText>
          </p>
        </BannerText>
      )}
      {spawned.length > 0 && (
        <BannerFacts>
          <Facts>
            <BecameFact spawned={spawned} />
          </Facts>
        </BannerFacts>
      )}
      {children}
    </StateBanner>
  );
}

/**
 * The card that leads a seed's Work: the outcome banner once the seed has
 * one (a parked seed's still carries its verbs), else the Your call card
 * while the seed is live. A settled seed always has its banner.
 */
export function SeedCall({
  seed,
  ownerTitle,
  spawned,
  offline,
  onPromote,
  moreRef,
}: {
  seed: EngineSeedDetail;
  /** The owning board's title, which the prompt names. */
  ownerTitle: string;
  spawned: readonly SpawnedTask[];
  offline: boolean;
  onPromote: () => void;
  /** The record header's More, where focus goes when the verb that opened a dialog is gone. */
  moreRef: RefObject<HTMLButtonElement | null>;
}) {
  // The verb whose Reason dialog is open, and the lane its decision was drafted in.
  const [pending, setPending] = useState<{
    verb: Exclude<PendingVerb, null>;
    lane: ReturnType<typeof laneOf>;
  } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  // Set once the open dialog's write succeeds: every such write moves the seed out of its
  // lane, so the verb that opened the dialog leaves the page and focus goes to More.
  const landed = useRef(false);
  const reject = useRejectSeed(seed.id);
  const resolve = useResolveSeed(seed.id);
  const park = useParkSeed(seed.id);
  const unpark = useUnparkSeed(seed.id);
  const browserOnline = useBrowserOnline();
  const commitHeld = offline || !browserOnline;
  const off = commitHeld || [reject, resolve, park, unpark].some((verb) => verb.isPending);
  const lane = laneOf(seed);
  const outcome = seedOutcome(seed);
  // A dialog whose seed moved to another lane while it was open (elsewhere, or a refetch)
  // closes, unless its own write is what moved it: a decision drafted for one lane never
  // commits in another, even where the verb is still offered (Reject on a promoted seed).
  const writes = { park, reject, resolve };
  if (pending !== null && lane !== pending.lane && !writes[pending.verb].isPending) {
    setPending(null);
  }
  const verbs = (
    <SeedCallVerbs
      lane={lane}
      off={off}
      onAsk={(which, el) => {
        opener.current = el;
        landed.current = false;
        setPending({ lane, verb: which });
      }}
      onUnpark={() => unpark.mutate()}
      onPromote={onPromote}
    />
  );
  // The dialogs sit beside the card, not in it: a park or a reject swaps the card for the
  // outcome banner while its dialog is open, and a dialog inside it would unmount and drop focus.
  // Closing returns focus to the verb that opened it while it is there, else to More.
  const returnTo = () =>
    !landed.current && opener.current?.isConnected === true ? opener.current : moreRef.current;
  const close = () => setPending(null);
  const dialogs = (
    <>
      <Reason
        title="Park seed"
        commitHeld={commitHeld}
        open={pending?.verb === 'park'}
        onClose={close}
        finalFocus={returnTo}
        commits={[
          {
            label: 'Park',
            onCommit: async (reason) => {
              await park.mutateAsync(reason);
              landed.current = true;
            },
          },
        ]}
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
            onCommit: async (reason) => {
              await reject.mutateAsync(reason);
              landed.current = true;
            },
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
        commits={[
          {
            label: 'Resolve',
            onCommit: async (reason) => {
              await resolve.mutateAsync(reason);
              landed.current = true;
            },
          },
        ]}
      />
    </>
  );
  let card: ReactNode = null;
  if (outcome !== undefined) {
    card = (
      <OutcomeBanner outcome={outcome} spawned={spawned}>
        {lane === 'parked' && verbs}
      </OutcomeBanner>
    );
  } else if (lane !== 'settled') {
    const filed = `Filed ${ago(seed.createdAt)}`;
    const look =
      lane === 'ready' ? { tone: 'attention' as const } : { dot: <LaneDot lane={lane} /> };
    card = (
      <StateBanner title="Your call" age={filed} {...look}>
        <BannerText>
          <p>{decisionPrompt(seed, ownerTitle, spawned)}</p>
        </BannerText>
        {verbs}
      </StateBanner>
    );
  }
  return (
    <>
      {card}
      {dialogs}
    </>
  );
}
