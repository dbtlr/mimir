import type { InboxKind, InboxRow } from '@mimir/contract';

import type { ReviewRead } from './notification-events';

/*
 * The notifier's two reads for its tests, built from short member descriptions:
 * only the fields the notifier uses. A member is a record; the inbox holds one
 * row per task or stopped delivery and one per decisions bundle.
 */

export type FixtureMember = FixtureBody & {
  /** The project the member's row sits under; the review's own default when absent. */
  project?: string;
};

type FixtureBody =
  /** An unread brief: in the inbox, never in the needs-you read. */
  | { brief: string; kind: 'brief' }
  | { delivery: { hold?: string | null; id: string; seq: number; title: string }; kind: 'delivery' }
  | {
      decision: { delivery: string | null; id: string; question: string };
      kind: 'decision';
    }
  | { change: { id: string; rules: string[]; title: string }; kind: 'guidance_change' }
  | {
      kind: 'task';
      question?: string | null;
      reason: 'blocked' | 'needs_answers';
      task: { hold?: string | null; id: string; title: string };
    };

function memberId(member: Exclude<FixtureMember, { kind: 'brief' }>): string {
  if (member.kind === 'delivery') {
    return member.delivery.id;
  }
  if (member.kind === 'guidance_change') {
    return member.change.id;
  }
  return member.kind === 'decision' ? member.decision.id : member.task.id;
}

function rowOf(member: Exclude<FixtureMember, { kind: 'brief' }>, project: string) {
  if (member.kind === 'delivery') {
    return {
      delivery: {
        hold_reason: member.delivery.hold ?? null,
        id: member.delivery.id,
        lifecycle: 'blocked',
        phase: 'MMR-2',
        project,
        seq: member.delivery.seq,
        title: member.delivery.title,
        updated_at: new Date(0),
      },
      kind: 'delivery',
    };
  }
  if (member.kind === 'decision') {
    return {
      decision: { ...member.decision, project_key: project },
      kind: 'decision',
      workBuiltOnIt: false,
    };
  }
  if (member.kind === 'guidance_change') {
    return { change: { ...member.change, project }, kind: 'guidance_change' };
  }
  return {
    kind: 'task',
    question: member.question ?? null,
    reason: member.reason,
    stale: false,
    task: { holdReason: member.task.hold ?? null, id: member.task.id, title: member.task.title },
  };
}

/** An inbox row without its entry id, which the reader of these fixtures assigns. */
export type FixtureRow = Omit<InboxRow, 'id'>;

const rowFields = (kind: InboxKind, project: string, subject: string, title: string) => ({
  clearing: 'persistent' as const,
  kind,
  project,
  read_at: null,
  started_at: '2026-12-20T09:00:00.000Z',
  subject,
  title,
});

/** The inbox rows for `members`, in the order their records first appear. */
export function inboxOf(members: FixtureMember[], project = 'MMR'): FixtureRow[] {
  const rows = new Map<string, FixtureRow>();
  for (const member of members) {
    const key = member.project ?? project;
    if (member.kind === 'brief') {
      rows.set(member.brief, rowFields('brief', key, member.brief, key));
    } else if (member.kind === 'decision') {
      const subject = member.decision.delivery ?? key;
      const bundle = rows.get(`decisions:${subject}`);
      rows.set(`decisions:${subject}`, {
        ...rowFields('decisions', key, subject, `Title of ${subject}`),
        decisions: [...(bundle?.decisions ?? []), member.decision.id],
      });
    } else if (member.kind === 'delivery') {
      const { id, title } = member.delivery;
      rows.set(id, rowFields('delivery_stopped', key, id, title));
    } else if (member.kind === 'guidance_change') {
      const { id, title } = member.change;
      rows.set(id, rowFields('guidance_change', key, id, title));
    } else {
      const { id, title } = member.task;
      const kind = member.reason === 'blocked' ? 'blocked' : 'needs_answers';
      rows.set(id, rowFields(kind, key, id, title));
    }
  }
  return [...rows.values()];
}

/** The needs-you read for `members`; a member without its own project sits in `project`. */
export function reviewOf(members: FixtureMember[], project = 'MMR'): ReviewRead {
  const groups = new Map<string, unknown[]>();
  const waiting = members.filter((member) => member.kind !== 'brief');
  for (const member of waiting) {
    const key = member.project ?? project;
    groups.set(key, [...(groups.get(key) ?? []), rowOf(member, key)]);
  }
  const queue = waiting.map((member) => ({
    id: memberId(member),
    kind: member.kind,
  }));
  // Only the fields the notifier reads are built.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return {
    needsYou: [...groups].map(([key, rows]) => ({ project: { key, name: key }, rows })),
    queue,
  } as unknown as ReviewRead;
}

export const stoppedDelivery = (
  id: string,
  seq: number,
  title = 'Ship it',
  hold: string | null = 'CI is red',
) => ({ delivery: { hold, id, seq, title }, kind: 'delivery' }) satisfies FixtureMember;

export const decision = (
  id: string,
  delivery: string | null,
  question = 'Which store?',
  project?: string,
) => ({ decision: { delivery, id, question }, kind: 'decision', project }) satisfies FixtureMember;

export const guidanceChange = (id: string, rules: string[], title = 'Keep cells whole') =>
  ({ change: { id, rules, title }, kind: 'guidance_change' }) satisfies FixtureMember;

export const blockedTask = (
  id: string,
  title = 'Wire it',
  hold: string | null = 'Need a key',
  question: string | null = null,
) =>
  ({
    kind: 'task',
    question,
    reason: 'blocked',
    task: { hold, id, title },
  }) satisfies FixtureMember;

export const askingTask = (
  id: string,
  title = 'Groom it',
  question: string | null = 'Which API?',
  hold: string | null = null,
) =>
  ({
    kind: 'task',
    question,
    reason: 'needs_answers',
    task: { hold, id, title },
  }) satisfies FixtureMember;
