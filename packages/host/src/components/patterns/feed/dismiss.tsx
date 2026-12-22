import { cn } from '../../../lib/cn';
import { IconButton } from '../../ui/icon-button';
import { CloseIcon } from '../../ui/icons';
import { dropSecondPress } from './double-press';

/*
 * The Dismiss that a feed card and a row group's entry can carry (DESIGN.md,
 * Feed blocks): it takes an inbox entry off the list and leaves its record as
 * it was. The entry stays, its Dismiss held, until the feature's write lands
 * and drops it; a refused write only lets go of the hold.
 */

/** An entry's Dismiss, as a card or a row takes it. */
export type FeedDismiss = {
  /** It cannot run now: its write is in flight, or the page is offline. It stays focusable. */
  held?: boolean;
  onDismiss: () => void;
};

/**
 * The icon button, stacked over its card's or row's stretched target, which
 * places it. The press takes focus itself, since Safari focuses no clicked
 * button: focus then follows the entry out when it leaves, and is still here
 * when the write is refused. A double press's second press does nothing, on
 * this entry or on the next one that lies under the pointer by then, as a
 * dismiss has no undo.
 */
export function DismissButton({
  title,
  dismiss: { held = false, onDismiss },
  className,
}: {
  /** The entry's title, which the button's name repeats ("Dismiss Offline export"). */
  title: string;
  dismiss: FeedDismiss;
  className?: string;
}) {
  return (
    <IconButton
      data-slot="feed-dismiss"
      aria-label={`Dismiss ${title}`}
      aria-disabled={held ? true : undefined}
      onClick={(event) => {
        if (held || event.detail > 1) {
          return;
        }
        event.currentTarget.focus({ preventScroll: true });
        // A key's click (detail 0) has no second press.
        if (event.detail === 1) {
          dropSecondPress({ x: event.clientX, y: event.clientY });
        }
        onDismiss();
      }}
      className={cn(
        'absolute z-10',
        held && 'cursor-default text-ink-faint hover:bg-transparent hover:text-ink-faint',
        className,
      )}
    >
      <CloseIcon className="size-5 md:size-4.5" />
    </IconButton>
  );
}
