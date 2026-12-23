import type { GuidanceChangeView } from '@mimir/contract';
import { renderGuidanceChange } from '@mimir/render';
import type { Presentation } from '@mimir/render';

import { recordViews } from './views';

/** A guidance change as a ruling left it, as `get` reads it. */
export type GuidanceChangeValue = { change: GuidanceChangeView; presentation: Presentation };

export const guidanceChangeViews = recordViews<GuidanceChangeValue>({
  ids: (v) => v.change.id,
  json: (v) => v.change,
  records: (v) => renderGuidanceChange(v.change, v.presentation),
});
