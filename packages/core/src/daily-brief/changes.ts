import type { ConsoleOutput } from '@mimir/contract';

import { SESSION_SUMMARY_TAG } from '../intent/sessions';
import type { Store } from '../store';
import { getBrief } from './intent';
import type { ChangeWindow } from './store';

/**
 * The strip's window (ADR 0048): just after the predecessor's page time through
 * this brief's, as the inclusive millisecond bounds the lists' date filters
 * take, so a record on the shared edge belongs to one brief only. Equal or
 * out-of-order page times leave the start after the end, an empty window.
 */
export function changeWindow(previousPage: string, page: string): ChangeWindow {
  return { atOrAfter: new Date(Date.parse(previousPage) + 1).toISOString(), atOrBefore: page };
}

/**
 * The strip under brief `id`: its counts and the lists they open, and its
 * predecessor's id and save time; null for a first brief.
 */
export async function briefChangesOf(
  store: Store,
  id: string,
): Promise<ConsoleOutput<'briefChanges'>> {
  const brief = await getBrief(store, id);
  const previous = await store.briefs.latest(brief.project_key, brief.seq);
  if (previous === null) {
    return null;
  }
  const dates = changeWindow(previous.page_read_at, brief.page_read_at);
  const { seeds, sessions, tasks } = await store.briefs.changes(brief.project_key, dates);
  const params = { key: brief.project_key };
  return {
    previousBriefId: previous.id,
    previousSavedAt: new Date(previous.saved_at),
    seeds: { count: seeds, target: { params, search: dates, to: '/p/$key/seeds' } },
    sessions: {
      count: sessions,
      target: { params, search: { ...dates, tag: SESSION_SUMMARY_TAG }, to: '/p/$key/artifacts' },
    },
    tasks: {
      count: tasks,
      target: { params, search: { ...dates, status: 'done' }, to: '/p/$key/tasks' },
    },
  };
}
