/**
 * The **Inbox kind** vocabulary and the table of what each kind does. A kind is
 * derived from board facts, never stored on a record; the table is the one place
 * its clearing and default badge and push settings are written down. Its `order`
 * repeats the kind's position in `INBOX_KIND_VALUES`.
 */

/** Every inbox kind, heaviest first: the order entries sort in. */
export const INBOX_KIND_VALUES = [
  'blocked_holding',
  'blocked',
  'delivery_stopped',
  'decisions_milestone',
  'decisions',
  'guidance_change',
  'needs_answers',
  'brief',
] as const;
export type InboxKind = (typeof INBOX_KIND_VALUES)[number];

/**
 * How an entry leaves the inbox: a `persistent` entry stays until its state stops
 * holding (or the operator dismisses it); a `read` entry clears when opened.
 */
export type InboxClearing = 'persistent' | 'read';

export type InboxKindSpec = {
  /** Position in the sort; lower sorts first. */
  order: number;
  clearing: InboxClearing;
  /** Whether an unread entry counts toward the app badge by default. */
  badge: boolean;
  /** Whether a new entry notifies outside the app by default. */
  push: boolean;
};

export const INBOX_KINDS: Readonly<Record<InboxKind, InboxKindSpec>> = {
  blocked: { badge: true, clearing: 'read', order: 1, push: false },
  blocked_holding: { badge: true, clearing: 'persistent', order: 0, push: true },
  brief: { badge: false, clearing: 'read', order: 7, push: false },
  decisions: { badge: true, clearing: 'read', order: 4, push: false },
  decisions_milestone: { badge: true, clearing: 'persistent', order: 3, push: true },
  delivery_stopped: { badge: true, clearing: 'persistent', order: 2, push: true },
  guidance_change: { badge: true, clearing: 'persistent', order: 5, push: false },
  needs_answers: { badge: false, clearing: 'read', order: 6, push: false },
};
