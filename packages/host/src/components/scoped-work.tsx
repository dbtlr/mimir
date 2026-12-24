import type { EngineTree } from '@mimir/contract';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

import { taskWrites, useStartTask, useTasksWriting } from '../api/node-mutations';
import { needsYouId } from '../api/view-queries';
import type { FrontierTask, ReviewReport, ShippedTask, WorkReport } from '../api/view-queries';
import type { AgentRun } from '../lib/agent-card';
import { focusPage, useFocusHandoff } from '../lib/focus-main';
import { lastSevenDays, weekday } from '../lib/home';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { nodeLink } from '../lib/record-url';
import {
  lastFinishedAt,
  latestMoveFirst,
  needsYouTasks,
  partsOf,
  quietSentence,
  scopedMinuteRows,
  shippedSplit,
  tasksUnder,
  upNext,
  workOnce,
} from '../lib/scoped-work';
import type { Part, Parts, ShippedBreakdown, UpNext } from '../lib/scoped-work';
import { STATUS_META } from '../lib/status';
import { allTasksLink, presetLink } from '../lib/task-list';
import { heldStart, heldStartReason, openStanding } from '../lib/task-standing';
import { relativeTime } from '../lib/time';
import { useMediaQuery } from '../lib/use-media-query';
import { askWhyHeld } from '../lib/why-held';
import { dayOf } from '../lib/work-page';
import { NeedsYouUnread } from './deck-unread';
import { MinuteSection, NowSection, ShippedSection } from './home-sections';
import type { NowAgent, NowHandle } from './home-sections';
import { settle } from './needs-you-cards';
import { NeedsYouDeck } from './needs-you-deck';
import { deckCardsOf } from './needs-you-deck-view';
import type { KnownNeedsYou } from './needs-you-deck-view';
import type { CardAction } from './patterns/feed/card-actions';
import { FeedCardList } from './patterns/feed/card-list';
import type { ListCard } from './patterns/feed/card-list';
import { FinishedRow } from './patterns/feed/day-fold';
import { DECK_PAGE } from './patterns/feed/deck-model';
import type { FeedLink } from './patterns/feed/link';
import type { Preview } from './patterns/feed/preview-panel';
import { Quiet } from './patterns/feed/quiet';
import { RowGroup } from './patterns/feed/row-group';
import type { RowGroupRow } from './patterns/feed/row-group';
import { FeedSection } from './patterns/feed/section-head';
import { ListFold } from './patterns/list-page';
import { StandingChip } from './standing-chip';
import { taskRecord } from './task-preview-record';
import { StatusMark } from './ui/state-mark';
import { StatusBadge } from './ui/status-badge';
import { AgentFacts, AgentNowRow, useRowStop } from './work-sections';

/*
 * A project's, initiative's, or phase's Work tab: Home's page with the record as its scope.
 * Needs you, Now, Up
 * next, and Shipped this week, each left out when empty, or one quiet sentence
 * in their place when all four are; then When you have a minute and the parts.
 * A link appears only where its destination shows the same set: a project's
 * Now, Shipped, Seeds to triage, Going cold, and Record health; an
 * initiative's or phase's Now, Shipped, and Going cold, in the Tasks list
 * narrowed to it, its Shipped rows for a phase, and its closing "All N tasks"
 * (MMR-801); and the rows that open one record's page. Every other row and
 * head is plain.
 */

/** The chip for how a task stands against the rules, which says why its Start is held, or none. */
const standingChip = (task: FrontierTask['task']) =>
  openStanding(task) === undefined ? undefined : <StandingChip node={task} />;

/**
 * An Up next card's preview: its status line, its record, and its facts. It
 * has no reason, since the card waits on nobody and the status line gives the
 * status and age.
 */
function upNextPreview(row: FrontierTask): Omit<Preview, 'action'> {
  const { task } = row;
  return {
    age: relativeTime(task.updatedAt),
    chips: standingChip(task),
    facts: task.priority == null ? [] : [{ label: 'Priority', value: task.priority }],
    id: task.id,
    lead: <StatusBadge status={task.status} />,
    open: nodeLink(task.id),
    record: taskRecord(task.id),
    title: task.title,
  };
}

/** The one row for what unlocks next, opening the prerequisite's page. */
function UnlocksRow({ unlocks }: { unlocks: NonNullable<UpNext['unlocks']> }) {
  return (
    <div className="border-y border-line">
      <RowGroup
        label="Unlocks next"
        rows={[
          {
            count: unlocks.count,
            name: `Unlocks when ${unlocks.id} lands`,
            to: nodeLink(unlocks.id),
          },
        ]}
      />
    </div>
  );
}

/**
 * Up next: the tasks that can start now as cards whose one action is Start,
 * three at most, under "N can start" and a See all into the Tasks list's
 * Ready to start, which lists the same tasks (MMR-792), then the one row for
 * what unlocks next. With no card to show, that row alone keeps the
 * section, under a head with no count and no See all.
 */
function UpNextSection({
  next,
  seeAll,
  offline,
  quiet,
}: {
  next: UpNext;
  seeAll: FeedLink;
  offline: boolean;
  quiet: RefObject<HTMLParagraphElement | null>;
}) {
  // With every task that can start shown above (desktop Work, MMR-977), the section has no card to show.
  if (next.cards.length === 0 && next.unlocks === undefined) {
    return null;
  }
  const unlocks = next.unlocks === undefined ? undefined : <UnlocksRow unlocks={next.unlocks} />;
  if (next.cards.length === 0) {
    return <FeedSection title="Up next">{unlocks}</FeedSection>;
  }
  return (
    <UpNextCards next={next} seeAll={seeAll} unlocks={unlocks} offline={offline} quiet={quiet} />
  );
}

/**
 * Up next's cards that can start, then the unlocks row. The last card to
 * leave hands its focus to the quiet sentence when one replaced the sections,
 * else to the page.
 */
function UpNextCards({
  next,
  seeAll,
  unlocks,
  offline,
  quiet,
}: {
  next: UpNext;
  seeAll: FeedLink;
  unlocks: ReactNode;
  offline: boolean;
  quiet: RefObject<HTMLParagraphElement | null>;
}) {
  const { mutateAsync: sendStart } = useStartTask();
  const qc = useQueryClient();
  const writing = useTasksWriting();
  const navigate = useNavigate();
  const block = useRef<HTMLDivElement>(null);
  useFocusHandoff({ block, to: quiet });
  const byId = new Map(next.cards.map((row) => [row.task.id, row]));
  const cards: ListCard[] = next.cards.map((row) => {
    const standing = heldStart(row.task);
    const start: CardAction = {
      // A write on the task from its own controls holds Start too (MMR-1018).
      held: writing.has(row.task.id),
      kind: 'write',
      label: 'Start',
      name: `Start ${row.task.id}`,
      run: ({ write }) => {
        // Read at the press, not the render: a write sent elsewhere can begin before the hold renders.
        if (qc.isMutating(taskWrites(row.task.id)) === 0) {
          void settle(sendStart(row.task.id), write);
        }
      },
    };
    const action: CardAction =
      standing === undefined
        ? start
        : {
            heldFor: `${heldStartReason(standing)} Opens the task.`,
            kind: 'navigate',
            label: 'Start',
            name: `Start ${row.task.id}`,
            run: () => {
              askWhyHeld(row.task.id);
              void navigate(nodeLink(row.task.id));
            },
          };
    return {
      action,
      card: {
        chips: standingChip(row.task),
        cold: row.stale,
        id: row.task.id,
        lead: <StatusBadge status={row.task.status} />,
        title: row.task.title,
      },
      key: row.task.id,
      previewKey: row.task.id,
    };
  });
  return (
    // The list is this box's first child, so its own 32 between feed sections resolves to 0 here: the box carries it.
    <div ref={block} className="mt-8 first:mt-0">
      <FeedCardList
        sections={[
          {
            cards,
            count: `${next.total.toLocaleString('en-US')} can start`,
            footer: unlocks === undefined ? undefined : <div className="mt-3">{unlocks}</div>,
            key: 'up-next',
            seeAll,
            title: 'Up next',
          },
        ]}
        preview={(key) => {
          const row = byId.get(key);
          return row === undefined ? undefined : upNextPreview(row);
        }}
        offline={offline}
      />
    </div>
  );
}

/** "Today", or the weekday a done task finished on this week. */
function shippedDay(at: Date, zone: string): string {
  const day = dayOf(at.getTime(), zone);
  return day === lastSevenDays(zone).today ? 'Today' : weekday(day, 'short');
}

/** A phase's done task as a Shipped row, opening its page. */
function ShippedTaskRow({ row, zone }: { row: ShippedTask; zone: string }) {
  return (
    <FinishedRow
      to={nodeLink(row.task.id)}
      status={row.task.status}
      title={row.task.title}
      time={shippedDay(row.finishedAt, zone)}
    />
  );
}

/**
 * Shipped's counts one level down, a phase's row opening that phase's week
 * and the rest plain, or a phase's done tasks as rows to their pages.
 */
function ShippedBreakdownRows({
  breakdown,
  projectKey,
  zone,
}: {
  breakdown: ShippedBreakdown;
  projectKey: string;
  zone: string;
}) {
  if (breakdown.kind === 'tasks') {
    return (
      <ul aria-label="Shipped tasks" className="m-0 list-none divide-y divide-line p-0">
        {breakdown.rows.map((row) => (
          <li key={row.task.id}>
            <ShippedTaskRow row={row} zone={zone} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <RowGroup
      label="Shipped by part"
      rows={breakdown.rows.map(({ id, name, count, phase }) => ({
        count,
        id,
        name,
        to: phase ? presetLink(projectKey, 'shipped-week', id) : undefined,
      }))}
    />
  );
}

/** A part as a door: its status dot and status in words, its title, and done over total. */
function partRow(part: Part): RowGroupRow {
  return {
    count: part.total,
    id: part.id,
    lead: (
      <>
        <StatusMark status={part.status} />
        <span className="sr-only">{STATUS_META[part.status].label}:</span>
      </>
    ),
    name: part.title,
    shows: {
      kind: 'words',
      text:
        part.total === 0
          ? 'Empty'
          : `${part.done.toLocaleString('en-US')} of ${part.total.toLocaleString('en-US')} done`,
    },
    to: nodeLink(part.id),
  };
}

/**
 * Parts, last: a project's initiatives or an initiative's phases in tree
 * order, each opening its page, with the finished ones gathered in one Lane
 * fold, closed until opened.
 */
function PartsSection({ parts }: { parts: Parts }) {
  const count = parts.open.length + parts.finished.length;
  const fold =
    parts.finished.length === 0 ? undefined : (
      <ListFold label={`Finished ${parts.noun}`} count={parts.finished.length}>
        <RowGroup label={`Finished ${parts.noun}`} rows={parts.finished.map(partRow)} keepZero />
      </ListFold>
    );
  // Named for what the parts are, as the round-6 mock heads them: Initiatives or Phases.
  const title = parts.noun === 'initiatives' ? 'Initiatives' : 'Phases';
  return (
    <FeedSection title={title} count={count}>
      <RowGroup label={title} rows={parts.open.map(partRow)} keepZero framed after={fold} />
    </FeedSection>
  );
}

/**
 * The closing door of an initiative's or phase's page: every task under it,
 * any status, in the Tasks list. Left out with no task under it.
 */
function AllTasksRow({
  count,
  projectKey,
  scope,
}: {
  count: number;
  projectKey: string;
  scope: string;
}) {
  const name = `All ${count.toLocaleString('en-US')} ${count === 1 ? 'task' : 'tasks'}`;
  return (
    <div className="mt-8">
      <RowGroup
        label="All tasks"
        rows={[]}
        more={{ count, name, shows: { kind: 'none' }, to: allTasksLink(projectKey, scope) }}
      />
    </div>
  );
}

/**
 * Where Stop's confirm returns focus on desktop Work, where the run rides on
 * its task's Needs you card: the card's Stop, else the card itself once the
 * run has ended, or nothing once the card has left the deck.
 */
function deckLanding(task: string): HTMLElement | null {
  const card = document.querySelector(`[data-deck-card="${CSS.escape(task)}"]`);
  return (
    card?.querySelector<HTMLElement>(`[data-run-stop="${CSS.escape(task)}"]`) ??
    card?.querySelector<HTMLElement>('[data-slot="feed-card-target"]') ??
    null
  );
}

/** What the Work tab reads besides the work read. */
export type ScopedReads = {
  /** The project tree: the parts, the Shipped split's names, and the last finish. */
  tree: EngineTree | undefined;
  /** The review report: the needs-you cards and the project's untriaged seeds. */
  review: ReviewReport | undefined;
  /** The review read failed: with nothing cached, or on its latest read over a cached report. */
  reviewFailed: boolean;
  /** The review read is reading again, after a Try again or a poll, or a failed work read is. */
  reviewFetching: boolean;
  /** Reads the review again, and a failed work read: the Try again over the known cards. */
  retryReview: () => void;
  /** The work read's latest refresh failed; the page shows its cached report. */
  workFailed: boolean;
  /** The project's Record health findings. */
  findings: number;
  /** The running agent run in this scope, if any. */
  agentRun: AgentRun | null;
};

export function ScopedWork({
  work,
  projectKey,
  zone,
  offline,
  reads,
}: {
  work: WorkReport;
  projectKey: string;
  zone: string;
  offline: boolean;
  reads: ScopedReads;
}) {
  const {
    tree,
    review,
    reviewFailed,
    reviewFetching,
    retryReview,
    workFailed,
    findings,
    agentRun,
  } = reads;
  const { scope } = work;
  const isProject = scope.kind === 'project';
  // Desktop Work shows each task once; a phone keeps every section whole.
  const desktop = useMediaQuery(SIDEBAR_BESIDE);
  const needsYou = useMemo(() => work.needsYou.map(needsYouId), [work.needsYou]);
  // A task the work read lists as needing you keeps a card while the review read has none for it,
  // pending, failed, or behind the work read (MMR-992); it is claimed like any card. A report that
  // landed without it while the work read failed to refresh will not bring its details.
  const known: KnownNeedsYou = {
    failed: reviewFailed || (workFailed && review !== undefined),
    retry: retryReview,
    retrying: reviewFetching,
    rows: work.needsYou,
  };
  const deck = useMemo(() => {
    const shown = deckCardsOf({ known: work.needsYou, report: review, scope: needsYou });
    // With no report and no task it knows, the deck waits on the review read whole.
    return review === undefined && shown.length === 0 ? undefined : shown;
  }, [review, needsYou, work.needsYou]);
  // Until the review lands, the work read's own needs-you rows say whether the deck will hold any.
  const cards = deck === undefined ? needsYou.length : deck.length;
  const ordered = latestMoveFirst(work.now);
  const run = agentRun ?? undefined;
  const { now, next, runInNeedsYou } = desktop
    ? workOnce({
        firstPage: deck === undefined ? undefined : needsYouTasks(deck.slice(0, DECK_PAGE)),
        frontier: work.frontier,
        needsYou: deck === undefined ? undefined : needsYouTasks(deck),
        now: ordered,
        run: run?.task,
      })
    : { next: upNext(work.frontier), now: ordered, runInNeedsYou: false };
  // Stop's confirm returns focus to where the run's Stop, card, or row is now: its Needs you card, or Now.
  // The card is asked on desktop even once the run has ended, since the card itself can still show.
  const nowSection = useRef<NowHandle>(null);
  const stop = useRowStop(
    run,
    (task) =>
      (desktop ? deckLanding(task) : null) ?? nowSection.current?.stopLanding(task) ?? focusPage(),
  );
  const shipped = shippedSplit({ rows: work.shipped, scope, tree, zone });
  const quiet =
    cards === 0 &&
    now.length === 0 &&
    agentRun === null &&
    next.cards.length === 0 &&
    next.unlocks === undefined &&
    shipped.total === 0;
  const untriaged = review?.projects.find((project) => project.key === projectKey)?.untriaged ?? 0;
  const parts = partsOf(tree, scope.id);
  // A project's own lists are its; an initiative's or phase's are its project's, narrowed to it.
  const container = isProject ? undefined : scope.id;
  const allTasks = isProject ? 0 : tasksUnder(tree, scope.id);
  const agent: NowAgent | undefined =
    agentRun === null || runInNeedsYou
      ? undefined
      : {
          action: stop.button,
          detail: <AgentFacts run={agentRun} />,
          row: <AgentNowRow run={agentRun} stopButton={stop.button} />,
          task: agentRun.task,
        };
  // Focus held in a section the quiet sentence replaces goes to that sentence.
  const busy = useRef<HTMLDivElement>(null);
  const quietLine = useRef<HTMLParagraphElement>(null);
  useFocusHandoff({ block: busy, present: !quiet, to: quietLine });

  return (
    <div className="flex flex-col">
      {quiet ? (
        <Quiet ref={quietLine}>
          {quietSentence({ lastFinished: lastFinishedAt(tree, scope.id), zone })}
        </Quiet>
      ) : (
        <div ref={busy} className="flex flex-col">
          {deck === undefined ? (
            <NeedsYouUnread failed={reviewFailed} />
          ) : (
            <NeedsYouDeck
              report={review}
              scope={needsYou}
              known={known}
              quiet="Nothing here needs you."
              offline={offline}
              run={
                runInNeedsYou && agentRun !== null
                  ? {
                      control: stop.button,
                      detail: <AgentFacts run={agentRun} />,
                      task: agentRun.task,
                    }
                  : undefined
              }
            />
          )}
          <NowSection
            rows={now}
            seeAll={presetLink(projectKey, 'in-flight', container)}
            agent={agent}
            handle={nowSection}
          />
          <UpNextSection
            next={next}
            seeAll={presetLink(projectKey, 'ready', container)}
            offline={offline}
            quiet={quietLine}
          />
          <ShippedSection
            days={shipped.days}
            total={shipped.total}
            breakdown={
              <ShippedBreakdownRows
                breakdown={shipped.breakdown}
                projectKey={projectKey}
                zone={zone}
              />
            }
            seeAll={presetLink(projectKey, 'shipped-week', container)}
          />
        </div>
      )}
      <MinuteSection
        rows={scopedMinuteRows({
          findings,
          project: projectKey,
          scope,
          untriaged,
          work,
        })}
      />
      {parts !== undefined && <PartsSection parts={parts} />}
      {allTasks > 0 && <AllTasksRow count={allTasks} projectKey={projectKey} scope={scope.id} />}
      {stop.dialog}
    </div>
  );
}
