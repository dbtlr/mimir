import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../../lib/cn';
import { cardVariants } from '../../ui/card';
import { useDrawerSide } from '../../ui/drawer';
import { Skeleton } from '../../ui/skeleton';
import { ignoreHeldEnter, useDeliberateOpen } from './deliberate-open';
import { DetailText } from './detail-text';
import { DismissButton } from './dismiss';
import type { FeedDismiss } from './dismiss';
import { useCardPreview } from './feed-preview';
import type { FeedLink } from './link';
import { FeedStatusLine } from './status-line';

/**
 * The stretched target's classes. The ring is drawn on the stretched overlay,
 * so it rings the whole card. `outline-none` sets the outline style the overlay
 * inherits, so the overlay sets its own style back to solid.
 */
const TARGET_CLASS =
  "cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-[10px] after:content-[''] focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-solid focus-visible:after:outline-accent";

/**
 * A feed card: a status line, the
 * title, an optional detail line, an optional chip row, and at most one button,
 * with a run's Stop after it on a desktop Work Needs you card.
 * The whole card is one button that opens the card's preview: the title's
 * button stretches over the card, so a tap anywhere on it, beside the button
 * too, opens the preview. The card's own button is stacked over that target as
 * its own target. A card sits inside a `FeedPreview`, which holds which card is
 * selected. From 768 up the ID in its status line is a link to where its
 * preview's Open leads (MMR-873 refinement), stacked above the stretched
 * target and first in the card's tab order. From 1024 a press previews and a
 * double press or Enter opens the record (`useDeliberateOpen`, MMR-980).
 *
 * An inbox entry's card (MMR-1124) carries a `dismiss` at the top right, stacked over
 * the stretched target as its own target and last in the card's tab order. The status line keeps
 * clear of it, and on a phone the project's name takes a line of its own. An
 * entry with no preview, a brief's, leads `to` its page instead: its title is
 * a link stretched over the card.
 *
 * `lead` is what the item is, from the feature: a task's status badge, or the
 * word _Decisions_ after an attention dot. The target's accessible description
 * is the status line and the chip row, so a screen reader hears the status with
 * the title.
 */
export function FeedCard({
  previewKey,
  lead,
  id,
  project,
  age,
  title,
  detail,
  detailLead,
  detailLoading = false,
  chips,
  action,
  dismiss,
  to,
  cold = false,
}: {
  /** The key the card's `FeedPreview` asks its preview for. */
  previewKey: string;
  lead: ReactNode;
  /** The record's ID, set in mono after the lead. */
  id?: string;
  /**
   * What follows the ID: the project's name where the feed spans projects (the
   * Needs you deck, MMR-721), or a seed's origin ("from FLT", MMR-725).
   */
  project?: ReactNode;
  /** How long ago the item last moved ("50m"), at the right of the first line. */
  age?: string;
  title: string;
  /** One line of context, two lines at most. */
  detail?: ReactNode;
  /** The words the detail opens with, bold in ink-bright ("Holding up 3 tasks."), a record's ID in mono. */
  detailLead?: ReactNode;
  /**
   * The detail line is still loading (MMR-992): a line Skeleton 12 tall in its
   * 20 line, in place of `detail`.
   */
  detailLoading?: boolean;
  /** The row chips (size, grooming, stale), in their own row under the title. */
  chips?: ReactNode;
  /**
   * The card's one button, passed itself rather than wrapped, so the card can
   * size it; a Needs you card carrying a run passes its Stop after it, 8 apart.
   */
  action?: ReactNode;
  /** An inbox entry's Dismiss, at the card's top right. */
  dismiss?: FeedDismiss;
  /** The page the card opens in place of a preview: a brief's own page. */
  to?: FeedLink;
  /** A card set back, its title demoted to ink-dim: a going-cold task or a settled seed (MMR-725). */
  cold?: boolean;
}) {
  const statusId = useId();
  const chipsId = useId();
  const { selected, open, link } = useCardPreview(previewKey);
  // From 768 up the ID is the link to the record; below it, plain text (MMR-873).
  const linksId = useDrawerSide() === 'right';
  const deliberate = useDeliberateOpen(linksId ? link?.to : undefined, open);
  const hasDetail = detail !== undefined || detailLead !== undefined;
  // A slot given `false` or `null` (`chips={stale && <StaleBadge />}`) is empty.
  const hasChips = chips !== undefined && chips !== null && chips !== false;
  const hasAction = action !== undefined && action !== null && action !== false;
  const describedBy = hasChips ? `${statusId} ${chipsId}` : statusId;
  return (
    <article
      data-slot="feed-card"
      data-selected={selected ? '' : undefined}
      className={cn(
        cardVariants(),
        'group/card relative flex flex-col px-4 pt-3 pb-4 transition-colors hover:border-line-bright',
        // The selected card: a 7% accent wash mixed into the card's fill and the full accent edge.
        'data-selected:border-accent data-selected:bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-well-850))] data-selected:hover:border-accent',
      )}
    >
      <FeedStatusLine
        id={statusId}
        lead={lead}
        recordId={id}
        recordLink={linksId ? link : undefined}
        recordLinkHandlers={deliberate.idLink}
        project={project}
        age={age}
        // Beside a Dismiss the line ends clear of its target, and on a phone the title
        // starts under it: 12 below the line in place of 8.
        ownLineProject={dismiss !== undefined}
        className={dismiss === undefined ? 'mb-2' : 'mb-3 pr-8 md:mb-2 md:pr-7'}
      />
      <h3
        className={cn(
          'm-0 text-title font-medium text-pretty wrap-anywhere',
          cold ? 'text-ink-dim' : 'text-ink-bright',
        )}
      >
        {to === undefined ? (
          <button
            type="button"
            data-slot="feed-card-target"
            aria-haspopup="dialog"
            aria-expanded={selected}
            aria-describedby={describedBy}
            onClick={deliberate.handleTargetClick}
            onKeyDown={deliberate.handleTargetKeyDown}
            className={TARGET_CLASS}
          >
            {title}
          </button>
        ) : (
          <Link
            {...to}
            data-slot="feed-card-target"
            aria-describedby={describedBy}
            // The browser's own link drag would end the deck's.
            draggable={false}
            onKeyDown={ignoreHeldEnter}
            className={TARGET_CLASS}
          >
            {title}
          </Link>
        )}
      </h3>
      {detailLoading ? (
        <div data-slot="feed-card-detail-loading" className="mt-1 flex h-5 items-center">
          <Skeleton variant="line" className="h-3 w-[70%]" />
          <span className="sr-only">Loading details</span>
        </div>
      ) : (
        hasDetail && (
          <p className="mt-1 mb-0 line-clamp-2 text-meta text-ink-dim wrap-anywhere">
            <DetailText lead={detailLead}>{detail}</DetailText>
          </p>
        )
      )}
      {hasChips && (
        <div id={chipsId} className="flex flex-wrap gap-1 pt-2">
          {chips}
        </div>
      )}
      {hasAction && (
        // The button is held to the card's bottom, so in a grid row of unequal
        // cards the buttons line up. Only the button takes pointer events above
        // the stretched target, so a tap beside it still opens the preview.
        // The card holds the button at 44 on a phone and 36 on desktop, whatever
        // size the caller's button sets. On the selected card's wash an outline
        // button's ink-faint edge falls under 3:1, so it steps up to ink-dim; a
        // destructive button (a scoped Now card's Stop) keeps its red hairline,
        // and a disabled one keeps its faded edge (DESIGN.md, Color roles).
        <div
          data-slot="feed-card-action"
          className="pointer-events-none relative mt-auto flex gap-2 pt-3 *:pointer-events-auto *:relative *:z-10 *:min-h-11 group-data-selected/card:*:not-data-[variant=destructiveOutline]:not-aria-disabled:not-disabled:inset-ring-ink-dim md:*:min-h-9"
        >
          {action}
        </div>
      )}
      {dismiss !== undefined && (
        // Centred on the status line, 22 below the card's edge, its glyph on the card's 16 side padding.
        <DismissButton
          title={title}
          dismiss={dismiss}
          className="top-0 right-0.5 md:top-1 md:right-1.5"
        />
      )}
    </article>
  );
}
