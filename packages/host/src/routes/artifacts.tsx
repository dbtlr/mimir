import type { EngineTree } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

import { ARTIFACT_PAGE_SIZE, artifactsQuery } from '../api/browse-queries';
import type { ArtifactSummary } from '../api/browse-queries';
import { browserTimeZone } from '../api/queries';
import { treeQuery } from '../api/shell-queries';
import { ArtifactFilterSheet } from '../components/artifact-filter-sheet';
import { BrowserSearch } from '../components/browser-list';
import { ArtifactLine } from '../components/patterns/feed/artifact-line';
import { DayFolds, FinishedRow } from '../components/patterns/feed/day-fold';
import type { WideArtifact } from '../components/patterns/feed/day-fold';
import {
  useFeedReturn,
  useFoldReturn,
  useRestoreFeedReturn,
} from '../components/patterns/feed/inspection-return';
import { Quiet } from '../components/patterns/feed/quiet';
import { FilterChip, ListPage, ListShowMore, PresetChip } from '../components/patterns/list-page';
import { ProjectFrame } from '../components/project-frame';
import { Skeleton } from '../components/ui/skeleton';
import {
  artifactCountLine,
  artifactListFilters,
  carriedChips,
  chosenKind,
} from '../lib/artifact-list';
import type { ArtifactListSearch } from '../lib/artifact-list';
import { attachedRefs, kindName, splitKindTags } from '../lib/artifacts';
import { foldByDay } from '../lib/day-folds';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { artifactLink } from '../lib/record-url';
import { useListWindow } from '../lib/use-list-window';
import { useMediaQuery } from '../lib/use-media-query';
import { useSearchText } from '../lib/use-search-text';
import { shippedTime } from '../lib/work-page';
import { artifactsRoute } from '../router';

/** Rows a day shows before its Show N more (DESIGN.md, List page). */
const DAY_CAP = 5;

/**
 * An artifact row's one meta line: the kind as a word, then the records it is
 * attached to, as many IDs as fit or the total (MMR-1011); none when it has
 * neither.
 */
function artifactMeta(artifact: ArtifactSummary): ReactElement | undefined {
  const { kind } = splitKindTags(artifact.tags);
  if (kind === undefined && artifact.links.length === 0) {
    return undefined;
  }
  return (
    <ArtifactLine kind={kind === undefined ? undefined : kindName(kind)} ids={artifact.links} />
  );
}

/**
 * Tailwind's `md`, in rem: below it at a large text size, a window of 1024 or
 * more leaves the wide row's title no room beside its On and time columns.
 */
const WIDE_ROW_FITS = '(min-width: 48rem)';

/**
 * The wide row's parts (MMR-979): the kind as a word, the other tags, and the
 * records it is on with the titles the project tree gives them.
 */
function wideParts(artifact: ArtifactSummary, tree: EngineTree | undefined): WideArtifact {
  const { kind, rest } = splitKindTags(artifact.tags);
  return {
    kind: kind === undefined ? undefined : kindName(kind),
    on: attachedRefs(artifact.links, tree),
    tags: rest,
  };
}

/**
 * One artifact as a fold's row: its title, its kind and records, and when it
 * was frozen. Given `wide` (from 1024, beside the sidebar, where the row fits), the wide row.
 */
function artifactRow(
  artifact: ArtifactSummary,
  zone: string,
  wide: { tree: EngineTree | undefined } | undefined,
): ReactElement {
  return (
    <FinishedRow
      key={artifact.id}
      variant="artifact"
      to={artifactLink(artifact.id)}
      title={artifact.title}
      meta={wide === undefined ? artifactMeta(artifact) : undefined}
      wide={wide === undefined ? undefined : wideParts(artifact, wide.tree)}
      time={shippedTime(artifact.createdAt, zone)}
    />
  );
}

/**
 * `/p/KEY/artifacts`: the Artifacts list. The count line, the search, Filter (the kind) and the
 * chips of a tag or dates a link carries, then the artifacts newest first,
 * folded by the day they were frozen with only the newest day open. The list
 * loads by window, with Show N more at its foot. Every filter is in the URL
 * (`tag`, `q`, `atOrAfter`, `atOrBefore`), so a link opens the same list.
 *
 * Leaving by an artifact's row keeps the loaded windows, the open and
 * expanded days, the scroll and focus in this list's history entry, which
 * Back restores, as the Tasks list keeps its own. A fresh visit starts with the first
 * window and the newest day.
 */
export function ArtifactsPage() {
  const navigate = useNavigate();
  const { key: project } = artifactsRoute.useParams();
  const search = artifactsRoute.useSearch();
  const zone = browserTimeZone();
  const filters = artifactListFilters(search, project);
  // From 1024, where the wide row fits, the rows name the records they are on by title, from the tree
  // the sidebar's outline already reads.
  const wide = useMediaQuery(SIDEBAR_BESIDE);
  const wideRows = useMediaQuery(WIDE_ROW_FITS) && wide;
  const tree = useQuery({ ...treeQuery(project), enabled: wide, refetchInterval: false });

  // What this list's history entry kept for Back.
  const { kept, keep } = useFeedReturn();
  const { read, shown, hasMore, loadingMore, loadMoreFailed, loadMore, windows } = useListWindow(
    filters,
    (count) => artifactsQuery(filters, count),
    kept?.windows,
  );
  const loaded = shown?.items;
  useRestoreFeedReturn(kept, loaded !== undefined);
  const { foldProps, snapshot } = useFoldReturn(kept);
  const leave = (from: Element) => {
    keep(
      {
        open: false,
        selected: null,
        windows,
        ...snapshot(),
      },
      from,
    );
  };
  const searchRef = useRef<HTMLDivElement>(null);
  const filterChip = useRef<HTMLButtonElement>(null);
  const [filtering, setFiltering] = useState(false);

  const apply = (next: ArtifactListSearch) =>
    void navigate({
      params: { key: project },
      replace: true,
      search: next,
      to: '/p/$key/artifacts',
    });

  const [q, setQ] = useSearchText(search.q, (value) => {
    const { q: _q, ...rest } = search;
    apply(value === '' ? rest : { ...rest, q: value });
  });

  const days = useMemo(
    () =>
      foldByDay(loaded ?? [], {
        at: (artifact) => artifact.createdAt,
        row: (artifact) => artifactRow(artifact, zone, wideRows ? { tree: tree.data } : undefined),
        zone,
      }),
    [loaded, zone, wideRows, tree.data],
  );
  const narrowed = Object.values(search).some((value) => value !== undefined);

  const filterButton = (
    <FilterChip
      ref={filterChip}
      open={filtering}
      applied={chosenKind(search) === undefined ? 0 : 1}
      onClick={() => {
        setFiltering(true);
      }}
    />
  );
  const carried = carriedChips(search, { zone }).map((chip) => (
    <PresetChip
      key={chip.key}
      label={`${chip.lead} ${chip.value}`}
      onRemove={() => {
        searchRef.current?.querySelector('input')?.focus();
        const { [chip.key]: _removed, ...rest } = search;
        apply(rest);
      }}
    >
      {chip.lead}{' '}
      {chip.mono ? (
        <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{chip.value}</span>
      ) : (
        chip.value
      )}
    </PresetChip>
  ));
  // The toolbar has Filter of its own and strips only the chips that remove a filter.
  let chips: ReactNode = (
    <>
      {filterButton}
      {carried}
    </>
  );
  if (wide) {
    chips = carried.length === 0 ? undefined : carried;
  }

  return (
    <ProjectFrame
      projectKey={project}
      tab="artifacts"
      reads={[read]}
      // The view has no action of its own, so New task stays the page outline (MMR-979).
      newTaskOutline={wide}
      working={wide}
    >
      <ListPage
        label="Artifacts"
        count={shown !== undefined && artifactCountLine(shown.items.length, shown.total)}
        search={
          <div ref={searchRef}>
            <BrowserSearch
              compact={wide}
              value={q}
              onChange={setQ}
              label="Search artifacts"
              placeholder="Search titles"
            />
          </div>
        }
        // From 1024 the search, Filter and the carried chips share the list's compact toolbar.
        toolbar={wide}
        filter={wide && filterButton}
        chips={chips}
      >
        {read.isPending && loaded === undefined && <Skeleton className="h-40" />}
        {read.isError && loaded === undefined && (
          <p className="text-meta text-state-red">Unreachable — is the Mimir host running?</p>
        )}
        {loaded !== undefined && loaded.length === 0 && (
          <Quiet>{narrowed ? 'No artifacts match.' : 'No artifacts yet.'}</Quiet>
        )}
        {days.length > 0 && (
          <DayFolds
            key={JSON.stringify(filters)}
            days={days}
            cap={DAY_CAP}
            {...foldProps}
            onLeave={leave}
          />
        )}
        {hasMore && shown !== undefined && (
          <ListShowMore
            count={Math.min(ARTIFACT_PAGE_SIZE, shown.total - shown.items.length)}
            noun="artifacts"
            loading={loadingMore}
            failed={loadMoreFailed}
            onClick={loadMore}
          />
        )}
      </ListPage>
      <ArtifactFilterSheet
        open={filtering}
        onClose={() => {
          setFiltering(false);
        }}
        project={project}
        search={search}
        rowTags={(loaded ?? []).map((artifact) => artifact.tags)}
        finalFocus={() => filterChip.current}
        onApply={apply}
      />
    </ProjectFrame>
  );
}
