/** The heights `headerPins` weighs, in px. */
export type PinRoom = {
  /** The room for the header and the body: under the grip, above a footer that stays, inside the cap. */
  room: number;
  /** The header's height. */
  header: number;
  /** The body's full height, its padding included, as it would scroll. */
  body: number;
  /** The least the body may show (the least view). */
  minBody: number;
};

/**
 * Whether a sheet's header stays pinned above the scrolling body (DESIGN.md:
 * Sheets, Large text; Preview panel, Height). It does while everything fits,
 * and while, pinned, it leaves the body at least `minBody`. The room it weighs
 * is the same pinned or not, so the choice never flips back and forth.
 */
export function headerPins({ room, header, body, minBody }: PinRoom): boolean {
  return header + body <= room + 1 || room - header >= minBody;
}
