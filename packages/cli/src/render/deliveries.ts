import { renderDelivery } from '@mimir/render';
import type { DeliveryValue } from '@mimir/render';

import { recordViews } from './views';

export const deliveryEchoViews = recordViews<DeliveryValue>({
  ids: (v) => v.delivery.id,
  json: (v) => v.delivery,
  records: (v) => renderDelivery(v.delivery, v.presentation),
});
