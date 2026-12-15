import { useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { seedQuery } from '../api/browse-queries';
import type { EngineSeed } from '../api/browse-queries';
import { cn } from '../lib/cn';
import { useFocusHandoff } from '../lib/focus-main';
import { isPlainClick } from '../lib/plain-click';
import { seedLink } from '../lib/record-url';
import { laneOf } from '../lib/seed-lanes';
import { seedLaneWord } from '../lib/seed-page';
import { STATE_MARKS, seedState } from '../lib/state-marks';
import { FACT_LINK_CLASS } from './patterns/facts';
import type { Preview, PreviewFact, PreviewRecordRead } from './patterns/feed/preview-panel';
import { RecordMore, moreEntries } from './record-head';
import { seedMoreActions, useSeedVerbs } from './seed-actions';
import type { SeedVerb } from './seed-actions';
import { seedKindWord } from './seed-capture';
import { SeedEditSheet } from './seed-edit-sheet';
import { SeedFromChip, SeedKindChip } from './seed-kind-chip';
import { seedDetail } from './seed-preview';
import { SeedPromoteSheet } from './seed-promote-sheet';
import { FactTime } from './task-page';
import { aboutOf } from './task-preview-record';
import { ActionButton } from './ui/action-button';
import { StateBadge } from './ui/status-badge';

/*
 * A seed in the desktop Seeds inspector (ADR 0050, MMR-978 refinement): the
 * Tasks inspector's panel with a seed in it. Its header holds the lane, the
 * plain ID, Open seed and Close, the title and the seed's chips; its body the
 * description, read as the panel opens, and the facts the seed page's Details
 * give; its footer the lane's verbs as the Your call card offers them, then
 * More.
 */

/** A seed's lane in the words its page's status line uses: Untriaged, Ready to resolve, Promoted. */
export function SeedLaneBadge({
  seed,
}: {
  seed: Pick<EngineSeed, 'lifecycle' | 'readyToResolve'>;
}) {
  return <StateBadge mark={STATE_MARKS.seed[seedState(seed)]} label={seedLaneWord(seed)} />;
}

/** Whether another board filed the seed, so its chips say where it came from. */
export function filedFrom(seed: Pick<EngineSeed, 'project' | 'requester'>): string | undefined {
  return seed.requester !== null && seed.requester !== seed.project ? seed.requester : undefined;
}

/** The seed's chips under its title in the inspector: its kind, and "From KEY" when another board filed it. */
export function SeedChips({ seed }: { seed: Pick<EngineSeed, 'kind' | 'project' | 'requester'> }) {
  const from = filedFrom(seed);
  return (
    <>
      <SeedKindChip kind={seed.kind} />
      {from !== undefined && <SeedFromChip requester={from} />}
    </>
  );
}

/** A read with nothing to show that is not under way: it failed, or it waits offline with nothing cached. */
function unread(query: UseQueryResult): boolean {
  return (
    query.data === undefined &&
    query.fetchStatus !== 'fetching' &&
    (query.isError || query.fetchStatus === 'paused')
  );
}

/** The seed's body, read with its page's own query: its description, its first paragraph leading. */
function seedRecord(id: string): PreviewRecordRead {
  return (blocks) => <SeedRecordRead id={id} blocks={blocks} />;
}

function SeedRecordRead({ id, blocks }: { id: string; blocks: Parameters<PreviewRecordRead>[0] }) {
  const seed = useQuery(seedQuery(id));
  if (seed.data !== undefined) {
    return blocks({
      about: aboutOf({ description: seed.data.description ?? null, summary: null }),
      state: 'read',
      updates: [],
    });
  }
  if (unread(seed)) {
    return blocks({
      retry: () => {
        void seed.refetch();
      },
      state: 'failed',
    });
  }
  return blocks({ state: 'loading' });
}

/**
 * The inspected seed's facts, as its page's Details give them: Kind in
 * words, Requested by ("You", or the requester's key in mono and its
 * project's title, a link), Filed, and What came of it as its row says it:
 * a settled seed's lane already says how it ended, so it names only what it
 * became.
 * `leave` keeps the list for Back as the requester's link leaves it.
 */
function seedFacts(
  seed: EngineSeed,
  titleOf: (key: string) => string | undefined,
  leave: (from: Element) => void,
): PreviewFact[] {
  const { requester } = seed;
  // The lane says how a settled seed ended; What came of it says what it became.
  let outcome = seedDetail(seed);
  if (laneOf(seed) === 'settled') {
    outcome =
      seed.spawned.length === 0 ? undefined : (
        <>
          Became <span className="font-mono">{seed.spawned.join(', ')}</span>
        </>
      );
  }
  return [
    { label: 'Kind', value: seedKindWord(seed.kind) },
    {
      label: 'Requested by',
      value:
        requester === null ? (
          'You'
        ) : (
          <Link
            to="/p/$key"
            params={{ key: requester }}
            onClick={(event) => {
              if (isPlainClick(event)) {
                leave(event.currentTarget);
              }
            }}
            className={FACT_LINK_CLASS}
          >
            <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{requester}</span>
            {titleOf(requester) !== undefined && ` ${titleOf(requester) ?? ''}`}
          </Link>
        ),
    },
    { label: 'Filed', value: <FactTime at={seed.createdAt} /> },
    ...(outcome === undefined ? [] : [{ label: 'What came of it', value: outcome }]),
  ];
}

/** A seed as the desktop inspector shows it: its lane and ID, its title, its body, and its facts. */
export function seedInspection(
  seed: EngineSeed,
  titleOf: (key: string) => string | undefined,
  leave: (from: Element) => void,
): Preview {
  return {
    facts: seedFacts(seed, titleOf, leave),
    id: seed.id,
    lead: <SeedLaneBadge seed={seed} />,
    noun: 'seed',
    open: seedLink(seed.id),
    record: seedRecord(seed.id),
    title: seed.title,
  };
}

/** The element when it is still on the page and can take focus, else nothing. */
function focusable(element: Element | null | undefined): HTMLElement | null {
  return element instanceof HTMLElement && element.isConnected ? element : null;
}

/**
 * One of the footer's verbs. While a write to its seed is in flight it holds
 * with `aria-disabled`, so focus stays on it; when it leaves holding focus
 * (the write moved the seed to another lane), More takes the focus.
 */
function VerbButton({
  verb,
  solid,
  held,
  writing,
  moreRef,
}: {
  verb: SeedVerb;
  solid: boolean;
  held: boolean;
  writing: boolean;
  moreRef: RefObject<HTMLButtonElement | null>;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useFocusHandoff({ block: button, to: moreRef });
  return (
    <ActionButton
      ref={button}
      size="panel"
      variant={solid ? 'action' : 'formOutline'}
      disabled={held}
      aria-disabled={writing ? true : undefined}
      aria-haspopup={verb.asks ? 'dialog' : undefined}
      onClick={(event) => {
        verb.run(event.currentTarget);
      }}
    >
      {verb.label}
    </ActionButton>
  );
}

/**
 * The inspected seed's actions, for the footer's two columns: the lane's
 * verbs, the first solid and the rest form outlines, then More with its
 * ellipsis and word, alone in the second column when the seed has settled.
 * Each write is bound to this seed; `sent` hears each lifecycle write
 * (ADR 0050, MMR-976 refinement), Promote's included. Edit waits for the
 * seed's body, which the edit sheet saves.
 */
export function SeedInspectorActions({
  seed,
  offline,
  leaveTo,
  sent,
}: {
  seed: EngineSeed;
  offline: boolean;
  /** The inspector's toggle, which takes focus from a dialog whose seed left the list. */
  leaveTo: RefObject<HTMLElement | null>;
  sent?: (key: string) => (succeeded: boolean) => void;
}): ReactNode {
  const detail = useQuery(seedQuery(seed.id));
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const [promoting, setPromoting] = useState(false);
  const [editing, setEditing] = useState(false);
  const { verbs, held, writing, dialogs } = useSeedVerbs({
    fallbackFocus: () => focusable(moreRef.current) ?? focusable(leaveTo.current),
    offline,
    onPromote: () => {
      setPromoting(true);
    },
    seed,
    ...(sent === undefined ? {} : { sent }),
  });
  const live = laneOf(seed) !== 'settled';
  const editOpen = editing && detail.data !== undefined;
  // While Edit is open the inspector holds its seed, as it does a write's, so a refresh
  // that drops the row from the view keeps the draft (MMR-990); its close lets the row go.
  useEffect(() => {
    if (!editOpen) {
      return undefined;
    }
    const settle = sent?.(seed.id);
    return () => settle?.(false);
  }, [editOpen, seed.id, sent]);
  return (
    <>
      {verbs.map((verb, index) => (
        <VerbButton
          key={verb.key}
          verb={verb}
          solid={index === 0}
          held={held}
          writing={writing}
          moreRef={moreRef}
        />
      ))}
      {/* One cell whatever comes before it, so a change of lane keeps More mounted. */}
      <span className={cn('grid', verbs.length === 0 && 'col-start-2')}>
        <RecordMore
          labelled
          title={seed.title}
          recordId={seed.id}
          triggerRef={(button) => {
            // More's trigger unmounts with its menu's view; keep the last one for a leaving action.
            if (button !== null) {
              moreRef.current = button;
            }
          }}
          entries={moreEntries(
            // Edit waits out a write in flight, which may move the inspector off this seed and its draft.
            seedMoreActions(seed, !offline && detail.data !== undefined && !writing, () => {
              setEditing(true);
            }),
          )}
        />
      </span>
      {dialogs}
      {promoting && (
        <SeedPromoteSheet
          seed={detail.data ?? seed}
          open
          onOpenChange={(next) => {
            if (!next) {
              setPromoting(false);
            }
          }}
          offline={offline}
          {...(sent === undefined ? {} : { sent })}
        />
      )}
      {(live || editing) && detail.data !== undefined && (
        <SeedEditSheet
          seed={detail.data}
          open={editing}
          offline={offline}
          // More, or the toggle once the row left the view and the panel with it.
          finalFocus={() => focusable(moreRef.current) ?? focusable(leaveTo.current)}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </>
  );
}
