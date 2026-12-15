import type { NodeRef } from '@mimir/contract';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';

import { seedQuery, upstreamTasksQuery } from '../api/browse-queries';
import type { EngineSeedDetail } from '../api/browse-queries';
import { isNotFound } from '../api/errors';
import { nodeQuery } from '../api/node-queries';
import { browserTimeZone } from '../api/queries';
import { projectsQuery } from '../api/shell-queries';
import { LinkifiedText } from '../components/linkified-text';
import { OfflineBanner } from '../components/offline-banner';
import { FACT_LINK_CLASS, Fact, Facts } from '../components/patterns/facts';
import type { FactsLayout } from '../components/patterns/facts';
import { DayFolds } from '../components/patterns/feed/day-fold';
import { ThreadDot, ThreadEvent, ThreadMark } from '../components/patterns/feed/thread';
import { RecordHeader } from '../components/patterns/record-header';
import type { TrailStep } from '../components/patterns/record-header';
import { MarginGroup } from '../components/patterns/record-margin';
import { RecordPending } from '../components/patterns/record-pending';
import { RecordTabs } from '../components/patterns/record-tabs';
import type { RecordTab } from '../components/patterns/record-tabs';
import { RecordMore, moreEntries } from '../components/record-head';
import { seedMoreActions } from '../components/seed-actions';
import { SeedCall } from '../components/seed-call';
import type { SpawnedTask } from '../components/seed-call';
import { seedKindWord } from '../components/seed-capture';
import { SeedEditSheet } from '../components/seed-edit-sheet';
import { SeedFromChip, SeedKindChip } from '../components/seed-kind-chip';
import { SeedPromoteSheet } from '../components/seed-promote-sheet';
import { FactTime, TaskDescription } from '../components/task-page';
import { Skeleton } from '../components/ui/skeleton';
import { StateBadge } from '../components/ui/status-badge';
import { DetailsSection, RecordColumn, RelationRow } from '../components/work-page';
import { connectivity } from '../lib/connectivity';
import { foldByDay } from '../lib/day-folds';
import { projectKeyOf } from '../lib/project-key';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { useRememberRecord } from '../lib/recent-records';
import { seedIdOf } from '../lib/record-url';
import { laneOf } from '../lib/seed-lanes';
import { seedLaneWord, seedTimeline } from '../lib/seed-page';
import type { SeedTimelineRow } from '../lib/seed-page';
import { STATE_MARKS, seedState } from '../lib/state-marks';
import { isSettledTask } from '../lib/status';
import { useMediaQuery } from '../lib/use-media-query';
import { shippedTime } from '../lib/work-page';
import { seedRoute } from '../router';
import { NotFoundPage } from './not-found';

/**
 * `/p/$key/s$seq` — a seed's own page (ADR 0013, v0.23 refinement; MMR-451),
 * on the record patterns (ADR 0019, MMR-814 refinement): the record header
 * over Work, Details, and Timeline in the one page column; from 1024
 * (MMR-980) no trail, and Details' facts in the record margin beside Work and
 * Timeline rather than a tab. Work leads with
 * the Your call card, which holds the triage verbs while the seed waits on a
 * decision, or the outcome banner once it has settled; then the description
 * and what came of it. A seed has no container, so the sidebar keeps the
 * project. A suffix off the seed grammar shows the not-found state without a
 * lookup.
 */
export function SeedPage() {
  const { key, seq } = seedRoute.useParams();
  const seedId = seedIdOf(key, seq);
  if (seedId === undefined) {
    return (
      <NotFoundPage projectKey={key.toUpperCase()}>
        No record at /p/{key}/s{seq}.
      </NotFoundPage>
    );
  }
  return <SeedRecord key={seedId} seedId={seedId} />;
}

/** The seed page's tabs; Work, the first, is the default. */
type SeedTab = 'work' | 'details' | 'timeline';

/** A seed is editable until a terminal verb freezes it. */
const isLive = (seed: EngineSeedDetail): boolean => laneOf(seed) !== 'settled';

/** The trail above a seed: its project, then the project's Seeds list. */
function seedTrail(projectKey: string, projectLabel: string): TrailStep[] {
  return [
    { key: projectKey, label: projectLabel, to: { params: { key: projectKey }, to: '/p/$key' } },
    { key: 'seeds', label: 'Seeds', to: { params: { key: projectKey }, to: '/p/$key/seeds' } },
  ];
}

/** Whether the read of the tasks naming the seed upstream has answered. */
type UpstreamRead = 'pending' | 'failed' | 'answered';

function upstreamReadOf(read: { data?: unknown; isError: boolean }): UpstreamRead {
  if (read.data !== undefined) {
    return 'answered';
  }
  return read.isError ? 'failed' : 'pending';
}

/** A row of What came of it; a task naming the seed upstream says so, as a spawned one does not. */
type OutcomeRef = { ref: NodeRef; relation?: string };

/**
 * What came of it: the tasks promoted from the seed, then the tasks on any
 * board that name it as upstream, each a stacked relation row. An upstream
 * row ends on "waits on it", or "named it upstream" once its task settles,
 * so it never reads as a task the seed became. A spawned row links by its ID
 * before its task loads. "Nothing yet" waits for the upstream
 * read to answer, so a slow or failed read never claims that nothing waits on
 * the seed.
 */
function OutcomeSection({
  refs,
  upstreamRead,
}: {
  refs: readonly OutcomeRef[];
  upstreamRead: UpstreamRead;
}) {
  return (
    <DetailsSection
      title="What came of it"
      count={refs.length > 0 ? refs.length : undefined}
      ruled={false}
    >
      {refs.length === 0 && upstreamRead === 'pending' && <Skeleton className="h-5 w-2/3" />}
      {refs.length === 0 && upstreamRead === 'answered' && (
        <p className="text-body text-ink">
          Nothing yet. No task has been promoted from this seed, and none waits on it.
        </p>
      )}
      {refs.length > 0 && (
        <div>
          {refs.map(({ ref, relation }) => (
            <RelationRow key={ref.id} refNode={ref} relation={relation} stacked />
          ))}
        </div>
      )}
      {upstreamRead === 'failed' && (
        <p className="mt-2 text-meta text-ink-dim">Couldn’t check which tasks wait on this seed.</p>
      )}
    </DetailsSection>
  );
}

/**
 * Details: what kind of seed it is, who asked, the owning board, and its
 * dates. In the record margin (from 1024, MMR-980) the project goes, since
 * the sidebar beside the page names it.
 */
function SeedFacts({
  seed,
  titleOf,
  layout = 'column',
}: {
  seed: EngineSeedDetail;
  titleOf: (key: string) => string | undefined;
  layout?: FactsLayout;
}) {
  const requester = seed.requester;
  return (
    <Facts layout={layout}>
      <Fact label="Kind">{seedKindWord(seed.kind)}</Fact>
      <Fact label="Requested by">
        {requester === null ? (
          'You'
        ) : (
          <Link to="/p/$key" params={{ key: requester }} className={FACT_LINK_CLASS}>
            <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{requester}</span>
            {titleOf(requester) !== undefined && ` ${titleOf(requester) ?? ''}`}
          </Link>
        )}
      </Fact>
      {layout === 'column' && (
        <Fact label="Project">
          <Link to="/p/$key" params={{ key: seed.project }} className={FACT_LINK_CLASS}>
            {titleOf(seed.project) ?? seed.project}
          </Link>
        </Fact>
      )}
      <Fact label="Filed">
        <FactTime at={seed.createdAt} />
      </Fact>
      <Fact label="Updated">
        <FactTime at={seed.updatedAt} />
      </Fact>
    </Facts>
  );
}

/** One timeline row: the move, the task it became or its reason, and its time. */
function TimelineRow({ row, zone }: { row: SeedTimelineRow; zone: string }) {
  return (
    <ThreadEvent
      dot={
        row.mark === null ? <ThreadDot className="bg-ink-dim" /> : <ThreadMark mark={row.mark} />
      }
      time={shippedTime(row.at, zone)}
    >
      <p>
        <span className="font-medium text-ink-bright">{row.label}</span>
        {row.became !== undefined && (
          <>
            {' '}
            <span className="font-mono text-meta text-ink-dim">{row.became}</span>
          </>
        )}
        {row.reason !== undefined && (
          <span className="text-ink-dim">
            {' — '}
            <LinkifiedText>{row.reason}</LinkifiedText>
          </span>
        )}
      </p>
    </ThreadEvent>
  );
}

/** A row keyed for its day's fold. */
function timelineRow(row: SeedTimelineRow, zone: string) {
  return <TimelineRow key={row.key} row={row} zone={zone} />;
}

/** Timeline: the seed's filing and lane changes, folded by day, newest first. Seeds take no notes. */
function TimelineTab({ rows }: { rows: readonly SeedTimelineRow[] }) {
  const zone = browserTimeZone();
  const days = useMemo(
    () =>
      foldByDay(rows.toReversed(), {
        at: (row) => row.at,
        row: (row) => timelineRow(row, zone),
        zone,
      }),
    [rows, zone],
  );
  return <DayFolds days={days} cap={Number.POSITIVE_INFINITY} thread />;
}

function SeedRecord({ seedId }: { seedId: string }) {
  const seed = useQuery(seedQuery(seedId));
  const projects = useQuery(projectsQuery);
  const upstream = useQuery(upstreamTasksQuery(seedId));
  const spawnedIds = seed.data?.spawned ?? [];
  const spawnedReads = useQueries({ queries: spawnedIds.map((id) => nodeQuery(id)) });
  const { tab: asked } = seedRoute.useSearch();
  const navigate = useNavigate({ from: seedRoute.fullPath });
  const [editing, setEditing] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  // From 1024 Details is no tab: its facts sit in the record margin beside every tab (MMR-980).
  const desktop = useMediaQuery(SIDEBAR_BESIDE);
  const conn = connectivity([seed]);
  const data = seed.data;
  useRememberRecord(data && { id: seedId, kind: 'seed', project: data.project, title: data.title });

  if (isNotFound(seed.error)) {
    return <NotFoundPage projectKey={projectKeyOf(seedId)}>No record {seedId}.</NotFoundPage>;
  }
  if (data === undefined) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={seed.isError} />
      </>
    );
  }

  const offline = conn.offline;
  const titleOf = (key: string) => projects.data?.find((p) => p.id === key)?.title;
  const ownerTitle = titleOf(data.project) ?? data.project;
  const spawned: SpawnedTask[] = spawnedIds.map((id, i) => ({
    id,
    status: spawnedReads[i]?.data?.status,
  }));
  const refs: OutcomeRef[] = [
    ...spawnedIds.map((id, i): OutcomeRef => {
      const node = spawnedReads[i]?.data;
      return { ref: node === undefined ? { id } : { id, status: node.status, title: node.title } };
    }),
    ...(upstream.data?.items ?? [])
      .filter((n) => !spawnedIds.includes(n.id))
      .map((n): OutcomeRef => ({
        ref: { id: n.id, status: n.status, title: n.title },
        relation: isSettledTask(n) ? 'named it upstream' : 'waits on it',
      })),
  ];
  const timeline = seedTimeline(data);
  const fromOtherBoard = data.requester !== null && data.requester !== data.project;

  const tabs: RecordTab<SeedTab>[] = [
    { label: 'Work', value: 'work' },
    ...(desktop ? [] : [{ label: 'Details', value: 'details' as const }]),
    { count: timeline.length, label: 'Timeline', value: 'timeline' },
  ];
  const tab = tabs.find((t) => t.value === asked)?.value ?? 'work';

  return (
    <>
      <OfflineBanner {...conn} />
      <RecordColumn offline={offline}>
        <RecordHeader
          trail={seedTrail(data.project, ownerTitle)}
          margin={desktop}
          title={data.title}
          status={
            <StateBadge mark={STATE_MARKS.seed[seedState(data)]} label={seedLaneWord(data)} />
          }
          type="Seed"
          recordId={seedId}
          chips={
            <>
              <SeedKindChip kind={data.kind} />
              {fromOtherBoard && data.requester !== null && (
                <SeedFromChip requester={data.requester} />
              )}
            </>
          }
          actions={
            <RecordMore
              title={data.title}
              recordId={seedId}
              entries={moreEntries(
                seedMoreActions(data, !offline, () => {
                  setEditing(true);
                }),
              )}
              triggerRef={more}
            />
          }
        />
        <RecordTabs
          tabs={tabs}
          value={tab}
          onSelect={(next) => {
            void navigate({ search: { tab: next === 'work' ? undefined : next } });
          }}
          margin={
            desktop
              ? {
                  groups: (
                    <MarginGroup title="Details">
                      <SeedFacts seed={data} titleOf={titleOf} layout="margin" />
                    </MarginGroup>
                  ),
                  label: 'About this seed',
                }
              : undefined
          }
        >
          {tab === 'work' && (
            <div className="flex flex-col gap-6">
              <SeedCall
                seed={data}
                ownerTitle={ownerTitle}
                spawned={spawned}
                offline={offline}
                onPromote={() => {
                  setPromoting(true);
                }}
                moreRef={more}
              />
              <TaskDescription text={data.description ?? ''} />
              <div className="border-t border-line pt-6">
                <OutcomeSection refs={refs} upstreamRead={upstreamReadOf(upstream)} />
              </div>
            </div>
          )}
          {tab === 'details' && <SeedFacts seed={data} titleOf={titleOf} />}
          {tab === 'timeline' && <TimelineTab rows={timeline} />}
        </RecordTabs>
      </RecordColumn>
      {/* Settling the seed removes Edit from More, but an open draft stays until closed. */}
      {(isLive(data) || editing) && (
        <SeedEditSheet
          seed={data}
          open={editing}
          offline={offline}
          finalFocus={() => more.current}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
      {promoting && (
        <SeedPromoteSheet
          seed={data}
          open
          onOpenChange={(next) => {
            if (!next) {
              setPromoting(false);
            }
          }}
          offline={offline}
        />
      )}
    </>
  );
}
