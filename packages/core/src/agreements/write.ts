import type { AgreementRecord, EngineInput } from '@mimir/contract';

import { isLiveTask } from '../deliveries/membership';
import { requireText } from '../engine-input';
import { conflict, validation } from '../errors';
import { parseIdentity } from '../ids';
import type { Store, StoreWriter } from '../store';
import { now } from '../time';
import { agreementOf, currentTasks, groupChanges, groupOf, subject, versionsOf } from './read';

type Answer = EngineInput<'recordAgreement'>;
type NewRecord = Omit<AgreementRecord, 'caller' | 'number'>;
const stale = (id: string) =>
  conflict(
    `${id} changed before the answer was recorded`,
    'read the agreement again and compare the terms before answering',
  );

async function checkedMembers(w: StoreWriter, input: Answer, project: string) {
  const ids = input.members.map((m) => m.id);
  const set = new Set(ids);
  if (set.size !== ids.length) {
    throw validation('a task can appear only once in an agreement');
  }
  for (const id of ids) {
    const ref = parseIdentity(id);
    if (ref?.kind !== 'node' || ref.key !== project) {
      throw validation('all tasks must belong to one project');
    }
  }
  const authorized = new Set(input.authorize);
  if (
    authorized.size !== (input.authorize?.length ?? 0) ||
    [...authorized].some((id) => !set.has(id))
  ) {
    throw validation('authorize each approved member at most once');
  }
  const tasks = await currentTasks(w, ids);
  const versionOf = versionsOf(await w.agreementLatest(ids));
  return tasks.map((task, i) => {
    if (versionOf(task) !== input.members[i]?.version) {
      throw stale(task.id);
    }
    if (
      input.action === 'approve' &&
      !input.method &&
      task.delivery &&
      isLiveTask(task.lifecycle)
    ) {
      throw validation('a task in a delivery requires a complete merge plan');
    }
    return {
      authorized: authorized.has(task.id),
      description: task.description,
      id: task.id,
      title: task.title,
    };
  });
}

async function approval(
  w: StoreWriter,
  input: Answer,
  project: string,
  members: AgreementRecord['members'],
): Promise<NewRecord> {
  const { reply, terms, target, method, summary, delivery } = input;
  if (!terms) {
    throw validation('approval requires terms');
  }
  requireText(terms, 'terms');
  const isGroup =
    members.length > 1 || delivery !== undefined || input.time_cap_minutes !== undefined;
  if (input.local) {
    if (isGroup || target !== undefined || method !== undefined || input.merge_by !== undefined) {
      throw validation('local approval requires one task without delivery or merge details');
    }
  } else {
    if (!target) {
      throw validation('supply a target branch or explicitly approve local work');
    }
    requireText(target, 'target');
    if (!method && (isGroup || input.merge_by === 'agent')) {
      throw validation('groups and delegated merges require a merge method');
    }
  }
  if (summary !== undefined) {
    requireText(summary, 'summary');
  }
  if (delivery !== undefined) {
    const ref = parseIdentity(delivery);
    if (ref?.kind !== 'delivery' || ref.key !== project) {
      throw validation('the delivery must be in the same project');
    }
    const group = await groupOf(w, delivery);
    if (group.lifecycle === 'abandoned' || group.lifecycle === 'landed') {
      throw validation('the delivery has ended');
    }
    if (
      groupChanges(
        group,
        members.map((m) => m.id),
        terms,
        input.time_cap_minutes ?? null,
      ).length
    ) {
      throw stale(delivery);
    }
  }
  return {
    action: 'approve',
    at: now(),
    delivery: delivery ?? null,
    members,
    merge_by: input.local ? null : (input.merge_by ?? 'operator'),
    method: method ?? null,
    project,
    reply,
    summary: summary ?? null,
    target: target ?? null,
    terms,
    time_cap_minutes: input.time_cap_minutes ?? null,
  };
}

/** Later instructions amend just the permission named by the operator. */
async function amendment(w: StoreWriter, input: Answer, id: string): Promise<NewRecord> {
  const { action, reply, authorize } = input;
  const allowed = new Set(['action', 'reply', 'members']);
  if (action === 'authorize') {
    allowed.add('authorize');
  } else if (action === 'delegate') {
    allowed.add('method');
  }
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && !allowed.has(key)) {
      throw validation(`${action} does not take ${key}`);
    }
  }
  if (action === 'authorize' && !authorize?.length) {
    throw validation('name the tasks authorized to begin');
  }
  const { agreement, group_current } = await agreementOf(w, id);
  if (!agreement) {
    throw validation('record approval before changing permissions');
  }
  if (
    (!group_current && action !== 'revoke') ||
    agreement.members.length !== input.members.length ||
    agreement.members.some((m, i) => m.id !== input.members[i]?.id)
  ) {
    throw stale(id);
  }
  // Revocation may narrow a stale approval, but cannot supersede a newer answer for a different set.
  if (!group_current) {
    const latest = await w.agreementLatest(input.members.map((member) => member.id));
    if (agreement.members.some((member) => latest.get(member.id)?.number !== agreement.number)) {
      throw stale(id);
    }
  }
  const { caller: _caller, number: _number, ...previous } = agreement;
  const record = { ...previous, action, at: now(), reply };
  if (action === 'authorize') {
    record.members = previous.members.map((m) => ({
      authorized: m.authorized || Boolean(authorize?.includes(m.id)),
      description: m.description,
      id: m.id,
      title: m.title,
    }));
  } else {
    if (record.target === null) {
      throw validation('approve a target before changing merge permissions');
    }
    if (action === 'delegate') {
      if (input.method && record.method && input.method !== record.method) {
        throw validation('approve new terms to change the agreed merge method');
      }
      record.method ??= input.method ?? null;
      if (!record.method) {
        throw validation('delegating this merge requires a method');
      }
    }
    record.merge_by = action === 'delegate' ? 'agent' : 'operator';
  }
  return record;
}

export function recordAgreement(store: Store, input: Answer) {
  return store.transact((w) => recordAgreementIn(w, input));
}

async function recordAgreementIn(w: StoreWriter, input: Answer) {
  requireText(input.reply, 'reply');
  const id = input.members[0]?.id;
  if (!id) {
    throw validation('name at least one task');
  }
  const { key } = await subject(w, id);
  const members = await checkedMembers(w, input, key);
  const answer =
    input.action === 'approve'
      ? await approval(w, input, key, members)
      : await amendment(w, input, id);
  const saved = await w.insertAgreement(answer);
  return agreementOf(w, id, false, [saved]);
}
