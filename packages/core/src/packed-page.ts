import { taskStandingWords } from '@mimir/contract';
import type { StatusWord } from '@mimir/contract';

import { recentDaysWindow } from './dates';
import type { InstantBound } from './dates';
import { isDeliveryMember } from './deliveries/membership';
import {
  IN_FLIGHT_WORDS,
  childDistribution,
  deriveSet,
  findProjectInSet,
  isInFlightWord,
  isTerminalWord,
  nodeStatusWord,
  statusOfProject,
  taskStanding,
} from './derive';
import type { DerivationSet } from './derive';
import { projectNotFound } from './errors';
import { compactStanding } from './guidance/task-standing';
import { requireWorkTimeZone } from './intent/console';
import { byRankOrder } from './intent/queries';
import { buildAwaitingOn } from './intent/view';
import { SHIPPED_WINDOW_DAYS, classifyWork, finishesIn } from './intent/work';
import type { Node } from './model';
import { renderPackedPage } from './packed-page/render';
import type { PackedPageQueries } from './packed-page/store';
import { isNextCandidate, isStale } from './predicates';
import { tally } from './status';
import type { Store } from './store';

const PACKED_PAGE_BUDGET = 150_000;
const motionWords = [...IN_FLIGHT_WORDS, 'awaiting', 'blocked'] satisfies StatusWord[];
const motionOrder = new Map<StatusWord, number>(motionWords.map((word, index) => [word, index]));

type Options = { asOf?: Date; budget?: number; timeZone: string };
type Window = { from: InstantBound; until: InstantBound };

const oldest = (a: Node, b: Node) => a.updated_at.localeCompare(b.updated_at) || a.seq - b.seq;

/** A task belongs to each ancestor for the no-tasks marker, even when terminal. */
function taskAncestors(set: DerivationSet, tasks: readonly Node[]): ReadonlySet<string> {
  const parents = new Set<string>();
  for (const task of tasks) {
    let id = task.parent_id;
    while (id !== null && !parents.has(id)) {
      parents.add(id);
      id = set.nodeById.get(id)?.parent_id ?? null;
    }
  }
  return parents;
}

async function readRows(
  set: DerivationSet,
  queries: PackedPageQueries,
  key: string,
  asOf: string,
  window: Window,
) {
  const project = findProjectInSet(set, key);
  if (project === undefined || set.archivedProjects.has(key)) {
    throw projectNotFound(key);
  }
  const nodes = set.nodesByProject.get(key) ?? [];
  const tasks = nodes.filter((node) => node.type === 'task');
  const containers = nodes
    .flatMap((node) => {
      if (node.type === 'task') {
        return [];
      }
      const status = nodeStatusWord(set, node);
      return isTerminalWord(status) ? [] : [{ ...node, status, type: node.type }];
    })
    .toSorted((a, b) => Number(a.type === 'phase') - Number(b.type === 'phase') || a.seq - b.seq);
  const withStatus = tasks.map((node) => ({ node, status: nodeStatusWord(set, node) }));
  const ready = tasks.filter((node) => isNextCandidate(set, node)).toSorted(byRankOrder(set));
  const motion = withStatus
    .filter(({ status }) => motionOrder.has(status))
    .toSorted(
      (a, b) =>
        (motionOrder.get(a.status) ?? 0) - (motionOrder.get(b.status) ?? 0) ||
        oldest(a.node, b.node),
    );
  const parked = withStatus
    .filter(({ status }) => status === 'parked')
    .map(({ node }) => node)
    .toSorted(oldest);
  const stale = withStatus
    .filter(({ node }) => isStale(set, node, { asOf }))
    .toSorted((a, b) => oldest(a.node, b.node));
  const finishCandidates = classifyWork(set, tasks, {
    asOf,
    shippedWindow: window,
  }).shippedCandidates;
  const members = new Map<string, StatusWord[]>();
  for (const { node, status } of withStatus) {
    if (node.delivery !== null && isDeliveryMember(node, set.ws.deliveries.get(node.delivery))) {
      const words = members.get(node.delivery) ?? [];
      words.push(status);
      members.set(node.delivery, words);
    }
  }

  // A task in flight moved there by a lifecycle transition, a held one by a hold transition.
  const lifecycleIds = [
    ...motion.filter(({ status }) => isInFlightWord(status)).map(({ node }) => node.id),
    ...finishCandidates.filter((node) => node.lifecycle === 'abandoned').map((node) => node.id),
  ];
  const holdIds = [
    ...motion.filter(({ status }) => status === 'blocked').map(({ node }) => node.id),
    ...parked.map((node) => node.id),
  ];
  const [
    activity,
    direction,
    containerText,
    sessions,
    lifecycles,
    holds,
    descriptions,
    seeds,
    parkedSeeds,
    decisions,
    deliveries,
  ] = await Promise.all([
    queries.activity(),
    queries.projectDirection(),
    queries.containers(containers.map((node) => node.id)),
    queries.sessions({ from: window.from.at, until: window.until.at }),
    queries.latestTransitions('lifecycle', lifecycleIds),
    queries.latestTransitions('hold', holdIds),
    queries.readyDescriptions(ready.map((node) => node.id)),
    queries.seeds('new'),
    queries.seeds('parked'),
    queries.decisions(),
    queries.deliveries(),
  ]);
  // An awaiting task shows when it last changed: no one transition starts the wait.
  function since(node: Node, status: StatusWord): string {
    if (status === 'awaiting') {
      return node.updated_at;
    }
    return (isInFlightWord(status) ? lifecycles : holds).get(node.id)?.at ?? node.updated_at;
  }
  /** How the task stands against the rules, when that is not simply current. */
  const standing = (node: Node) =>
    taskStandingWords(compactStanding(taskStanding(set, node))) ?? null;
  const parents = taskAncestors(set, tasks);
  return {
    containers: containers.map((node) => ({
      childCount: set.childrenByParent.get(node.id)?.length ?? 0,
      description: containerText.get(node.id)?.description ?? null,
      direction: containerText.get(node.id)?.direction ?? null,
      distribution: childDistribution(set, node.id),
      hasTasks: parents.has(node.id),
      id: node.id,
      parent_id: node.parent_id,
      status: node.status,
      title: node.title,
      type: node.type,
      updated_at: node.updated_at,
    })),
    decisions,
    deliveries: {
      rows: deliveries.rows.map((row) => ({ ...row, members: tally(members.get(row.id) ?? []) })),
      total: deliveries.total,
    },
    finished: finishesIn(finishCandidates, lifecycles, window).map(
      ({ abandonReason, finishedAt, node }) => ({
        at: finishedAt,
        id: node.id,
        lifecycle: node.lifecycle === 'abandoned' ? ('abandoned' as const) : ('done' as const),
        parent_id: node.parent_id,
        reason: abandonReason,
        title: node.title,
      }),
    ),
    motion: motion.map(({ node, status }) => ({
      at: since(node, status),
      awaitingOn: buildAwaitingOn(set, node.id).map((ref) => ({
        id: ref.id,
        title: ref.title ?? '',
      })),
      blockOwner: node.block_owner,
      id: node.id,
      parent_id: node.parent_id,
      reason: node.hold_reason,
      standing: standing(node),
      status,
      title: node.title,
    })),
    parentTitles: new Map(
      nodes.filter((node) => node.type !== 'task').map((node) => [node.id, node.title]),
    ),
    parked: parked.map((node) => ({
      at: since(node, 'parked'),
      id: node.id,
      lifecycle: node.lifecycle,
      parent_id: node.parent_id,
      reason: node.hold_reason,
      standing: standing(node),
      title: node.title,
    })),
    parkedSeeds,
    project: {
      description: project.description,
      direction,
      id: project.key,
      status: statusOfProject(set, key).status,
      title: project.name,
      updated_at: activity ?? project.updated_at,
    },
    ready: ready.map((node) => ({
      created_at: node.created_at,
      description: descriptions.get(node.id) ?? null,
      grooming: node.grooming,
      id: node.id,
      parent_id: node.parent_id,
      priority: node.priority,
      size: node.size,
      standing: standing(node),
      title: node.title,
      updated_at: node.updated_at,
    })),
    seeds,
    sessions,
    stale: stale.map(({ node, status }) => ({
      id: node.id,
      standing: standing(node),
      status,
      title: node.title,
      updated_at: node.updated_at,
    })),
  };
}

/** Reads the board in one snapshot and renders the page after releasing it. */
export async function packedPageOf(store: Store, project: string, options: Options) {
  const timeZone = requireWorkTimeZone(options.timeZone);
  const asOf = options.asOf ?? new Date();
  const stamp = asOf.toISOString();
  const window = recentDaysWindow(stamp, SHIPPED_WINDOW_DAYS, timeZone);
  const rows = await store.packedPage.read(project, (workingSet, queries) =>
    readRows(deriveSet(workingSet), queries, project, stamp, window),
  );
  return renderPackedPage(rows, { asOf, budget: options.budget ?? PACKED_PAGE_BUDGET, timeZone });
}
