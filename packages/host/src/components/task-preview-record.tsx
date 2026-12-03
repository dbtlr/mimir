import type { EngineNode } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { annotationsQuery, nodeQuery } from '../api/node-queries';
import { plainText, previewEntries, splitDescription } from '../lib/preview-text';
import { ago, relativeTime } from '../lib/time';
import { buildFeed, describeTransition, sessionIdentity } from '../lib/timeline';
import type { FeedItem, HistoryEntry, NodeAnnotation } from '../lib/timeline';
import { MarkdownBody } from './markdown-body';
import { keyEntries } from './node-timeline';
import type {
  PreviewAbout,
  PreviewRecord,
  PreviewRecordRead,
  PreviewUpdate,
} from './patterns/feed/preview-panel';
import { TaskDescription } from './task-page';

/*
 * A task card's preview reads its record (ADR 0019, MMR-873 refinement) with
 * the record page's own queries, so the preview and the page share one cache
 * entry and Open lands on a page already loaded. The preview panel reads no
 * data: this read hands it the record's blocks and the read's state.
 */

/**
 * The read for a task's preview. `reasonLeads` says the card has a reason
 * (a needs-you card), which leads the preview, so every note is an update.
 */
export function taskRecord(
  id: string,
  { reasonLeads }: { reasonLeads: boolean },
): PreviewRecordRead {
  return (blocks) => <TaskRecordRead id={id} reasonLeads={reasonLeads} blocks={blocks} />;
}

function TaskRecordRead({
  id,
  reasonLeads,
  blocks,
}: {
  id: string;
  reasonLeads: boolean;
  blocks: (record: PreviewRecord) => ReactNode;
}) {
  const node = useQuery(nodeQuery(id));
  const annotations = useQuery(annotationsQuery(id));
  if (node.data !== undefined && annotations.data !== undefined) {
    return blocks(readRecord(node.data, annotations.data.items, reasonLeads));
  }
  if (unread(node) || unread(annotations)) {
    return blocks({
      retry: () => {
        void node.refetch();
        void annotations.refetch();
      },
      state: 'failed',
    });
  }
  return blocks({ state: 'loading' });
}

/**
 * A read with nothing to show that is not under way: it failed, or it waits
 * offline with nothing cached. Offline it reads again on reconnect, as every
 * read does.
 */
function unread(query: UseQueryResult): boolean {
  return (
    query.data === undefined &&
    query.fetchStatus !== 'fetching' &&
    (query.isError || query.fetchStatus === 'paused')
  );
}

/** The record's blocks: the note that leads, the earlier updates, and About this task. */
function readRecord(
  node: EngineNode,
  notes: readonly NodeAnnotation[],
  reasonLeads: boolean,
): PreviewRecord {
  const feed = buildFeed(node.createdAt, node.history, notes);
  const { note, updates } = previewEntries(feed, { reasonLeads });
  return {
    about: aboutOf(node),
    ...(note === undefined
      ? {}
      : {
          note: {
            age: ago(note.at),
            body: (
              <MarkdownBody breaks size="lead">
                {note.content}
              </MarkdownBody>
            ),
          },
        }),
    state: 'read',
    updates: keyEntries(updates).map(({ item, key }) => updateOf(item, key)),
  };
}

/** One update's line: its time, the record timeline's label for it, and the detail it gives after that label. */
function updateOf(item: FeedItem, key: string): PreviewUpdate {
  const time = relativeTime(item.at);
  switch (item.variant) {
    case 'created': {
      return { key, label: 'Created', time };
    }
    case 'annotation': {
      return {
        detail: <span className="text-ink">{plainText(item.content)}</span>,
        key,
        label: 'Note',
        time,
      };
    }
    case 'transition': {
      const detail = transitionDetail(item.entry);
      return {
        ...(detail === undefined ? {} : { detail }),
        key,
        label: describeTransition(item.entry).label,
        time,
      };
    }
    default: {
      const _exhaustive: never = item;
      return _exhaustive;
    }
  }
}

/**
 * What the record timeline shows after a transition's label, on one line: its
 * detail in `ink`, then its session handles and its reason in `ink-dim`.
 */
function transitionDetail(entry: HistoryEntry): ReactNode {
  const { detail } = describeTransition(entry);
  const handles =
    entry.kind === 'assignment' || entry.handles === undefined
      ? ''
      : sessionIdentity(entry.handles);
  if (detail === undefined && handles === '' && entry.reason == null) {
    return undefined;
  }
  return (
    <>
      {detail !== undefined && <span className="font-mono text-meta text-ink">{detail}</span>}
      {detail !== undefined && handles !== '' && ' '}
      {handles !== '' && <span className="font-mono text-meta text-ink-dim">{handles}</span>}
      {entry.reason != null && (
        <span className="text-ink-dim">
          {detail === undefined && handles === '' ? '' : ' '}— {entry.reason}
        </span>
      )}
    </>
  );
}

/** About this task: the summary, the description's first paragraph, and the rest it opens. */
function aboutOf(node: EngineNode): PreviewAbout {
  const summary = node.summary?.trim() ?? '';
  const { opening, rest } = splitDescription(node.description);
  return {
    ...(summary === '' ? {} : { summary }),
    ...(opening === undefined
      ? {}
      : {
          opening: (prose) => (
            <MarkdownBody breaks size={prose}>
              {opening}
            </MarkdownBody>
          ),
        }),
    ...(rest === undefined ? {} : { rest: <TaskDescription text={rest} /> }),
  };
}
