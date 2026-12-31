import type { ConsoleInput } from '@mimir/contract';

import { conflict, validation } from '../errors';
import { queueTaskInTransaction } from '../mutations/lifecycle';
import type { Store } from '../store';

function operator(store: Store) {
  if (store.caller !== 'console') {
    throw validation('only the console can reserve a T3 thread');
  }
}

/** A durable receipt makes a retry safe even after an unqueue or host restart. */
export async function readPickupReservation(
  store: Store,
  { id, requestKey }: ConsoleInput<'pickupReservation'>,
) {
  operator(store);
  return store.readAgreements(
    async (read) => (await read.pickupReservation(id, requestKey)) ?? null,
  );
}

/** Clear only this launch's pending prompt. Keep its receipt even if the task is released. */
export async function acknowledgePickup(
  store: Store,
  { id, requestKey }: ConsoleInput<'acknowledgePickup'>,
) {
  operator(store);
  return store.transact((w) => w.acknowledgePickup(id, requestKey));
}

/** Queue and record the confirmed thread together. The agent handles the agreement. */
export async function reservePickup(
  store: Store,
  { branch, environmentId, id, receipt, threadId }: ConsoleInput<'reservePickup'>,
) {
  operator(store);
  return store.transact(async (w) => {
    const task = await w.loadNode(id);
    if (
      task?.session &&
      (task.session !== threadId || task.harness !== 't3' || task.host !== environmentId)
    ) {
      throw conflict(`${id} is already assigned`, 'check the task owner before launching');
    }
    if (await w.pickupReservation(id, receipt.requestKey)) {
      throw conflict(`${id} was already queued for this launch`, 'check the current task owner');
    }
    await queueTaskInTransaction(w, id, {
      branch,
      harness: 't3',
      host: environmentId,
      session: threadId,
    });
    await w.rememberPickup(id, receipt.requestKey, threadId, receipt.label, receipt.prompt);
    return { threadId };
  });
}
