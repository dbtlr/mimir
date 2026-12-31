import type { AgreementView } from '@mimir/contract';

import type { StoreWriter } from '../store';
import { agreementOf } from './read';

export type AgreementReport = { agreement_changes?: string[] };

/** Include the actual added and removed members when the set changed. */
function differences(view: AgreementView): string[] {
  if (!view.agreement || !view.changed.includes('membership')) {
    return view.changed;
  }
  const live = new Set(view.live?.members);
  const saved = new Set(view.agreement.members.map((m) => m.id));
  return [
    ...new Set([
      ...view.changed,
      ...view.members.filter((m) => live.has(m.id) !== saved.has(m.id)).map((m) => m.id),
    ]),
  ];
}

/** Preserve the matching answer for future history. Submission never grants approval. */
export async function milestoneAgreement(w: StoreWriter, id: string) {
  const view = await agreementOf(w, id);
  return view.group_current ? view.agreement?.number : undefined;
}

/** Accepted work can have landed already. Report any late change instead of
 * refusing to record the outcome. */
export async function closeoutAgreement(w: StoreWriter, id: string): Promise<AgreementReport> {
  const view = await agreementOf(w, id);
  return view.agreement ? { agreement_changes: differences(view) } : {};
}

export function closeoutReason(rules: string | null, report: AgreementReport): string | null {
  const changes = report.agreement_changes;
  if (!changes?.length) {
    return rules;
  }
  const reason = `agreement changes: ${changes.join(', ')}`;
  return rules === null ? reason : `${rules}; ${reason}`;
}
