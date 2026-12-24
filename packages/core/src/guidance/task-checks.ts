import type { EngineInput, TaskGuidanceView } from '@mimir/contract';

import { requireText } from '../engine-input';
import { parseId, parseRuleRef } from '../ids';
import { refuseWrongKind } from '../record-refusal';
import type { Store } from '../store';
import { now } from '../time';
import {
  checkByAgentRun,
  consoleReasonMissing,
  finishedTask,
  guidanceMoved,
  missing,
  namedTwice,
  nothingToCheck,
  notInForce,
  otherText,
  sessionFromConsole,
  sessionMissing,
} from './refusals';
import { answer, ruleRef } from './scope';
import type { GuidanceWriter, TaskFacts } from './store';
import { rulesOfNextCheck, textFingerprint } from './task-check-rules';
import { countInForce, rulesChangedSince } from './task-standing';

/** The project of the node `id` names. Whether it is a task is read with it. */
function taskRef(id: string): { id: string; project: string } {
  refuseWrongKind(id, 'node', 'task');
  const ref = parseId(id);
  if (ref === null) {
    throw missing(id);
  }
  return { id, project: ref.key };
}

/** Refuse a session its caller cannot give, and return the one the check is stored with. */
function sessionOfCheck(
  store: Store,
  session: string | undefined,
  { required }: { required: boolean },
): string | null {
  const { caller } = store.guidance;
  if (caller === 'agent-run') {
    throw checkByAgentRun();
  }
  if (caller === 'console') {
    if (session !== undefined) {
      throw sessionFromConsole();
    }
    return null;
  }
  if (session === undefined && !required) {
    return null;
  }
  if (session === undefined || session.trim() === '') {
    throw sessionMissing('a task check');
  }
  return session;
}

/** Refuse a rule named twice, or in both lists, and an id that names no rule at all. */
function refuseRepeats(rules: readonly string[]): void {
  for (const [index, rule] of rules.entries()) {
    ruleRef(rule);
    if (rules.indexOf(rule) !== index) {
      throw namedTwice(rule);
    }
  }
}

/** Refuse a rule that does not exist, is another project's, or is not in force. */
async function requireInForce(
  w: GuidanceWriter,
  project: string,
  rules: readonly string[],
): Promise<void> {
  for (const id of rules) {
    const rule = parseRuleRef(id)?.key === project ? await w.loadRule(id) : undefined;
    if (rule === undefined) {
      throw missing(id);
    }
    if (rule.retired_at !== null || rule.current === null) {
      throw notInForce(id, rule.retired_at === null ? 'proposed' : 'retired');
    }
  }
}

type NextCheck = Pick<EngineInput<'checkTask'>, 'guidance_number' | 'id' | 'relies_on' | 'text'> & {
  departs_from: readonly string[];
  outcome: 'exception' | 'fits';
  reason: string | null;
  session: string | null;
};

/** Refuse a check of a task or of rules that are not as its reader saw them. */
function requireAsRead(facts: TaskFacts, read: Pick<NextCheck, 'guidance_number' | 'text'>): void {
  const { guidance_number, rules, task } = facts;
  // First, and alone: an approval changes both values.
  if (read.guidance_number !== guidance_number) {
    throw guidanceMoved(task.id, {
      changes: rulesChangedSince(rules, {
        guidance_number: read.guidance_number,
        named: new Set(),
      }),
      guidance_number,
      named: read.guidance_number,
    });
  }
  if (read.text !== textFingerprint(facts)) {
    throw otherText(task.id);
  }
}

/** Record one check, whatever its outcome, in one transaction with everything it is held to. */
function record(store: Store, next: NextCheck): Promise<TaskGuidanceView> {
  const { departs_from, id, outcome, reason, relies_on, session } = next;
  const ref = taskRef(id);
  const asked = [...(relies_on ?? []), ...departs_from];
  refuseRepeats(asked);
  if (reason !== null) {
    requireText(reason, 'reason');
  }
  return store.guidance.write(ref, async (w) => {
    const facts = await answer(w.loadTask(id), id);
    const { checks, guidance_number, rules, task } = facts;
    if (task.lifecycle === 'done') {
      throw finishedTask(id);
    }
    // Before any rule is judged: a rule retired while someone was checking is a conflict.
    requireAsRead(facts, next);
    if (countInForce(rules) === 0) {
      throw nothingToCheck(ref.project);
    }
    await requireInForce(w, ref.project, asked);
    await w.insertTaskCheck(id, {
      at: now(),
      description: task.description,
      guidance_number,
      number: (checks[0]?.number ?? 0) + 1,
      outcome,
      reason,
      rules: rulesOfNextCheck(facts, { departs_from, relies_on }),
      session,
      title: task.title,
    });
    return answer(w.readTask(id), id);
  });
}

/** Record that a task fits the rules in force, as its reader saw both. */
export async function checkTask(
  store: Store,
  { reason, session, ...read }: EngineInput<'checkTask'>,
): Promise<TaskGuidanceView> {
  const own = sessionOfCheck(store, session, { required: true });
  if (reason === undefined && store.guidance.caller === 'console') {
    throw consoleReasonMissing();
  }
  return record(store, {
    ...read,
    departs_from: [],
    outcome: 'fits',
    reason: reason ?? null,
    session: own,
  });
}

/** Record the operator's ruling that a task may depart from some rules, and fits the others. */
export async function exceptTask(
  store: Store,
  { session, ...read }: EngineInput<'exceptTask'>,
): Promise<TaskGuidanceView> {
  const own = sessionOfCheck(store, session, { required: false });
  return record(store, { ...read, outcome: 'exception', session: own });
}

export async function readTaskStanding(
  store: Store,
  { id, ...options }: EngineInput<'taskGuidance'>,
): Promise<TaskGuidanceView> {
  return answer(store.guidance.readTask(taskRef(id).id, options), id);
}
