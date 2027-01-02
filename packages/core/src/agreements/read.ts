import { createHash } from 'node:crypto';

import type {
  AgreementRecord,
  AgreementStatus,
  AgreementView,
  DeliveryDetailView,
  NodeView,
} from '@mimir/contract';

import { isLiveTask } from '../deliveries/membership';
import { conflict, notFound, validation } from '../errors';
import { parseIdentity } from '../ids';
import type { Node } from '../model';
import type { AgreementReader, Store } from '../store';

type Group = NonNullable<Awaited<ReturnType<AgreementReader['agreementDelivery']>>>;
type TaskText = Pick<Node, 'id' | 'title' | 'description'>;

export async function subject(read: AgreementReader, id: string) {
  const ref = parseIdentity(id);
  if (ref?.kind !== 'node' && ref?.kind !== 'delivery') {
    throw validation('an agreement needs a task or delivery id');
  }
  const project = await read.loadProject(ref.key);
  if (!project || project.archived_at !== null) {
    throw notFound(`${id} doesn't exist`);
  }
  return ref;
}

export async function groupOf(read: AgreementReader, id: string) {
  const delivery = await read.agreementDelivery(id);
  if (!delivery) {
    throw notFound(`${id} doesn't exist`);
  }
  return delivery;
}

export async function currentTasks(read: AgreementReader, ids: string[]) {
  const byId = new Map((await read.agreementTasks(ids)).map((node) => [node.id, node]));
  return ids.map((id) => {
    const node = byId.get(id);
    if (!node) {
      throw notFound(`${id} doesn't exist`);
    }
    if (node.type !== 'task') {
      throw validation(`${id} is not a task`);
    }
    return node;
  });
}

/** Include the latest answer in the compare-and-write token, even when the words are unchanged. */
export function versionsOf(latest: ReadonlyMap<string, AgreementRecord>) {
  const answers = new Map<AgreementRecord, string>();
  return (task: TaskText) => {
    const record = latest.get(task.id);
    let answer = record && answers.get(record);
    if (record && !answer) {
      answer = createHash('sha256').update(JSON.stringify(record)).digest('hex');
      answers.set(record, answer);
    }
    return createHash('sha256')
      .update(JSON.stringify([task.id, task.title, task.description, answer]))
      .digest('hex');
  };
}

export function groupChanges(group: Group, ids: string[], terms: string, limit: number | null) {
  const changes: string[] = [];
  const expected = new Set(ids);
  if (group.members.length !== ids.length || group.members.some((id) => !expected.has(id))) {
    changes.push('membership');
  }
  if (group.agreement !== terms) {
    changes.push('terms');
  }
  if (group.time_cap_minutes !== limit) {
    changes.push('time limit');
  }
  return changes;
}

/** Carry a changed prerequisite to its dependents without suspending unrelated members. */
function affected(edges: { from: string; to: string }[], changed: Set<string>) {
  const waiting = new Map<string, string[]>();
  const affectedIds = new Set(changed);
  let grew = true;
  while (grew) {
    grew = false;
    for (const edge of edges) {
      if (affectedIds.has(edge.to) && !affectedIds.has(edge.from)) {
        affectedIds.add(edge.from);
        grew = true;
      }
    }
  }
  for (const { from, to } of edges) {
    if (affectedIds.has(to)) {
      waiting.set(from, [...new Set([...(waiting.get(from) ?? []), to])]);
    }
  }
  return waiting;
}

const missing: AgreementStatus = {
  authorized: false,
  merge_by: 'operator',
  number: null,
  state: 'missing',
};
function nextAction(status: AgreementStatus, groupCurrent: boolean) {
  if (status.state === 'missing') {
    return 'Ask the operator to agree to the current terms.';
  }
  if (status.state === 'outdated') {
    return 'Review the changes and confirm the revised terms with the operator.';
  }
  if (!groupCurrent && !status.authorized) {
    return 'Check the changed group terms before proceeding.';
  }
  if (!status.authorized) {
    return 'Ask for permission to begin the approved work.';
  }
  if (!groupCurrent) {
    return 'Continue independent work. Confirm the changed group before merging.';
  }
  if (status.merge_by === null) {
    return 'Check rules, holds and ownership. Keep work local until publication is agreed.';
  }
  return 'Check the remaining rules, holds and ownership before proceeding.';
}

function taskDelivery(id: string, tasks: Node[], answer: AgreementRecord | undefined) {
  const own = tasks.find((task) => task.id === id);
  // Land keeps the link for history. Only a group answer still needs that
  // context, including a group approved before the delivery existed.
  if (
    own &&
    !isLiveTask(own.lifecycle) &&
    !answer?.delivery &&
    tasks.length === 1 &&
    !answer?.time_cap_minutes
  ) {
    return undefined;
  }
  return own?.delivery ?? answer?.delivery ?? tasks.find((task) => task.delivery)?.delivery;
}

export async function agreementOf(
  read: AgreementReader,
  id: string,
  includeHistory = false,
  records?: AgreementRecord[],
): Promise<AgreementView> {
  const ref = await subject(read, id);
  const limit = includeHistory ? undefined : 'latest';
  let history = records ?? (await read.agreementHistory(id, limit));
  const initial = history[0];
  const firstIds = initial?.members.map((m) => m.id) ?? (ref.kind === 'node' ? [id] : []);
  const tasks = await currentTasks(read, firstIds);
  const delivery = ref.kind === 'delivery' ? id : taskDelivery(id, tasks, initial);
  const group = delivery ? await groupOf(read, delivery) : undefined;
  if (!initial && delivery && ref.kind === 'node') {
    history = await read.agreementHistory(delivery, limit);
  }
  const agreement = history[0] ?? null;
  const approved = new Map(agreement?.members.map((m) => [m.id, m]));
  const ids = [...new Set([...approved.keys(), ...(group?.members ?? []), ...firstIds])];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const extra = ids.filter((key) => !byId.has(key));
  if (extra.length) {
    for (const task of await currentTasks(read, extra)) {
      byId.set(task.id, task);
    }
  }
  const ordered = ids.map((key) => {
    const task = byId.get(key);
    if (!task) {
      throw notFound(key);
    }
    return task;
  });
  const latest = await read.agreementLatest(ids);
  const versionOf = versionsOf(latest);
  const changedTasks = new Set(
    ordered
      .filter((task) => {
        const saved = approved.get(task.id);
        return (
          saved &&
          (task.title !== saved.title ||
            task.description !== saved.description ||
            latest.get(task.id)?.number !== agreement?.number)
        );
      })
      .map((t) => t.id),
  );
  const shared =
    group && agreement
      ? groupChanges(group, [...approved.keys()], agreement.terms, agreement.time_cap_minutes)
      : [];
  // Even a one-task delivery needs its own plan when the task had no merge method.
  if (
    (delivery && agreement?.method === null) ||
    (agreement?.delivery && delivery !== agreement.delivery)
  ) {
    shared.push('delivery');
  }
  const changed = [...changedTasks, ...shared];
  if (agreement?.member_only) {
    changed.push('group confirmation');
  }
  const group_current = agreement !== null && changed.length === 0;
  const merger =
    !group_current && agreement?.merge_by === 'agent' ? 'operator' : (agreement?.merge_by ?? null);
  const waiting = changedTasks.size
    ? affected(await read.agreementDependencies(ids), changedTasks)
    : new Map<string, string[]>();
  const members = ordered.map((task) => {
    const saved = approved.get(task.id);
    const waiting_on = waiting.get(task.id) ?? [];
    let status = missing;
    if (agreement && saved) {
      const current = !changedTasks.has(task.id);
      status = {
        authorized: current && waiting_on.length === 0 && shared.length === 0 && saved.authorized,
        merge_by: merger,
        number: agreement.number,
        state: current ? 'current' : 'outdated',
      };
    }
    return {
      description: task.description,
      id: task.id,
      status,
      title: task.title,
      version: versionOf(task),
      waiting_on,
    };
  });
  const member = members.find((m) => m.id === id);
  let status = member?.status ?? missing;
  if (group && ref.kind === 'delivery' && agreement) {
    status = {
      authorized: group_current && members.every((m) => m.status.authorized),
      merge_by: merger,
      number: agreement.number,
      state: group_current ? 'current' : 'outdated',
    };
  }
  const version =
    member?.version ??
    createHash('sha256')
      .update(JSON.stringify([group, members.map((m) => m.version)]))
      .digest('hex');
  return {
    agreement,
    changed,
    group_current,
    id,
    members,
    next: member?.waiting_on.length
      ? `Check affected prerequisites: ${member.waiting_on.join(', ')}.`
      : nextAction(status, group_current),
    status,
    version,
    ...(group && delivery
      ? {
          live: {
            id: delivery,
            members: group.members,
            terms: group.agreement,
            time_cap_minutes: group.time_cap_minutes,
          },
        }
      : {}),
    ...(includeHistory ? { history } : {}),
  };
}

/** Ordinary task and delivery reads need only one index lookup when there is no agreement. */
export async function detailAgreement(store: Store, detail: NodeView | DeliveryDetailView) {
  const { id } = detail;
  return store.readAgreements(async (read) => {
    const records = await read.agreementHistory(id, 'latest');
    if (!records.length) {
      if (!('members' in detail) && detail.description !== undefined) {
        const version = versionsOf(new Map())({
          description: detail.description,
          id,
          title: detail.title,
        });
        return { version };
      }
      return {};
    }
    const view = await agreementOf(read, id, false, records);
    // Detail and approval have separate snapshots. Never attach a later
    // permission to earlier text, membership or terms.
    if ('members' in detail) {
      const { live } = view;
      if (
        live &&
        live.terms === detail.agreement &&
        live.time_cap_minutes === detail.time_cap_minutes &&
        live.members.length === detail.members.length &&
        live.members.every((key, i) => key === detail.members[i])
      ) {
        return { status: view.status };
      }
    } else {
      const task = view.members.find((m) => m.id === id);
      if (
        task &&
        task.title === detail.title &&
        (detail.description === undefined || task.description === detail.description) &&
        (isLiveTask(detail.lifecycle) ? (detail.delivery ?? null) : null) ===
          (view.live?.members.includes(id) ? view.live.id : null)
      ) {
        return {
          status: view.status,
          version: detail.description === undefined ? undefined : task.version,
        };
      }
    }
    throw conflict(
      `${id} changed while reading its agreement`,
      'read the record again to compare the current terms',
    );
  });
}
