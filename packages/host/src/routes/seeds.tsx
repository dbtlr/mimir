import type { SeedLane } from '@mimir/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { seedsQuery } from '../api/browse-queries';
import type { EngineSeed } from '../api/browse-queries';
import { browserTimeZone } from '../api/queries';
import { projectsQuery } from '../api/shell-queries';
import { BrowserSearch } from '../components/browser-list';
import { FeedCard } from '../components/patterns/feed/card';
import { CardGrid } from '../components/patterns/feed/card-grid';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import { useFeedReturn, useRestoreFeedReturn } from '../components/patterns/feed/inspection-return';
import {
  FeedInspectionRows,
  FeedInspectorPanel,
  InspectorToggle,
  useFeedInspection,
} from '../components/patterns/feed/inspector';
import { openName } from '../components/patterns/feed/preview-panel';
import { Quiet } from '../components/patterns/feed/quiet';
import { FeedTable, FeedTableLink, FeedTableRow } from '../components/patterns/feed/table';
import {
  CountLineAction,
  FilterChip,
  ListFold,
  ListFolds,
  ListGroup,
  ListPage,
  PresetChip,
} from '../components/patterns/list-page';
import { ProjectFrame, useFrameOffline } from '../components/project-frame';
import { useSeedCapture } from '../components/seed-capture';
import { SeedFilterSheet } from '../components/seed-filter-sheet';
import {
  SeedChips,
  SeedInspectorActions,
  SeedLaneBadge,
  filedFrom,
  seedInspection,
} from '../components/seed-inspector';
import { SeedFromChip, SeedKindChip } from '../components/seed-kind-chip';
import { origin, seedDetail, seedPreview } from '../components/seed-preview';
import { ActionButton } from '../components/ui/action-button';
import { PlusIcon } from '../components/ui/icons';
import { Skeleton } from '../components/ui/skeleton';
import { dateBoundChips } from '../lib/date-bound-chips';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { nodeLink, seedLink } from '../lib/record-url';
import { SEED_LANE_LABEL, groupSeedsByLane, laneOf } from '../lib/seed-lanes';
import {
  SEED_SHOW_LABEL,
  seedCountLine,
  seedKinds,
  seedsInView,
  seedsMatching,
} from '../lib/seed-list';
import type { SeedListSearch, SeedShow } from '../lib/seed-list';
import { relativeTime } from '../lib/time';
import { useMediaQuery } from '../lib/use-media-query';
import { useSearchText } from '../lib/use-search-text';
import { seedsRoute } from '../router';

/** What a view says when its lane is empty and nothing else narrows it. */
const EMPTY_VIEW: Record<SeedShow, string> = {
  parked: 'Nothing is parked.',
  'ready-to-resolve': 'Nothing is ready to resolve.',
  settled: 'Nothing has settled yet.',
  'to-triage': 'Nothing to triage. Every seed has a lane.',
};

/** The lanes set aside in folds after the live ones. */
type FoldLane = Extract<SeedLane, 'parked' | 'settled'>;

const isFoldLane = (lane: SeedLane): lane is FoldLane => lane === 'parked' || lane === 'settled';

/** A seed as a feed card: its kind, ID, origin, and age, the title, and where its work stands. */
function SeedCard({ seed }: { seed: EngineSeed }) {
  return (
    <FeedCard
      previewKey={seed.id}
      lead={<SeedKindChip kind={seed.kind} />}
      id={seed.id}
      project={origin(seed)}
      age={relativeTime(seed.createdAt)}
      title={seed.title}
      detail={seedDetail(seed)}
      cold={laneOf(seed) === 'settled'}
    />
  );
}

function SeedCards({ seeds }: { seeds: readonly EngineSeed[] }) {
  return (
    <CardGrid>
      {seeds.map((seed) => (
        <SeedCard key={seed.id} seed={seed} />
      ))}
    </CardGrid>
  );
}

/** The spawned tasks a row names before it counts the rest ("Became MMR-17, MMR-18 +1"). */
const ROW_SPAWNED = 2;

/** The tasks a seed spawned, as links in mono, the first two named and the rest counted. */
function spawnedLinks(spawned: readonly string[]): ReactNode {
  const named = spawned.slice(0, ROW_SPAWNED);
  const more = spawned.length - named.length;
  return (
    <>
      {named.map((id, i) => (
        <span key={id}>
          {i > 0 && ', '}
          <FeedTableLink to={nodeLink(id)} className="font-mono">
            {id}
          </FeedTableLink>
        </span>
      ))}
      {more > 0 && ` +${String(more)}`}
    </>
  );
}

/**
 * Where a seed's spawned work stands, as its row says it: "MMR-699 is done"
 * ready to resolve, "Became MMR-456" promoted or settled (the Lane column
 * says how a settled one ended); each spawned task a link to it.
 */
function rowOutcome(seed: EngineSeed): ReactNode {
  switch (laneOf(seed)) {
    case 'ready': {
      return (
        <>
          {spawnedLinks(seed.spawned)} {seed.spawned.length === 1 ? 'is' : 'are'} done
        </>
      );
    }
    case 'promoted':
    case 'settled': {
      return seed.spawned.length === 0 ? undefined : <>Became {spawnedLinks(seed.spawned)}</>;
    }
    default: {
      return undefined;
    }
  }
}

/**
 * A seed as a desktop table row (ADR 0050, MMR-978 refinement): its ID, its
 * title with "From KEY" when another board filed it, its kind, its lane in
 * the seed page's words, where its spawned work stands, and when it was
 * filed. A press on it inspects it; a settled seed's title is set back.
 */
function SeedRow({ seed }: { seed: EngineSeed }) {
  const from = filedFrom(seed);
  return (
    <FeedTableRow
      previewKey={seed.id}
      lead={<SeedLaneBadge seed={seed} />}
      id={seed.id}
      link={{ name: openName({ id: seed.id }), to: seedLink(seed.id) }}
      age={relativeTime(seed.createdAt)}
      title={seed.title}
      kind={<SeedKindChip kind={seed.kind} />}
      outcome={rowOutcome(seed)}
      chips={from === undefined ? undefined : <SeedFromChip requester={from} />}
      cold={laneOf(seed) === 'settled'}
    />
  );
}

/** The inspected seed's actions, held by the frame's offline decision. */
function InspectedSeedActions({
  seed,
  leaveTo,
  sent,
}: {
  seed: EngineSeed;
  leaveTo: RefObject<HTMLElement | null>;
  sent: (key: string) => (succeeded: boolean) => void;
}) {
  return (
    <SeedInspectorActions seed={seed} offline={useFrameOffline()} leaveTo={leaveTo} sent={sent} />
  );
}

/**
 * `/p/KEY/seeds`: the Seeds list (ADR 0013, MMR-725 refinement; ADR 0019's
 * list page). The count line, the search, the view as a removable chip and
 * Filter, then the seeds. With no view the live lanes (To triage, Ready to
 * resolve, Promoted) lead, and Parked and Settled fold after them; a view
 * lists its lane alone. The list reads the project's every seed once within
 * any date bounds in the URL, each shown as a removable chip after Filter,
 * and applies `show`, `kind`, and `q` here.
 *
 * Below 1024 the seeds are cards under lane groups whose heads pin while they
 * scroll, each opening the preview sheet, and File a seed sits at the count
 * line's right. From 1024, beside the sidebar, they are the Tasks table with
 * the seed's columns under the compact toolbar, the live lanes as one table in
 * lane order and each fold a table of its own, and a row opens the inspector
 * beside it with the lane's verbs (ADR 0050, MMR-978 refinement). File a seed
 * is then the view heading's main action, and New task moves to More. The
 * selection, keyboard and Back follow desktop Tasks; each project's list
 * starts afresh.
 */
export function SeedsPage() {
  const { key: project } = seedsRoute.useParams();
  return <SeedsList key={project} project={project} />;
}

function SeedsList({ project }: { project: string }) {
  const navigate = useNavigate();
  const search = seedsRoute.useSearch();
  const openCapture = useSeedCapture();
  const { atOrAfter, atOrBefore } = search;
  const listQuery = seedsQuery({ atOrAfter, atOrBefore, project });
  const seeds = useQuery(listQuery);
  const projects = useQuery(projectsQuery);
  const searchRef = useRef<HTMLDivElement>(null);
  const filterChip = useRef<HTMLButtonElement>(null);
  const cards = useRef<HTMLDivElement>(null);
  const [filtering, setFiltering] = useState(false);
  // From 1024, beside the sidebar, the seeds are a table with the inspector; below, the card stack.
  const table = useMediaQuery(SIDEBAR_BESIDE);
  // What this list's history entry kept for Back; below 1024 it keeps and restores nothing.
  const { kept: entryKept, keep } = useFeedReturn();
  const kept = table ? entryKept : undefined;

  const apply = (next: SeedListSearch) =>
    void navigate({ params: { key: project }, replace: true, search: next, to: '/p/$key/seeds' });

  const [q, setQ] = useSearchText(search.q, (value) => {
    const { q: _q, ...rest } = search;
    apply(value === '' ? rest : { ...rest, q: value });
  });

  const all = seeds.data;
  const matching = useMemo(
    () => seedsMatching(all ?? [], { kind: search.kind, q }),
    [all, search.kind, q],
  );
  const byId = useMemo(() => new Map(matching.map((seed) => [seed.id, seed])), [matching]);
  const { show } = search;
  const groups = show === undefined ? groupSeedsByLane(matching) : [];
  const live = groups.filter(({ lane }) => !isFoldLane(lane));
  const setAside = groups.filter(({ lane }) => isFoldLane(lane));
  const inView = useMemo(
    () => (show === undefined ? [] : seedsInView(matching, show)),
    [matching, show],
  );
  const narrowed = q !== '' || seedKinds(search.kind).length > 0;

  // The folds a desktop list holds open: an open fold's rows join the selection's order.
  const [openFolds, setOpenFolds] = useState<ReadonlySet<FoldLane>>(() => new Set());
  // Back to a seed kept in a fold opens that fold again once the seeds show.
  const [foldFor, setFoldFor] = useState(kept?.selected ?? null);
  if (foldFor !== null && all !== undefined) {
    const keptSeed = byId.get(foldFor);
    const lane = keptSeed === undefined ? undefined : laneOf(keptSeed);
    setFoldFor(null);
    if (lane !== undefined && isFoldLane(lane) && !openFolds.has(lane)) {
      setOpenFolds(new Set([...openFolds, lane]));
    }
  }

  // The table's rows in order: the view's lane, or the live lanes then each open fold's.
  const tableSeeds = useMemo(
    () => (show === undefined ? live.flatMap((group) => group.seeds) : inView),
    [show, live, inView],
  );
  const rowKeys = useMemo(
    () => [
      ...tableSeeds.map((seed) => seed.id),
      ...setAside
        .filter(({ lane }) => isFoldLane(lane) && openFolds.has(lane))
        .flatMap(({ seeds: laneSeeds }) => laneSeeds.map((seed) => seed.id)),
    ],
    [tableSeeds, setAside, openFolds],
  );
  // One open per visit: a second gesture before the record shows must not push it again.
  const leaving = useRef(false);
  const qc = useQueryClient();
  const inspection = useFeedInspection(rowKeys, table, {
    ...(kept === undefined ? {} : { initial: kept }),
    // A write from the inspector waits for the list's read before it keeps or moves the selection.
    freshAt: () => qc.getQueryState(listQuery.queryKey)?.dataUpdatedAt ?? 0,
    listedAt: seeds.dataUpdatedAt,
    onLeave: (from, view) => {
      keep({ ...view, windows: 1 }, from);
    },
    onOpen: (key, from, view) => {
      if (leaving.current) {
        return;
      }
      leaving.current = true;
      keep({ ...view, windows: 1 }, from);
      void navigate(seedLink(key));
    },
    scope: JSON.stringify([q, search.kind, show, atOrAfter, atOrBefore]),
  });
  useRestoreFeedReturn(kept, all !== undefined);
  // While a write from the inspector is pending, it keeps showing its seed after the seed left the list.
  const listedSeed = inspection.shown === null ? undefined : byId.get(inspection.shown);
  const [heldSeed, setHeldSeed] = useState<EngineSeed>();
  if (listedSeed !== undefined && listedSeed !== heldSeed) {
    setHeldSeed(listedSeed);
  }
  const inspected =
    listedSeed ??
    (heldSeed !== undefined && heldSeed.id === inspection.shown ? heldSeed : undefined);
  // While the inspector offers a seed's verbs, File a seed steps back to an outline, so its first verb is the one solid button.
  const inspectorLeads = table && inspected !== undefined && laneOf(inspected) !== 'settled';
  const titleOf = (key: string) => projects.data?.find((p) => p.id === key)?.title;

  let empty: string | undefined;
  if (all !== undefined) {
    if (all.length === 0) {
      empty =
        atOrAfter === undefined && atOrBefore === undefined ? 'No seeds yet.' : 'No seeds match.';
    } else if (matching.length === 0 || (show !== undefined && inView.length === 0 && narrowed)) {
      empty = 'No seeds match.';
    } else if (show !== undefined && inView.length === 0) {
      empty = EMPTY_VIEW[show];
    }
  }

  const focusSearch = () => searchRef.current?.querySelector('input')?.focus();
  const presetChip = show !== undefined && (
    <PresetChip
      key="preset"
      label={SEED_SHOW_LABEL[show]}
      onRemove={() => {
        focusSearch();
        const { show: _show, ...rest } = search;
        apply(rest);
      }}
    />
  );
  const boundChips = dateBoundChips(search, { zone: browserTimeZone() }).map((bound) => (
    <PresetChip
      key={bound.key}
      label={`${bound.lead} ${bound.value}`}
      onRemove={() => {
        focusSearch();
        const { [bound.key]: _removed, ...rest } = search;
        apply(rest);
      }}
    />
  ));
  const filterButton = (
    <FilterChip
      ref={filterChip}
      open={filtering}
      applied={seedKinds(search.kind).length > 0 ? 1 : 0}
      onClick={() => {
        setFiltering(true);
      }}
    />
  );
  // Below 1024 the chip row holds the view, Filter, then the bounds; the desktop toolbar has Filter of its own.
  const removable = [...(presetChip === false ? [] : [presetChip]), ...boundChips];
  let chips: ReactNode = (
    <>
      {presetChip}
      {filterButton}
      {boundChips}
    </>
  );
  if (table) {
    chips = removable.length === 0 ? undefined : removable;
  }

  const fileSeed = (
    <ActionButton
      size="header"
      variant={inspectorLeads ? 'pageOutline' : 'action'}
      aria-haspopup="dialog"
      className="gap-2"
      onClick={openCapture}
    >
      <PlusIcon className={inspectorLeads ? 'size-4 text-ink-dim' : 'size-4'} />
      File a seed
    </ActionButton>
  );

  const foldTables = (render: (laneSeeds: readonly EngineSeed[]) => ReactNode) =>
    setAside.length > 0 && (
      <ListFolds>
        {setAside.map(({ lane, seeds: laneSeeds }) => (
          <ListFold
            key={lane}
            label={SEED_LANE_LABEL[lane]}
            count={laneSeeds.length}
            {...(table && isFoldLane(lane)
              ? {
                  onOpenChange: (open: boolean) => {
                    const next = new Set(openFolds);
                    if (open) {
                      next.add(lane);
                    } else {
                      next.delete(lane);
                    }
                    setOpenFolds(next);
                  },
                  open: openFolds.has(lane),
                }
              : {})}
          >
            {render(laneSeeds)}
          </ListFold>
        ))}
      </ListFolds>
    );

  return (
    <ProjectFrame projectKey={project} tab="seeds" reads={[seeds]} viewAction={fileSeed}>
      <ListPage
        label="Seeds"
        count={all !== undefined && seedCountLine(matching, show)}
        countAction={
          !table && (
            <CountLineAction icon={<PlusIcon className="size-4 md:size-4" />} onClick={openCapture}>
              File a seed
            </CountLineAction>
          )
        }
        toolbar={table}
        toolbarEnd={<InspectorToggle inspection={inspection} disabled={rowKeys.length === 0} />}
        inspector={
          table &&
          inspected !== undefined && (
            <FeedInspectorPanel
              preview={seedInspection(inspected, titleOf, inspection.leave)}
              shownKey={inspected.id}
              toggleRef={inspection.toggleRef}
              openLabel="Open seed"
              chips={<SeedChips seed={inspected} />}
              actions={
                <InspectedSeedActions
                  key={inspected.id}
                  seed={inspected}
                  leaveTo={inspection.toggleRef}
                  sent={inspection.sent}
                />
              }
              onClose={() => {
                inspection.close(true);
              }}
              onLeave={(from) => {
                inspection.leave(from);
              }}
            />
          )
        }
        search={
          <div ref={searchRef}>
            <BrowserSearch
              compact={table}
              value={q}
              onChange={setQ}
              label="Search seeds"
              placeholder="Search titles and IDs"
            />
          </div>
        }
        filter={table && filterButton}
        chips={chips}
      >
        {seeds.isPending && <Skeleton className="h-40" />}
        {seeds.isError && all === undefined && (
          <p className="text-meta text-status-blocked-foreground">
            Unreachable — is the Mimir host running?
          </p>
        )}
        {empty !== undefined && <Quiet>{empty}</Quiet>}
        {matching.length > 0 &&
          (table ? (
            <FeedInspectionRows inspection={inspection}>
              {tableSeeds.length > 0 && (
                <FeedTable captions columns="seed">
                  {tableSeeds.map((seed) => (
                    <SeedRow key={seed.id} seed={seed} />
                  ))}
                </FeedTable>
              )}
              {foldTables((laneSeeds) => (
                <FeedTable columns="seed">
                  {laneSeeds.map((seed) => (
                    <SeedRow key={seed.id} seed={seed} />
                  ))}
                </FeedTable>
              ))}
            </FeedInspectionRows>
          ) : (
            <FeedPreview
              // When a refetch drops the card that opened the preview, focus a shown card.
              fallbackFocus={() =>
                cards.current?.querySelector<HTMLElement>('[data-slot="feed-card-target"]') ?? null
              }
              preview={(key) => {
                const seed = byId.get(key);
                return seed === undefined ? undefined : seedPreview(seed);
              }}
            >
              <div ref={cards}>
                {inView.length > 0 && <SeedCards seeds={inView} />}
                {live.map(({ lane, seeds: laneSeeds }) => (
                  <ListGroup key={lane} title={SEED_LANE_LABEL[lane]} count={laneSeeds.length}>
                    <SeedCards seeds={laneSeeds} />
                  </ListGroup>
                ))}
                {foldTables((laneSeeds) => (
                  <SeedCards seeds={laneSeeds} />
                ))}
              </div>
            </FeedPreview>
          ))}
      </ListPage>
      <SeedFilterSheet
        open={filtering}
        onClose={() => {
          setFiltering(false);
        }}
        seeds={all}
        search={search}
        finalFocus={() => filterChip.current}
        onApply={apply}
      />
    </ProjectFrame>
  );
}
