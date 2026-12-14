import type { Distribution } from '@mimir/contract';

import { cn } from '../lib/cn';
import { statusMark } from '../lib/state-marks';
import { STATUS_META, STATUS_ORDER } from '../lib/status';
import { StateSegment } from './ui/state-mark';

/**
 * A delivery's members as its member bar (DESIGN.md, State marks): 10 tall,
 * 2 between segments, each segment its status's pattern from the one map of
 * state marks, in the canonical status order (a phase's Deliveries tab).
 */
export function DistributionBar({
  distribution,
  className,
}: {
  distribution: Distribution;
  className?: string;
}) {
  const segments = STATUS_ORDER.map((word) => ({
    count: distribution[word] ?? 0,
    word,
  })).filter((s) => s.count > 0);
  const total = segments.reduce((sum, s) => sum + s.count, 0);
  if (total === 0) {
    return <div className={cn('h-2.5 rounded-[2px] bg-well-800', className)} />;
  }
  const title = segments.map((s) => `${STATUS_META[s.word].label} ${String(s.count)}`).join(' · ');
  return (
    <div
      role="img"
      aria-label={title}
      title={title}
      className={cn('flex h-2.5 gap-0.5 overflow-hidden rounded-[2px]', className)}
    >
      {segments.map((s) => (
        <StateSegment key={s.word} segmentKey={s.word} mark={statusMark(s.word)} grow={s.count} />
      ))}
    </div>
  );
}
