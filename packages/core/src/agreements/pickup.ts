import { createHash } from 'node:crypto';

import { agreementIntentView } from '@mimir/contract';
import type { ConsoleInput, ConsoleOutput, TaskPickup } from '@mimir/contract';

import { requireText } from '../engine-input';
import { conflict, validation } from '../errors';
import { parseIdentity } from '../ids';
import { queueTaskInTransaction } from '../mutations/lifecycle';
import type { AgreementReader, Store, StoreWriter } from '../store';
import { now } from '../time';
import { workflowViewOf } from '../workflow/intent';
import { priorNote } from './legacy';
import { agreementOf, changedSharedTerms, currentTasks } from './read';
import { recordAgreementIn } from './write';

type Answer = ConsoleInput<'answerPickup'>;
type Reservation = ConsoleInput<'reservePickup'>;
function operator(store: Store) {
  if (store.workflow.caller !== 'console') {
    throw validation('only the console can record pickup or reserve a T3 thread');
  }
}
function stale(id: string) {
  return conflict(
    `${id} changed before pickup`,
    'read the current task and merge terms, then choose again',
  );
}

/** Show one snapshot. An off project has no pickup controls and reads no notes. */
async function pickup(read: AgreementReader, id: string): Promise<TaskPickup | null> {
  const ref = parseIdentity(id);
  if (ref?.kind !== 'node') {
    throw validation('pickup needs a task id');
  }
  const active = await read.pickupWorkflow(ref.key);
  if (!active) {
    return null;
  }
  const { version: workflowVersion, fields } = workflowViewOf(ref.key, active.workflow);
  const view = await agreementOf(read, id);
  const { agreement: answer, live } = view;
  const member = view.members.find((m) => m.id === id);
  if (!member) {
    throw validation('pickup needs a task');
  }
  const shared =
    Boolean(live) ||
    (answer !== null &&
      (answer.members.length > 1 || Boolean(answer.delivery) || answer.time_cap_minutes !== null));
  const approved =
    view.status.state === 'current' &&
    !member.waiting_on.length &&
    !changedSharedTerms(view).length;
  const legacy = answer ? null : priorNote(await read.pickupNotes(id), member);
  const group_title = live ? ((await read.agreementDelivery(live.id))?.title ?? null) : null;
  const proposal = {
    merge_by: fields.merge_owner.value,
    method: fields.task_merge_method.value,
    target: 'main',
  };
  const agreement = agreementIntentView.parse(view);
  // A stale click cannot authorize a newer agreement, shared terms or settings.
  const version = createHash('sha256')
    .update(JSON.stringify([active.generation, workflowVersion, agreement, legacy, group_title]))
    .digest('hex');
  return { agreement, approved, group_title, legacy, proposal, shared, version };
}

export function readPickup(store: Store, { id, requestKey }: ConsoleInput<'pickup'>) {
  return store.readAgreements(async (read) => {
    const current = await pickup(read, id);
    if (current && requestKey && store.workflow.caller === 'console') {
      const reservation = await read.pickupReservation(id, requestKey);
      if (reservation) {
        return { ...current, reservation };
      }
    }
    return current;
  });
}

async function expected(w: StoreWriter, { id, version }: Answer | Reservation) {
  const shown = await pickup(w, id);
  if (!shown || shown.version !== version) {
    throw stale(id);
  }
  return shown;
}

/** The other members retain their own approved text and permissions. No single
 * task can reinstate an outdated group approval or grant a group merge. */
async function amendMember(
  w: StoreWriter,
  shown: TaskPickup,
  reply: string,
  authorize: boolean,
  approve: boolean,
) {
  const { id, agreement: prior, members } = shown.agreement;
  const member = members.find((m) => m.id === id);
  if (
    !prior ||
    (approve &&
      prior.members.length === 1 &&
      prior.delivery === null &&
      prior.time_cap_minutes === null) ||
    !member ||
    !prior.members.some((m) => m.id === id) ||
    changedSharedTerms(shown.agreement).length
  ) {
    throw conflict(
      `${id} needs agreement on the group`,
      'review the current membership and shared terms together',
    );
  }
  const latest = await w.agreementLatest(prior.members.map((m) => m.id));
  if (prior.members.some((m) => latest.get(m.id)?.number !== prior.number)) {
    throw stale(id);
  }
  const { caller: _caller, number: _number, ...saved } = prior;
  await w.insertAgreement({
    ...saved,
    action: approve ? 'approve' : 'authorize',
    at: now(),
    members: prior.members.map((m) =>
      m.id === id
        ? { authorized: authorize, description: member.description, id, title: member.title }
        : m,
    ),
    reply,
    ...(approve ? { member_only: id, merge_by: 'operator' as const, summary: null } : {}),
  });
}

async function authorizeTask(w: StoreWriter, shown: TaskPickup, reply: string) {
  if (!shown.approved) {
    throw conflict(
      'approval is not current',
      'approve the current task before allowing it to begin',
    );
  }
  if (!shown.agreement.status.authorized) {
    await amendMember(w, shown, reply, true, false);
  }
}

export async function answerPickup(store: Store, input: Answer) {
  operator(store);
  return store.transact(async (w) => {
    const { action, id, method, target, merge_by } = input;
    const shown = await expected(w, input);
    if (
      (action === 'authorize' || shown.shared) &&
      (target !== undefined || merge_by !== undefined || method !== undefined)
    ) {
      throw validation('a go-ahead or member answer cannot change the merge terms');
    }
    if (action === 'authorize') {
      await authorizeTask(w, shown, 'Let it begin');
    } else {
      const begin = action === 'approve_and_start';
      const beginReply = shown.agreement.status.authorized
        ? 'Save merge terms'
        : 'Approve and let it begin';
      const reply = begin ? beginReply : 'Approve for later';
      if (shown.shared) {
        await amendMember(w, shown, reply, begin, true);
      } else {
        if (!method || !target || !merge_by) {
          throw validation('review the merge owner, target and method first');
        }
        await recordAgreementIn(w, {
          action: 'approve',
          authorize: begin ? [id] : [],
          members: [{ id, version: shown.agreement.version }],
          merge_by,
          method,
          reply,
          target,
          terms:
            shown.agreement.agreement?.terms ??
            'The task title and description shown in the console.',
        });
      }
    }
    const result = await pickup(w, id);
    if (!result) {
      throw stale(id);
    }
    return result;
  });
}

/** Called by the operator's T3 adapter only after a thread is confirmed.
 * Reserving and granting any new go-ahead are one board transaction. */
export async function reservePickup(
  store: Store,
  input: Reservation,
): Promise<ConsoleOutput<'reservePickup'>> {
  operator(store);
  const { branch, environmentId, id, threadId } = input;
  requireText(threadId, 'thread id');
  requireText(environmentId, 'environment id');
  return store.transact(async (w) => {
    const shown = await expected(w, input);
    const [task] = await currentTasks(w, [id]);
    if (
      !task ||
      (task.session !== null &&
        (task.session !== threadId || task.harness !== 't3' || task.host !== environmentId))
    ) {
      throw conflict(`${id} is already assigned`, 'check the task owner before launching');
    }
    await queueTaskInTransaction(w, id, {
      branch,
      harness: 't3',
      host: environmentId,
      session: threadId,
    });
    if (input.receipt) {
      await w.rememberPickup(id, input.receipt.requestKey, threadId, input.receipt.label);
    }
    if (shown.approved) {
      await authorizeTask(w, shown, 'Start in T3');
    }
    return { purpose: shown.approved ? 'work' : 'groom' };
  });
}
