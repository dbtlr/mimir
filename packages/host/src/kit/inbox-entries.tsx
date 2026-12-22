import { useCallback, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { AttentionLead, attentionMark } from '../components/needs-you-cards';
import { FeedDeck } from '../components/patterns/feed/deck';
import type { DeckCard } from '../components/patterns/feed/deck';
import type { FeedDismiss } from '../components/patterns/feed/dismiss';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import type { FeedLink } from '../components/patterns/feed/link';
import type { Preview } from '../components/patterns/feed/preview-panel';
import { RowGroup } from '../components/patterns/feed/row-group';
import type { RowGroupEntry } from '../components/patterns/feed/row-group';
import { FeedSection } from '../components/patterns/feed/section-head';
import { toast } from '../components/patterns/notice';
import { ActionButton } from '../components/ui/action-button';
import { StateMark } from '../components/ui/state-mark';
import { StatusBadge, StatusWord } from '../components/ui/status-badge';
import { briefLink, deliveryLink, nodeLink } from '../lib/record-url';
import { statusMark } from '../lib/state-marks';
import { Section } from './section';

/*
 * Inbox entries (MMR-1124) as the deck's cards and as a row group's rows, each
 * with its own Dismiss: every kind, a brief that opens its page, a long name, a
 * long unbroken name, and one held for good. A dismiss takes a moment and then
 * drops its entry, as a refetch would, or is refused. The Chromium suite
 * drives both (e2e/inbox-entries.test.ts).
 */

type Sample = {
  /** The record's ID, or a brief's. */
  id: string;
  /** Left out where the page names it already. */
  project?: string;
  /** What leads it: a blocked task's status, a violet mark's word, or a brief, which has no mark. */
  lead: 'blocked' | 'Stopped' | 'Decisions' | 'Question' | 'Brief';
  title: string;
  /** The row's lead words, which name the kind; the card's own status line does. */
  kind: string;
  /** What the kind's words add past the card's status word ("At milestone."). */
  weight?: string;
  detail: ReactNode;
  age: string;
  /** Held for good, as a dismiss in flight holds it. */
  held?: true;
  /** The card's one button. */
  button?: string;
};

const BADGE: readonly Sample[] = [
  {
    age: '2h',
    detail: 'Should receipts validate against the sandbox or production first?',
    id: 'AUR-15',
    kind: 'Blocked, holding up 3 tasks.',
    lead: 'blocked',
    project: 'Aurora Mobile App',
    title: 'Integrate App Store receipts',
    weight: 'Holding up 3 tasks.',
  },
  {
    age: '3h',
    detail: 'Which clock wins when the phone and the server disagree?',
    held: true,
    id: 'CIR-5',
    kind: 'Blocked.',
    lead: 'blocked',
    project: 'Cirrus Sync',
    title: 'Handle wall-clock skew',
  },
  {
    age: '40m',
    button: 'Clear stop',
    detail: 'The signing certificate expired. Renew it, or ship unsigned?',
    id: 'AUR-d2',
    kind: 'Stopped.',
    lead: 'Stopped',
    project: 'Aurora Mobile App',
    title: 'Offline export',
  },
  {
    age: '1h',
    button: 'Review 3 decisions',
    detail: '3 open decisions across 4 tasks.',
    id: 'BCN-d1',
    kind: 'Decisions, at milestone.',
    lead: 'Decisions',
    project: 'Beacon Analytics',
    title: 'Event schema v2',
    weight: 'At milestone.',
  },
  {
    age: '5h',
    button: 'Review 2 decisions',
    detail: 'No delivery yet. Across 2 tasks.',
    id: 'DLT',
    kind: 'Decisions.',
    lead: 'Decisions',
    title: '2 open decisions',
  },
  {
    age: '3h',
    detail: '4 pieces.',
    id: 'AUR-b3',
    kind: 'Brief.',
    lead: 'Brief',
    project: 'Aurora Mobile App',
    title: 'Aurora Mobile App',
  },
];

const REST: readonly Sample[] = [
  {
    age: '1d',
    button: 'Answer…',
    detail: (
      <>
        1 to answer. Still waits on <span className="font-mono">HARBOR-3</span>, which holds the
        window every later migration reads from, and on the two exports that were filed against the
        old schema before it was frozen.
      </>
    ),
    id: 'HARBOR-11',
    kind: 'Question.',
    lead: 'Question',
    project: 'Harbor continuous integration lanes with audit and reporting for every runner',
    title:
      'Set the backfill window for old events, so a late import never rewrites a week that has already been reported to the people who read it',
  },
  {
    age: '12d',
    button: 'Answer…',
    detail: 'HowManyRetriesBeforeTheUploadIsDroppedAndTheOperatorIsAskedToSendTheWholeFileAgain?',
    id: 'CIR-9',
    kind: 'Question.',
    lead: 'Question',
    project: 'InternationalizationInfrastructureModernization',
    title: 'InternationalizationInfrastructureMigrationPlanForEveryLocaleAndEveryReleaseChannel',
  },
];

const keyOf = ({ id }: Sample) => id.split('-', 1)[0] ?? id;

function cardLead({ lead }: Sample): ReactNode {
  if (lead === 'blocked') {
    return <StatusBadge status="blocked" />;
  }
  return lead === 'Brief' ? <StatusWord>Brief</StatusWord> : <AttentionLead word={lead} />;
}

function rowMark({ lead }: Sample): ReactNode {
  if (lead === 'Brief') {
    return undefined;
  }
  return <StateMark mark={lead === 'blocked' ? statusMark('blocked') : attentionMark(lead)} />;
}

const cardOf = (sample: Sample, dismiss: FeedDismiss): DeckCard => ({
  action:
    sample.button === undefined
      ? undefined
      : {
          kind: 'navigate',
          label: sample.button,
          name: `${sample.button} on ${sample.id}`,
          run: ({ button }) => {
            button?.focus();
          },
        },
  card: {
    age: sample.age,
    detail: sample.detail,
    detailLead: sample.weight,
    id: sample.lead === 'Brief' ? keyOf(sample) : sample.id,
    lead: cardLead(sample),
    project: sample.project,
    title: sample.title,
    to: sample.lead === 'Brief' ? briefLink(sample.id) : undefined,
  },
  dismiss,
  key: sample.id,
  previewKey: sample.id,
});

const rowOf = (sample: Sample, dismiss: FeedDismiss): RowGroupEntry => ({
  age: sample.age,
  detail: sample.detail,
  detailLead: sample.kind,
  dismiss,
  id: sample.id,
  key: keyOf(sample),
  kind: 'entry',
  lead: rowMark(sample),
  name: sample.title,
  opens: sample.lead === 'Brief' ? { to: briefLink(sample.id) } : { previewKey: sample.id },
});

/** Where a sample's preview opens: its delivery, its task, or its project. */
function openLink(id: string): FeedLink {
  if (!id.includes('-')) {
    return { params: { key: id }, to: '/p/$key' };
  }
  return id.includes('-d') ? deliveryLink(id) : nodeLink(id);
}

/** A sample's preview; a brief has none. */
function previewOf(id: string): Preview | undefined {
  const sample = [...BADGE, ...REST].find((each) => each.id === id);
  if (sample === undefined || sample.lead === 'Brief') {
    return undefined;
  }
  return {
    age: sample.age,
    id,
    lead: cardLead(sample),
    open: openLink(id),
    project: sample.project,
    reason: sample.detail,
    title: sample.title,
  };
}

/** How long a fixture dismiss takes, so its held state shows. */
const WRITE_MS = 400;

function Control({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <ActionButton size="sm" variant="outline" onClick={onClick}>
      {children}
    </ActionButton>
  );
}

/** Which entries are left, each one's Dismiss, and the controls that set how a dismiss goes. */
function useInboxFixture() {
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const [flying, setFlying] = useState<ReadonlySet<string>>(() => new Set());
  const [offline, setOffline] = useState(false);
  const [refuse, setRefuse] = useState(false);
  // Read by a dismiss once it has waited, so it follows the toggle as it stands then.
  const refusing = useRef(false);

  const dismissOf = useCallback(
    ({ held, id }: Sample): FeedDismiss => ({
      held: held === true || offline || flying.has(id),
      onDismiss: () => {
        setFlying((ids) => new Set(ids).add(id));
        setTimeout(() => {
          setFlying((ids) => new Set([...ids].filter((each) => each !== id)));
          if (refusing.current) {
            toast.error(`The fixture refused to dismiss ${id}.`);
          } else {
            setGone((ids) => new Set(ids).add(id));
          }
        }, WRITE_MS);
      },
    }),
    [flying, offline],
  );
  const left = useMemo(() => {
    const here = ({ id }: Sample) => !gone.has(id);
    return { badge: BADGE.filter(here), rest: REST.filter(here) };
  }, [gone]);

  const controls = (
    <div className="flex flex-wrap gap-2">
      <Control onClick={() => setGone(new Set())}>All entries</Control>
      <Control onClick={() => setOffline((value) => !value)}>
        {offline ? 'Go online' : 'Go offline'}
      </Control>
      <Control
        onClick={() => {
          refusing.current = !refuse;
          setRefuse(!refuse);
        }}
      >
        {refuse ? 'Let dismisses land' : 'Refuse dismisses'}
      </Control>
    </div>
  );
  return { controls, dismissOf, left };
}

function InboxDeckDemo() {
  const { controls, dismissOf, left } = useInboxFixture();
  const cards = [...left.badge, ...left.rest].map((sample) => cardOf(sample, dismissOf(sample)));
  return (
    <div className="flex flex-col gap-3" data-kit="inbox-deck">
      {controls}
      <div>
        <FeedDeck
          title="Inbox"
          count={`${String(cards.length)} on your badge`}
          seeAll={{ to: '/inbox' }}
          cards={cards}
          preview={previewOf}
          quiet="Nothing on your badge. 10 cards need you."
          quietDoor={{ label: 'Open Needs you', to: { to: '/needs-you' } }}
        />
      </div>
    </div>
  );
}

function InboxRowsDemo() {
  const { controls, dismissOf, left } = useInboxFixture();
  const group = (title: string, samples: readonly Sample[]) =>
    samples.length > 0 && (
      <FeedSection title={title} count={samples.length}>
        <RowGroup
          label={title}
          framed
          rows={samples.map((sample) => rowOf(sample, dismissOf(sample)))}
        />
      </FeedSection>
    );
  return (
    <div className="flex flex-col gap-3" data-kit="inbox-rows">
      {controls}
      <FeedPreview preview={previewOf}>
        {group('Counts toward your badge', left.badge)}
        {group('Everything else', left.rest)}
      </FeedPreview>
    </div>
  );
}

export function InboxEntriesKit() {
  return (
    <Section title="Inbox entries, as cards and as rows">
      <p className="m-0 text-meta text-ink-dim">
        Each entry carries its own Dismiss, which waits a moment and then lands or is refused.
        Handle wall-clock skew is held for good. Aurora Mobile App is a brief, which opens its page.
      </p>
      <div className="flex max-w-[900px] flex-col gap-8">
        <InboxDeckDemo />
        <InboxRowsDemo />
      </div>
    </Section>
  );
}
