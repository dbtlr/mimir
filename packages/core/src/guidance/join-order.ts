import type { GuidanceDraftView } from '@mimir/contract';

import type { StoreExport } from '../export';

const keyOf = (change: string | null, rule: string | null) => JSON.stringify([change, rule]);

/**
 * Every draft of the changes, in the order they were made. A document lists the
 * drafts under their changes, but a rule one change let go can be drafted again
 * in an older one, and its newest draft is the one its next edit starts from. The
 * log has a `member` row for each join, so its order is the order across changes.
 * A draft with no such row stays right after the one before it in its change.
 */
export function inJoinOrder(
  changes: StoreExport['guidance_changes'],
  history: StoreExport['guidance_history'],
): { change: string; draft: GuidanceDraftView }[] {
  const joins = new Map<string, number[]>();
  for (const [place, { change_id, kind, rule_id, to_value }] of history.entries()) {
    if (kind === 'member' && to_value === 'added') {
      const key = keyOf(change_id, rule_id);
      joins.set(key, [...(joins.get(key) ?? []), place]);
    }
  }
  return changes
    .flatMap(({ drafts, id }) => {
      let place = -1;
      return drafts.map((draft) => {
        place = Math.max(place, joins.get(keyOf(id, draft.rule))?.shift() ?? place);
        return { change: id, draft, place };
      });
    })
    .toSorted((a, b) => a.place - b.place);
}
