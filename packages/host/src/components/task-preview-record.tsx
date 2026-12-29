import type { EngineNode } from '@mimir/contract';
import { useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { annotationsQuery, nodeQuery } from '../api/node-queries';
import { plainText, previewEntries, splitDescription } from '../lib/preview-text';
import { ago, relativeTime } from '../lib/time';
import { buildFeed, transitionParts } from '../lib/timeline';
import type { AssignmentSide, FeedItem, SessionHandle } from '../lib/timeline';
import { taskWords, useMarkOpened } from '../lib/use-mark-opened';
import type { OpenedWords } from '../lib/use-mark-opened';
import { MarkdownBody } from './markdown-body';
import { keyEntries } from './node-timeline';
import type {
  PreviewAbout,
  PreviewRecord,
  PreviewRecordRead,
  PreviewUpdate,
} from './patterns/feed/preview-panel';
import { SessionHandles, SessionReassignment } from './session-handle';

/*
 * A task card's preview reads its record with
 * the record page's own queries, so the preview and the page share one cache
 * entry and Open lands on a page already loaded. The preview panel reads no
 * data: this read hands it the record's blocks and the read's state. It runs
 * only while a preview or the inspector shows the task, so it marks the task's
 * inbox entry read.
 */

/** The reason that leads a needs-you card's preview: the text after its opening sentence, if any. */
type LeadingReason = { text?: string };

/**
 * The read for a task's preview. `reason` is given when the card has one (a
 * needs-you card), which leads the preview: every note is then an update, and
 * an update that repeats the reason's text shows its label alone.
 */
export function taskRecord(id: string, reason?: LeadingReason): PreviewRecordRead {
  return (blocks, open) => <TaskRecordRead id={id} reason={reason} blocks={blocks} open={open} />;
}

/** The description that preview shows for a task, or undefined while it shows none of the record. It reads nothing itself. */
export function usePreviewedDescription(id: string): string | null | undefined {
  const node = useQuery({ ...nodeQuery(id), enabled: false }).data;
  const annotations = useQuery({ ...annotationsQuery(id), enabled: false }).data;
  return annotations === undefined ? undefined : node?.description;
}

function TaskRecordRead({
  id,
  reason,
  blocks,
  open,
}: {
  id: string;
  reason: LeadingReason | undefined;
  blocks: (record: PreviewRecord) => ReactNode;
  open: boolean;
}) {
  const node = useQuery(nodeQuery(id));
  const annotations = useQuery(annotationsQuery(id));
  // A record that lands while its preview slides away was never shown.
  const entries =
    node.data === undefined || annotations.data === undefined
      ? undefined
      : previewEntries(buildFeed(node.data.createdAt, node.data.history, annotations.data.items), {
          reasonLeads: reason !== undefined,
        });
  useMarkOpened(
    !open || node.data === undefined || annotations.data === undefined || entries === undefined
      ? undefined
      : {
          says: drawnWords(taskWords(node.data, annotations.data.items), entries, reason),
          subject: id,
        },
    [node, annotations],
  );
  if (node.data !== undefined && entries !== undefined) {
    return blocks(readRecord(node.data, entries, reason));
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

type Entries = ReturnType<typeof previewEntries>;

/** What an entry of the record's timeline says in words: a note's text, or a transition's reason. */
function saidBy(item: FeedItem): string | undefined {
  switch (item.variant) {
    case 'annotation': {
      return item.content;
    }
    case 'transition': {
      return transitionParts(item.entry).reason;
    }
    default: {
      return undefined;
    }
  }
}

/**
 * The words of `words` that the preview draws, in its lead or in an update it
 * shows. Only the newest updates show, so notes added since can leave a
 * block's reason out. A wait that gives no words is said by the status alone.
 */
function drawnWords(
  words: OpenedWords,
  { note, updates }: Entries,
  reason: LeadingReason | undefined,
): OpenedWords {
  const drawn = new Set(
    [reason?.text, note?.content, ...updates.map(saidBy)].map((text) => text?.trim() ?? ''),
  );
  const shown = (text: string | null | undefined) => drawn.has(text?.trim() ?? '') || !text?.trim();
  return Object.fromEntries(Object.entries(words).filter(([, text]) => shown(text)));
}

/** The record's blocks: the note that leads, the earlier updates, and About this task. */
function readRecord(
  node: EngineNode,
  { note, updates }: Entries,
  reason: LeadingReason | undefined,
): PreviewRecord {
  const repeated = reason?.text?.trim() || undefined;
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
    updates: keyEntries(updates).map(({ item, key }) => updateOf(item, key, repeated)),
  };
}

/**
 * One update's line: its time, the record timeline's label for it, and the
 * detail it gives after that label; the label alone when its note's text or
 * its transition's reason is `repeated`, the leading reason's text.
 */
function updateOf(item: FeedItem, key: string, repeated: string | undefined): PreviewUpdate {
  const time = relativeTime(item.at);
  switch (item.variant) {
    case 'created': {
      return { key, label: 'Created', time };
    }
    case 'annotation': {
      const said = plainText(item.content);
      return {
        ...(said === repeated ? {} : { detail: <span className="text-ink">{said}</span> }),
        key,
        label: 'Note',
        time,
      };
    }
    case 'transition': {
      const parts = transitionParts(item.entry);
      const repeats = repeated !== undefined && parts.reason?.trim() === repeated;
      const detail = repeats ? undefined : transitionDetail(parts);
      return {
        ...(detail === undefined ? {} : { detail }),
        key,
        label: parts.label,
        time,
      };
    }
    default: {
      const _exhaustive: never = item;
      return _exhaustive;
    }
  }
}

/** A transition's sessions: a reassignment's two sides, or the sessions it ran under, if any. */
function sessionsOf(
  handles: readonly SessionHandle[],
  reassigned: { from: AssignmentSide; to: AssignmentSide } | undefined,
): ReactNode {
  if (reassigned !== undefined) {
    return <SessionReassignment from={reassigned.from} to={reassigned.to} />;
  }
  return handles.length === 0 ? undefined : <SessionHandles sessions={handles} />;
}

/**
 * What the record timeline shows after a transition's label, on one line: its
 * detail in `ink`, then its session handles (or a reassignment's two sides)
 * and its reason in `ink-dim`.
 */
function transitionDetail({
  detail,
  handles,
  reassigned,
  reason,
}: ReturnType<typeof transitionParts>): ReactNode {
  const sessions = sessionsOf(handles, reassigned);
  if (detail === undefined && sessions === undefined && reason === undefined) {
    return undefined;
  }
  return (
    <>
      {detail !== undefined && <span className="font-mono text-meta text-ink">{detail}</span>}
      {detail !== undefined && sessions !== undefined && ' '}
      {sessions !== undefined && <span className="text-ink-dim">{sessions}</span>}
      {reason !== undefined && (
        <span className="text-ink-dim">
          {detail === undefined && sessions === undefined ? '' : ' '}— {reason}
        </span>
      )}
    </>
  );
}

/**
 * About this task: the summary, the description's opening (its first
 * paragraph), and the rest it opens; a description that holds a definition
 * shows whole, with no rest (`splitDescription`). Both set their headings at
 * the text they head (`previewDescription`). The kit builds its samples' About blocks with it too.
 */
export function aboutOf({
  summary: given,
  description,
}: Pick<EngineNode, 'summary' | 'description'>): PreviewAbout {
  const summary = given?.trim() ?? '';
  const { opening, rest } = splitDescription(description);
  return {
    ...(summary === '' ? {} : { summary }),
    ...(opening === undefined
      ? {}
      : {
          opening: (prose) => (
            <MarkdownBody breaks previewDescription size={prose}>
              {opening}
            </MarkdownBody>
          ),
        }),
    // The Work tab's description body, untrimmed (an indented code block that leads the rest keeps
    // its indent), with the preview's headings in place of the Work tab's ladder.
    ...(rest === undefined
      ? {}
      : {
          rest: (
            <MarkdownBody breaks previewDescription size="body" className="max-w-[70ch]">
              {rest}
            </MarkdownBody>
          ),
        }),
  };
}
