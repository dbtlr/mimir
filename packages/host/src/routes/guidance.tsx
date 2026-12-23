import { isBlankText } from '@mimir/helpers';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';

import {
  guidanceChangesQuery,
  guidanceRulesQuery,
  guidanceSearchQuery,
} from '../api/guidance-queries';
import type { EngineRuleRow } from '../api/guidance-queries';
import { browserTimeZone } from '../api/queries';
import { BrowserSearch } from '../components/browser-list';
import { GuidanceChangeCard } from '../components/guidance-list-change-card';
import { GuidanceFilterSheet } from '../components/guidance-list-filter-sheet';
import { GuidanceProposeSheet } from '../components/guidance-propose-sheet';
import {
  guidanceCountLine,
  isNarrowed,
  rulesInView,
  waitingFirst,
} from '../components/guidance-rule-words';
import { FeedCard } from '../components/patterns/feed/card';
import { CardGrid } from '../components/patterns/feed/card-grid';
import { FeedPreview } from '../components/patterns/feed/feed-preview';
import { useFeedReturn, useRestoreFeedReturn } from '../components/patterns/feed/inspection-return';
import { Quiet } from '../components/patterns/feed/quiet';
import { FeedTable, FeedTableRuleRow } from '../components/patterns/feed/table';
import {
  CountLineAction,
  FilterChip,
  ListFold,
  ListFolds,
  ListGroup,
  ListPage,
} from '../components/patterns/list-page';
import { ProjectFrame } from '../components/project-frame';
import { ActionButton } from '../components/ui/action-button';
import { PlusIcon } from '../components/ui/icons';
import { Skeleton } from '../components/ui/skeleton';
import { dayName } from '../lib/day-folds';
import { RULE_KIND_WORD, guidanceKinds } from '../lib/guidance-list';
import type { GuidanceListSearch } from '../lib/guidance-list';
import { isPlainClick } from '../lib/plain-click';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { ruleLink } from '../lib/record-url';
import { useMediaQuery } from '../lib/use-media-query';
import { useSearchText } from '../lib/use-search-text';
import { guidanceRoute } from '../router';

/** The Retired fold's key in the view a history entry keeps for Back. */
const RETIRED = 'retired';

const settledDay = ({ settled_at }: EngineRuleRow): string =>
  settled_at === null ? '' : dayName(settled_at, browserTimeZone());

/** Rules as a table beside the sidebar, and as cards below it; each leads to its page. */
function Rules({
  rules,
  table,
  captions = false,
}: {
  rules: readonly EngineRuleRow[];
  table: boolean;
  captions?: boolean;
}) {
  if (table) {
    return (
      <FeedTable captions={captions} columns="rule">
        {rules.map((rule) => (
          <FeedTableRuleRow
            key={rule.id}
            id={rule.id}
            to={ruleLink(rule.id)}
            title={rule.title}
            kind={RULE_KIND_WORD[rule.kind]}
            applies={rule.applies_to}
            settled={settledDay(rule)}
            cold={rule.state === 'retired'}
          />
        ))}
      </FeedTable>
    );
  }
  return (
    <CardGrid>
      {rules.map((rule) => (
        <FeedCard
          key={rule.id}
          previewKey={rule.id}
          to={ruleLink(rule.id)}
          lead={undefined}
          id={rule.id}
          age={settledDay(rule)}
          title={rule.title}
          detail={`${RULE_KIND_WORD[rule.kind]} · ${rule.applies_to}`}
          cold={rule.state === 'retired'}
        />
      ))}
    </CardGrid>
  );
}

/**
 * `/p/KEY/guidance`: a project's rules in force, under the changes open on
 * them. The search and Filter narrow the rules in force alone, so while either
 * is on, the changes and the Retired fold step aside. A rule and a change each
 * open their own page, and Back returns to the row that was left.
 */
export function GuidancePage() {
  const { key: project } = guidanceRoute.useParams();
  return <GuidanceList key={project} project={project} />;
}

function GuidanceList({ project }: { project: string }) {
  const navigate = useNavigate();
  const search = guidanceRoute.useSearch();
  const table = useMediaQuery(SIDEBAR_BESIDE);
  const rulesRead = useQuery(guidanceRulesQuery(project, 'all'));
  const changesRead = useQuery(guidanceChangesQuery(project));
  const [filtering, setFiltering] = useState(false);
  const [proposing, setProposing] = useState(false);
  const filterChip = useRef<HTMLButtonElement>(null);

  const apply = (next: GuidanceListSearch) =>
    void navigate({
      params: { key: project },
      replace: true,
      search: next,
      to: '/p/$key/guidance',
    });
  const [q, setQ] = useSearchText(search.q, (value) => {
    const { q: _q, ...rest } = search;
    apply(value === '' ? rest : { ...rest, q: value });
  });
  const asked = search.q?.trim() ?? '';
  const searching = !isBlankText(asked);
  const hits = useQuery({ ...guidanceSearchQuery(project, asked), enabled: searching });
  const found = useMemo(
    () => (hits.data === undefined ? undefined : new Set(hits.data.hits.map((hit) => hit.rule))),
    [hits.data],
  );

  const rules = rulesRead.data?.rules;
  const changes = waitingFirst(changesRead.data ?? []);
  const narrowed = isNarrowed(search);
  const inForce = rulesInView(rules ?? [], {}, undefined);
  const awaitsSearch = searching && found === undefined;
  const shown = awaitsSearch ? [] : rulesInView(rules ?? [], search, searching ? found : undefined);
  const retired = (rules ?? []).filter((rule) => rule.state === 'retired');
  const titleOf = (id: string) => rules?.find((rule) => rule.id === id)?.title ?? id;

  // What this list's history entry kept for Back: the scroll, the row left, and an open Retired fold.
  const { kept, keep } = useFeedReturn();
  const [retiredOpen, setRetiredOpen] = useState(kept?.folds?.open.includes(RETIRED) ?? false);
  useRestoreFeedReturn(kept, rules !== undefined && !awaitsSearch);
  const leave = (event: MouseEvent<HTMLElement>) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (link !== null && isPlainClick(event)) {
      const folds = { expanded: [], open: retiredOpen ? [RETIRED] : [] };
      keep({ folds, open: false, selected: null, windows: 1 }, link);
    }
  };

  const propose = () => {
    setProposing(true);
  };
  const filterButton = (
    <FilterChip
      ref={filterChip}
      open={filtering}
      applied={(guidanceKinds(search.kind).length > 0 ? 1 : 0) + (search.tag === undefined ? 0 : 1)}
      onClick={() => {
        setFiltering(true);
      }}
    />
  );

  let quiet: string | undefined;
  if (rules !== undefined && !awaitsSearch && shown.length === 0) {
    if (narrowed) {
      quiet = 'No rules match.';
    } else if (changesRead.data !== undefined && changes.length === 0) {
      quiet = 'No rules yet. One applies once a fresh agent has checked it and you’ve approved it.';
    }
  }

  let body: ReactNode = null;
  if (rules !== undefined && !awaitsSearch) {
    body = (
      <>
        {!narrowed && changes.length > 0 && (
          <ListGroup title="Changes" count={changes.length}>
            <CardGrid>
              {changes.map((row) => (
                <GuidanceChangeCard key={row.id} row={row} titleOf={titleOf} />
              ))}
            </CardGrid>
          </ListGroup>
        )}
        {shown.length > 0 && (
          <ListGroup title="In force" count={shown.length}>
            <Rules rules={shown} table={table} captions />
          </ListGroup>
        )}
        {!narrowed && retired.length > 0 && (
          <ListFolds>
            <ListFold
              label="Retired"
              count={retired.length}
              open={retiredOpen}
              onOpenChange={setRetiredOpen}
            >
              <Rules rules={retired} table={table} />
            </ListFold>
          </ListFolds>
        )}
      </>
    );
  }

  return (
    <ProjectFrame
      projectKey={project}
      tab="guidance"
      reads={[rulesRead, changesRead]}
      working
      viewAction={
        <ActionButton size="header" aria-haspopup="dialog" className="gap-2" onClick={propose}>
          <PlusIcon className="size-4 md:size-4" />
          Propose a rule
        </ActionButton>
      }
    >
      <ListPage
        label="Guidance"
        count={
          rules !== undefined &&
          !awaitsSearch &&
          guidanceCountLine({
            inForce: inForce.length,
            shown: narrowed ? shown.length : undefined,
            waiting: changes.filter((change) => change.state === 'awaiting_operator').length,
          })
        }
        countAction={
          !table && (
            <CountLineAction icon={<PlusIcon className="size-4 md:size-4" />} onClick={propose}>
              Propose a rule
            </CountLineAction>
          )
        }
        toolbar={table}
        search={
          <BrowserSearch
            compact={table}
            value={q}
            onChange={setQ}
            label="Search rules in force"
            placeholder="Search rules in force"
          />
        }
        filter={table && filterButton}
        chips={table ? undefined : filterButton}
      >
        {(rulesRead.isPending || (awaitsSearch && !hits.isError)) && <Skeleton className="h-40" />}
        {rulesRead.isError && rules === undefined && (
          <p className="text-meta text-state-red">Unreachable — is the Mimir host running?</p>
        )}
        {awaitsSearch && hits.isError && (
          <p className="text-meta text-state-red">Couldn’t search the rules.</p>
        )}
        {changesRead.isError && changesRead.data === undefined && rules !== undefined && (
          <p className="mt-0 mb-6 text-meta text-state-red">Couldn’t load the open changes.</p>
        )}
        {quiet !== undefined && <Quiet>{quiet}</Quiet>}
        <FeedPreview preview={() => undefined}>
          {/* A press on any link inside leaves the list, so it is kept for Back; the links act themselves. */}
          <div onClickCapture={leave}>{body}</div>
        </FeedPreview>
      </ListPage>
      <GuidanceFilterSheet
        open={filtering}
        onClose={() => {
          setFiltering(false);
        }}
        rules={rules}
        found={searching ? found : undefined}
        search={search}
        finalFocus={() => filterChip.current}
        onApply={apply}
      />
      <GuidanceProposeSheet
        projectKey={project}
        open={proposing}
        onClose={() => {
          setProposing(false);
        }}
      />
    </ProjectFrame>
  );
}
