import type { ConsoleOutput, EngineDelivery } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';

import { browserTimeZone } from '../api/queries';
import { t3OriginQuery } from '../api/t3-queries';
import { deliveryJournalQuery, reviewQuery } from '../api/view-queries';
import { foldByDay } from '../lib/day-folds';
import {
  deliveryJournal,
  deliveryStanding,
  memberFolds,
  runIsOver,
  runMembers,
  runTime,
} from '../lib/delivery-run';
import type { JournalEntry } from '../lib/delivery-run';
import { followUpRow } from '../lib/follow-up';
import { artifactLink, nodeLink } from '../lib/record-url';
import { latestMoveFirst } from '../lib/scoped-work';
import { STATE_MARKS, statusMark } from '../lib/state-marks';
import { STATUS_META } from '../lib/status';
import { t3ThreadLink } from '../lib/t3-link';
import { standingLabel } from '../lib/task-standing';
import { ago } from '../lib/time';
import { shippedTime } from '../lib/work-page';
import { NeedsYouUnread } from './deck-unread';
import { NowSection } from './home-sections';
import { LinkifiedText } from './linkified-text';
import { NeedsYouDeck } from './needs-you-deck';
import { ExternalRef } from './node-record';
import { NoteBody } from './node-timeline';
import { OpenInT3 } from './open-in-t3';
import { FACT_LINK_CLASS, Fact, FactMono, Facts } from './patterns/facts';
import { DayFolds } from './patterns/feed/day-fold';
import { RowGroup } from './patterns/feed/row-group';
import { FeedSection } from './patterns/feed/section-head';
import { ThreadDot, ThreadEvent, ThreadMark } from './patterns/feed/thread';
import { ListFold, ListFolds } from './patterns/list-page';
import { RunStrip } from './patterns/run-strip';
import { BannerText, StateBanner } from './patterns/state-banner';
import { FactTime } from './task-page';
import { Skeleton } from './ui/skeleton';
import { StateMark } from './ui/state-mark';
import { DetailsSection, RelationRow } from './work-page';

/*
 * A delivery's page parts: the run strip under the header, and the Work,
 * Tasks, Journal, and Details tabs. The route (routes/delivery.tsx) puts them under the record
 * header with the actions.
 */

/** The delivery page's read. */
export type DeliveryRead = ConsoleOutput<'deliveryPage'>;

/** The run strip: the time against the budget, and the members by status, in their marks. */
export function DeliveryStrip({ read }: { read: DeliveryRead }) {
  const time = runTime(read.delivery, browserTimeZone());
  const members = runMembers(read.delivery, read.members);
  return (
    <RunStrip
      time={time}
      members={{
        ...members,
        segments: members.segments.map((s) => ({
          count: s.count,
          key: s.status,
          label: STATUS_META[s.status].label.toLowerCase(),
          mark: statusMark(s.status),
        })),
      }}
    />
  );
}

/**
 * A hold's banner with its reason and age: Stopped in the attention tone,
 * Waiting on others and Paused neutral, each after its state's mark.
 */
function HoldBanner({ delivery: d }: { delivery: EngineDelivery }) {
  if (d.hold === 'none') {
    return null;
  }
  const standing = deliveryStanding(d);
  const held = d.history.findLast((h) => h.kind === 'hold' && h.to_value === d.hold);
  const reason = d.hold_reason?.trim() ?? '';
  return (
    <StateBanner
      title={standing.word}
      dot={<StateMark mark={STATE_MARKS.delivery[standing.state]} />}
      tone={standing.state === 'stopped' ? 'attention' : 'neutral'}
      age={held === undefined ? undefined : ago(held.at)}
    >
      {reason !== '' && (
        <BannerText>
          <p className="wrap-anywhere">
            <LinkifiedText block>{reason}</LinkifiedText>
          </p>
        </BannerText>
      )}
    </StateBanner>
  );
}

/**
 * The staged tasks that no check covers against the rules as they are
 * (MMR-1110), each a door to its page, where the check banner waits. The
 * landing never waits for them.
 */
function UncheckedTasks({
  found,
  members,
}: {
  found: DeliveryRead['delivery']['rule_changes'];
  members: DeliveryRead['members'];
}) {
  if (found.length === 0) {
    return null;
  }
  const titles = new Map(members.map(({ id, title }) => [id, title]));
  const one = found.length === 1;
  return (
    <StateBanner
      title={
        one ? '1 staged task needs a check' : `${String(found.length)} staged tasks need a check`
      }
    >
      <BannerText>
        No check covers {one ? 'this task' : 'these tasks'} against the rules as they are now. This
        doesn’t hold up the landing, but it’s best to check {one ? 'it' : 'them'} before the merge.
      </BannerText>
      <div className="mt-4 -mb-3 border-t border-line">
        <RowGroup
          label="Staged tasks to check"
          rows={found.map(({ rules, state, task }) => ({
            count: 1,
            detail: {
              id: task,
              text: standingLabel({ edited: false, rules_changed: rules.length, state }),
            },
            id: task,
            name: titles.get(task) ?? task,
            shows: { kind: 'none' },
            to: nodeLink(task),
            uncut: true,
          }))}
        />
      </div>
    </StateBanner>
  );
}

/** The mark before a checklist item's text, by its state. */
const ITEM_MARK = { checked: '✓', dropped: '−', open: '○' } as const;

/** Follow-ups: each seed or task the run linked, as a stacked relation row with its checklist items under it. */
function FollowUps({ rows }: { rows: DeliveryRead['followUps'] }) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <FeedSection title="Follow-ups" count={rows.length}>
      <div>
        {rows.map((row) => (
          <div key={row.id}>
            <RelationRow stacked {...followUpRow(row)} />
            {row.items.length > 0 && (
              <ul className="m-0 mb-2 list-none space-y-1 p-0 pl-6 text-meta text-ink-dim">
                {row.items.map((item) => (
                  <li key={item.number} className="flex gap-2 wrap-anywhere">
                    <span aria-hidden className="w-3 shrink-0">
                      {ITEM_MARK[item.state]}
                    </span>
                    <span className={item.state === 'open' ? 'text-ink' : undefined}>
                      {item.content}
                      <span className="sr-only">, {item.state}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </FeedSection>
  );
}

/**
 * Work: the hold's banner, the staged tasks that need a check, then Home's sections with the run as their scope:
 * Needs you (its decisions' bundle and its stop), Now (its members in
 * flight), and Follow-ups.
 */
export function DeliveryWork({ read, offline }: { read: DeliveryRead; offline: boolean }) {
  const { delivery: d, decisions, now, followUps } = read;
  const review = useQuery(reviewQuery());
  const unchecked = runIsOver(d) ? [] : d.rule_changes;
  const scope = useMemo(() => [d.id, ...decisions.map((x) => x.id)], [d.id, decisions]);
  return (
    <div className="flex flex-col">
      {/* A flex column keeps both margins: Needs you below sets the 32 between them. */}
      {(d.hold !== 'none' || unchecked.length > 0) && (
        <div className="flex flex-col gap-3">
          <HoldBanner delivery={d} />
          <UncheckedTasks found={unchecked} members={read.members} />
        </div>
      )}
      {review.data === undefined ? (
        <NeedsYouUnread failed={review.isError} />
      ) : (
        <NeedsYouDeck
          report={review.data}
          scope={scope}
          quiet="Nothing in this run needs you."
          offline={offline}
        />
      )}
      <NowSection rows={latestMoveFirst(now)} />
      <FollowUps rows={followUps} />
    </div>
  );
}

/** Tasks: the members folded by status, the open statuses open, each a stacked relation row. */
export function DeliveryTasks({ members }: { members: DeliveryRead['members'] }) {
  return (
    <ListFolds>
      {memberFolds(members).map((fold) => (
        <ListFold
          key={fold.status}
          label={STATUS_META[fold.status].label}
          count={fold.members.length}
          defaultOpen={fold.open}
        >
          {fold.members.map((m) => (
            <RelationRow
              key={m.id}
              stacked
              refNode={{ id: m.id, status: m.status, title: m.title }}
            />
          ))}
        </ListFold>
      ))}
    </ListFolds>
  );
}

/** One journal row on the thread: an event as a line, a note as a card. */
function JournalRow({ entry, zone }: { entry: JournalEntry; zone: string }) {
  const time = shippedTime(entry.at, zone);
  if (entry.kind === 'note') {
    return <NoteBody content={entry.content} time={time} />;
  }
  return (
    <ThreadEvent
      dot={
        entry.mark === null ? (
          <ThreadDot className="bg-ink-dim" />
        ) : (
          <ThreadMark mark={entry.mark} />
        )
      }
      time={time}
    >
      <p>
        <span className="font-medium text-ink-bright">{entry.lead}</span>
        {entry.id !== undefined && (
          <>
            {' '}
            <span className="font-mono text-meta text-ink-dim">{entry.id}</span>
          </>
        )}
        {entry.text !== undefined && <> {entry.text}</>}
        {entry.reason !== undefined && (
          <span className="text-ink-dim">
            {' — '}
            <LinkifiedText>{entry.reason}</LinkifiedText>
          </span>
        )}
      </p>
    </ThreadEvent>
  );
}

/** An entry's row, keyed for its day's fold. */
function journalRow(entry: JournalEntry, key: string, zone: string) {
  return <JournalRow key={key} entry={entry} zone={zone} />;
}

/** A journal entry's key: its kind, instant, and what it names, with a repeat count for twins. */
function journalKeys(entries: readonly JournalEntry[]): { entry: JournalEntry; key: string }[] {
  const seen = new Map<string, number>();
  return entries.map((entry) => {
    const identity =
      entry.kind === 'note'
        ? `note-${String(entry.number)}`
        : `${String(entry.at.getTime())}-${entry.lead}-${entry.id ?? ''}`;
    const repeats = seen.get(identity) ?? 0;
    seen.set(identity, repeats + 1);
    return { entry, key: `${String(repeats)}:${identity}` };
  });
}

/**
 * The Journal tab's count from the page read, which does not carry the whole
 * journal: the run's creation, the history rows the Journal shows, its
 * members' status changes, its decisions, and its notes. A snapshot cached
 * before `journalSize` (or its `history` and `transitions`) existed is dropped
 * by the persisted cache's buster; if one slips past it, the read's own
 * lengths give a best-effort count that the next poll corrects.
 */
export function journalCount(read: DeliveryRead): number {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- a restored older snapshot lacks it
  const size = read.journalSize ?? {
    decisions: read.decisions.length,
    history: read.delivery.history.length,
    notes: read.journal.length,
    transitions: 0,
  };
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- a restored older snapshot lacks them
  const history = size.history ?? read.delivery.history.length;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- a restored older snapshot lacks it
  const transitions = size.transitions ?? 0;
  return 1 + history + transitions + size.decisions + size.notes;
}

/** The Journal before its read lands: a placeholder, or a line saying the read failed. */
function JournalUnread({ failed }: { failed: boolean }) {
  return failed ? (
    <p className="text-body text-ink">Couldn’t load the journal.</p>
  ) : (
    <div className="flex flex-col gap-3" aria-hidden>
      <Skeleton className="h-6 w-1/4" />
      <Skeleton className="h-20 w-full" />
    </div>
  );
}

/**
 * Journal: the Timeline's day folds over the run, newest day first, only the
 * latest open; a frozen journal's artifacts link above them. The tab reads
 * the whole journal itself, so it is fetched only while the tab is open.
 */
export function DeliveryJournal({ delivery }: { delivery: DeliveryRead['delivery'] }) {
  const query = useQuery(deliveryJournalQuery(delivery.id));
  const zone = browserTimeZone();
  const data = query.data;
  const days = useMemo(() => {
    if (data === undefined) {
      return [];
    }
    const entries = deliveryJournal({
      decisions: data.decided,
      delivery,
      notes: data.journal,
      titles: data.titles,
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- a restored older snapshot lacks it
      transitions: data.transitions ?? [],
    });
    return foldByDay(journalKeys(entries).toReversed(), {
      at: ({ entry }) => entry.at,
      row: ({ entry, key }) => journalRow(entry, key, zone),
      zone,
    });
  }, [data, delivery, zone]);
  const artifacts = delivery.journal.artifacts;
  return (
    <div className="flex flex-col">
      {artifacts.length > 0 && (
        <Facts className="pb-6">
          <Fact label="Frozen journal">
            {artifacts.map((artifact) => (
              <Link key={artifact} {...artifactLink(artifact)} className={FACT_LINK_CLASS}>
                {artifact}
              </Link>
            ))}
          </Fact>
        </Facts>
      )}
      {data === undefined ? (
        <JournalUnread failed={query.isError} />
      ) : (
        <DayFolds days={days} cap={Number.POSITIVE_INFINITY} thread ruled={artifacts.length > 0} />
      )}
    </div>
  );
}

/**
 * Details: the run's facts (Branch, Pull request, Thread, Started), then its
 * known limitations and declined findings.
 */
export function DeliveryDetails({ delivery: d }: { delivery: DeliveryRead['delivery'] }) {
  const origin = useQuery(t3OriginQuery).data?.origin ?? null;
  const started = d.history.find((h) => h.kind === 'lifecycle' && h.to_value === 'running')?.at;
  return (
    <div className="flex flex-col">
      <DetailsSection title="Run">
        <Facts>
          <Fact label="Branch">{d.branch == null ? 'None' : <FactMono>{d.branch}</FactMono>}</Fact>
          <Fact label="Pull request">
            {d.external_ref == null ? (
              'None'
            ) : (
              <ExternalRef value={d.external_ref} className={FACT_LINK_CLASS} />
            )}
          </Fact>
          <Fact label="Thread">
            {t3ThreadLink(origin, d) === null ? (
              'None'
            ) : (
              <OpenInT3
                harness={d.harness}
                host={d.host}
                session={d.session}
                className={`${FACT_LINK_CLASS} z-auto text-label`}
              />
            )}
          </Fact>
          <Fact label="Started">
            {started === undefined ? (
              <span className="text-ink-dim">Not yet</span>
            ) : (
              <FactTime at={started} />
            )}
          </Fact>
        </Facts>
      </DetailsSection>
      <DetailsSection title="Known limitations" count={d.limitations.length}>
        {d.limitations.length === 0 ? (
          <p className="text-body text-ink">None recorded.</p>
        ) : (
          <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-body text-ink">
            {d.limitations.map((l) => (
              <li key={l.number} className="wrap-anywhere">
                {l.text}
              </li>
            ))}
          </ul>
        )}
      </DetailsSection>
      <DetailsSection title="Declined findings" count={d.declined.length}>
        {d.declined.length === 0 ? (
          <p className="text-body text-ink">None recorded.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {d.declined.map((l) => (
              <li key={l.number} className="text-body wrap-anywhere">
                <span className="font-semibold text-ink-bright">{l.finding}</span>
                <span className="block text-ink">{l.reason}</span>
              </li>
            ))}
          </ul>
        )}
      </DetailsSection>
    </div>
  );
}
