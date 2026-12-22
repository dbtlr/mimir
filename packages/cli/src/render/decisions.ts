import { renderDecision } from '@mimir/render';
import type { DecisionValue } from '@mimir/render';

import { recordViews } from './views';

export const decisionEchoViews = recordViews<DecisionValue>({
  ids: (v) => v.decision.id,
  json: (v) => v.decision,
  records: (v) => renderDecision(v.decision, v.presentation),
});
