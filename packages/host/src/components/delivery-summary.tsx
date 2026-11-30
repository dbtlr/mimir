import type { Distribution, EngineDelivery, EngineNode } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';

import { phaseDeliveriesQuery } from '../api/view-queries';
import { cn } from '../lib/cn';
import { deliveryLink } from '../lib/record-url';
import { PHONE_TOUCH_TARGET } from '../lib/touch-target';
import { DistributionBar } from './distribution-bar';
import { FEED_FOCUS_RING } from './patterns/feed/link';
import { cardVariants } from './ui/card';

/** Members use the same closed task status vocabulary as every work row. */
function memberDistribution(members: EngineNode[]): Distribution {
  const result: Distribution = {};
  for (const member of members) {
    result[member.status] = (result[member.status] ?? 0) + 1;
  }
  return result;
}
function DeliveryWords({ delivery }: { delivery: EngineDelivery }) {
  return (
    <span className="inline-flex gap-1.5 text-tag text-ink">
      <span className="rounded border border-line px-2 py-0.5">{delivery.lifecycle}</span>
      {delivery.hold !== 'none' && (
        <span className="rounded border border-line px-2 py-0.5">{delivery.hold}</span>
      )}
    </span>
  );
}
/** A delivery that has not started has no elapsed time (null), so it reads "Not started". */
function DeliveryTime({ delivery }: { delivery: EngineDelivery }) {
  if (delivery.elapsed_minutes === null) {
    return <span className="text-meta text-ink-dim">Not started</span>;
  }
  const elapsed = Math.floor(delivery.elapsed_minutes);
  const cap = delivery.time_cap_minutes;
  return (
    <div className="flex flex-col gap-1 text-meta text-ink-dim">
      <span>
        {elapsed} min elapsed{cap !== null && ` / ${String(cap)} min cap`}
      </span>
      {cap !== null && (
        <div
          role="progressbar"
          aria-label="Delivery time"
          aria-valuemin={0}
          aria-valuemax={cap}
          aria-valuenow={Math.min(elapsed, cap)}
          className="h-1 overflow-hidden rounded bg-well-800"
        >
          <div
            className="h-full bg-ink-dim"
            style={{ width: `${String(Math.min(100, (elapsed / cap) * 100))}%` }}
          />
        </div>
      )}
    </div>
  );
}
/**
 * A phase's Deliveries tab (ADR 0013, MMR-727 refinement): its live attempts
 * as link cards on the Card block's surface, stacked 8 apart, each with its
 * ID, title, lifecycle and hold, time, and the same member distribution as
 * its dossier. The tab names them, so the list has no heading of its own.
 */
export function PhaseDeliveries({ id }: { id: string }) {
  const query = useQuery(phaseDeliveriesQuery(id));
  if (query.isError) {
    return <p className="text-body text-ink">Couldn’t load deliveries.</p>;
  }
  if (!query.data?.length) {
    return null;
  }
  return (
    <ul aria-label="Live deliveries" className="m-0 flex list-none flex-col gap-2 p-0">
      {query.data.map(({ delivery, members }) => (
        <li key={delivery.id}>
          <Link
            {...deliveryLink(delivery.id)}
            className={cn(
              cardVariants(),
              'flex flex-col gap-2 px-4 pt-3 pb-4 wrap-anywhere no-underline transition-colors hover:border-line-bright',
              FEED_FOCUS_RING,
              PHONE_TOUCH_TARGET,
            )}
          >
            <span className="font-mono text-meta text-ink-dim">{delivery.id}</span>
            <strong className="text-title font-medium text-ink-bright">{delivery.title}</strong>
            <DeliveryWords delivery={delivery} />
            <DeliveryTime delivery={delivery} />
            <DistributionBar distribution={memberDistribution(members)} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
