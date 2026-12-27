import { INBOX_KINDS } from '@mimir/contract';
import type { DeliveryLifecycle, InboxKind, Priority, WorkNeedsYouRow } from '@mimir/contract';

import { isDeliveryMember } from '../deliveries/membership';
import { deriveSet, hasUnsettledPrereq } from '../derive';
import type { DerivationSet } from '../derive';
import type { Node } from '../model';
import { isBlocking } from '../predicates';
import type { Store } from '../store';
import { now } from '../time';
import { recordNeedsYou } from './needs-you';
import { classifyWork } from './work';

/**
 * The facts that decide a member's kind, one shape per source. A task blocked on
 * the operator carries the three "holding up other work" conditions.
 */
export type InboxFacts =
  | { source: 'blocked'; blocking: boolean; inLiveDelivery: boolean; priority: Priority | null }
  | { source: 'delivery' }
  | { source: 'decisions'; deliveryLifecycle: DeliveryLifecycle | null }
  | { source: 'guidance_change' }
  | { source: 'needs_answers' }
  | { source: 'brief' };

/** Whether a task blocked on you is holding up other work (any one condition suffices). */
const isHoldingUpWork = (facts: Extract<InboxFacts, { source: 'blocked' }>): boolean =>
  facts.blocking || facts.inLiveDelivery || facts.priority === 'p0' || facts.priority === 'p1';

/** The one classifier: a member's facts to its inbox kind. */
export function inboxKindOf(facts: InboxFacts): InboxKind {
  switch (facts.source) {
    case 'blocked': {
      return isHoldingUpWork(facts) ? 'blocked_holding' : 'blocked';
    }
    case 'delivery': {
      return 'delivery_stopped';
    }
    case 'decisions': {
      return facts.deliveryLifecycle === 'milestone' ? 'decisions_milestone' : 'decisions';
    }
    case 'guidance_change': {
      return 'guidance_change';
    }
    case 'needs_answers': {
      return 'needs_answers';
    }
    case 'brief': {
      return 'brief';
    }
    default: {
      const unexpected: never = facts;
      return unexpected;
    }
  }
}

/**
 * A provisional decision a bundle member holds, kept so a later check can see
 * the bundle grow. `joined_at` is when the decision joined its current bundle:
 * its latest delivery change, or its creation when it has none.
 */
export type InboxDecisionStamp = { id: string; joined_at: string };

/**
 * One record the inbox currently holds. `subject` is the task id, the stopped
 * delivery's id, a decisions bundle's delivery id (or its project key when the
 * decisions have no delivery), the guidance change's id, or the brief id.
 */
export type InboxMember = {
  kind: InboxKind;
  project: string;
  subject: string;
  /** `needs_answers` only: the task still awaits an unsettled prerequisite. */
  awaiting?: boolean;
  /** Bundles only: the bundle's provisional decisions, sorted by id. */
  decisions?: InboxDecisionStamp[];
  /**
   * When the record entered its current state: the moment a later mark on an
   * open entry would no longer cover it, or when its project last left the
   * archive, whichever is later. Absent on a brief in a project never archived:
   * a brief's id is one episode.
   */
  since?: string;
  /** Guidance changes only: the change's title, which the working set does not hold. */
  title?: string;
};

const TASK_KINDS: ReadonlySet<InboxKind> = new Set(['blocked', 'blocked_holding', 'needs_answers']);

/** The latest of the given times, ignoring absent ones; undefined when none is present. */
const latestTime = (...times: (string | undefined)[]): string | undefined =>
  times
    .filter((t) => t !== undefined)
    .reduce<string | undefined>((a, b) => (a === undefined || b > a ? b : a), undefined);

/**
 * Give each task member the time it entered its kind: a blocked task's latest
 * hold; a needs_answers task's latest hold, lifecycle change, or note, else its
 * creation. Reads only the members' own rows, outside any transaction.
 */
async function stampTasks(store: Store, set: DerivationSet, members: InboxMember[]): Promise<void> {
  const tasks = members.filter((m) => TASK_KINDS.has(m.kind));
  const answers = tasks.filter((m) => m.kind === 'needs_answers').map((m) => m.subject);
  const [holds, lifecycles, notes] = await Promise.all([
    store.transitions.latestHold(tasks.map((m) => m.subject)),
    store.transitions.latestLifecycle(answers),
    store.bodySections.readSectionsMany(answers, { annotations: true }),
  ]);
  for (const member of tasks) {
    const hold = holds.get(member.subject)?.at;
    member.since =
      member.kind === 'needs_answers'
        ? latestTime(
            hold,
            lifecycles.get(member.subject)?.at,
            notes.get(member.subject)?.annotations?.at(-1)?.createdAt,
            set.nodeById.get(member.subject)?.created_at,
          )
        : hold;
  }
}

function compare(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/** Kind order, then (within needs answers) tasks still awaiting last, then subject. */
const byInboxOrder = (a: InboxMember, b: InboxMember): number =>
  INBOX_KINDS[a.kind].order - INBOX_KINDS[b.kind].order ||
  Number(a.awaiting === true) - Number(b.awaiting === true) ||
  compare(a.subject, b.subject);

const projectOfTask = (id: string): string => id.slice(0, id.lastIndexOf('-'));

/** The kind of a task the needs-you set holds, from the board facts. */
export function taskKindOf(
  set: DerivationSet,
  node: Node,
  reason: 'blocked' | 'needs_answers',
): InboxKind {
  if (reason === 'needs_answers') {
    return inboxKindOf({ source: 'needs_answers' });
  }
  return inboxKindOf({
    blocking: isBlocking(set, node),
    inLiveDelivery: isDeliveryMember(node, set.ws.deliveries.get(node.delivery ?? '')),
    priority: node.priority,
    source: 'blocked',
  });
}

/** One member per task row; `awaiting` rides only on `needs_answers`. */
function taskMember(
  set: DerivationSet,
  node: Node,
  reason: 'blocked' | 'needs_answers',
): InboxMember {
  const member: InboxMember = {
    kind: taskKindOf(set, node, reason),
    project: projectOfTask(node.id),
    subject: node.id,
  };
  if (reason === 'needs_answers') {
    member.awaiting = hasUnsettledPrereq(set, node.id);
  }
  return member;
}

/** Group provisional decisions into one bundle per delivery, or per project without one. */
function decisionMembers(
  set: DerivationSet,
  rows: readonly Extract<WorkNeedsYouRow, { kind: 'decision' }>[],
  joinedAt: ReadonlyMap<string, string>,
): InboxMember[] {
  const bundles = Map.groupBy(rows, ({ decision }) => decision.delivery ?? decision.project_key);
  return [...bundles].flatMap(([subject, group]) => {
    const lead = group[0]?.decision;
    if (lead === undefined) {
      return [];
    }
    const decisions = group
      .map(({ decision }) => ({
        id: decision.id,
        joined_at: joinedAt.get(decision.id) ?? decision.created_at,
      }))
      .toSorted((a, b) => compare(a.id, b.id));
    return [
      {
        decisions,
        kind: inboxKindOf({
          deliveryLifecycle:
            lead.delivery === null
              ? null
              : (set.ws.deliveries.get(lead.delivery)?.lifecycle ?? null),
          source: 'decisions',
        }),
        project: lead.project_key,
        since: latestTime(...decisions.map((d) => d.joined_at)),
        subject,
      },
    ];
  });
}

/**
 * One member per non-task needs-you row: a stopped delivery, since its latest
 * `hold` to `stopped`. The stopped list carries no history, so load the delivery.
 */
async function deliveryMember(
  store: Store,
  row: Extract<WorkNeedsYouRow, { kind: 'delivery' }>,
): Promise<InboxMember> {
  const { history = [] } =
    (await store.deliveries.load(row.delivery.project, row.delivery.seq)) ?? {};
  return {
    kind: inboxKindOf({ source: 'delivery' }),
    project: row.delivery.project,
    since: history.findLast((h) => h.kind === 'hold' && h.to_value === 'stopped')?.at,
    subject: row.delivery.id,
  };
}

/**
 * The inbox's current members: the needs-you set (the same `classifyWork` and
 * `recordNeedsYou` reads the review page uses) plus each active project's unread
 * brief, across every active project or narrowed to `project`. Derived on each
 * call; nothing is stored. A caller that already derived the board passes its `set`.
 * Members come back in kind order, then by subject.
 */
export async function inboxMembersOf(
  store: Store,
  opts: { project?: string; asOf?: string; set?: DerivationSet } = {},
): Promise<InboxMember[]> {
  const set = opts.set ?? deriveSet(await store.loadWorkingSet());
  const inScope = (project: string) => opts.project === undefined || project === opts.project;
  const tasks = set.ws.projects
    .filter((p) => p.archived_at === null && inScope(p.key))
    .flatMap((p) => (set.nodesByProject.get(p.key) ?? []).filter((n) => n.type === 'task'));
  const { needsYou } = classifyWork(set, tasks, {
    asOf: opts.asOf ?? now(),
    shippedWindow: undefined,
  });
  const [records, briefs] = await Promise.all([recordNeedsYou(store, set), store.briefs.inbox()]);
  const stopped = records.filter((row) => row.kind === 'delivery');
  const decisions = records.filter((row) => row.kind === 'decision');
  // The provisional list carries no history; provisional decisions are few, so load each.
  const joinedAt = new Map(
    await Promise.all(
      decisions.map(async ({ decision }) => {
        const loaded = await store.decisions.load(decision.id);
        const moved = loaded?.history.findLast((h) => h.kind === 'delivery');
        return [decision.id, moved?.at ?? decision.created_at] as const;
      }),
    ),
  );
  const taskMembers = needsYou.map(({ node, reason }) => taskMember(set, node, reason));
  await stampTasks(store, set, taskMembers);
  const members: InboxMember[] = [
    ...taskMembers,
    ...(await Promise.all(stopped.map((row) => deliveryMember(store, row)))),
    ...decisionMembers(set, decisions, joinedAt),
    ...records.flatMap((row) =>
      row.kind === 'guidance_change'
        ? [
            {
              kind: inboxKindOf({ source: 'guidance_change' }),
              project: row.change.project,
              since: row.change.awaiting_since,
              subject: row.change.id,
              title: row.change.title,
            },
          ]
        : [],
    ),
    ...briefs.map((brief) => ({
      kind: inboxKindOf({ source: 'brief' }),
      project: brief.project_key,
      subject: brief.id,
    })),
  ];
  // A project that left the archive brought every one of its records back into the inbox then.
  const unarchived = await store.transitions.lastUnarchived([
    ...new Set(members.map((m) => m.project)),
  ]);
  for (const member of members) {
    member.since = latestTime(member.since, unarchived.get(member.project));
  }
  return members.filter((m) => inScope(m.project)).toSorted(byInboxOrder);
}
