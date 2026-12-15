import { Link } from '@tanstack/react-router';
import { useMemo, useRef } from 'react';
import type { ReactNode } from 'react';

import type { ReviewReport } from '../api/view-queries';
import { cn } from '../lib/cn';
import { useBrowserOnline } from '../lib/connectivity';
import { nodeLink } from '../lib/record-url';
import { scopeCards } from '../lib/scoped-work';
import { useReturnTargetResolver } from '../lib/walkthrough-mark';
import { needsYouContent, needsYouPreview, useNeedsYouActions } from './needs-you-cards';
import type { NeedsYouWrites } from './needs-you-cards';
import { needsYouCards, unshownItems, withKnownTasks } from './needs-you-deck-model';
import type { NeedsYouCard } from './needs-you-deck-model';
import { FeedDeck } from './patterns/feed/deck';
import type { DeckCard, DeckCardContent, FeedDeckHandle } from './patterns/feed/deck';
import type { FeedLink } from './patterns/feed/link';
import { actionButtonVariants } from './ui/action-button';

/*
 * The Needs you deck over the review report (ADR 0019, MMR-721 refinement):
 * the cards `needsYouCards` maps, drawn and acted on as `needs-you-cards.tsx`
 * maps them, and the walkthrough's return. Its write comes in through
 * `writes`, so /kit and the Chromium harness run it without the console's
 * server functions; `NeedsYouDeck` (needs-you-deck.tsx) passes the console's own.
 */

/** A run on a task's card: the task it grooms, its facts, and its Stop, when it can be stopped. */
export type DeckRun = { task: string; detail: ReactNode; control: ReactNode };

type NeedsYouRow = ReviewReport['needsYou'][number]['rows'][number];

/**
 * The needs-you rows a page's own read lists (a Work tab's, MMR-992), whose
 * tasks keep a card while the review read has none for them: their details
 * loading, or once the details cannot come (`failed`: the review read failed,
 * or the work read failed to refresh past a report without them; or offline,
 * with no read in flight), a line that sends to the task and one Try again
 * above the cards that reads again (`retry`, held while `retrying`).
 */
export type KnownNeedsYou = {
  rows: readonly NeedsYouRow[];
  failed: boolean;
  retrying: boolean;
  retry: () => void;
};

/** The cards the deck shows: the report's, kept to the scope, then the known tasks none of them holds. */
export function deckCardsOf({
  report,
  scope,
  known,
}: {
  report: ReviewReport | undefined;
  scope?: readonly string[] | undefined;
  known?: readonly NeedsYouRow[] | undefined;
}): NeedsYouCard[] {
  const cards = report === undefined ? [] : needsYouCards(report);
  const scoped = scope === undefined ? cards : scopeCards(cards, scope);
  return known === undefined ? scoped : withKnownTasks(scoped, known);
}

/** A known card's Open: the card's one button, a link to the task's page that works offline too. */
function OpenTask({ id }: { id: string }) {
  return (
    <Link
      {...nodeLink(id)}
      aria-label={`Open ${id}`}
      className={cn(actionButtonVariants({ size: 'form', variant: 'formOutline' }), 'gap-1 md:h-9')}
    >
      Open
      <span className="font-mono font-medium [font-size-adjust:var(--mono-adjust)]">{id}</span>
    </Link>
  );
}

/** Where a failed read leaves a known card's details: on the task's page. */
function unreadDetail(card: NeedsYouCard): string {
  return card.lead.kind === 'attention'
    ? 'Open the task to see its question.'
    : 'Open the task to see why it’s blocked.';
}

/**
 * The one line over the known cards once the review read failed: what failed
 * and Try again, a text button whose hit area is 44 tall on a phone and 36 from
 * 768 around its 20 line. It is held, `aria-disabled` and still focused, while
 * it reads and while offline. Beside a decision or a stopped delivery no card
 * shows, what failed is all that needs you, not the tasks' details alone.
 */
function DetailsFailed({
  retry,
  retrying,
  held,
  unshown,
}: {
  retry: () => void;
  retrying: boolean;
  held: boolean;
  unshown: boolean;
}) {
  const failure = unshown ? 'Couldn’t load what needs you.' : 'Couldn’t load task details.';
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-3 text-meta">
      <span className={retrying ? 'text-ink-dim' : 'text-state-red'}>
        {retrying ? 'Loading details' : failure}
      </span>
      <button
        type="button"
        aria-disabled={held ? true : undefined}
        onClick={() => {
          if (!held) {
            retry();
          }
        }}
        className={cn(
          'relative rounded-sm font-medium text-accent-foreground underline underline-offset-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent aria-disabled:cursor-default aria-disabled:text-ink-dim aria-disabled:no-underline',
          "after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[''] md:after:-inset-y-2",
        )}
      >
        Try again
      </button>
    </p>
  );
}

/**
 * Where focus on a run's Stop goes once the Stop has left with its card: the
 * same run's Stop wherever it now shows, as in Now once the question is
 * answered elsewhere (MMR-1019), or null when that run shows no Stop.
 */
function movedRunStop(lost: Element): HTMLElement | null {
  const task = lost.getAttribute('data-run-stop');
  const run = lost.getAttribute('data-run-id');
  if (task === null || run === null) {
    return null;
  }
  return document.querySelector<HTMLElement>(
    `[data-run-stop="${CSS.escape(task)}"][data-run-id="${CSS.escape(run)}"]`,
  );
}

/** A known card's content: its detail loading, or once the read failed, where to find it. */
function unreadContent(card: NeedsYouCard, failed: boolean): DeckCardContent {
  const content = needsYouContent(card);
  return failed ? { ...content, detail: unreadDetail(card) } : { ...content, detailLoading: true };
}

export function NeedsYouDeckView({
  report,
  writes,
  offline = false,
  seeAll,
  countItems = false,
  scope,
  known,
  quiet = 'Nothing needs you.',
  run,
  className,
}: {
  /** The review report, or undefined until it lands; with `known`, its tasks show meanwhile. */
  report: ReviewReport | undefined;
  writes: NeedsYouWrites;
  offline?: boolean;
  seeAll?: FeedLink;
  /** The head counts the set's records beside the cards, as the top-bar alert counts them (Home, MMR-722). */
  countItems?: boolean;
  /**
   * Keep the cards that hold one of these records, a scoped page's needs-you
   * set by ID (MMR-727); a bundle shows whole when any of its decisions is here.
   */
  scope?: readonly string[];
  /** The tasks a page's own read lists as needing you, kept on cards while the report has none for them. */
  known?: KnownNeedsYou;
  /** The line that takes the deck's place when it has no card. */
  quiet?: string;
  /**
   * A running agent's run that rides on its task's card (desktop Work, ADR
   * 0050's MMR-977 refinement): its facts take the detail line and its Stop
   * follows the card's button, as on a Now card.
   */
  run?: DeckRun;
  className?: string;
}) {
  const cards = useMemo(
    () => deckCardsOf({ known: known?.rows, report, scope }),
    [known?.rows, report, scope],
  );
  const online = useBrowserOnline();
  // Offline, a review read not in flight waits for the network, so the details are unavailable, not loading.
  const failed = known !== undefined && (known.failed || (!online && !known.retrying));
  // Beside a row no card shows, the head counts every record, not the cards alone.
  const unshown = known === undefined ? undefined : unshownItems(cards, known.rows);
  const deck = useRef<FeedDeckHandle>(null);
  const actionOf = useNeedsYouActions({ writes });

  // A walkthrough's return asks the deck for its entry's card, a bundle or a question named by
  // its task's ID, before it queries the page. The shell asks while React is still committing
  // the page, so the turn, which renders at once, waits a microtask, and answers with whether
  // the deck held the card.
  const entries = useMemo(
    () =>
      new Set(
        cards
          .filter((card) => card.action?.kind === 'review' || card.action?.kind === 'answer')
          .map((card) => card.key),
      ),
    [cards],
  );
  const turnAfterCommit = async (entry: string): Promise<boolean> => {
    await Promise.resolve();
    return deck.current?.turnTo(entry) ?? false;
  };
  useReturnTargetResolver((entry) => (entries.has(entry) ? turnAfterCommit(entry) : false));

  const deckCards: DeckCard[] = cards.map((card) => {
    const content = card.unread === true ? unreadContent(card, failed) : needsYouContent(card);
    const carries = run !== undefined && card.preview.open.kind === 'task' && card.key === run.task;
    // A known card's one button is Open; a run's Stop follows it, as it follows a card's action.
    const open = card.unread === true ? <OpenTask id={card.id} /> : undefined;
    const control = carries ? (
      <>
        {open}
        {run.control}
      </>
    ) : (
      open
    );
    return {
      action: actionOf(card),
      card: carries ? { ...content, detail: run.detail, detailLoading: false } : content,
      ...(control === undefined ? {} : { control }),
      key: card.key,
      previewKey: card.key,
    };
  });
  const notice =
    known !== undefined && failed && cards.some((card) => card.unread === true) ? (
      <DetailsFailed
        retry={known.retry}
        retrying={known.retrying}
        held={known.retrying || offline || !online}
        unshown={unshown !== undefined}
      />
    ) : undefined;
  const previews = new Map(cards.map((card) => [card.key, card]));

  return (
    <FeedDeck
      ref={deck}
      title="Needs you"
      seeAll={seeAll}
      cards={deckCards}
      items={countItems && report !== undefined ? report.queue.length : unshown}
      preview={(key) => {
        const card = previews.get(key);
        return card === undefined ? undefined : needsYouPreview(card);
      }}
      quiet={quiet}
      offline={offline}
      notice={notice}
      landing={movedRunStop}
      className={className}
    />
  );
}
