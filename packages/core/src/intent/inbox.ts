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

/** A provisional decision a bundle member holds, kept so a later check can see the bundle grow. */
export type InboxDecisionStamp = { id: string; created_at: string };

/**
 * One record the inbox currently holds. `subject` is the task id, the stopped
 * delivery's id, a decisions bundle's delivery id (or its project key when the
 * decisions have no delivery), or the brief id.
 */
export type InboxMember = {
  kind: InboxKind;
  project: string;
  subject: string;
  /** `needs_answers` only: the task still awaits an unsettled prerequisite. */
  awaiting?: boolean;
  /** Bundles only: the bundle's provisional decisions, sorted by id. */
  decisions?: InboxDecisionStamp[];
};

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
function taskKindOf(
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
): InboxMember[] {
  const bundles = Map.groupBy(rows, ({ decision }) => decision.delivery ?? decision.project_key);
  return [...bundles].flatMap(([subject, group]) => {
    const lead = group[0]?.decision;
    if (lead === undefined) {
      return [];
    }
    return [
      {
        decisions: group
          .map(({ decision }) => ({ created_at: decision.created_at, id: decision.id }))
          .toSorted((a, b) => compare(a.id, b.id)),
        kind: inboxKindOf({
          deliveryLifecycle:
            lead.delivery === null
              ? null
              : (set.ws.deliveries.get(lead.delivery)?.lifecycle ?? null),
          source: 'decisions',
        }),
        project: lead.project_key,
        subject,
      },
    ];
  });
}

/** One member per non-task needs-you row: a stopped delivery. */
function deliveryMember(row: Extract<WorkNeedsYouRow, { kind: 'delivery' }>): InboxMember {
  return {
    kind: inboxKindOf({ source: 'delivery' }),
    project: row.delivery.project,
    subject: row.delivery.id,
  };
}

/**
 * The inbox's current members: the needs-you set (the same `classifyWork` and
 * `recordNeedsYou` reads the review page uses) plus each active project's unread
 * brief, across every active project or narrowed to `project`. Derived on each
 * call; nothing is stored. Members come back in kind order, then by subject.
 */
export async function inboxMembersOf(
  store: Store,
  opts: { project?: string; asOf?: string } = {},
): Promise<InboxMember[]> {
  const set = deriveSet(await store.loadWorkingSet());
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
  const members = [
    ...needsYou.map(({ node, reason }) => taskMember(set, node, reason)),
    ...stopped.map((row) => deliveryMember(row)),
    ...decisionMembers(set, decisions),
    ...briefs.map((brief) => ({
      kind: inboxKindOf({ source: 'brief' }),
      project: brief.project_key,
      subject: brief.id,
    })),
  ];
  return members.filter((m) => inScope(m.project)).toSorted(byInboxOrder);
}
