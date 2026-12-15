import type { StatusWord } from '@mimir/contract';
import { Link } from '@tanstack/react-router';
import type { ReactNode, RefObject } from 'react';

import type { EngineSeedDetail } from '../api/browse-queries';
import { browserTimeZone } from '../api/queries';
import { dayAndTime } from '../lib/day-folds';
import { nodeLink } from '../lib/record-url';
import { laneOf } from '../lib/seed-lanes';
import { becameSummary, seedOutcome } from '../lib/seed-page';
import type { SeedOutcome } from '../lib/seed-page';
import { STATE_MARKS, seedState } from '../lib/state-marks';
import { STATUS_META } from '../lib/status';
import { ago } from '../lib/time';
import { LinkifiedText } from './linkified-text';
import { Fact, Facts } from './patterns/facts';
import { BannerActions, BannerFacts, BannerText, StateBanner } from './patterns/state-banner';
import { useSeedVerbs } from './seed-actions';
import type { SeedVerb } from './seed-actions';
import { ActionButton } from './ui/action-button';
import { StateMark } from './ui/state-mark';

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

/** The Your call card's verbs, 36 tall from md (44 on a phone): the first solid, the rest outlines. */
function SeedCallVerbs({ verbs, off }: { verbs: readonly SeedVerb[]; off: boolean }) {
  return (
    <BannerActions>
      {verbs.map((verb, index) => (
        <ActionButton
          key={verb.key}
          size="header"
          variant={index === 0 ? 'action' : 'formOutline'}
          disabled={off}
          onClick={(event) => {
            verb.run(event.currentTarget);
          }}
        >
          {verb.label}
        </ActionButton>
      ))}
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
      dot={<StateMark mark={outcome.mark} />}
      age={dayAndTime(outcome.at, browserTimeZone())}
    >
      {outcome.reason !== null && (
        <BannerText>
          <p>
            <LinkifiedText block>{outcome.reason}</LinkifiedText>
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
  const {
    verbs: seedVerbs,
    off,
    dialogs,
  } = useSeedVerbs({
    fallbackFocus: () => moreRef.current,
    offline,
    onPromote,
    seed,
  });
  const lane = laneOf(seed);
  const outcome = seedOutcome(seed);
  const verbs = <SeedCallVerbs verbs={seedVerbs} off={off} />;
  let card: ReactNode = null;
  if (outcome !== undefined) {
    card = (
      <OutcomeBanner outcome={outcome} spawned={spawned}>
        {lane === 'parked' && verbs}
      </OutcomeBanner>
    );
  } else if (lane !== 'settled') {
    const filed = `Filed ${ago(seed.createdAt)}`;
    const look = {
      dot: <StateMark mark={STATE_MARKS.seed[seedState(seed)]} />,
      tone: lane === 'ready' ? ('attention' as const) : ('neutral' as const),
    };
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
