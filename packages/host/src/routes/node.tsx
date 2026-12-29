import type { EngineNode, EngineTree } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';

import { isNotFound } from '../api/errors';
import { annotationsQuery, nodeQuery, scratchpadsQuery } from '../api/node-queries';
import { treeQuery } from '../api/shell-queries';
import { GroomingChip } from '../components/grooming-chip';
import { RecordTimeline } from '../components/node-timeline';
import { OfflineBanner } from '../components/offline-banner';
import { RecordHeader } from '../components/patterns/record-header';
import { RecordPending } from '../components/patterns/record-pending';
import { RecordTabs } from '../components/patterns/record-tabs';
import { FrameOffline } from '../components/project-frame';
import { TaskQuestions } from '../components/question-walkthrough';
import { RECORD_TYPE_LABEL, recordTrail } from '../components/record-head';
import { StandingChip } from '../components/standing-chip';
import { T3LaunchSettingsHost, canLaunchOnT3 } from '../components/t3-launch-control';
import { useTaskHeaderActions } from '../components/task-actions';
import { useTaskAgreement } from '../components/task-agreement';
import { useTaskCheckOverlays, useTaskCheckRead } from '../components/task-check';
import { TaskDetails, TaskMargin, TaskWork } from '../components/task-page';
import type { ScratchpadRow } from '../components/task-page';
import { StatusBadge } from '../components/ui/status-badge';
import {
  ArtifactsTab,
  ContainerPage,
  RecordColumn,
  recordTabs,
  useShownTab,
} from '../components/work-page';
import type { OpenTab, RecordPageTabs } from '../components/work-page';
import { connectivity } from '../lib/connectivity';
import { visibleGrooming } from '../lib/grooming';
import { projectKeyOf } from '../lib/project-key';
import { SIDEBAR_BESIDE } from '../lib/project-sidebar';
import { useRememberRecord } from '../lib/recent-records';
import { nodeIdOf } from '../lib/record-url';
import { openStanding } from '../lib/task-standing';
import { buildFeed } from '../lib/timeline';
import type { NodeAnnotation } from '../lib/timeline';
import { taskWords, useMarkOpened } from '../lib/use-mark-opened';
import type { OpenedRead } from '../lib/use-mark-opened';
import { useMediaQuery } from '../lib/use-media-query';
import { askWhyHeld } from '../lib/why-held';
import { nodeRoute } from '../router';
import { NotFoundPage } from './not-found';

/**
 * `/p/$key/$seq` — a work node's own page. The
 * path is the node id split at its hyphen; a suffix that is not a node's shows
 * the not-found state without a lookup. Every node opens under the record
 * header (MMR-726) with its tabs in the one page column: an initiative or
 * phase as the work page, a task on Work, Details, Timeline, and Artifacts
 * (MMR-728). Each keeps its notes on the record timeline, behind Timeline.
 * `?mode=questions` opens a task's question walkthrough over it (MMR-958).
 */
export function NodePage() {
  const { key, seq } = nodeRoute.useParams();
  const nodeId = nodeIdOf(key, seq);
  if (nodeId === undefined) {
    return (
      <NotFoundPage projectKey={key.toUpperCase()}>
        No record at /p/{key}/{seq}.
      </NotFoundPage>
    );
  }
  return <NodeRecord key={nodeId} nodeId={nodeId} />;
}

function NodeRecord({ nodeId }: { nodeId: string }) {
  const projectKey = projectKeyOf(nodeId);
  const node = useQuery(nodeQuery(nodeId));
  const annotations = useQuery(annotationsQuery(nodeId));
  // The tree finds the header's trail and the Scratchpad list names the
  // agent's episode; a miss on either only thins the page, so neither counts
  // toward connectivity. The tree is the whole board, so it is read once rather
  // than polled; a console write invalidates it and returning to the window
  // refetches it.
  const tree = useQuery({ ...treeQuery(projectKey), refetchInterval: false });
  const scratchpadRows = useQuery(scratchpadsQuery(projectKey));
  const { mode, tab } = nodeRoute.useSearch();
  const navigate = useNavigate({ from: nodeRoute.fullPath });
  // The persister may restore an older read after mount, so freshness is by time, not isFetchedAfterMount.
  const [mountedAt] = useState(() => Date.now());
  const conn = connectivity([node, annotations]);
  useRememberRecord(
    node.data && {
      id: nodeId,
      kind: node.data.type,
      project: projectKey,
      title: node.data.title,
    },
  );

  if (isNotFound(node.error)) {
    return <NotFoundPage projectKey={projectKey}>No record {nodeId}.</NotFoundPage>;
  }

  const data = node.data;
  if (data === undefined) {
    return (
      <>
        <OfflineBanner {...conn} />
        <RecordPending unreachable={node.isError} />
      </>
    );
  }

  const feed = buildFeed(data.createdAt, data.history, annotations.data?.items);
  const offline = conn.offline;
  const onTab: OpenTab = (next, options) => {
    void navigate({
      replace: options?.replace,
      search: { tab: next === 'work' ? undefined : next },
    });
  };
  const tabs: RecordPageTabs = {
    onTab,
    recordReadAt: node.dataUpdatedAt,
    since: mountedAt,
    tab,
    timeline: (
      <RecordTimeline
        items={feed}
        pending={annotations.isPending}
        nodeId={nodeId}
        offline={offline}
      />
    ),
    timelineCount: feed.length,
    treeReadAt: tree.dataUpdatedAt,
  };

  // An initiative or phase opens as the work page (MMR-467 and MMR-726
  // refinements), its tabs selected by the URL.
  if (data.type !== 'task') {
    return (
      <>
        <OfflineBanner {...conn} />
        <ContainerPage record={data} tree={tree.data} offline={offline} container={tabs} />
      </>
    );
  }

  return (
    <>
      <OfflineBanner {...conn} />
      {mode === 'questions' && <TaskQuestions key={nodeId} id={nodeId} />}
      {/* Launch in T3's settings form lives above More, so it outlives the menu that opened it. */}
      <T3LaunchSettingsHost eligible={canLaunchOnT3(data)}>
        <FrameOffline.Provider value={offline}>
          <TaskRecord
            node={data}
            tree={tree.data}
            annotations={annotations.data?.items ?? []}
            scratchpads={(scratchpadRows.data ?? []).filter((s) => s.linkedWork.includes(nodeId))}
            offline={offline}
            tabs={tabs}
            // The question walkthrough covers the page and marks the task itself.
            opened={annotations.data !== undefined && mode !== 'questions'}
            reads={[node, annotations]}
          />
        </FrameOffline.Provider>
      </T3LaunchSettingsHost>
    </>
  );
}

/**
 * A task's page: the record
 * header, with the state's main action and More, over its tabs in the one
 * page column. Work is the default; Details holds the facts, Timeline the
 * record timeline, and Artifacts shows once one is attached. More's Edit opens
 * the edit sheet over the page (MMR-731). From 1024 (MMR-980) the header has
 * no trail and Details is no tab: its facts sit in the record margin beside
 * every tab.
 */
function TaskRecord({
  node,
  tree,
  annotations,
  scratchpads,
  offline,
  tabs: page,
  opened,
  reads,
}: {
  node: EngineNode;
  tree: EngineTree | undefined;
  annotations: readonly NodeAnnotation[];
  scratchpads: readonly ScratchpadRow[];
  offline: boolean;
  tabs: RecordPageTabs;
  /** The page shows the record itself, notes included, so it marks its inbox entry read. */
  opened: boolean;
  /** The reads the page's content came from. */
  reads: readonly OpenedRead[];
}) {
  const nodeId = node.id;
  const projectKey = projectKeyOf(nodeId);
  const check = useTaskCheckRead(node);
  const { clearing, overlays } = useTaskCheckOverlays(node, check.read, offline);
  const chips = visibleGrooming(node) !== undefined || openStanding(node) !== undefined;
  const desktop = useMediaQuery(SIDEBAR_BESIDE);
  const tabs = recordTabs(node, page.timelineCount, true).filter(
    (t) => !desktop || t.value !== 'details',
  );
  const tab = useShownTab(tabs, page.tab, page.recordReadAt >= page.since, page.onTab);
  const showWork = () => {
    if (tab !== 'work') {
      page.onTab('work');
    }
  };
  const agreed = useTaskAgreement({ node, offline, onStop: showWork });
  const head = useTaskHeaderActions(
    node,
    tree,
    offline,
    () => {
      askWhyHeld(nodeId);
      showWork();
    },
    agreed,
  );
  // Work's banner and the Timeline say what the task waits on; Details and Artifacts do not.
  const said = opened && (tab === 'work' || tab === 'timeline');
  useMarkOpened(said ? { says: taskWords(node, annotations), subject: nodeId } : undefined, reads);

  return (
    <>
      <RecordColumn offline={offline}>
        <RecordHeader
          trail={recordTrail(projectKey, tree, nodeId)}
          margin={desktop}
          title={node.title}
          status={<StatusBadge status={node.status} />}
          type={RECORD_TYPE_LABEL.task}
          recordId={nodeId}
          summary={node.summary}
          chips={
            chips ? (
              <>
                <GroomingChip node={node} />
                <StandingChip node={node} />
              </>
            ) : undefined
          }
          actions={head.actions}
        />
        <RecordTabs
          tabs={tabs}
          value={tab}
          onSelect={(next) => {
            page.onTab(next);
          }}
          margin={
            desktop
              ? {
                  groups: (
                    <TaskMargin
                      node={node}
                      tree={tree}
                      scratchpads={scratchpads}
                      guidance={check.read}
                    />
                  ),
                  label: 'About this task',
                }
              : undefined
          }
        >
          {tab === 'work' && (
            <TaskWork
              node={node}
              annotations={annotations}
              check={check}
              clearing={clearing}
              agreement={agreed.agreement}
              pending={agreed.pending}
              offline={offline}
              margin={desktop}
            />
          )}
          {tab === 'details' && (
            <TaskDetails node={node} tree={tree} scratchpads={scratchpads} guidance={check.read} />
          )}
          {tab === 'timeline' && page.timeline}
          {tab === 'artifacts' && <ArtifactsTab record={node} />}
        </RecordTabs>
      </RecordColumn>
      {head.overlays}
      {overlays}
      {agreed.overlay}
    </>
  );
}
