import { Link } from '@tanstack/react-router';
import { useId, useRef } from 'react';
import type { ReactNode } from 'react';

import { cn } from '../../../lib/cn';
import { ROW_TARGET, useLeaveFocus } from '../leave-focus';
import { ignoreHeldEnter, useDeliberateOpen } from './deliberate-open';
import { DetailText } from './detail-text';
import { DismissButton } from './dismiss';
import type { FeedDismiss } from './dismiss';
import { useCardPreview } from './feed-preview';
import type { FeedLink } from './link';

/** A work item in a row group, such as an inbox entry, in place of a door and its count. */
export type RowGroupEntry = {
  kind: 'entry';
  /** The entry's identity, unique within the page; never shown. */
  id: string;
  /** Its project's key, in mono: in its own column, or on a phone's meta line. */
  key: string;
  /** The state mark before the name; without one its column stays empty. */
  lead?: ReactNode;
  name: string;
  /** The words the detail opens with, bold in ink-bright: the entry's kind ("Blocked."). */
  detailLead?: string;
  detail?: ReactNode;
  /** How long ago it began ("2h"). */
  age: string;
  /** What a press opens: its preview, by the key its `FeedPreview` asks for, or a page (a brief's own). */
  opens: { previewKey: string } | { to: FeedLink };
  dismiss?: FeedDismiss;
};

/**
 * The name, stretched over its row as a card's title is over its card. The
 * ring is drawn on the stretched overlay, inside the row's fill.
 */
const TARGET_CLASS =
  "block max-w-full cursor-pointer text-left text-title font-medium text-pretty wrap-anywhere text-ink-bright no-underline outline-none after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-solid focus-visible:after:outline-accent";

type TargetProps = { name: string; describedBy: string };

/** The name as the trigger of the entry's preview, with a feed card's own gestures. */
function PreviewTarget({ previewKey, name, describedBy }: TargetProps & { previewKey: string }) {
  const { selected, open, link } = useCardPreview(previewKey);
  const { handleTargetClick, handleTargetKeyDown, linkRef } = useDeliberateOpen(link?.to, open);
  return (
    <>
      <button
        type="button"
        data-slot="row-entry-target"
        data-selected={selected ? '' : undefined}
        aria-haspopup="dialog"
        aria-expanded={selected}
        aria-describedby={describedBy}
        onClick={handleTargetClick}
        onKeyDown={handleTargetKeyDown}
        className={TARGET_CLASS}
        {...{ [ROW_TARGET]: '' }}
      >
        <span className="line-clamp-2">{name}</span>
      </button>
      {/* The row shows no record ID to link, so a Ctrl or Cmd press goes to this one, for its new tab. */}
      {link !== undefined && <Link {...link.to} ref={linkRef} hidden tabIndex={-1} />}
    </>
  );
}

function PageTarget({ to, name, describedBy }: TargetProps & { to: FeedLink }) {
  return (
    <Link
      {...to}
      data-slot="row-entry-target"
      aria-describedby={describedBy}
      onKeyDown={ignoreHeldEnter}
      className={TARGET_CLASS}
      {...{ [ROW_TARGET]: '' }}
    >
      <span className="line-clamp-2">{name}</span>
    </Link>
  );
}

/**
 * An entry's row: from `md` one line of key, mark, name, and age, the detail
 * under the name; on a phone the key and age on a meta line above the name,
 * the name clear of Dismiss, and the detail the row's full width. The whole
 * row opens the entry; Dismiss is stacked over it as a target of its own. When
 * the row leaves while it holds focus, focus moves on by the console's rule,
 * to the next row's name.
 */
export function EntryRow({ entry }: { entry: RowGroupEntry }) {
  const row = useRef<HTMLDivElement>(null);
  useLeaveFocus(row);
  const keyId = useId();
  const detailId = useId();
  const ageId = useId();
  const { dismiss, opens } = entry;
  const target = {
    describedBy: `${keyId} ${detailId} ${ageId}`,
    name: entry.name,
  };
  return (
    <div
      ref={row}
      data-slot="row-entry"
      data-row-id={entry.id}
      className={cn(
        // The fill reaches 12 past the text, a phone Dismiss's overhang, so it holds the target.
        'relative -mx-3 grid grid-cols-[1rem_auto_minmax(0,1fr)] items-start gap-x-2 rounded-md px-3 py-3 transition-colors hover:bg-well-800',
        // The key's column is 48, and the 4 its margin adds to the gap.
        'md:grid-cols-[minmax(3.25rem,auto)_1rem_minmax(0,1fr)_auto]',
        // The selected row, as a desktop table's.
        'has-data-selected:bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-well-850))] has-data-selected:shadow-[inset_3px_0_0_var(--color-accent)]',
      )}
    >
      <span
        id={keyId}
        data-slot="row-key"
        className="col-start-2 row-start-1 font-mono text-meta whitespace-nowrap text-ink-dim md:col-start-1 md:mr-1 md:text-mono-id md:leading-5.5"
      >
        {entry.key}
      </span>
      <span className="row-start-2 flex h-5.5 items-center justify-center md:col-start-2 md:row-start-1">
        {entry.lead}
      </span>
      <div className="col-span-2 col-start-2 row-start-2 min-w-0 md:col-span-1 md:col-start-3 md:row-start-1">
        <div className={cn(dismiss !== undefined && 'max-md:pr-11')}>
          {'to' in opens ? (
            <PageTarget to={opens.to} {...target} />
          ) : (
            <PreviewTarget previewKey={opens.previewKey} {...target} />
          )}
        </div>
        <p
          id={detailId}
          data-slot="row-detail"
          className="m-0 line-clamp-2 text-meta text-pretty wrap-anywhere text-ink-dim"
        >
          <DetailText lead={entry.detailLead}>{entry.detail}</DetailText>
        </p>
      </div>
      <span
        id={ageId}
        data-slot="row-age"
        className={cn(
          'col-start-3 row-start-1 text-meta whitespace-nowrap text-ink-dim md:col-start-4 md:ml-1 md:leading-5.5',
          // Room for Dismiss: 6, then its 36 less the 9 it hangs past the text's edge.
          dismiss !== undefined && 'md:mr-8.25',
        )}
      >
        {entry.age}
      </span>
      {dismiss !== undefined && (
        // Centred on the row's first line, its glyph on the text's right edge.
        <DismissButton
          title={entry.name}
          dismiss={dismiss}
          className="top-0 right-0 md:top-1.25 md:right-0.75"
        />
      )}
    </div>
  );
}
