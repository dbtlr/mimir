import type { EngineDelivery } from '@mimir/contract';

import { deliveryStanding } from '../lib/delivery-run';
import { STATE_MARKS } from '../lib/state-marks';
import { StateBadge } from './ui/status-badge';

/** A delivery's state in its mark and word: its hold's, else its lifecycle's. */
export function DeliveryStatus({ delivery }: { delivery: EngineDelivery }) {
  const standing = deliveryStanding(delivery);
  return <StateBadge mark={STATE_MARKS.delivery[standing.state]} label={standing.word} />;
}
