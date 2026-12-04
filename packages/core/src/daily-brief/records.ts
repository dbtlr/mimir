import type { ConsoleOutput } from '@mimir/contract';

import {
  parseIdentity,
  renderArtifactRef,
  renderDecisionRef,
  renderDeliveryRef,
  renderId,
  renderSeedRef,
} from '../ids';
import type { Store } from '../store';
import { getBrief } from './intent';
import type { CitedIds } from './store';

/** Each cited id under the table it names, keyed by the id as stored. */
function groupCited(ids: readonly string[]): { byStored: Map<string, string>; wanted: CitedIds } {
  const wanted: CitedIds = { artifact: [], decision: [], delivery: [], node: [], seed: [] };
  const byStored = new Map<string, string>();
  const add = (kind: keyof CitedIds, stored: string, cited: string) => {
    wanted[kind].push(stored);
    byStored.set(stored, cited);
  };
  for (const id of ids) {
    const identity = parseIdentity(id);
    switch (identity?.kind) {
      case 'node': {
        add('node', renderId(identity), id);
        break;
      }
      case 'seed': {
        add('seed', renderSeedRef(identity), id);
        break;
      }
      case 'artifact': {
        add('artifact', renderArtifactRef(identity), id);
        break;
      }
      case 'delivery': {
        add('delivery', renderDeliveryRef(identity), id);
        break;
      }
      case 'decision': {
        add('decision', renderDecisionRef(identity), id);
        break;
      }
      default: {
        // A project key, a brief, or no id at all names no citable record.
        break;
      }
    }
  }
  return { byStored, wanted };
}

/**
 * The records brief `id` cites (ADR 0048), once each in reading order: a
 * record an active project holds reads its kind and title, and any other id
 * reads as missing. One read per record kind, whatever the brief cites.
 */
export async function briefRecordsOf(
  store: Store,
  id: string,
): Promise<ConsoleOutput<'briefRecords'>> {
  const brief = await getBrief(store, id);
  const cited = [...new Set(brief.pieces.flatMap((piece) => piece.related_records))];
  const { byStored, wanted } = groupCited(cited);
  const found = new Map(
    (await store.briefs.cited(wanted)).map((row) => [byStored.get(row.id) ?? row.id, row]),
  );
  return cited.map((citedId) => {
    const row = found.get(citedId);
    return row === undefined
      ? { id: citedId, state: 'missing' }
      : { id: citedId, kind: row.kind, state: 'found', title: row.title };
  });
}
