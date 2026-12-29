import type { AgreementView } from '@mimir/contract';

import { conflict } from '../errors';
import type { Node } from '../model';
import type { StoreWriter } from '../store';
import { agreementOf, changedSharedTerms } from './read';

type TaskAction = 'start' | 'reopen' | 'submit' | 'stage' | 'done';
export type AgreementReport = { agreement_changes?: string[] };

/** Include the actual added and removed members when the set changed. */
function differences(view: AgreementView): string[] {
  if (!view.agreement) {
    return ['missing approval', ...(view.live?.members ?? [view.id])];
  }
  if (!view.changed.includes('membership')) {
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

function needsApproval(id: string, action: TaskAction, missing: string): never {
  throw conflict(
    `${id} cannot ${action}: ${missing}`,
    `read the agreement for ${id}, compare the current terms and ask the operator to confirm what is missing`,
  );
}

/** Read only through the writer that will make the transition. Independent members
 * can continue while another member's text is stale. */
export async function requireAgreement(
  w: StoreWriter,
  task: Node,
  action: TaskAction,
): Promise<void> {
  if (!(await w.workflowEnabled(task.project_id))) {
    return;
  }
  const { id } = task;
  const view = await agreementOf(w, id);
  if (view.status.state !== 'current') {
    needsApproval(id, action, `${view.status.state} approval`);
  }
  const waiting = view.members.find((m) => m.id === id)?.waiting_on ?? [];
  if (waiting.length) {
    needsApproval(id, action, `approval needed for prerequisites ${waiting.join(', ')}`);
  }
  if (changedSharedTerms(view).length) {
    needsApproval(id, action, `group approval outdated (${differences(view).join(', ')})`);
  }
  if (action !== 'submit' && action !== 'stage' && !view.status.authorized) {
    throw conflict(
      `${id} cannot ${action}: missing permission to begin`,
      `ask the operator to authorize work on the approved version of ${id}`,
    );
  }
}

/** One readiness refusal names all outstanding tasks and decisions, including
 * decisions linked only to the delivery. Return the approval used at this
 * milestone for history. Readiness never grants a merge. */
export async function requireReadiness(
  w: StoreWriter,
  project: string,
  id: string,
  members: Node[],
) {
  if (!(await w.workflowEnabled(project))) {
    return undefined;
  }
  const obstacles: string[] = [];
  if (!members.length) {
    obstacles.push('no live members');
  }
  for (const member of members) {
    if (member.lifecycle !== 'staged') {
      obstacles.push(`${member.id} is not staged`);
    }
    if (member.hold !== 'none') {
      obstacles.push(`${member.id} is ${String(member.hold)}`);
    }
  }
  const view = await agreementOf(w, id);
  if (!view.group_current) {
    obstacles.push(`group approval required (${differences(view).join(', ')})`);
  }
  const questions = await w.provisionalDecisions(id);
  if (questions.length) {
    obstacles.push(`unanswered decisions ${questions.join(', ')}`);
  }
  if (obstacles.length) {
    throw conflict(
      `${id} cannot be marked ready: ${obstacles.join('; ')}`,
      'confirm the current group and terms, stage each member, clear holds and answer all linked decisions before submitting again',
    );
  }
  return view.agreement?.number;
}

/** Accepted work can have landed already. Report any late change instead of
 * refusing to record the outcome. */
export async function closeoutAgreement(
  w: StoreWriter,
  project: string,
  id: string,
): Promise<AgreementReport> {
  if (!(await w.workflowEnabled(project))) {
    return {};
  }
  const view = await agreementOf(w, id);
  const changes = differences(view);
  if (view.status.state === 'missing' && !changes.includes(id)) {
    changes.push(id);
  }
  return { agreement_changes: changes };
}

export function closeoutReason(rules: string | null, report: AgreementReport): string | null {
  const changes = report.agreement_changes;
  if (!changes?.length) {
    return rules;
  }
  const reason = `agreement changes: ${changes.join(', ')}`;
  return rules === null ? reason : `${rules}; ${reason}`;
}
