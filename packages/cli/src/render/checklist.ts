import { orderedItem } from '@mimir/contract';
import type { ChecklistView } from '@mimir/contract';
import { renderItemEcho } from '@mimir/render';
import type { ItemEcho } from '@mimir/render';

import { recordViews } from './views';

/** Print the task first, then each checklist item in field order. */
function checklistJson(checklist: ChecklistView): ChecklistView {
  /* eslint-disable sort-keys -- the public order is the task, then its items. */
  return { task: checklist.task, items: checklist.items.map(orderedItem) };
  /* eslint-enable sort-keys */
}

/** The views of an item subcommand: `ids` the task, `json` the whole checklist, `records` the changed item. */
export const itemEchoViews = recordViews<ItemEcho>({
  ids: (echo) => echo.checklist.task,
  json: (echo) => checklistJson(echo.checklist),
  records: (echo) => renderItemEcho(echo),
});
