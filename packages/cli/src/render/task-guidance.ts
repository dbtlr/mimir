import type { TaskGuidanceView } from '@mimir/contract';
import { renderTaskGuidance } from '@mimir/render';
import type { Presentation } from '@mimir/render';

import { recordViews } from './views';

/** How a task stands against the rules, as a check of it left it. */
export type TaskGuidanceValue = { presentation: Presentation; standing: TaskGuidanceView };

export const taskGuidanceViews = recordViews<TaskGuidanceValue>({
  ids: (v) => v.standing.task,
  json: (v) => v.standing,
  records: (v) => renderTaskGuidance(v.standing, v.presentation),
});
