import type { ReactNode } from 'react';

/** A detail set as parts: a leading word if it has one, a record's ID, then plain text ("Reworded · MMR-g5 · This task relies on it"). */
export type DetailPartsText = { word?: string; id: string; text: string };

/**
 * A detail's parts on a 13 / 20 line: the word in 500 `ink`, the ID in
 * mono, the text. Each part wraps whole. A "·" stands before every part, in 20
 * of room that the line pulls back past its own left edge and clips, so a part
 * that starts a line starts on that edge with no dot.
 */
export function DetailParts({ word, id, text }: DetailPartsText) {
  return (
    <span className="block overflow-hidden">
      <span className="-ml-5 block">
        {word !== undefined && (
          <Part>
            <b className="font-medium text-ink">{word}</b>
          </Part>
        )}
        <Part>
          <span className="font-mono [font-size-adjust:var(--mono-adjust)]">{id}</span>
        </Part>
        <Part>{text}</Part>
      </span>
    </span>
  );
}

function Part({ children }: { children: ReactNode }) {
  return (
    <span data-part="" className="relative inline-block max-w-full pl-5 align-top">
      <span aria-hidden="true" data-part-dot="" className="absolute left-2">
        ·
      </span>
      {/* The space parts the words in the accessible name; at a box's end it takes no room. */}
      <span data-part-text="">{children}</span>{' '}
    </span>
  );
}

/** A card's or an entry row's detail, after the words it opens with: bold, in ink-bright, as the item's kind reads. */
export function DetailText({
  lead,
  children,
}: {
  lead?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <>
      {lead !== undefined && <b className="font-semibold text-ink-bright">{lead}</b>}
      {lead !== undefined && children !== undefined && ' '}
      {children}
    </>
  );
}
