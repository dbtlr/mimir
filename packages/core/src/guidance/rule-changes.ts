import { ruleChangesWords } from '@mimir/contract';
import type { TaskRuleChanges } from '@mimir/contract';

import { guidanceHold } from './task-standing';
import type { Standing } from './task-standing';

/* What no check covered on work that is already accepted (docs/schema/task-checks.md, "After `stage`"). */

/** Each task never checked, or with a rule changed since its check, in the order of `standings`. */
export function uncovered(standings: ReadonlyMap<string, Standing>): TaskRuleChanges[] {
  return [...standings].flatMap(([task, standing]) => {
    // The same lack that would have held its `stage`.
    const hold = guidanceHold('stage', standing);
    if (hold === null) {
      return [];
    }
    const changes = hold.why === 'outdated' ? hold.changes : [];
    return [
      {
        rules: changes.map(({ change, rule }) => ({ change, rule: rule.id })),
        state: hold.why,
        task,
      },
    ];
  });
}

/** The reason that `land`, or `done` on a staged task, records of its own row, or null for none. */
export const uncoveredReason = (found: readonly TaskRuleChanges[]): string | null =>
  found.length === 0
    ? null
    : `rules no check covered: ${found.map((each) => `${each.task} (${ruleChangesWords(each)})`).join('; ')}`;
