import { FeedSection } from './patterns/feed/section-head';
import { Skeleton } from './ui/skeleton';

/**
 * A deck before its read lands: a skeleton in the deck's place while the read
 * is pending, or one line once it failed with nothing cached.
 */
function DeckUnread({
  title,
  failure,
  failed,
}: {
  title: string;
  failure: string;
  failed: boolean;
}) {
  return (
    <FeedSection title={title}>
      {failed ? (
        <p className="m-0 text-xs text-state-red">{failure}</p>
      ) : (
        <Skeleton aria-busy className="h-20 w-full" />
      )}
    </FeedSection>
  );
}

/** Needs you before the review read lands. */
export function NeedsYouUnread({ failed }: { failed: boolean }) {
  return <DeckUnread title="Needs you" failure="Couldn’t load what needs you." failed={failed} />;
}

/** Home's Inbox before the inbox read lands. */
export function InboxUnread({ failed }: { failed: boolean }) {
  return <DeckUnread title="Inbox" failure="Couldn’t load your inbox." failed={failed} />;
}
