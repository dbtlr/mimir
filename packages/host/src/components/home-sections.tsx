import { useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { ReactNode, Ref, RefObject } from 'react';

import type { NowTask } from '../api/view-queries';
import { cn } from '../lib/cn';
import { focusMain } from '../lib/focus-main';
import { nowCount, nowShown, statusSince } from '../lib/home';
import type { MinuteDoor, MinuteRow, ShippedWeek } from '../lib/home';
import { NEEDS_YOU_PATH, nodeLink } from '../lib/record-url';
import { seedShowLink } from '../lib/seed-list';
import { presetLink } from '../lib/task-list';
import { relativeTime } from '../lib/time';
import { useMediaQuery } from '../lib/use-media-query';
import { FeedCard } from './patterns/feed/card';
import { CardGrid } from './patterns/feed/card-grid';
import { FeedPreview } from './patterns/feed/feed-preview';
import type { FeedLink } from './patterns/feed/link';
import type { Preview } from './patterns/feed/preview-panel';
import { RowGroup } from './patterns/feed/row-group';
import { FeedSection } from './patterns/feed/section-head';
import { ShippedSummary } from './patterns/feed/shipped-summary';
import type { ShippedDay } from './patterns/feed/shipped-summary';
import { taskRecord } from './task-preview-record';
import { StatusBadge } from './ui/status-badge';

/*
 * The feed sections Home and a scoped Work tab share: Now as capped title cards, the
 * Shipped week as a summary with its counts one level down, and the
 * spare-minute work as count rows. Each hides when it has nothing to show.
 * The page decides each section's rows and doors: Home's span projects and
 * open a list only when all of their work is one project's; a project's Work
 * tab opens its own lists. An initiative's or phase's Now and Shipped, and
 * its To groom, Going cold, and Waiting on others rows, open the Tasks list in
 * that container (MMR-801, MMR-802, MMR-803). A row with nowhere to go is a
 * plain row.
 */

/** The width from which Home shows six Now cards rather than four: the deck's and the preview's 768. */
const DESKTOP = '(min-width: 768px)';

/** A Now row; Home's rows name the project each belongs to. */
type NowRow = NowTask & { project?: string };

/**
 * A running agent run on a scoped page (MMR-727): its task, its own row, and
 * what its task's card carries in place of that row: the run's facts and Stop.
 */
export type NowAgent = { task: string; row: ReactNode; detail: ReactNode; action: ReactNode };

/**
 * Where focus goes once a run's Stop is gone from Now (MMR-806): the task's
 * Stop where it shows now, else its card's preview target, else its row's
 * link, else Now's head. Null when Now is not on the page.
 */
export type StopLanding = (task: string) => HTMLElement | null;

/** What a scoped page asks its Now section: where Stop's confirm returns focus. */
export type NowHandle = { stopLanding: StopLanding };

/** A run's Stop carries its task in this attribute (`useRowStop`). */
const RUN_STOP = 'data-run-stop';

/** How long a Now card's status has stood; none when its submit time is unknown (`statusSince`). */
function ageOf(row: NowRow): string | undefined {
  const since = statusSince(row);
  return since === null ? undefined : relativeTime(since);
}

/**
 * A Now card's preview: its status line, its record, and where its agent
 * works. It has no reason, since the card waits on nobody and the status line
 * gives the status and when it began.
 */
function nowPreview(row: NowRow, project: string | undefined): Preview {
  const { task } = row;
  const facts = [
    ...(task.harness == null ? [] : [{ label: 'Harness', value: task.harness }]),
    ...(task.branch == null
      ? []
      : [{ label: 'Branch', value: <span className="font-mono">{task.branch}</span> }]),
  ];
  return {
    age: ageOf(row),
    facts,
    id: task.id,
    lead: <StatusBadge status={task.status} />,
    open: nodeLink(task.id),
    project,
    record: taskRecord(task.id),
    title: task.title,
  };
}

/** The project a Now card names: its project's name where the feed spans projects, else none. */
function projectName(row: NowRow, names: ReadonlyMap<string, string> | undefined) {
  return row.project === undefined ? undefined : names?.get(row.project);
}

/**
 * Now: title cards for the tasks in flight, in the order given (most recent
 * move first: the latest submit, else the start), four on a phone and six
 * from 768. The head counts what shows of the whole ("6 of 9") when the cap
 * hides cards. A card opens its preview, as the deck's do. `names` names each
 * card's project where the feed spans projects (Home). `agent` is a running
 * agent run (a scoped page, MMR-727): it rides on its task's card when one
 * shows, so the task appears once; else its row sits above the cards, keeps
 * the section shown, and is left out of the head's count.
 */
export function NowSection({
  rows,
  names,
  seeAll,
  agent,
  handle,
}: {
  rows: readonly NowRow[];
  names?: ReadonlyMap<string, string>;
  seeAll?: FeedLink;
  agent?: NowAgent;
  /** Where Stop's confirm returns focus, while the section is on the page. */
  handle?: Ref<NowHandle>;
}) {
  const desktop = useMediaQuery(DESKTOP);
  const body = useRef<HTMLDivElement>(null);
  const shown = rows.slice(0, nowShown(rows.length, { desktop }));
  const stopHandoff = useStopHandoff(body, shown, handle);
  if (rows.length === 0 && agent === undefined) {
    return null;
  }
  const byId = new Map(shown.map((row) => [row.task.id, row]));
  const agentRow = agent === undefined || byId.has(agent.task) ? undefined : agent.row;
  return (
    <FeedSection
      title="Now"
      count={rows.length === 0 ? undefined : nowCount(rows.length, { desktop })}
      seeAll={seeAll}
    >
      {agentRow !== undefined && <div className={cn(rows.length > 0 && 'mb-3')}>{agentRow}</div>}
      <FeedPreview
        // When a refetch or a narrower cap drops the card that opened the preview, focus a shown
        // card, unless a Stop that held focus left in the same change: its landing comes first.
        fallbackFocus={() =>
          stopHandoff.claim() ??
          body.current?.querySelector<HTMLElement>('[data-slot="feed-card-target"]') ??
          null
        }
        preview={(key) => {
          const row = byId.get(key);
          return row === undefined ? undefined : nowPreview(row, projectName(row, names));
        }}
      >
        <div ref={body}>
          <CardGrid>
            {shown.map((row) => {
              const carried = agent?.task === row.task.id ? agent : undefined;
              return (
                <FeedCard
                  key={row.task.id}
                  previewKey={row.task.id}
                  lead={<StatusBadge status={row.task.status} />}
                  id={row.task.id}
                  project={projectName(row, names)}
                  age={ageOf(row)}
                  title={row.task.title}
                  detail={carried?.detail}
                  action={carried?.action}
                  cold={row.stale}
                />
              );
            })}
          </CardGrid>
        </div>
      </FeedPreview>
    </FeedSection>
  );
}

/**
 * Keeps a run's Stop from dropping focus to the page body.
 * When the Stop that held focus leaves, because the run turned to stopping or
 * ended, or remounts elsewhere, because the card cap moved the run between its
 * card and its own row, focus lands where `landing` says, else on the page's
 * `<main>` when Now itself left. Focus the operator moved off Stop is left
 * alone. Stop's confirm asks `handle` the same. `claim` takes that landing for
 * a closing preview, whose own return runs before this hook's.
 */
function useStopHandoff(
  body: RefObject<HTMLElement | null>,
  shown: readonly NowRow[],
  handle: Ref<NowHandle> | undefined,
) {
  const held = useRef<{ element: Element; task: string } | null>(null);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const { target } = event;
      const stop = target instanceof Element ? target.closest(`[${RUN_STOP}]`) : null;
      const task = stop?.getAttribute(RUN_STOP);
      held.current =
        stop != null && task != null && body.current?.closest('section')?.contains(stop) === true
          ? { element: stop, task }
          : null;
    };
    // Focus that leaves for nothing (a press on the page) lets go; focus lost to a removal does not.
    const onFocusOut = (event: FocusEvent) => {
      const { target } = event;
      if (event.relatedTarget !== null) {
        return;
      }
      queueMicrotask(() => {
        const element = held.current?.element;
        if (element === target && element.isConnected && document.activeElement !== element) {
          held.current = null;
        }
      });
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [body]);

  // Read each render, once the commit has moved Stop: `shown` is the cards the DOM now holds.
  const landing: StopLanding = (task) => {
    // The run's Stop, wherever it now shows: in Now, or on its task's Needs you card on desktop Work (MMR-977).
    const stop = document.querySelector<HTMLElement>(`[${RUN_STOP}="${CSS.escape(task)}"]`);
    if (stop !== null) {
      return stop;
    }
    const root = body.current?.closest('section');
    if (root == null) {
      return null;
    }
    const index = shown.findIndex((row) => row.task.id === task);
    const card =
      index === -1 ? undefined : body.current?.querySelectorAll('[data-slot="feed-card"]')[index];
    const target = card?.querySelector<HTMLElement>('[data-slot="feed-card-target"]');
    if (target != null) {
      return target;
    }
    const row = root.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(task)}"] a`);
    if (row !== null) {
      return row;
    }
    // The head is no control: it takes focus as the page's main region does.
    const head = root.querySelector<HTMLElement>('h2');
    if (head !== null && !head.hasAttribute('tabindex')) {
      head.tabIndex = -1;
    }
    return head;
  };

  useImperativeHandle(handle, () => ({ stopLanding: landing }));

  /** The landing of a Stop that held focus and left, once: null when no such Stop is pending. */
  const claim = (): HTMLElement | null => {
    const lost = held.current;
    if (lost === null || lost.element.isConnected) {
      return null;
    }
    held.current = null;
    return landing(lost.task);
  };

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active !== null && active !== document.body) {
      return;
    }
    const lost = held.current;
    if (lost === null || lost.element.isConnected) {
      return;
    }
    const to = claim();
    if (to === null) {
      focusMain();
    } else {
      to.focus();
    }
  });

  return { claim };
}

/**
 * Shipped this week: the seven-day chart, then `breakdown`, the counts one
 * level down (Home's by project, a scoped page's by phase or initiative) or a
 * phase's done tasks. Hidden when nothing shipped in the window.
 */
export function ShippedSection({
  days,
  total,
  breakdown,
  seeAll,
}: {
  days: readonly ShippedDay[];
  /** The week's done tasks, the head's count. */
  total: number;
  breakdown: ReactNode;
  seeAll?: FeedLink;
}) {
  if (total === 0) {
    return null;
  }
  return (
    <FeedSection title="Shipped this week" count={total} seeAll={seeAll}>
      <ShippedSummary days={days} breakdown={breakdown} />
    </FeedSection>
  );
}

/** Home's Shipped counts one level down: by project, each a door to that project's week. */
export function ShippedByProject({ week }: { week: ShippedWeek }) {
  return (
    <RowGroup
      label="Shipped by project"
      rows={week.byProject.map(({ key, name, count }) => ({
        count,
        key,
        name,
        to: presetLink(key, 'shipped-week'),
      }))}
    />
  );
}

/** A spare-minute row's door as a link: the Needs you page, a Tasks preset, a Seeds view, or a project's Record health. */
function doorLink(door: MinuteDoor): FeedLink {
  switch (door.list) {
    case 'needs-you': {
      return { to: NEEDS_YOU_PATH };
    }
    case 'tasks': {
      return presetLink(door.project, door.show, door.in);
    }
    case 'seeds': {
      return seedShowLink(door.project, door.show);
    }
    case 'doctor': {
      return { search: { project: door.project }, to: '/doctor' };
    }
    default: {
      const _exhaustive: never = door;
      return _exhaustive;
    }
  }
}

/**
 * When you have a minute: what can wait, as count rows in a frame matching
 * Shipped's card. A row at zero is left out, and the section with it when
 * every row is zero. A row's `key` (Home's door, MMR-941) shows in the row
 * group's key column; rows may share one, so each is identified by its name.
 */
export function MinuteSection({ rows }: { rows: readonly MinuteRow[] }) {
  if (rows.every((row) => row.count === 0)) {
    return null;
  }
  return (
    <FeedSection title="When you have a minute">
      <RowGroup
        label="When you have a minute"
        rows={rows.map(({ name, count, door, key }) => ({
          count,
          id: name,
          key,
          name,
          to: door === undefined ? undefined : doorLink(door),
        }))}
        framed
      />
    </FeedSection>
  );
}
