import type { InboxPageRow } from '../api/view-queries';
import { guidanceChangeRuling, inboxWords } from '../lib/inbox-words';
import { entryName } from './decisions-entry';
import type { EntrySet } from './decisions-entry';
import { bundleReason, GUIDANCE_CHANGE_REASON, stopReason, taskWhy } from './needs-you-deck-model';
import type { NeedsYouCard } from './needs-you-deck-model';

/*
 * An inbox entry and its card in the needs-you set: the key both share, and the
 * card an entry's own row can fill until the review read brings the real one.
 */

/** The bundle a decisions entry holds: its delivery's, or its project's decisions without one. */
const setOf = ({ project, subject }: InboxPageRow): EntrySet =>
  subject === project ? { key: project, kind: 'project' } : { id: subject, kind: 'delivery' };

/**
 * An entry's identity in a list: its needs-you card's key, or a brief's id. A
 * record keeps it from one entry to its next, as when a task grows heavier.
 */
export function inboxEntryKey(row: InboxPageRow): string {
  return row.kind === 'decisions' || row.kind === 'decisions_milestone'
    ? entryName(setOf(row))
    : row.subject;
}

/**
 * The card an entry's row can say by itself, while the review read has none
 * for it: its lead, title, age, and why it is here, with no facts and no
 * action, which that read brings. A brief is not in the needs-you set.
 */
export function unreadEntryCard(row: InboxPageRow): NeedsYouCard | undefined {
  const base = {
    at: row.started_at,
    id: row.subject,
    key: inboxEntryKey(row),
    project: row.project_name,
    projectKey: row.project,
    title: inboxWords(row).title,
    unread: true,
  } as const;
  const record = { ...base, members: [row.subject], records: 1 };
  switch (row.kind) {
    case 'blocked_holding':
    case 'blocked':
    case 'needs_answers': {
      const asks = row.kind === 'needs_answers';
      const said = row.reason?.trim() ?? '';
      return {
        ...record,
        lead: asks
          ? { kind: 'attention', word: 'Question' }
          : { kind: 'status', status: 'blocked' },
        preview: {
          facts: [],
          open: { id: row.subject, kind: 'task' },
          reason: {
            strong: taskWhy(asks ? 'needs_answers' : 'blocked'),
            ...(said === '' ? {} : { text: said }),
          },
        },
      };
    }
    case 'delivery_stopped': {
      return {
        ...record,
        lead: { kind: 'attention', word: 'Stopped' },
        preview: {
          facts: [],
          open: { id: row.subject, kind: 'delivery' },
          ...stopReason(row.reason ?? null),
        },
      };
    }
    case 'decisions_milestone':
    case 'decisions': {
      const members = row.decisions ?? [];
      const set = setOf(row);
      return {
        ...base,
        lead: { kind: 'attention', word: 'Decisions' },
        members,
        preview: { facts: [], open: set, reason: { text: bundleReason(set, members.length) } },
        records: members.length,
      };
    }
    case 'guidance_change': {
      return {
        ...record,
        lead: { kind: 'attention', word: 'Your call' },
        preview: {
          facts: [],
          open: { key: row.project, kind: 'project' },
          reason: { text: GUIDANCE_CHANGE_REASON },
          text: guidanceChangeRuling(row.subject),
        },
      };
    }
    case 'brief': {
      return undefined;
    }
    default: {
      const unexpected: never = row.kind;
      return unexpected;
    }
  }
}
