import type { EngineInput, GuidanceChangeView, GuidanceSnapshot } from '@mimir/contract';

import { requireText } from '../engine-input';
import { validation } from '../errors';
import type { Store } from '../store';
import { now } from '../time';
import {
  answeredAlready,
  checkFromConsole,
  finishedAlready,
  missingCheck,
  missingFinding,
  notYetFixed,
  othersCheck,
  ownWork,
  unansweredCase,
} from './refusals';
import { answer, changeRef, openChange, sessionOf } from './scope';
import { latestCheck } from './state';
import type { GuidanceWriter, StoredChange, StoredCheck, StoredDraft } from './store';

/** The exact text a check reads: the change's own words, and its drafts in the order they joined. */
function snapshotOf(
  { reason, title }: StoredChange,
  drafts: readonly StoredDraft[],
): GuidanceSnapshot {
  return {
    drafts: drafts.map((draft) => ({
      action: draft.action,
      applies_to: draft.applies_to,
      base_version: draft.base_version,
      replaces: draft.replaces,
      rule: draft.rule_id,
      title: draft.title,
      why: draft.why,
      wording: draft.wording,
    })),
    reason,
    title,
  };
}

/** The session a check belongs to. The console has none, so it checks nothing. */
function checkingSession(store: Store, session: string | undefined): string {
  const own = store.guidance.caller === 'console' ? null : sessionOf(store, session);
  if (own === null) {
    throw checkFromConsole();
  }
  return own;
}

/** Start a check of a change as it stands, by a session that did not edit it. */
export function startGuidanceCheck(
  store: Store,
  input: EngineInput<'guidanceStartCheck'>,
): Promise<GuidanceChangeView> {
  const session = checkingSession(store, input.session);
  const ref = changeRef(input.id);
  const { harness = null, host = null } = input;
  if (harness !== null) {
    requireText(harness, 'harness');
  }
  if (host !== null) {
    requireText(host, 'host');
  }
  return store.guidance.write(ref, async (w) => {
    const change = await openChange(w, ref.id);
    if ((await w.editingSessions(ref.id)).includes(session)) {
      throw ownWork(ref.id, session);
    }
    const { checks } = await w.loadStanding(change);
    const at = now();
    await w.insertCheck({
      at,
      change_id: ref.id,
      harness,
      host,
      number: (latestCheck(checks)?.number ?? 0) + 1,
      revision: change.revision,
      session,
      snapshot: snapshotOf(change, await w.heldDrafts(ref.id)),
    });
    await w.updateChange(ref.id, { updated_at: at });
    return answer(w.readChange(ref.id), ref.id);
  });
}

async function checkIn(
  w: GuidanceWriter,
  change: StoredChange,
  number: number,
): Promise<StoredCheck> {
  const { checks } = await w.loadStanding(change);
  const check = checks.find((each) => each.number === number);
  if (check === undefined) {
    throw missingCheck(change.id, number);
  }
  return check;
}

/** Record what a check tried and found. One that read earlier text is still recorded. */
export function finishGuidanceCheck(
  store: Store,
  { cases, check: number, findings, id, ...input }: EngineInput<'guidanceFinishCheck'>,
): Promise<GuidanceChangeView> {
  const session = checkingSession(store, input.session);
  const ref = changeRef(id);
  for (const [index, tried] of cases.entries()) {
    requireText(tried.case, `case ${String(index + 1)}`);
    requireText(tried.reading, `the reading of case ${String(index + 1)}`);
  }
  for (const [index, finding] of findings.entries()) {
    requireText(finding, `finding ${String(index + 1)}`);
  }
  const misread = cases.findIndex(({ as_intended }) => !as_intended);
  if (misread !== -1 && findings.length === 0) {
    throw unansweredCase(misread + 1);
  }
  return store.guidance.write(ref, async (w) => {
    const check = await checkIn(w, await openChange(w, id), number);
    // Every read shows the session, so the caller the host verified has to match as well.
    if (check.session !== session || check.caller !== store.guidance.caller) {
      throw othersCheck(id, check);
    }
    if (check.finished_at !== null) {
      throw finishedAlready(id, number, check.finished_at);
    }
    const at = now();
    await w.finishCheck({ at, cases, change_id: id, findings, number });
    await w.updateChange(id, { updated_at: at });
    return answer(w.readChange(id), id);
  });
}

/** Answer one finding, once: a later edit fixed it, or the wording stays and why. */
export function answerGuidanceFinding(
  store: Store,
  { check: number, finding, id, reason, ...input }: EngineInput<'guidanceAnswer'>,
): Promise<GuidanceChangeView> {
  const session = sessionOf(store, input.session);
  const ref = changeRef(id);
  if (reason !== undefined) {
    requireText(reason, 'reason');
  } else if (input.answer === 'left_open') {
    throw validation('a finding left open needs a reason', 'say why the wording stays as it is');
  }
  return store.guidance.write(ref, async (w) => {
    const change = await openChange(w, id);
    const check = await checkIn(w, change, number);
    const found = check.findings.find((each) => each.number === finding);
    if (found === undefined) {
      throw missingFinding(id, number, finding);
    }
    if (found.answered_at !== null) {
      throw answeredAlready(id, number, finding, found.answered_at);
    }
    if (input.answer === 'fixed' && check.revision >= change.revision) {
      throw notYetFixed(id, number, finding);
    }
    const at = now();
    await w.answerFinding({
      answer: input.answer,
      at,
      change_id: id,
      check: number,
      finding,
      reason: reason ?? null,
      session,
    });
    await w.updateChange(id, { updated_at: at });
    return answer(w.readChange(id), id);
  });
}
