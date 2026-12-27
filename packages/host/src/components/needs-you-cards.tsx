import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { nodeQuery } from '../api/node-queries';
import { reviewQuery } from '../api/view-queries';
import { changeLink, deliveryLink, nodeLink } from '../lib/record-url';
import { hasUnsentReply, keptReply } from '../lib/reply-drafts';
import { STATE_MARKS } from '../lib/state-marks';
import type { StateMark as StateMarkValue } from '../lib/state-marks';
import { relativeTime } from '../lib/time';
import { useMarkOpened } from '../lib/use-mark-opened';
import { markState, useOpenerPath } from '../lib/walkthrough-mark';
import { entryName } from './decisions-entry';
import { LinkifiedText } from './linkified-text';
import { taskWhy } from './needs-you-deck-model';
import type {
  NeedsYouCard,
  NeedsYouFact,
  NeedsYouLead,
  NeedsYouOpen,
} from './needs-you-deck-model';
import type { CardAction, CardWrite } from './patterns/feed/card-actions';
import type { DeckCardContent } from './patterns/feed/deck';
import type { FeedLink } from './patterns/feed/link';
import { PreviewRelation } from './patterns/feed/preview-panel';
import type { Preview } from './patterns/feed/preview-panel';
import { leadRuns } from './record-runs';
import { taskRecord } from './task-preview-record';
import { TaskReplyButton, TaskReplyField } from './task-reply';
import type { ReplyTask, ShownReply } from './task-reply';
import { StateBadge, StatusBadge } from './ui/status-badge';

/*
 * The needs-you cards as the console draws and acts on them: their leads, content, previews, and
 * actions, for both surfaces that show them, the Needs you deck and the Needs
 * you page. A walkthrough's navigation, _Review N decisions_ and a question's
 * _Answer…_, carries its mark, Clear stop reports its write, and _Reply…_ on a
 * task blocked on you opens the preview, which holds the reply.
 */

/** The cards' one write: Clear stop. */
export type NeedsYouWrites = {
  /**
   * Clears a delivery's stop and wakes its thread. Resolves once the write
   * and its refetch have landed; rejects when it is refused, its toast shown.
   */
  clearStop: (delivery: string) => Promise<unknown>;
};

/** A violet lead's mark: Stopped's violet bars, else the solid Needs you mark (a set of decisions, a question, a guidance change). */
export function attentionMark(word: string): StateMarkValue {
  return word === 'Stopped' ? STATE_MARKS.delivery.stopped : STATE_MARKS.signal['needs-you'];
}

/** A violet mark and a word: the lead of a stopped delivery, a set of decisions, a question, or a guidance change. */
export function AttentionLead({ word }: { word: string }) {
  return <StateBadge mark={attentionMark(word)} label={word} className="whitespace-normal" />;
}

function leadOf(lead: NeedsYouLead): ReactNode {
  return lead.kind === 'attention' ? (
    <AttentionLead word={lead.word} />
  ) : (
    <StatusBadge status={lead.status} />
  );
}

/** Where a card's Open leads: its task's, delivery's, guidance change's, or project's page. */
export function openLink(open: NeedsYouOpen): FeedLink {
  switch (open.kind) {
    case 'change': {
      return changeLink(open.id);
    }
    case 'delivery': {
      return deliveryLink(open.id);
    }
    case 'project': {
      return { params: { key: open.key }, to: '/p/$key' };
    }
    case 'task': {
      return nodeLink(open.id);
    }
    default: {
      const unexpected: never = open;
      return unexpected;
    }
  }
}

function factValue(fact: NeedsYouFact): ReactNode {
  if ('text' in fact) {
    return fact.text;
  }
  if ('parent' in fact) {
    return <ParentRelation id={fact.parent} task={fact.task} />;
  }
  return fact.ids.map((id) => <PreviewRelation key={id} id={id} />);
}

/**
 * A task's parent: its ID then its title, both from the task's record, which
 * the preview has read before it shows its facts, so a task moved since the
 * feed row was read never pairs the row's parent ID with the record's parent
 * title. Before the record is read, the row's ID alone. It reads the cache alone.
 */
function ParentRelation({ id, task }: { id: string; task: string }) {
  const home = useQuery({ ...nodeQuery(task), enabled: false }).data?.home;
  if (home?.parentId == null) {
    return <PreviewRelation id={id} />;
  }
  return (
    <PreviewRelation
      id={home.parentId}
      {...(home.parentTitle == null ? {} : { title: home.parentTitle })}
    />
  );
}

/** A card's feed-card content: its lead, ID, project, age, title, and detail with the words it opens with. */
export function needsYouContent(card: NeedsYouCard): DeckCardContent {
  return {
    age: relativeTime(card.at),
    detail: card.detail,
    detailLead: leadRuns(card.detailLead),
    id: card.id,
    lead: leadOf(card.lead),
    project: card.project,
    title: card.title,
  };
}

/**
 * Marks a stopped delivery's, a guidance change's, or a bundle's inbox entry read
 * while its preview shows, from the review read the card came from; a bundle
 * covers the decisions the card holds. It draws nothing. A task's preview marks
 * through its record.
 */
function MarkPreviewOpened({ card }: { card: NeedsYouCard }) {
  const review = useQuery({ ...reviewQuery(), enabled: false });
  // A stop's detail is its reason; a guidance change waits on a ruling, which gives no words.
  const waits = card.preview.open.kind === 'delivery' ? (card.detail ?? null) : null;
  useMarkOpened(
    card.action?.kind === 'review'
      ? { decisions: card.members, subject: card.id }
      : { says: { reason: waits }, subject: card.id },
    [review],
  );
  return null;
}

/** The reason a task blocked on you waits with, or waited with once cleared elsewhere, its links live. */
export function blockedReason({ reason }: Pick<ReplyTask, 'reason'>, waits = true): ReactNode {
  return (
    <>
      <b>{waits ? taskWhy('blocked') : 'Was blocked on you.'}</b>
      {reason !== '' && (
        <>
          {' '}
          <LinkifiedText block>{reason}</LinkifiedText>
        </>
      )}
    </>
  );
}

/** A task's reply for its preview, which stays open while it holds words nobody has sent. */
function previewReply(shown: ShownReply): Pick<Preview, 'reply' | 'stays'> {
  return {
    reply: {
      button: (
        <TaskReplyButton
          {...shown}
          className="max-md:h-auto max-md:min-h-11 max-md:px-3 max-md:py-2.5"
        />
      ),
      field: <TaskReplyField {...shown} />,
    },
    stays: hasUnsentReply(shown.task.id),
  };
}

/**
 * The preview of a task that holds words for a request it no longer waits
 * with, or nothing. `waits` is the reason it is blocked with now, if it is, and
 * `hides` whether something else it waits on stands behind.
 */
function keptPreview(
  id: string,
  waits: string | undefined,
  hides = true,
): Omit<Preview, 'action'> | undefined {
  const kept = keptReply(id, waits);
  if (kept === undefined) {
    return undefined;
  }
  const task = { ...kept, id };
  return {
    id,
    lead: null,
    open: nodeLink(id),
    reason: blockedReason(task, false),
    record: taskRecord(id, { text: kept.reason }),
    title: kept.title,
    ...previewReply({ answers: false, hides, task }),
  };
}

/**
 * A stand-in card's preview while its task holds unsent words, or nothing. The
 * read behind it and the one it waits for can each be the older, so a blocked
 * task's words can still be sent: the host refuses them if they answer a
 * request that is gone, and they stay.
 */
function standInReply(card: NeedsYouCard): Omit<Preview, 'action'> | undefined {
  if (card.lead.kind !== 'status') {
    return keptPreview(card.key, undefined);
  }
  // An inbox row says what its task waits with; the Work tab's stand-in does not.
  const waits = card.preview.reason.text;
  const kept = waits === undefined ? undefined : keptPreview(card.key, waits);
  const typed = keptReply(card.key, undefined);
  if (kept !== undefined || typed === undefined) {
    return kept;
  }
  const task = { ...typed, id: card.key };
  return {
    ...needsYouPreview(card),
    ...previewReply({ answers: true, task }),
    reason: blockedReason(task),
  };
}

/**
 * The preview a surface shows for `key`: its card's, unless the task holds
 * words for a request it no longer waits with, which stay in view until they
 * are discarded, whether the card has left or now asks something else.
 */
export function shownPreview(
  key: string,
  card: NeedsYouCard | undefined,
): Omit<Preview, 'action'> | undefined {
  if (card === undefined) {
    return keptPreview(key, undefined, false);
  }
  const { action } = card;
  const kept =
    card.unread === true
      ? standInReply(card)
      : keptPreview(key, action?.kind === 'reply' ? action.task.reason : undefined);
  return kept ?? needsYouPreview(card);
}

/** A card's preview, less the action the surface's card-action hook adds. */
export function needsYouPreview(card: NeedsYouCard): Omit<Preview, 'action'> {
  const { reason, text, facts, open } = card.preview;
  return {
    age: relativeTime(card.at),
    facts: facts.map((fact) => ({ label: fact.label, value: factValue(fact) })),
    id: card.id,
    lead: leadOf(card.lead),
    open: openLink(open),
    project: card.project,
    // A task's card has a reason, which leads its record: each note is an update.
    ...(open.kind === 'task' ? { record: taskRecord(open.id, reason) } : {}),
    ...(card.action?.kind === 'reply'
      ? previewReply({ answers: true, task: card.action.task })
      : {}),
    reason: card.action?.kind === 'reply' ? blockedReason(card.action.task) : saidReason(card),
    text,
    title: card.title,
  };
}

/** Any other card's reason: its opening sentence, if it has one, then its text. */
function saidReason(card: NeedsYouCard): ReactNode {
  const { open, reason } = card.preview;
  return reason.strong === undefined ? (
    <>
      {/* A stand-in's words come from the inbox row, not from the read a mark rests on. */}
      {open.kind !== 'task' && card.unread === undefined && <MarkPreviewOpened card={card} />}
      {reason.text}
    </>
  ) : (
    <>
      <b>{reason.strong}</b>
      {reason.text === undefined ? null : ` ${reason.text}`}
    </>
  );
}

/** Reports a write's progress to the surface: in flight until it lands or is refused. Up next's Start reports through it too (MMR-727). */
export async function settle(work: Promise<unknown>, write: CardWrite): Promise<void> {
  write.start();
  try {
    await work;
  } catch {
    write.refused();
    return;
  }
  write.landed();
}

/**
 * The cards' actions. `namedReturns` puts the MMR-714 return-target attribute
 * on each walkthrough entry's button (a bundle's, and a question's _Answer…_),
 * for a surface that registers no resolver with the opener-focus request (the
 * page's list): a walkthrough's return then finds the button in the document.
 */
export function useNeedsYouActions({
  writes,
  namedReturns = false,
}: {
  writes: NeedsYouWrites;
  namedReturns?: boolean;
}): (card: NeedsYouCard) => CardAction | undefined {
  const navigate = useNavigate();
  const opener = useOpenerPath();

  const actionOf = (card: NeedsYouCard): CardAction | undefined => {
    const { action } = card;
    switch (action?.kind) {
      case undefined: {
        return undefined;
      }
      case 'review': {
        const { set } = action;
        const entry = entryName(set);
        const state = markState({ entry, opener });
        return {
          kind: 'navigate',
          label: action.label,
          name: action.name,
          ...(namedReturns ? { returnTarget: entry } : {}),
          run: () => {
            void (set.kind === 'delivery'
              ? navigate({ ...deliveryLink(set.id), search: { mode: 'decisions' }, state })
              : navigate({
                  params: { key: set.key },
                  search: { mode: 'decisions' },
                  state,
                  to: '/p/$key',
                }));
          },
        };
      }
      case 'clear-stop': {
        return {
          kind: 'write',
          label: action.label,
          name: action.name,
          run: ({ write }) => {
            void settle(writes.clearStop(action.delivery), write);
          },
        };
      }
      case 'answer': {
        // A question's walkthrough returns to its Answer…, named by its task's ID (MMR-958).
        const entry = action.task;
        const state = markState({ entry, opener });
        return {
          kind: 'navigate',
          label: action.label,
          name: action.name,
          ...(namedReturns ? { returnTarget: entry } : {}),
          run: () => {
            void navigate({ ...nodeLink(action.task), search: { mode: 'questions' }, state });
          },
        };
      }
      case 'reply': {
        return { kind: 'preview', label: action.label, name: action.name };
      }
      default: {
        const unexpected: never = action;
        return unexpected;
      }
    }
  };

  return actionOf;
}
