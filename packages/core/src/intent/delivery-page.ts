import {
  decodeChecklist,
  decodeDecision,
  decodeDelivery,
  intentViews,
  consoleIntentViews,
} from '@mimir/contract';

import { decisions } from '../decisions/intent';
import { getDelivery, listDeliveries } from '../deliveries';
import { deriveSet, findNodeInSet } from '../derive';
import type { DerivationSet } from '../derive';
import { notFound, validation } from '../errors';
import type { Store } from '../store';
import { now } from '../time';
import { byNeedsYouRowOrder, workBuiltOnIt } from './needs-you';
import { buildNodeView } from './view';
import { classifyWork, workRowSource, nowRowsOf } from './work';

/** Resolve every row against the page's one derivation snapshot. */
async function rowOf(store: Store, set: DerivationSet, id: string) {
  const node = findNodeInSet(set, id);
  if (!node || set.archivedProjects.has(node.project_id)) {
    throw notFound(`${id} doesn't exist`);
  }
  return intentViews.node.parse(
    await buildNodeView(store.bodySections, store.artifacts, set, node),
  );
}

/**
 * A delivery's member rows from the read's snapshot. The snapshot loads before
 * the delivery does, so a task that joined in between is left out until the
 * next read, as an archived follow-up is, rather than failing the whole read.
 */
function memberRows(store: Store, set: DerivationSet, members: readonly string[]) {
  return Promise.all(
    members
      .filter((member) => findNodeInSet(set, member) !== undefined)
      .map((member) => rowOf(store, set, member)),
  );
}

/** The journal's newest entries the page read carries, newest first. */
export const RECENT_JOURNAL_ENTRIES = 5;

/** The newest journal entries, newest first (the pad stores them oldest first). */
export function recentJournal<T>(journal: readonly T[]): T[] {
  return journal.slice(-RECENT_JOURNAL_ENTRIES).toReversed();
}

/** The run journal's entries, oldest first, from its pad when it has one. */
async function journalOf(store: Store, scratchpad: string | null) {
  const pad = scratchpad === null ? undefined : await store.scratchpads.load(scratchpad);
  return pad === undefined ? [] : intentViews.scratchpad.parse(pad).journal;
}

/** The run's decisions in every status, or in one. */
function runDecisions(
  store: Store,
  delivery: { id: string; project_key: string },
  status: 'all' | 'provisional' = 'all',
) {
  return decisions(store, { delivery: delivery.id, project: delivery.project_key, status });
}

/** A phase's live deliveries: every lifecycle but `landed` and `abandoned`. */
export function liveDeliveriesOf<T extends { phase: string; lifecycle: string }>(
  deliveries: readonly T[],
  phase: string,
): T[] {
  return deliveries.filter(
    (d) => d.phase === phase && d.lifecycle !== 'landed' && d.lifecycle !== 'abandoned',
  );
}

/** The read-only delivery dossier: one snapshot for member and follow-up status words. */
export async function deliveryPageOf(store: Store, id: string) {
  const set = deriveSet(await store.loadWorkingSet());
  const view = await getDelivery(store, id, set);
  // The history the page shows and the Journal's size, read in one snapshot so
  // the tab's count is of the history beside it. It runs alone: PGlite's one
  // session cannot hold two transactions at once.
  const journalRead = await store.deliveries.journalSize(view.project_key, view.seq);
  const delivery = decodeDelivery({ ...view, history: journalRead.history });
  const followUpTasks = delivery.follow_ups
    .map((row) => row.id)
    .filter((followUp) => findNodeInSet(set, followUp)?.type === 'task');
  const [phase, members, open, decisionCount, followUps, journal] = await Promise.all([
    rowOf(store, set, delivery.phase),
    memberRows(store, set, delivery.members),
    // The page polls: it loads the open decisions and only counts the settled ones.
    runDecisions(store, delivery, 'provisional'),
    store.decisions.countForDelivery(delivery.id),
    // One read for every follow-up task's items, however many the delivery links.
    store.checklist.forTasks(followUpTasks).then((byTask) =>
      delivery.follow_ups.map((row) => ({
        id: row.id,
        items: decodeChecklist({ items: byTask.get(row.id) ?? [], task: row.id }).items,
        status: row.status,
        title: row.title,
      })),
    ),
    journalOf(store, delivery.journal.scratchpad),
  ]);
  const memberNodes = [...set.nodeById.values()].filter((node) =>
    delivery.members.includes(node.id),
  );
  const buckets = classifyWork(set, memberNodes, { asOf: now(), shippedWindow: undefined });
  const nowRows = consoleIntentViews.work.shape.now.parse(
    await nowRowsOf(workRowSource(store, set, buckets), delivery.project_key),
  );
  return {
    decisions: open
      .map((decision) => ({
        decision,
        kind: 'decision' as const,
        workBuiltOnIt: workBuiltOnIt(set, decision),
      }))
      // The one decision order, shared with the needs-you set.
      .toSorted(byNeedsYouRowOrder)
      .map((row) => decodeDecision(row.decision)),
    delivery,
    followUps,
    journal: recentJournal(journal),
    journalSize: { ...journalRead.size, decisions: decisionCount, notes: journal.length },
    members,
    now: nowRows.filter(
      (row) => row.task.status === 'in_progress' || row.task.status === 'under_review',
    ),
    phase,
  };
}

/**
 * A delivery page's Journal tab (MMR-816): the whole journal in the pad's
 * order, the run's decisions in every status, each member's status changes
 * while it was a member (MMR-822), and the title of each task the run's
 * history names, so a row keeps its title once the task leaves or the run ends.
 */
export async function deliveryJournalOf(store: Store, id: string) {
  const set = deriveSet(await store.loadWorkingSet());
  const delivery = decodeDelivery(await getDelivery(store, id, set));
  // In a snapshot of its own, alone, as the page's count is.
  const transitions = await store.deliveries.memberTransitions(delivery.project_key, delivery.seq);
  const [decided, journal] = await Promise.all([
    runDecisions(store, delivery),
    journalOf(store, delivery.journal.scratchpad),
  ]);
  const named = new Set(delivery.history.flatMap((entry) => entry.task ?? []));
  const titles = [...named].flatMap((task) => {
    const node = findNodeInSet(set, task);
    return node === undefined ? [] : [{ id: task, title: node.title }];
  });
  return {
    decided: decided.map(decodeDecision),
    journal,
    titles,
    transitions: transitions.map(({ at, from, kind, reason, task, to }) => ({
      at: new Date(at),
      from,
      kind,
      reason,
      task,
      to,
    })),
  };
}

/** The phase's live attempts, with rows for the shared status distribution. */
export async function phaseDeliveriesOf(store: Store, id: string) {
  const set = deriveSet(await store.loadWorkingSet());
  const phase = await rowOf(store, set, id);
  if (phase.type !== 'phase') {
    throw validation(`${id} is not a phase`);
  }
  const deliveries = await listDeliveries(store, findNodeInSet(set, id)?.project_id ?? '');
  return Promise.all(
    liveDeliveriesOf(deliveries, id).map(async (delivery) => ({
      delivery: decodeDelivery(delivery),
      members: await memberRows(store, set, delivery.members),
    })),
  );
}
