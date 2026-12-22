import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode, Ref } from 'react';

import { cn } from '../../../lib/cn';
import type { FeedLink } from './link';

/** Where a card's ID leads, and its accessible name: its preview's Open's ("Open LM-708"). */
export type RecordLink = { to: FeedLink; name?: string };

/**
 * A card's ID as the link to its record. It
 * reads as the plain ID until its card (`group/card`) is under the pointer or
 * holds keyboard focus, then takes the link look. It sets the status line's
 * 20 line on itself, and its ::after is the 36 tall target, 8 past that line
 * above and below and 4 past each end, stacked
 * above the card's stretched target. The ring on `:focus-visible` is the
 * preview title's, around the ID itself.
 *
 * A desktop table row (`FeedTableRow`) is a `group/card` too, so the ID in
 * its first column reads and behaves the same.
 *
 * Its name comes through `aria-labelledby` from a hidden span, not
 * `aria-label`: a description skips a descendant's labelledby (accname 1.2,
 * step 2B) but reads its aria-label, so the card's stretched target, which
 * the status line describes, still hears the plain ID.
 */
export function RecordIdLink({
  recordId,
  link,
  ref,
  onClick,
  onDoubleClick,
  onKeyDown,
}: {
  recordId: string;
  link: RecordLink;
  ref?: Ref<HTMLAnchorElement>;
  /** A press's own handling before the link's; preventing its default keeps the link from navigating. */
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** A double press, which a table row takes to open its record. */
  onDoubleClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** A key on the link before its own handling: a table row's ↑ and ↓. */
  onKeyDown?: (event: KeyboardEvent<HTMLAnchorElement>) => void;
}) {
  const nameId = useId();
  return (
    <>
      <Link
        {...link.to}
        ref={ref}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onKeyDown={onKeyDown}
        aria-labelledby={link.name === undefined ? undefined : nameId}
        data-slot="feed-card-id"
        className="relative z-10 rounded font-mono leading-5 whitespace-nowrap underline-offset-3 outline-none group-hover/card:text-accent-foreground group-hover/card:underline group-has-focus-visible/card:text-accent-foreground group-has-focus-visible/card:underline after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent"
      >
        {recordId}
      </Link>
      {link.name !== undefined && (
        <span id={nameId} hidden>
          {link.name}
        </span>
      )}
    </>
  );
}

/**
 * A card's status line, shared with its preview's header and a record's
 * header: the lead, the record's ID in mono, an optional project name, and
 * the age at the right of the first line. A long project name wraps rather
 * than run past the card. A record header passes `type`, which puts a
 * hairline after the lead and the record's type before its ID ("● Ready | Task MMR-726"). A
 * feed card passes `recordLink` from 768
 * up, which makes the ID the link to its record (MMR-873).
 */
/** A feed card's own handling of its ID link: its presses, and a ref to pass a press on to it. */
export type RecordLinkHandlers = Pick<
  Parameters<typeof RecordIdLink>[0],
  'ref' | 'onClick' | 'onDoubleClick'
>;

export function FeedStatusLine({
  id,
  lead,
  type,
  recordId,
  recordLink,
  recordLinkHandlers,
  project,
  ownLineProject = false,
  age,
  className,
}: {
  /** The element id, so a control can be described by the line. */
  id?: string;
  lead: ReactNode;
  /** The record's type in words ("Task", "Project"), after a hairline. */
  type?: string;
  recordId?: string;
  /** Makes the ID a link to the record; only a feed card, inside its `group/card`, sets it. */
  recordLink?: RecordLink;
  /** The card's handling of the ID link's presses (from 1024, MMR-980). */
  recordLinkHandlers?: RecordLinkHandlers;
  /**
   * What follows the ID: the project's name where the card's feed spans
   * projects (the Needs you deck), or where a seed was filed from (MMR-725).
   */
  project?: ReactNode;
  /** Below 768 the project takes a second line of its own, beside a card's Dismiss. */
  ownLineProject?: boolean;
  age?: string;
  className?: string;
}) {
  return (
    <div id={id} className={cn('flex items-start gap-2 text-meta text-ink-dim', className)}>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 wrap-anywhere">
        {lead}
        {/* Spaces between the parts: flex gaps set them apart on screen, the
            spaces keep them apart in an accessible description. */}{' '}
        {type !== undefined && (
          <>
            <span aria-hidden className="h-3.5 w-px shrink-0 bg-line-bright" />{' '}
            <span className="whitespace-nowrap">{type}</span>{' '}
          </>
        )}
        {recordId !== undefined &&
          (recordLink === undefined ? (
            <span className="font-mono whitespace-nowrap">{recordId}</span>
          ) : (
            <RecordIdLink recordId={recordId} link={recordLink} {...recordLinkHandlers} />
          ))}{' '}
        {project !== undefined && (
          <span className={cn(ownLineProject && 'max-md:basis-full')}>{project}</span>
        )}
      </span>{' '}
      {age !== undefined && <span className="shrink-0 whitespace-nowrap">{age}</span>}
    </div>
  );
}
