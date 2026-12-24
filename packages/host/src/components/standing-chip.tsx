import type { EngineNode } from '@mimir/contract';

import { cn } from '../lib/cn';
import { openStanding, standingLabel } from '../lib/task-standing';
import { Badge } from './ui/badge';

/**
 * How a task stands against the rules, as a chip after its grooming chip, or
 * nothing for one that is finished, current, or has nothing to check. Like
 * grooming it describes the record, so it takes no state mark and no hue. Not
 * checked stays quiet: every task from before task checks reads it.
 */
export function StandingChip({
  node,
}: {
  node: Pick<EngineNode, 'guidance' | 'lifecycle' | 'type'>;
}) {
  const standing = openStanding(node);
  if (standing === undefined) {
    return null;
  }
  const never = standing.state === 'never_checked';
  return (
    <Badge
      variant="outline"
      className={cn(
        'font-sans',
        never ? 'text-ink-dim inset-ring-line' : 'text-ink-bright inset-ring-line-bright',
      )}
      title={never ? 'Never checked against the rules' : 'Its check is out of date'}
    >
      {standingLabel(standing)}
    </Badge>
  );
}
