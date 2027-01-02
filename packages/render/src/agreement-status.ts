import type { AgreementStatus } from '@mimir/contract';

import { noteLabel, warnGlyph } from './presentation';
import type { Presentation } from './presentation';

export function approvalWords(status: AgreementStatus): string {
  const permission = status.authorized ? 'start authorized' : 'start not authorized';
  const plan = status.merge_by === null ? 'local only' : `${status.merge_by} merges`;
  return `approval ${status.state} · ${permission} · ${plan}`;
}

const agreementRead = (id: string, p: Presentation) =>
  p.commands === false ? `get ${id} with view agreement` : `mimir agreement ${id}`;

/** The same short way into the full record from a task or its delivery. */
export function agreementLine(id: string, status: AgreementStatus | undefined, p: Presentation) {
  if (status === undefined) {
    return undefined;
  }
  return `${approvalWords(status)} · ${agreementRead(id, p)}`;
}

/** A completed write may still need attention if approval no longer covers it. */
export function agreementWarning(id: string, p: Presentation, changes: readonly string[] = []) {
  return changes.length === 0
    ? []
    : [
        `${warnGlyph(p.plain)} agreement mismatch at closeout · ${changes.join(', ')}`,
        `${noteLabel(p.plain)} ${agreementRead(id, p)}`,
      ];
}
