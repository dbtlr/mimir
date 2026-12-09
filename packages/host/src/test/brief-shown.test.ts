import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { claimShown } from '../lib/brief-shown';

/*
 * When a brief's pieces count as shown (ADR 0019's MMR-868 refinement,
 * MMR-906 note): a piece's claim wholly inside the scroller's visible area
 * and clear of the paged reader's pinned bar, or filling that area when it
 * is taller. jsdom has no layout, so each box is stubbed; the real layout is
 * proved in e2e/brief-reader.test.ts.
 */

type Edges = { top: number; bottom: number };

function place(element: Element, { top, bottom }: Edges) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ height: bottom - top, width: 390, x: 0, y: top }),
  );
}

/** A scroller from 60 to 560 holding the given claims, and a pinned bar when `bar` is given. */
function scrollerWith(claims: Edges[], bar?: Edges) {
  const main = document.createElement('main');
  place(main, { bottom: 560, top: 60 });
  const tab = document.createElement('div');
  main.append(tab);
  for (const edges of claims) {
    const claim = document.createElement('h3');
    claim.dataset.slot = 'brief-claim';
    place(claim, edges);
    tab.append(claim);
  }
  if (bar !== undefined) {
    const foot = document.createElement('div');
    foot.dataset.slot = 'paged-reader-bar';
    place(foot, bar);
    main.append(foot);
  }
  document.body.append(main);
  return tab;
}

beforeEach(() => {
  vi.stubGlobal('innerHeight', 600);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a brief’s pieces count as shown (MMR-906)', () => {
  it('when a claim is wholly inside the scroller', () => {
    expect(claimShown(scrollerWith([{ bottom: 300, top: 244 }]))).toBe(true);
  });

  it('not when every claim is below the fold, or cut by the scroller’s edge', () => {
    expect(claimShown(scrollerWith([{ bottom: 680, top: 624 }]))).toBe(false);
    expect(claimShown(scrollerWith([{ bottom: 590, top: 534 }]))).toBe(false);
    expect(claimShown(scrollerWith([{ bottom: 86, top: 30 }]))).toBe(false);
  });

  it('not when the claim sits under the pinned bar, and so once it clears it', () => {
    const bar = { bottom: 560, top: 491 };
    expect(claimShown(scrollerWith([{ bottom: 530, top: 474 }], bar))).toBe(false);
    expect(claimShown(scrollerWith([{ bottom: 490, top: 434 }], bar))).toBe(true);
  });

  it('when any claim is in view, not only the first', () => {
    const claims = [
      { bottom: 20, top: -36 },
      { bottom: 400, top: 344 },
    ];
    expect(claimShown(scrollerWith(claims))).toBe(true);
  });

  it('when a claim taller than the visible area fills it', () => {
    const bar = { bottom: 560, top: 491 };
    expect(claimShown(scrollerWith([{ bottom: 700, top: 40 }], bar))).toBe(true);
    expect(claimShown(scrollerWith([{ bottom: 700, top: 120 }], bar))).toBe(false);
  });

  it('not outside a scroller', () => {
    const tab = document.createElement('div');
    document.body.append(tab);
    expect(claimShown(tab)).toBe(false);
  });
});
