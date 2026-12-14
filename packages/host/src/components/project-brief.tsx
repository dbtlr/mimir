import type { BriefPiece, EngineBrief, EngineNode } from '@mimir/contract';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';

import { useBriefSwitch, useMarkBriefRead } from '../api/brief-mutations';
import {
  briefChangesQuery,
  briefQuery,
  briefRecordsQuery,
  latestBriefQuery,
} from '../api/brief-queries';
import type { BriefChanges } from '../api/brief-queries';
import { seedQuery } from '../api/browse-queries';
import type { EngineSeedDetail } from '../api/browse-queries';
import { nodeQuery } from '../api/node-queries';
import { browserTimeZone } from '../api/queries';
import {
  briefDayWritten,
  briefMorning,
  briefName,
  briefWritten,
  LENS_NAMES,
  stripCount,
  stripLead,
} from '../lib/brief';
import type { BriefRunFailure } from '../lib/brief-run';
import { claimShown } from '../lib/brief-shown';
import { citedKindName } from '../lib/cited-records';
import type { CitedKind, CitedRecord } from '../lib/cited-records';
import { cn } from '../lib/cn';
import { artifactLink, briefLink, deliveryLink, nodeLink, seedLink } from '../lib/record-url';
import { STATE_MARKS } from '../lib/state-marks';
import type { HeldAttempts } from '../lib/t3-attempt';
import { useMediaQuery } from '../lib/use-media-query';
import { PieceAction } from './brief-piece-action';
import { RefreshButton, RefreshStatus, TryAgainButton, useBriefRefresh } from './brief-refresh';
import { CitationList } from './patterns/citation-list';
import type { Citation } from './patterns/citation-list';
import { FeedPreview } from './patterns/feed/feed-preview';
import type { FeedLink } from './patterns/feed/link';
import type { Preview } from './patterns/feed/preview-panel';
import { PagedReader } from './patterns/paged-reader';
import { PROSE_MARGIN_GRID } from './patterns/record-margin';
import { BannerActions, BannerText, StateBanner } from './patterns/state-banner';
import { seedPreview } from './seed-preview';
import { taskRecord } from './task-preview-record';
import { LensIcon } from './ui/icons';
import { Skeleton } from './ui/skeleton';
import { StateMark } from './ui/state-mark';
import { StatusBadge, StatusWord } from './ui/status-badge';
import { Switch } from './ui/switch';

/*
 * A project's Brief tab (ADR 0013 and ADR 0019, MMR-868 refinements): the
 * latest daily brief (ADR 0048) under a header that holds the brief switch.
 * From 768 up the pieces read as one column with their cited records in the
 * margin and the strip at the end; on a phone the paged reader shows one piece
 * to a screen. Showing the pieces marks the brief read. A cited ID opens its
 * record in the preview drawer. The tab keeps the brief it first showed: a
 * brief saved after that is a cue that links to its own page.
 */

/** The width from which the brief reads as one column: the preview's and the deck's 768. */
const DESKTOP = '(min-width: 768px)';

/** Where a cited record's preview Open leads. A decision has no page: Open leads to its project's decisions. */
function citedLink(record: Extract<CitedRecord, { state: 'found' }>): FeedLink {
  switch (record.kind) {
    case 'seed': {
      return seedLink(record.id);
    }
    case 'artifact': {
      return artifactLink(record.id);
    }
    case 'delivery': {
      return deliveryLink(record.id);
    }
    case 'decision': {
      return {
        params: { key: record.id.slice(0, record.id.indexOf('-')) },
        search: { mode: 'decisions' },
        to: '/p/$key',
      };
    }
    default: {
      return nodeLink(record.id);
    }
  }
}

/**
 * A cited task's, phase's, or initiative's lead: its status, from the record
 * page's own read as the preview opens, and its kind until that read answers.
 */
function NodeLead({ id, kind }: { id: string; kind: CitedKind }) {
  const node = useQuery(nodeQuery(id));
  return node.data === undefined ? (
    <StatusWord>{citedKindName(kind)}</StatusWord>
  ) : (
    <StatusBadge status={node.data.status} />
  );
}

/**
 * A cited record's preview: a seed's own preview once its seed is read;
 * otherwise its status or its kind, its title, a task's record, and Open. A
 * kind with no blocks of its own leaves the body out.
 */
function citedPreview(
  record: Extract<CitedRecord, { state: 'found' }>,
  seed: EngineSeedDetail | undefined,
): Preview {
  if (record.kind === 'seed' && seed !== undefined) {
    return seedPreview(seed);
  }
  const node = record.kind === 'task' || record.kind === 'phase' || record.kind === 'initiative';
  return {
    id: record.id,
    lead: node ? (
      <NodeLead id={record.id} kind={record.kind} />
    ) : (
      <StatusWord>{citedKindName(record.kind)}</StatusWord>
    ),
    open: citedLink(record),
    record: record.kind === 'task' ? taskRecord(record.id) : undefined,
    title: record.title,
  };
}

/** What the cited records read has answered: the records, `unread` when it failed first, or nothing yet. */
type CitedRecords = ReadonlyMap<string, CitedRecord> | 'unread' | undefined;

/** A piece's citations, in its own order, from what the records read has answered. */
function citationsOf(piece: BriefPiece, records: CitedRecords): Citation[] {
  return piece.related_records.map((id): Citation => {
    if (records === undefined || records === 'unread') {
      return { id, state: records === undefined ? 'loading' : 'unread' };
    }
    const record = records.get(id);
    if (record === undefined) {
      return { id, state: 'missing' };
    }
    return record.state === 'found'
      ? { id, state: 'found', title: record.title }
      : { id, state: 'missing' };
  });
}

/** A piece's lens: its glyph in `ink-dim`, 8 before its name. */
function Lens({ piece }: { piece: BriefPiece }) {
  return (
    <p className="m-0 flex items-center gap-2 text-meta leading-5 font-semibold text-ink-bright">
      <LensIcon lens={piece.theme} className="text-ink-dim" />
      {LENS_NAMES[piece.theme]}
    </p>
  );
}

/** A piece's claim and its support, in reading type. */
function PieceText({ piece }: { piece: BriefPiece }) {
  return (
    <>
      <Lens piece={piece} />
      <h3
        data-slot="brief-claim"
        className="mt-2 text-header leading-7 font-bold tracking-[-0.01em] text-pretty text-ink-bright"
      >
        {piece.title}
      </h3>
      <p className="mt-3 text-base leading-[1.5625rem] text-pretty text-ink">{piece.brief}</p>
    </>
  );
}

/**
 * The brief switch: a label row that flips it from its text, as every Switch
 * row does (ADR 0019, MMR-712). It holds while the page is offline (ADR 0013
 * §5); a refused write returns it to the saved position and says why in a
 * polite line under it.
 */
function BriefSwitch({
  project,
  wide,
  offline,
}: {
  project: EngineNode;
  wide: boolean;
  offline: boolean;
}) {
  const labelId = useId();
  const write = useBriefSwitch(project.id);
  const on = write.isPending ? write.variables : project.briefed === true;
  return (
    <div className={cn('flex flex-col', wide ? 'w-full' : 'shrink-0 items-end')}>
      <label
        className={cn(
          'flex min-h-11 cursor-pointer items-center gap-3 text-label font-medium text-ink md:min-h-9',
          wide && 'w-full justify-between',
        )}
      >
        <span id={labelId}>Daily brief</span>
        <Switch
          aria-labelledby={labelId}
          checked={on}
          disabled={offline || write.isPending}
          onCheckedChange={(next) => {
            write.mutate(next);
          }}
        />
      </label>
      <div
        aria-live="polite"
        className={cn('text-xs font-medium text-ink-bright', !wide && 'max-w-60 text-right')}
      >
        {write.isError && <p className="m-0">{write.error.message}</p>}
      </div>
    </div>
  );
}

/** A link's hit area around its 20 line: 44 tall on a phone, 36 from 768. */
const LINK_HIT =
  "relative inline-block after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] md:after:-inset-y-2";

/** The strip's counts, each a link to its list, a zero count too; from 768 a sentence, its counts comma separated. */
function StripCounts({ changes, phone }: { changes: BriefChanges; phone: boolean }) {
  const counts = [
    { count: changes.tasks.count, key: 'tasks', target: changes.tasks.target },
    { count: changes.sessions.count, key: 'sessions', target: changes.sessions.target },
    { count: changes.seeds.count, key: 'seeds', target: changes.seeds.target },
  ] as const;
  return (
    <>
      {counts.map(({ count, key, target }, index) => (
        <span key={key} className="whitespace-nowrap">
          <Link
            {...(target as FeedLink)}
            data-slot="strip-count"
            className={cn(
              'rounded-sm leading-5 font-medium text-accent-foreground underline underline-offset-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
              LINK_HIT,
            )}
          >
            {stripCount(key, count)}
          </Link>
          {/* Clear of the count's ring, which reaches 4 past its words. */}
          {/* The space after a comma ends the flex item, so it leaves the layout and stays in the text. */}
          {!phone && <span className="ml-1">{index < counts.length - 1 ? ', ' : '.'}</span>}
        </span>
      ))}
    </>
  );
}

/**
 * The strip: what changed on the project since the previous brief, each count
 * opening its list. A project's first brief has none.
 */
function Strip({ changes, phone, zone }: { changes: BriefChanges; phone: boolean; zone: string }) {
  const lead = stripLead(changes.previousSavedAt, zone);
  if (phone) {
    return (
      <div data-slot="brief-strip" className="text-meta leading-5 text-pretty text-ink-dim">
        <p className="m-0">{lead}:</p>
        <p className="m-0 mt-1 flex flex-wrap gap-x-3 gap-y-3">
          <StripCounts changes={changes} phone />
        </p>
      </div>
    );
  }
  return (
    <p data-slot="brief-strip" className="m-0 text-meta leading-5 text-pretty text-ink-dim">
      {lead}:{' '}
      <span className="inline-flex flex-wrap gap-x-1.5">
        <StripCounts changes={changes} phone={false} />
      </span>
    </p>
  );
}

/** The tab's quiet line: what the tab holds in place of pieces. */
function Quiet({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('m-0 text-body text-pretty text-ink', className)}>{children}</p>;
}

/** The note or banner over a kept brief: the switch is off, or the latest run failed, with Try again. */
function KeptBriefNote({
  failure,
  off,
  retry,
}: {
  failure?: BriefRunFailure;
  off: boolean;
  retry?: ReactNode;
}) {
  if (failure !== undefined) {
    return (
      <StateBanner
        title={failure.title}
        age={failure.age}
        dot={<StateMark mark={STATE_MARKS.signal.error} />}
      >
        <BannerText>{failure.reason}</BannerText>
        {retry !== undefined && <BannerActions>{retry}</BannerActions>}
      </StateBanner>
    );
  }
  return off ? <Quiet>Daily briefs are off. The last brief stays below.</Quiet> : null;
}

/** The brief's pieces as one column, each with its margin, then the strip (from 768). */
function DesktopPieces({
  brief,
  records,
  strip,
  zone,
  attempts,
}: {
  brief: EngineBrief;
  records: CitedRecords;
  strip: BriefChanges | undefined;
  zone: string;
  attempts: HeldAttempts;
}) {
  return (
    <>
      {brief.pieces.map((piece, index) => (
        <article
          // The pieces never change after the save; their order is their identity.
          // oxlint-disable-next-line react/no-array-index-key
          key={index}
          data-slot="brief-piece"
          className={cn(PROSE_MARGIN_GRID, 'border-t border-line py-7')}
        >
          <div className="min-w-0">
            <PieceText piece={piece} />
            <PieceAction brief={brief} index={index} look="page" attempts={attempts} />
          </div>
          <CitationList layout="margin" citations={citationsOf(piece, records)} />
        </article>
      ))}
      {strip !== undefined && (
        <div className="border-t border-line pt-4">
          <Strip changes={strip} phone={false} zone={zone} />
        </div>
      )}
    </>
  );
}

/** One piece to a screen in the paged reader, the strip after the last (a phone). */
function PhonePieces({
  brief,
  records,
  strip,
  zone,
  attempts,
}: {
  brief: EngineBrief;
  records: CitedRecords;
  strip: BriefChanges | undefined;
  zone: string;
  attempts: HeldAttempts;
}) {
  const [index, setIndex] = useState(0);
  const count = brief.pieces.length;
  const at = Math.min(index, count - 1);
  const piece = brief.pieces[at];
  if (piece === undefined) {
    return null;
  }
  const last = at === count - 1;
  return (
    <PagedReader
      meta={briefDayWritten(brief, zone)}
      index={at}
      count={count}
      previousLabel="Previous piece"
      nextLabel="Next piece"
      onTurn={(turn) => {
        setIndex(Math.max(0, Math.min(count - 1, at + turn)));
      }}
      action={<PieceAction key={at} brief={brief} index={at} look="bar" attempts={attempts} />}
    >
      <article key={at} data-slot="brief-piece">
        <PieceText piece={piece} />
        {count === 1 && <PieceAction brief={brief} index={at} look="page" attempts={attempts} />}
        <CitationList layout="rows" citations={citationsOf(piece, records)} className="mt-5" />
      </article>
      {last && strip !== undefined && (
        <div className="mt-6">
          <Strip changes={strip} phone zone={zone} />
        </div>
      )}
    </PagedReader>
  );
}

/** How many times the tab sends one brief's read mark: a failed mark is sent once more. */
const MARK_TRIES = 2;

/** One brief's read mark: in flight, landed, or failed, and how many times it was sent. */
type MarkAttempt = { id: string; state: 'sending' | 'done' | 'failed'; tries: number };

/**
 * Whether a piece's claim under `root` is shown now (`claimShown`), followed
 * while `watching`: the scroller's scroll and size, and the pieces turning.
 */
function useClaimShown(root: RefObject<HTMLElement | null>, watching: boolean): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const node = root.current;
    const scroller = node?.closest('main');
    if (
      !watching ||
      node === null ||
      node === undefined ||
      scroller === null ||
      scroller === undefined
    ) {
      return undefined;
    }
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setShown(claimShown(node));
      });
    };
    check();
    scroller.addEventListener('scroll', check, { passive: true });
    globalThis.addEventListener('resize', check);
    const sized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(check);
    sized?.observe(scroller);
    sized?.observe(node);
    // A turned piece can keep the page's height, so its swap is watched too.
    const turned = new MutationObserver(check);
    turned.observe(node, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', check);
      globalThis.removeEventListener('resize', check);
      sized?.disconnect();
      turned.disconnect();
    };
  }, [root, watching]);
  return watching && shown;
}

/**
 * Marks the brief read by its own id once a piece's claim is shown (ADR 0048;
 * ADR 0019's MMR-868 refinement, MMR-906 note), and not while its pieces are
 * only rendered below the fold. While the page is offline nothing is sent and
 * nothing waits; a claim still shown when the page is back online marks it
 * then. A mark that failed is sent again once on a later render, never in a loop.
 */
function useMarkRead(
  brief: EngineBrief | null | undefined,
  offline: boolean,
  root: RefObject<HTMLElement | null>,
) {
  const mark = useMarkBriefRead(offline);
  const unmarked = brief != null && brief.pieces.length > 0 && brief.read_at === null;
  const shown = useClaimShown(root, unmarked);
  const unread = unmarked && shown;
  const id = brief?.id;
  // The last brief's mark, so a re-render never sends one in flight or landed again.
  const last = useRef<MarkAttempt | undefined>(undefined);
  useEffect(() => {
    if (!unread || id === undefined) {
      return;
    }
    const before = last.current?.id === id ? last.current : undefined;
    if (before !== undefined && (before.state !== 'failed' || before.tries >= MARK_TRIES)) {
      return;
    }
    const attempt: MarkAttempt = { id, state: 'sending', tries: (before?.tries ?? 0) + 1 };
    const sent = mark(id, (marked) => {
      attempt.state = marked ? 'done' : 'failed';
    });
    if (sent) {
      last.current = attempt;
    }
  });
}

/** A cue's link: `accent-foreground`, 500, underlined, with the strip count's hit area. */
const CUE_LINK = cn(
  LINK_HIT,
  'rounded-sm font-medium text-accent-foreground underline underline-offset-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent',
);

/** The cue on an earlier brief's page: it is not the latest, and where the latest is. */
function EarlierNote({ projectKey }: { projectKey: string }) {
  return (
    <p data-slot="brief-earlier" className="m-0 text-meta leading-5 text-ink-dim">
      An earlier brief.{' '}
      <Link
        to="/p/$key"
        params={{ key: projectKey }}
        search={{ tab: 'brief' }}
        className={CUE_LINK}
      >
        Read the latest brief
      </Link>
    </p>
  );
}

/** The cue on the tab when a brief was saved after it first showed one: its page, not a swap. */
function NewerNote({ id, first }: { id: string; first: boolean }) {
  return (
    <p data-slot="brief-newer" className="m-0 text-meta leading-5 text-ink-dim">
      {first ? 'A brief was written.' : 'A newer brief was written.'}{' '}
      <Link {...briefLink(id)} className={CUE_LINK}>
        Read the new brief
      </Link>
    </p>
  );
}

/**
 * The brief the tab shows: the one its page names, or else the latest brief
 * as the tab first read it (null when the project had none), kept while newer
 * ones are saved, so a brief nobody opened is never shown or marked read. A
 * phone keeps its piece position for the same reason. Undefined until the
 * latest brief has been read.
 */
function useShownBrief(
  latestId: string | null | undefined,
  briefId: string | undefined,
): string | null | undefined {
  const [first, setFirst] = useState<string | null | undefined>(undefined);
  // Kept from the render that first read it (React's "storing information from previous renders").
  if (first === undefined && latestId !== undefined) {
    setFirst(latestId);
  }
  return briefId ?? (first === undefined ? latestId : first);
}

/**
 * The Brief tab: the project's latest brief as the tab first read it, with a
 * cue when a newer one is saved, or, on a brief's own page (`/p/KEY/bN`), the
 * brief `briefId` names, with a cue when it is not the latest. The project's
 * latest brief run supplies Refresh's state and the banner of a run that did
 * not finish (MMR-871); a brief Refresh writes is the newer brief's cue, not a
 * swap. `offline` is the page's host read (`connectivity`), which holds the
 * read mark, the switch, Refresh, and Try again.
 */
export function BriefTab({
  project,
  briefId,
  offline,
}: {
  project: EngineNode;
  briefId?: string;
  offline: boolean;
}) {
  const desktop = useMediaQuery(DESKTOP);
  // A piece's held start attempts, kept above both layouts: a pager's turn or a
  // resize across 768 remounts the action, and a retry must reuse its attempt.
  const [attempts] = useState<HeldAttempts>(() => new Map());
  const zone = browserTimeZone();
  const latest = useQuery(latestBriefQuery(project.id));
  const latestId = latest.data === undefined ? undefined : (latest.data?.id ?? null);
  const shownId = useShownBrief(latestId, briefId);
  const own = useQuery({
    ...briefQuery(shownId ?? ''),
    enabled: typeof shownId === 'string',
    // The tab's first read is the latest brief's: the same record, so no second request.
    initialData: () =>
      latest.data !== undefined && latest.data !== null && latest.data.id === shownId
        ? latest.data
        : undefined,
    initialDataUpdatedAt: latest.dataUpdatedAt,
  });
  const read = typeof shownId === 'string' ? own : latest;
  const brief: EngineBrief | null | undefined = shownId === null ? null : read.data;
  const earlier =
    briefId !== undefined && brief != null && latest.data != null && latest.data.id !== brief.id;
  const newer =
    briefId === undefined && typeof latestId === 'string' && latestId !== shownId
      ? latestId
      : undefined;
  const hasPieces = brief != null && brief.pieces.length > 0;
  const records = useQuery({
    ...briefRecordsQuery(brief?.id ?? ''),
    enabled: hasPieces,
  });
  const changes = useQuery({
    ...briefChangesQuery(brief ?? EMPTY_BRIEF),
    enabled: brief != null,
  });
  const tab = useRef<HTMLDivElement>(null);
  useMarkRead(brief, offline, tab);
  // The banner promises the last good brief below only when the brief shown is the latest:
  // not on an earlier brief's page, nor on a tab that opened before the first brief was saved.
  const refresh = useBriefRefresh({
    keepsLatest: brief != null && latest.data?.id === brief.id,
    offline,
    project,
    zone,
  });
  const { failure } = refresh;
  const retry = <TryAgainButton refresh={refresh} />;
  const on = project.briefed === true;
  const recordMap =
    records.data === undefined ? undefined : new Map(records.data.map((r) => [r.id, r]));
  // A read that failed before it answered says so in each citation, rather than loading for ever.
  const cited: CitedRecords = recordMap ?? (records.isError ? 'unread' : undefined);
  // A cited seed's preview is the seed's own, read only while its preview is open;
  // the last one read stays through the drawer's closing slide.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openRecord = openKey === null ? undefined : recordMap?.get(openKey);
  const openSeed =
    openRecord?.state === 'found' && openRecord.kind === 'seed' ? openRecord.id : undefined;
  const seedRead = useQuery({
    ...seedQuery(openSeed ?? ''),
    enabled: openSeed !== undefined,
    placeholderData: keepPreviousData,
  });
  // A project's first brief reads null: it has no strip.
  const strip = brief == null ? undefined : (changes.data ?? undefined);
  const preview = (key: string) => {
    const record = recordMap?.get(key);
    const seed = seedRead.data?.id === key ? seedRead.data : undefined;
    return record?.state === 'found' ? citedPreview(record, seed) : undefined;
  };

  let body: ReactNode;
  if (brief === undefined) {
    body = read.isError ? (
      <Quiet className="mt-5">The brief could not be read. It reads again on its own.</Quiet>
    ) : (
      <div className="mt-6 flex flex-col gap-3" aria-busy>
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-2/3" />
      </div>
    );
  } else if (brief === null) {
    body = failure !== undefined && (
      <div className="mt-5 md:mt-6">
        <KeptBriefNote failure={failure} off={false} retry={retry} />
      </div>
    );
  } else if (!hasPieces) {
    body = (
      <div className="mt-5 flex flex-col gap-3 md:mt-6">
        {(failure !== undefined || !on) && (
          <KeptBriefNote failure={failure} off={!on} retry={retry} />
        )}
        {!desktop && (
          <p className="m-0 text-meta leading-5 text-ink-dim">{briefDayWritten(brief, zone)}</p>
        )}
        <Quiet>Nothing on the board stood out {briefMorning(brief.saved_at, zone)}.</Quiet>
        {strip !== undefined && (
          // From 768 the strip closes the brief under a hairline, as after the pieces.
          <div className={desktop ? 'border-t border-line pt-4' : undefined}>
            <Strip changes={strip} phone={!desktop} zone={zone} />
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <>
        {(failure !== undefined || !on) && (
          <div className="mt-5 md:mt-6">
            <KeptBriefNote failure={failure} off={!on} retry={retry} />
          </div>
        )}
        {desktop ? (
          <div className="mt-6">
            <DesktopPieces
              brief={brief}
              records={cited}
              strip={strip}
              zone={zone}
              attempts={attempts}
            />
          </div>
        ) : (
          <div className="mt-5">
            <PhonePieces
              key={brief.id}
              brief={brief}
              records={cited}
              strip={strip}
              zone={zone}
              attempts={attempts}
            />
          </div>
        )}
      </>
    );
  }

  // While the first brief is being written, or once one was saved after the tab
  // opened, the status line or the newer-brief cue speaks; promising tomorrow would contradict it.
  const firstUnderWay = on && (refresh.state.line?.tone === 'writing' || newer !== undefined);
  const noBrief = brief === null && !firstUnderWay;
  let noBriefText = on
    ? 'The first brief is written tomorrow morning.'
    : 'Daily briefs are off. Turn the switch on to get a brief each morning.';
  // Only while Refresh can act; otherwise the status line under the header says why not.
  if (on && refresh.state.can) {
    noBriefText += ' Refresh writes one now.';
  }

  return (
    <FeedPreview preview={preview} onOpenKeyChange={setOpenKey}>
      <div ref={tab} data-slot="brief-tab">
        {desktop ? (
          <div className="flex items-start gap-6">
            <div className="min-w-0 flex-1">
              {brief != null ? (
                <>
                  <h2 className="m-0 text-header leading-7 font-bold tracking-[-0.01em] text-ink-bright">
                    {briefName(brief.saved_at, zone)}
                  </h2>
                  <p className="m-0 mt-1 text-meta leading-5 text-ink-dim">
                    {briefWritten(brief, zone)}
                  </p>
                  {earlier && <EarlierNote projectKey={project.id} />}
                </>
              ) : (
                noBrief && <Quiet className="pt-1.5">{noBriefText}</Quiet>
              )}
              {newer !== undefined && <NewerNote id={newer} first={brief === null} />}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <BriefSwitch project={project} wide={false} offline={offline} />
              <RefreshButton refresh={refresh} />
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <BriefSwitch project={project} wide offline={offline} />
              </div>
              <RefreshButton refresh={refresh} />
            </div>
            {(earlier || newer !== undefined) && (
              <div className="mt-4">
                {earlier && <EarlierNote projectKey={project.id} />}
                {newer !== undefined && <NewerNote id={newer} first={brief === null} />}
              </div>
            )}
            {noBrief && <Quiet className="mt-5">{noBriefText}</Quiet>}
          </>
        )}
        <RefreshStatus refresh={refresh} className="mt-3" />
        {body}
      </div>
    </FeedPreview>
  );
}

/** What the brief reads stand on while there is no brief; they are disabled then. */
const EMPTY_BRIEF: EngineBrief = {
  id: '',
  model: '',
  page_read_at: new Date(0),
  pieces: [],
  project_key: '',
  read_at: null,
  saved_at: new Date(0),
  seq: 1,
};
