import type { EngineInput, GuidanceChangeView } from '@mimir/contract';

import { requireText } from '../engine-input';
import { invariant } from '../errors';
import type { Store } from '../store';
import { now } from '../time';
import { changedSince } from './changed-since';
import { awaitsRuling, movedOn, notAwaiting, otherChecks } from './refusals';
import { answer, changeRef, openChange } from './scope';
import { isCurrent, isFinished, settledAt, stateOfChange } from './state';
import type { GuidanceWriter, StoredChange, StoredDraft, StoredStanding } from './store';

/** The open change at the revision the operator was shown, or the refusal that says what moved. */
async function shownChange(
  w: GuidanceWriter,
  { id, revision: named }: { id: string; revision: number },
): Promise<StoredChange> {
  const change = await openChange(w, id);
  const { revision } = change;
  if (named !== revision) {
    throw movedOn(id, { named, revision }, changedSince(await w.loadLog(id), { named, revision }));
  }
  return change;
}

/** Where the change stands, refused unless it awaits the operator. */
async function awaitingRuling(w: GuidanceWriter, change: StoredChange): Promise<StoredStanding> {
  const standing = await w.loadStanding(change);
  const state = stateOfChange(standing);
  if (state !== 'awaiting_operator') {
    const checked = standing.checks.some(
      (check) => isFinished(check) && isCurrent(standing, check),
    );
    throw notAwaiting(change.id, state, { checked, checks: standing.checks });
  }
  return standing;
}

/** Close an open change with its drafts, and log who said so. */
async function close(
  w: GuidanceWriter,
  id: string,
  {
    at,
    guidance_number,
    lifecycle,
    reason,
  }: {
    at: string;
    guidance_number?: number;
    lifecycle: 'approved' | 'declined' | 'withdrawn';
    reason: string | null;
  },
): Promise<void> {
  await w.closeDrafts(id, at);
  await w.updateChange(id, {
    lifecycle,
    outcome_reason: reason,
    updated_at: at,
    ...(guidance_number === undefined ? {} : { guidance_number }),
  });
  await w.appendHistory({
    at,
    change_id: id,
    from_value: 'open',
    kind: 'lifecycle',
    reason,
    to_value: lifecycle,
  });
}

/** Put one draft in force: its rule's next version, or its rule's retirement. */
async function settle(w: GuidanceWriter, draft: StoredDraft, at: string): Promise<void> {
  const { applies_to, base_version, change_id, replaces, rule_id, title, why, wording } = draft;
  if (draft.action === 'retire') {
    await w.updateRule(rule_id, { retired_at: at, updated_at: at });
    return;
  }
  if (title === null || wording === null || applies_to === null || why === null) {
    throw invariant(
      `the draft of ${rule_id} in ${change_id} has no text`,
      'restore the change from a backup',
    );
  }
  await w.insertVersion({
    applies_to,
    change_id,
    replaces,
    rule_id,
    settled_at: at,
    title,
    version: (base_version ?? 0) + 1,
    why,
    wording,
  });
}

/** Put every draft in force and close the change, in one transaction. */
export function approveGuidance(
  store: Store,
  { id, note, revision, settled_checks }: EngineInput<'guidanceApprove'>,
): Promise<GuidanceChangeView> {
  const ref = changeRef(id);
  if (note !== undefined) {
    requireText(note, 'note');
  }
  return store.guidance.write(ref, async (w) => {
    const { checks } = await awaitingRuling(w, await shownChange(w, { id, revision }));
    const settled = checks
      .flatMap((check) => {
        const at = settledAt(check);
        return at === null ? [] : [{ ...check, at }];
      })
      .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.number - b.number);
    if (settled.length !== settled_checks) {
      throw otherChecks(id, settled_checks, settled);
    }
    const at = now();
    for (const draft of await w.heldDrafts(id)) {
      await settle(w, draft, at);
    }
    await close(w, id, {
      at,
      guidance_number: await w.nextGuidanceNumber(),
      lifecycle: 'approved',
      reason: note ?? null,
    });
    return answer(w.readChange(id), id);
  });
}

/** Keep the change open with its drafts, and end every check it has. */
export function sendBackGuidance(
  store: Store,
  { id, reason, revision }: EngineInput<'guidanceSendBack'>,
): Promise<GuidanceChangeView> {
  const ref = changeRef(id);
  requireText(reason, 'reason');
  return store.guidance.write(ref, async (w) => {
    const { checks } = await awaitingRuling(w, await shownChange(w, { id, revision }));
    const at = now();
    await w.appendHistory({
      at,
      change_id: id,
      kind: 'sent_back',
      reason,
      to_value: String(Math.max(...checks.map(({ number }) => number))),
    });
    await w.updateChange(id, { updated_at: at });
    return answer(w.readChange(id), id);
  });
}

/** Refuse the change for good, in any open state, and free its rules. */
export function declineGuidance(
  store: Store,
  { id, reason, revision }: EngineInput<'guidanceDecline'>,
): Promise<GuidanceChangeView> {
  const ref = changeRef(id);
  requireText(reason, 'reason');
  return store.guidance.write(ref, async (w) => {
    await shownChange(w, { id, revision });
    await close(w, id, { at: now(), lifecycle: 'declined', reason });
    return answer(w.readChange(id), id);
  });
}

/** Take a change back, which is not a ruling. One that awaits the operator is theirs to end. */
export function withdrawGuidance(
  store: Store,
  { id, reason }: EngineInput<'guidanceWithdraw'>,
): Promise<GuidanceChangeView> {
  const ref = changeRef(id);
  requireText(reason, 'reason');
  return store.guidance.write(ref, async (w) => {
    const change = await openChange(w, id);
    if (stateOfChange(await w.loadStanding(change)) === 'awaiting_operator') {
      throw awaitsRuling(id);
    }
    await close(w, id, { at: now(), lifecycle: 'withdrawn', reason });
    return answer(w.readChange(id), id);
  });
}
