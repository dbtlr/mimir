import { isDeepStrictEqual } from 'node:util';

import { parseCaller } from '@mimir/contract';
import type { AgreementRecord } from '@mimir/contract';

import { isCanonicalInstant } from './time';

/** A permission change can carry forward only the latest answer for every named task. */
function validAmendment(
  record: AgreementRecord,
  latest: ReadonlyMap<string, AgreementRecord>,
): boolean {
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
      if (record.action !== 'approve' && !validAmendment(record, latest)) {
        fail(`${record.action} does not match the latest approval and permissions`);
      }
      for (const task of ids) {
        latest.set(task, record);
      }
    }
  }
  return faults;
}
