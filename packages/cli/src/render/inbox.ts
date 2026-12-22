import { markableIdOf, renderInbox, renderMark } from '@mimir/render';
import type { InboxValue, MarkValue } from '@mimir/render';

import { recordViews } from './views';

export const inboxViews = recordViews<InboxValue>({
  ids: (v) => v.rows.map((row) => markableIdOf(row)).join('\n'),
  json: (v) => ({ entries: v.rows, total: v.rows.length }),
  jsonl: (v) => v.rows,
  records: (v) => renderInbox(v.rows, v.presentation),
});

export const markViews = recordViews<MarkValue>({
  ids: (v) => v.id,
  json: (v) => ({ entry: v.entry, id: v.id }),
  records: (v) => renderMark(v),
});
