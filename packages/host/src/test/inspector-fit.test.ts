import { describe, expect, it } from 'vitest';

import { overlayFit } from '../components/patterns/feed/inspector';

/*
 * The overlay inspector's place in the page's scroller (DESIGN.md, Desktop
 * Tasks, Short window; MMR-1015): level with the list while the room below
 * the toolbar holds its least view, and otherwise at the top of the visible
 * scroller, whatever the scroll, so opening it scrolls nothing.
 */
describe('overlayFit', () => {
  // 1024 × 768 at 32px text: the page's scroller runs from 121 to 715.
  const scroller = { bottom: 715, top: 121 };

  it('keeps the panel level with the list while the room below the toolbar holds its least view', () => {
    expect(overlayFit({ ...scroller, least: 300, scrollTop: 0, slotTop: 250 })).toStrictEqual({
      height: 465,
      lift: 0,
    });
    // Scrolled past the slot's top, the panel sticks at the scroller's top and fills it.
    expect(overlayFit({ ...scroller, least: 300, scrollTop: 400, slotTop: -150 })).toStrictEqual({
      height: 594,
      lift: 0,
    });
  });

  it('lifts the panel to the visible scroller’s top when the room below the toolbar is too short', () => {
    // MMR-s246's P4: the list starts at 607, leaving the panel 108 tall.
    expect(overlayFit({ ...scroller, least: 480, scrollTop: 0, slotTop: 607 })).toStrictEqual({
      height: 594,
      lift: 486,
    });
  });

  it('weighs the room at the page’s top, so a scroll never flips the panel between the two places', () => {
    // P5: scrolled 390, the list's top at 243. At the page's top the list started at 633.
    const scrolled = overlayFit({ ...scroller, least: 480, scrollTop: 390, slotTop: 243 });
    expect(scrolled).toStrictEqual({ height: 594, lift: 512 });
    expect(overlayFit({ ...scroller, least: 480, scrollTop: 0, slotTop: 633 }).lift).toBe(512);
  });

  it('needs less room for a panel without actions, so it stays level with the list sooner', () => {
    const at = { ...scroller, scrollTop: 0, slotTop: 400 };
    // At 32px text, its least view without a footer: the bar and its rule, and the body's least.
    expect(overlayFit({ ...at, least: 277 }).lift).toBe(0);
    // Beside a footer, the bar, its rule and the scroller's 96 floor (192 here), and the footer.
    expect(overlayFit({ ...at, least: 297 + 216 }).lift).toBe(279);
  });
});
