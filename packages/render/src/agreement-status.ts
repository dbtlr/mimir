import type { AgreementStatus } from '@mimir/contract';

import type { Presentation } from './presentation';

export function approvalWords(status: AgreementStatus): string {
  const permission = status.authorized ? 'start authorized' : 'start not authorized';
  return `approval ${status.state} · ${permission} · ${status.merge_by} merges`;
}

/** The same short way into the full record from a task or its delivery. */
export function agreementLine(id: string, status: AgreementStatus | undefined, p: Presentation) {
  if (status === undefined) {
    return undefined;
  }
  const read = p.commands === false ? `get ${id} with view agreement` : `mimir agreement ${id}`;
  return `${approvalWords(status)} · ${read}`;
}
