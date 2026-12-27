import type { ConsoleInboxRow, InboxRow } from '@mimir/contract';

import type { DerivationSet } from '../derive';
import type { Store } from '../store';
import { heldUpBy, stillAwaits } from './answer-facts';
import { listInbox } from './inbox-read';
import { needsYouFactsOf, recordNeedsYou } from './needs-you';
import { questionsOf } from './work';

/**
 * What the review read holds about the stopped deliveries, the decisions bundles,
 * and the guidance changes that await a ruling, by each row's subject: a
 * delivery's hold reason, a bundle's live linked tasks, and a change's rules.
 */
async function recordFactsOf(store: Store, set: DerivationSet) {
  const records = await recordNeedsYou(store, set);
  return {
    reasons: new Map(
      records.flatMap((record) =>
        record.kind === 'delivery' ? [[record.delivery.id, record.delivery.hold_reason]] : [],
      ),
    ),
    rules: new Map(
      records.flatMap((record) =>
        record.kind === 'guidance_change' ? [[record.change.id, record.change.rules]] : [],
      ),
    ),
    tasks: new Map(
      needsYouFactsOf(set, records).bundles.map((bundle) => [
        bundle.set.kind === 'delivery' ? bundle.set.id : bundle.set.key,
        bundle.tasks,
      ]),
    ),
  };
}

/** The inbox's rows, in the inbox's order, each with the facts the console shows for its kind. */
export async function readConsoleInbox(store: Store): Promise<ConsoleInboxRow[]> {
  const { rows, set } = await listInbox(store);
  const questionOf = await questionsOf(
    store,
    rows.filter((row) => row.kind === 'needs_answers').map((row) => row.subject),
  );
  const records = await recordFactsOf(store, set);

  const factsOf = async (row: InboxRow): Promise<Partial<ConsoleInboxRow>> => {
    switch (row.kind) {
      case 'blocked_holding':
      case 'blocked': {
        const node = set.nodeById.get(row.subject);
        const reason = node?.hold_reason ?? null;
        return row.kind === 'blocked'
          ? { reason }
          : { held_up: node === undefined ? [] : heldUpBy(set, node), reason };
      }
      case 'delivery_stopped': {
        return { reason: records.reasons.get(row.subject) ?? null };
      }
      case 'decisions_milestone':
      case 'decisions': {
        // `listInbox` leaves out a bundle that holds no decision, so the row always has its list.
        return {
          decisions: row.decisions ?? [],
          tasks: records.tasks.get(row.subject) ?? [],
        };
      }
      case 'guidance_change': {
        return { rules: records.rules.get(row.subject) ?? [] };
      }
      case 'needs_answers': {
        return {
          awaiting_on: stillAwaits(set, row.subject),
          question: questionOf(row.subject),
        };
      }
      case 'brief': {
        const brief = await store.briefs.load(row.subject);
        return { pieces: brief?.pieces.length ?? 0 };
      }
      default: {
        const unexpected: never = row.kind;
        return unexpected;
      }
    }
  };

  // The rows are this read's own, so their facts go on them.
  return Promise.all(
    rows.map(async (row) =>
      Object.assign(row, await factsOf(row), {
        project_name: set.projectByKey.get(row.project)?.name ?? row.project,
      }),
    ),
  );
}
