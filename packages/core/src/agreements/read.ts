import { createHash } from 'node:crypto';

import type { AgreementRecord, AgreementStatus, AgreementView } from '@mimir/contract';

import { notFound, validation } from '../errors';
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
    return { description: node.description, id: node.id, title: node.title };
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
      waiting.set(from, [...(waiting.get(from) ?? []), to]);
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
  return 'Check the remaining rules, holds and ownership before proceeding.';
}

export async function agreementOf(
  read: AgreementReader,
  id: string,
  includeHistory = false,
  records?: AgreementRecord[],
): Promise<AgreementView> {
  const ref = await subject(read, id);
  const history =
    records ?? (await read.agreementHistory(id, includeHistory ? undefined : 'latest'));
  const agreement = history[0] ?? null;
  const delivery = ref.kind === 'delivery' ? id : agreement?.delivery;
  const group = delivery ? await groupOf(read, delivery) : undefined;
  const ids = agreement?.members.map((m) => m.id) ?? (group ? group.members : [id]);
  const tasks = await currentTasks(read, ids);
  const latest = await read.agreementLatest(ids);
  const versionOf = versionsOf(latest);
  const changedTasks = new Set(
    tasks
      .filter((task, i) => {
        const saved = agreement?.members[i];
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
    group && agreement ? groupChanges(group, ids, agreement.terms, agreement.time_cap_minutes) : [];
  const changed = [...changedTasks, ...shared];
  const group_current = agreement !== null && changed.length === 0;
  const waiting = changedTasks.size
    ? affected(await read.agreementDependencies(ids), changedTasks)
    : new Map<string, string[]>();
  const members = tasks.map((task, i) => {
    const waiting_on = waiting.get(task.id) ?? [];
    let status = missing;
    if (agreement) {
      const current = !changedTasks.has(task.id);
      status = {
        authorized:
          current &&
          waiting_on.length === 0 &&
          shared.length === 0 &&
          agreement.members[i]?.authorized === true,
        merge_by: group_current ? agreement.merge_by : 'operator',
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
      merge_by: group_current ? agreement.merge_by : 'operator',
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
    ...(includeHistory ? { history } : {}),
  };
}

/** Ordinary task and delivery reads need only one index lookup when there is no agreement. */
export async function agreementStatus(store: Store, id: string) {
  return store.readAgreements(async (read) => {
    const records = await read.agreementHistory(id, 'latest');
    if (!records.length) {
      return undefined;
    }
    return (await agreementOf(read, id, false, records)).status;
  });
}
