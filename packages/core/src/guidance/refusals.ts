import type { GuidanceChangeLifecycle } from '@mimir/contract';
import { ago } from '@mimir/helpers';

import { conflict, notFound, validation } from '../errors';
import type { StoredDraft, StoredRule } from './store';

/* The refusals the guidance contract documents (docs/output/guidance.md), each in one place. */

export const missing = (id: string) => notFound(`${id} doesn't exist`);

export const heldElsewhere = (rule: string, holder: NonNullable<StoredRule['holder']>) =>
  conflict(
    `${rule} is held by ${holder.id}, opened ${ago(holder.created_at, Date.now())}`,
    `add the edit to ${holder.id}, or wait until it closes`,
  );

export const closedChange = (id: string, lifecycle: GuidanceChangeLifecycle) =>
  conflict(`${id} is ${lifecycle}`, 'open a new change');

/** The draft as it stands, whole, so a refused save can be made again without a read. */
function draftInFull(draft: StoredDraft): string {
  const { action, applies_to, edit, replaces, title, why, wording } = draft;
  const text =
    action === 'retire'
      ? []
      : [
          `title: ${title ?? ''}`,
          `applies_to: ${applies_to ?? ''}`,
          `why: ${why ?? ''}`,
          `replaces: ${replaces ?? 'none'}`,
          `wording: ${wording ?? ''}`,
        ];
  return [`save over edit ${String(edit)}, which reads:`, `action: ${action}`, ...text].join('\n');
}

const draftName = (draft: StoredDraft) => `the draft of ${draft.rule_id} in ${draft.change_id}`;

export const staleEdit = (draft: StoredDraft, edit: number) =>
  conflict(
    `${draftName(draft)} is at edit ${String(draft.edit)}, not ${String(edit)}`,
    draftInFull(draft),
  );

export const unnamedEdit = (draft: StoredDraft) =>
  validation(
    `${draftName(draft)} is at edit ${String(draft.edit)}, and the save names no edit`,
    draftInFull(draft),
  );

export const notHeld = (rule: string, change: string, hint?: string) =>
  validation(`${change} holds no draft of ${rule}`, hint);

export const onlyRule = (rule: string, change: string) =>
  validation(`${rule} is the only rule in ${change}`, 'withdraw the change instead');

export const retiredRule = (rule: string) =>
  validation(`${rule} is retired`, 'add a rule that replaces it');

export const proposedRule = (rule: string, action: 'reword' | 'retire') =>
  validation(
    `${rule} is proposed, so there is no version to ${action}`,
    'draft it with add, or take it out of the change',
  );

export const closedToAdd = (rule: string) =>
  validation(`${rule} is in force, so it cannot be added`, 'draft it with reword or retire');

export const stillReplaced = (rule: string, by: string) =>
  validation(
    `the draft of ${by} replaces ${rule}, so ${rule} must stay retired by this change`,
    `clear replaces on the draft of ${by} first`,
  );

export const staysInForce = (rule: string) =>
  validation(
    `${rule} stays in force, so no rule can replace it`,
    `retire ${rule} in the same change`,
  );

export const neverInForce = (rule: string) =>
  validation(`${rule} is proposed, so no rule can replace it`, 'replaces names a retired rule');

export const sessionFromConsole = () =>
  validation('a write from the console names no session', 'leave session out');

export const sessionMissing = () =>
  validation('an edit of a draft must name the session that made it', 'pass session');
