/*
 * When the console has shown the operator a brief's pieces (ADR 0048), as
 * ADR 0019's MMR-868 refinement defines it (MMR-906 note): a piece's claim is
 * wholly in view, inside the scroller's visible area and clear of the paged
 * reader's pinned bar, or fills that area when it is taller.
 */

/** A piece's claim, the heading `PieceText` renders. */
export const CLAIM_SELECTOR = '[data-slot="brief-claim"]';

/** The paged reader's pinned bar, which covers the scroller's bottom on a phone. */
const BAR_SELECTOR = '[data-slot="paged-reader-bar"]';

/** Half a pixel either way, for fractional layout. */
const SLACK = 0.5;

/**
 * Whether any claim under `root` is shown now: wholly between the top of the
 * scroller's visible area and its bottom (or the pinned bar's top), or
 * filling that span when the claim is taller than it.
 */
export function claimShown(root: HTMLElement): boolean {
  const scroller = root.closest('main');
  if (scroller === null) {
    return false;
  }
  const view = scroller.getBoundingClientRect();
  const top = Math.max(view.top, 0);
  let bottom = Math.min(view.bottom, globalThis.innerHeight);
  const bar = scroller.querySelector(BAR_SELECTOR);
  if (bar !== null) {
    bottom = Math.min(bottom, bar.getBoundingClientRect().top);
  }
  if (bottom <= top) {
    return false;
  }
  for (const claim of root.querySelectorAll(CLAIM_SELECTOR)) {
    const box = claim.getBoundingClientRect();
    if (box.height === 0) {
      continue;
    }
    const whole = box.top >= top - SLACK && box.bottom <= bottom + SLACK;
    const fills = box.top <= top + SLACK && box.bottom >= bottom - SLACK;
    if (whole || fills) {
      return true;
    }
  }
  return false;
}
