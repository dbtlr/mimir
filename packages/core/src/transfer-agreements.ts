import { isDeepStrictEqual } from 'node:util';

import { parseCaller } from '@mimir/contract';
import type { AgreementRecord } from '@mimir/contract';

import { memberAnswer } from './agreements/member';
import { isCanonicalInstant } from './time';

/** Only a full approval can replace the group's scope and terms. */
function validContinuation(
  record: AgreementRecord,
  latest: ReadonlyMap<string, AgreementRecord>,
): boolean {
  const scoped = record.member_only;
  const split = record.members.some((m) => m.superseded);
  if (
    split ||
    record.action === 'approve' ||
    (scoped !== undefined && record.action === 'authorize' && record.caller === 'console')
  ) {
    if (
      !scoped ||
      record.caller !== 'console' ||
      (record.action !== 'approve' && record.action !== 'authorize')
    ) {
      return false;
    }
    const prior = latest.get(scoped);
    const previous = prior?.members.find((m) => m.id === scoped);
    const current = record.members.find((m) => m.id === scoped);
    if (
      !prior ||
      !previous ||
      !current ||
      current.superseded ||
      (prior.members.length === 1 && prior.delivery === null && prior.time_cap_minutes === null)
    ) {
      return false;
    }
    const { action, reply, at, caller, number } = record;
    const replacement = action === 'approve' ? current : { ...previous, authorized: true };
    return isDeepStrictEqual(record, {
      ...prior,
      action,
      at,
      caller,
      number,
      reply,
      ...memberAnswer(prior, latest, replacement, action === 'approve'),
    });
  }
  const first = record.members.at(0);
  const prior = first && latest.get(first.id);
  if (!prior || record.members.some((member) => latest.get(member.id) !== prior)) {
    return false;
  }
  const { action, reply, at, caller, number } = record;
  const expected = { ...prior, action, at, caller, number, reply };
  if (action === 'authorize') {
    if (!record.members.some((member) => member.authorized)) {
      return false;
    }
    expected.members = prior.members.map(({ authorized, description, id, title }, index) => ({
      authorized: authorized || record.members[index]?.authorized === true,
      description,
      id,
      title,
    }));
  } else {
    if (prior.target === null || (action === 'delegate' && prior.member_only !== undefined)) {
      return false;
    }
    if (action === 'delegate' && prior.method === null) {
      expected.method = record.method;
    }
    expected.merge_by = action === 'delegate' ? 'agent' : 'operator';
  }
  return isDeepStrictEqual(record, expected);
}

/** Validate each project's history as written. The live text and delivery membership may have changed. */
export function agreementFaults(
  records: readonly AgreementRecord[],
  nodes: ReadonlyMap<string, { type: string; project_id: string }>,
  deliveries: ReadonlyMap<string, string>,
): { id: string; message: string }[] {
  const faults: { id: string; message: string }[] = [];
  for (const [project, history] of Map.groupBy(records, (entry) => entry.project)) {
    const latest = new Map<string, AgreementRecord>();
    const ordered = history.toSorted((a, b) => a.number - b.number);
    for (const [index, record] of ordered.entries()) {
      const id = `${project} agreement ${String(record.number)}`;
      const fail = (message: string) => {
        faults.push({ id, message });
      };
      if (record.number !== index + 1) {
        fail('numbers must count up from 1 without gaps');
      }
      if (record.caller !== 'console' && parseCaller(record.caller)?.kind !== 'device') {
        fail('caller must name the console or a paired device');
      }
      if (!isCanonicalInstant(record.at)) {
        fail('time must be a canonical instant');
      }
      for (const field of ['reply', 'summary', 'terms', 'target'] as const) {
        if (record[field]?.trim() === '') {
          fail(`${field} is blank`);
        }
      }
      if (record.delivery !== null && deliveries.get(record.delivery) !== project) {
        fail(`${record.delivery} is not a delivery in this project`);
      }
      if (
        (record.target === null) !== (record.merge_by === null) ||
        (record.target === null && record.method !== null) ||
        (record.method === null &&
          (record.merge_by === 'agent' ||
            record.delivery !== null ||
            record.time_cap_minutes !== null ||
            record.member_only !== undefined ||
            record.members.length !== 1))
      ) {
        fail('invalid merge details');
      }
      const ids = new Set(record.members.map((member) => member.id));
      if (ids.size !== record.members.length) {
        fail('names a member twice');
      }
      for (const task of ids) {
        const node = nodes.get(task);
        if (node?.type !== 'task' || node.project_id !== project) {
          fail(`${task} is not a task in this project`);
        }
      }
      if (
        (record.action !== 'approve' ||
          record.member_only !== undefined ||
          record.members.some((m) => m.superseded)) &&
        !validContinuation(record, latest)
      ) {
        fail(`${record.action} does not match the latest approval and permissions`);
      }
      for (const member of record.members) {
        if (!member.superseded) {
          latest.set(member.id, record);
        }
      }
    }
  }
  return faults;
}
