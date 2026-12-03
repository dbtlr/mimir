import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The Needs you deck in real layout (ADR 0019, MMR-721 refinement): the
 * phone deck's swipe, its peek, and its settle, focus moving into the
 * incoming card on every kind of turn, reduced motion, and a crossing of 768.
 * jsdom lays nothing out, moves nothing, and has no pointer gestures, so this
 * runs the /kit demo in Chromium, served from `e2e/form-sheet`.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

test.use({ hasTouch: true });

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1024 };
/** The page's gutter on a phone, where the current card rests. */
const GUTTER = 14;

async function openDeck(page: Page, viewport = PHONE) {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=deck`);
  await expect(page.getByRole('group', { name: '1 of 10' })).toBeVisible();
}

const group = (page: Page, name: string) => page.getByRole('group', { name });

/** The left edge of the card shown at a position, in px. */
async function left(page: Page, name: string): Promise<number | undefined> {
  return (await group(page, name).boundingBox())?.x;
}

/** The left edge of the card at a position one frame from now, before a slide could finish. */
function leftNextFrame(page: Page, position: string): Promise<number | null> {
  return page.evaluate(
    (name) =>
      new Promise<number | null>((resolve) => {
        requestAnimationFrame(() => {
          const card = document.querySelector(`[role="group"][aria-label="${name}"]`);
          resolve(card === null ? null : Math.round(card.getBoundingClientRect().x));
        });
      }),
    position,
  );
}

/** The position of the card whose stretched target holds focus, or what holds it instead. */
function focusedCard(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (active?.matches('[data-slot="feed-card-target"]') === true) {
      return active.closest('[role="group"]')?.getAttribute('aria-label') ?? 'no group';
    }
    return `not a card: ${active?.tagName ?? 'none'} ${active?.getAttribute('aria-label') ?? ''}`;
  });
}

/** A mouse drag across the current card, from x `from` by `by`. */
async function drag(
  page: Page,
  { from, by, steps = 12 }: { from: number; by: number; steps?: number },
) {
  const box = await group(page, '1 of 10').or(page.locator('[data-current]')).first().boundingBox();
  const y = (box?.y ?? 0) + 40;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(from + by, y, { steps });
  await page.mouse.up();
}

/**
 * A finger's swipe across the deck by `by`, through Chromium's touch input, a
 * frame between moves and held still before it lifts, as a hand does: an
 * instant swipe leaves a fling running, and the next tap only stops it.
 */
async function swipe(page: Page, { from, by }: { from: number; by: number }) {
  const box = await page.locator('[data-current]').boundingBox();
  const y = (box?.y ?? 0) + 40;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { touchPoints: [{ x: from, y }], type: 'touchStart' });
  for (let step = 1; step <= 12; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      touchPoints: [{ x: from + (by * step) / 12, y }],
      type: 'touchMove',
    });
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(150);
  await cdp.send('Input.dispatchTouchEvent', { touchPoints: [], type: 'touchEnd' });
  await cdp.detach();
}

/**
 * How far, in px, the focus ring of the focused card's part pokes past the
 * boxes that clip it (an ancestor's overflow, or the screen), each side; all
 * zero when the ring shows whole. The ring is the focused element's outline,
 * or its stretched overlay's (`::after` over the card) on the card's target.
 */
function clippedRing(page: Page): Promise<Record<'top' | 'right' | 'bottom' | 'left', number>> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.matches(':focus-visible')) {
      throw new Error('nothing holds visible focus');
    }
    const stretched = active.matches('[data-slot="feed-card-target"]');
    const ring = getComputedStyle(active, stretched ? '::after' : null);
    if (ring.outlineStyle === 'none') {
      throw new Error('the focused element draws no ring');
    }
    const ringed = stretched ? active.closest('[data-slot="feed-card"]') : active;
    const box = (ringed ?? active).getBoundingClientRect();
    const reach = Number.parseFloat(ring.outlineWidth) + Number.parseFloat(ring.outlineOffset);
    const clipped = { bottom: 0, left: 0, right: 0, top: 0 };
    type Edges = Record<keyof typeof clipped, number>;
    const clip = (edges: Edges) => {
      clipped.left = Math.max(clipped.left, edges.left - (box.left - reach));
      clipped.top = Math.max(clipped.top, edges.top - (box.top - reach));
      clipped.right = Math.max(clipped.right, box.right + reach - edges.right);
      clipped.bottom = Math.max(clipped.bottom, box.bottom + reach - edges.bottom);
    };
    const screenWidth = document.documentElement.clientWidth;
    clip({ bottom: Number.POSITIVE_INFINITY, left: 0, right: screenWidth, top: 0 });
    for (let at = active.parentElement; at !== null; at = at.parentElement) {
      if (getComputedStyle(at).overflowX !== 'visible') {
        // An overflow clips at the padding box: inside the borders.
        const outer = at.getBoundingClientRect();
        const x = outer.left + at.clientLeft;
        const y = outer.top + at.clientTop;
        clip({ bottom: y + at.clientHeight, left: x, right: x + at.clientWidth, top: y });
      }
    }
    return clipped;
  });
}

/** A press on a control that does not focus it, as Safari's click on a button does not. */
async function clickWithoutFocus(page: Page, name: string) {
  const button = page.getByRole('button', { name });
  await button.evaluate((element) => {
    element.addEventListener('mousedown', (event) => event.preventDefault(), { once: true });
  });
  await button.click();
}

test.describe('phone deck', () => {
  test('a swipe follows the finger and turns one card, which settles at the gutter', async ({
    page,
  }) => {
    await openDeck(page);
    expect(await left(page, '1 of 10')).toBe(GUTTER);
    await swipe(page, { by: -200, from: 300 });
    await expect(group(page, '2 of 10')).toBeVisible();
    await expect.poll(() => left(page, '2 of 10')).toBe(GUTTER);
    // A long drag still turns one card.
    await drag(page, { by: -330, from: 360 });
    await expect(group(page, '3 of 10')).toBeVisible();
    await expect.poll(() => left(page, '3 of 10')).toBe(GUTTER);
    // A drag short of half a card falls back to the card it started on.
    await drag(page, { by: -100, from: 300 });
    await expect.poll(() => left(page, '3 of 10')).toBe(GUTTER);
  });

  test('a drag past either end moves nothing, so nothing springs back', async ({ page }) => {
    await openDeck(page);
    const box = await group(page, '1 of 10').boundingBox();
    const y = (box?.y ?? 0) + 40;
    await page.mouse.move(100, y);
    await page.mouse.down();
    await page.mouse.move(260, y, { steps: 10 });
    expect(await left(page, '1 of 10')).toBe(GUTTER);
    await page.mouse.up();
    expect(await leftNextFrame(page, '1 of 10')).toBe(GUTTER);
  });

  test('a refetch during a swipe applies once the swipe settles', async ({ page }) => {
    await openDeck(page);
    const box = await group(page, '1 of 10').boundingBox();
    const y = (box?.y ?? 0) + 40;
    await page.mouse.move(300, y);
    await page.mouse.down();
    await page.mouse.move(100, y, { steps: 10 });
    // The refetch drops card 2, the card the swipe is turning to.
    await page.getByRole('button', { name: 'Card 2 leaves' }).evaluate((button) => {
      if (button instanceof HTMLElement) {
        button.click();
      }
    });
    await expect(page.locator('[data-slot="deck-pager"] p')).toHaveText('1 of 10');
    await page.mouse.up();
    await expect(group(page, '2 of 9')).toContainText('Release channels');
    await expect.poll(() => left(page, '2 of 9')).toBe(GUTTER);
  });

  test('a press that replaces a drag lets that drag go, so a refetch applies', async ({ page }) => {
    await openDeck(page);
    const box = await group(page, '1 of 10').boundingBox();
    const y = (box?.y ?? 0) + 40;
    await page.mouse.move(300, y);
    await page.mouse.down();
    await page.mouse.move(150, y, { steps: 10 });
    await expect(page.locator('[data-slot="swipe-track"]')).toHaveAttribute('data-dragging', '');
    // A finger lands while the mouse still holds the drag: its press replaces the drag.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      touchPoints: [{ x: 200, y }],
      type: 'touchStart',
    });
    await expect(page.locator('[data-slot="swipe-track"]')).not.toHaveAttribute('data-dragging');
    await expect.poll(() => left(page, '1 of 10')).toBe(GUTTER);
    await page.getByRole('button', { name: 'Card 2 leaves' }).evaluate((button) => {
      if (button instanceof HTMLElement) {
        button.click();
      }
    });
    await expect(page.locator('[data-slot="deck-pager"] p')).toHaveText('1 of 9');
    await cdp.send('Input.dispatchTouchEvent', { touchPoints: [], type: 'touchEnd' });
    await cdp.detach();
    await page.mouse.up();
  });

  test('a drag the track unmounts under lets go, so a refetch applies', async ({ page }) => {
    await openDeck(page);
    const box = await group(page, '1 of 10').boundingBox();
    const y = (box?.y ?? 0) + 40;
    await page.mouse.move(300, y);
    await page.mouse.down();
    await page.mouse.move(150, y, { steps: 10 });
    // Crossing 768 mid-drag swaps the phone track for the desktop grid.
    await page.setViewportSize(DESKTOP);
    await expect(page.locator('[data-slot="swipe-track"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Card 2 leaves' }).click();
    await expect(page.getByRole('heading', { name: /Needs you\s*9$/u })).toBeVisible();
    await page.mouse.up();
  });

  test('the deck runs from the page’s gutter to the screen’s right edge, whatever the gutter', async ({
    page,
  }) => {
    await openDeck(page);
    // DESIGN.md: 330 at 390, the width less 14, the 8 gap, and the 38 peek.
    expect((await group(page, '1 of 10').boundingBox())?.width).toBe(330);
    const viewport = page.locator('[data-slot="swipe-viewport"]');
    const edge = async () => {
      const box = await viewport.boundingBox();
      return (box?.x ?? 0) + (box?.width ?? 0);
    };
    expect(await edge()).toBe(PHONE.width);

    await page.goto(`${harness.origin}?form=deck&gutter=wide`);
    await expect(group(page, '1 of 10')).toBeVisible();
    expect(await left(page, '1 of 10')).toBe(20);
    expect((await group(page, '1 of 10').boundingBox())?.width).toBe(PHONE.width - 20 - 46);
    expect(await edge()).toBe(PHONE.width);
  });

  test('a refetch between a press and its drag turns against the order the drag shows', async ({
    page,
  }) => {
    await openDeck(page);
    const first = await group(page, '1 of 10').textContent();
    const box = await group(page, '1 of 10').boundingBox();
    const y = (box?.y ?? 0) + 40;
    await page.mouse.move(300, y);
    await page.mouse.down();
    // The refetch lands after the press, before the drag passes its threshold: card 1 is now last.
    await page.getByRole('button', { name: 'Refetch reversed' }).evaluate((button) => {
      if (button instanceof HTMLElement) {
        button.click();
      }
    });
    const pager = page.locator('[data-slot="deck-pager"] p');
    await expect(pager).toHaveText('10 of 10');
    await page.mouse.move(100, y, { steps: 10 });
    // The drag shows the refetched order, at its last card, so it has nothing to turn to.
    await expect(pager).toHaveText('10 of 10');
    await page.mouse.up();
    await expect(pager).toHaveText('10 of 10');
    await expect(group(page, '10 of 10')).toHaveText(first ?? '');
  });

  test('a press that began at two cards starts no drag once a refetch leaves one, so refetches apply', async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`${harness.origin}?form=deck&cards=2`);
    const box = await group(page, '1 of 2').boundingBox();
    const y = (box?.y ?? 0) + 40;
    await page.mouse.move(300, y);
    await page.mouse.down();
    // The refetch lands after the press, before the drag passes its threshold.
    const press = (name: string) =>
      page.getByRole('button', { exact: true, name }).evaluate((button) => {
        if (button instanceof HTMLElement) {
          button.click();
        }
      });
    await press('Card 2 leaves');
    await expect(group(page, '1 of 1')).toBeVisible();
    await page.mouse.move(100, y, { steps: 10 });
    await expect(page.locator('[data-slot="swipe-track"]')).not.toHaveAttribute('data-dragging');
    // Still pressed, a refetch applies at once.
    await press('4 cards');
    await expect(page.getByRole('heading', { name: /Needs you\s*4$/u })).toBeVisible();
    await page.mouse.up();
  });

  test('a swipe leaves the page its scroll, and one card takes no touch for itself', async ({
    page,
  }) => {
    // Neither value holds `pinch-zoom`: the console's scale is fixed (viewport-lock.test.ts).
    const touchAction = () =>
      page
        .locator('[data-slot="swipe-viewport"]')
        .evaluate((viewport) => getComputedStyle(viewport).touchAction);
    await openDeck(page);
    expect(await touchAction()).toBe('pan-y');
    await page.getByRole('button', { exact: true, name: '1 card' }).click();
    await expect(group(page, '1 of 1')).toBeVisible();
    expect(await touchAction()).toBe('pan-x pan-y');
  });

  test('one card fills the width between the gutters, as it does once the other card leaves', async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`${harness.origin}?form=deck&cards=2`);
    await page.getByRole('button', { name: 'Card 2 leaves' }).click();
    await expect(group(page, '1 of 1')).toBeVisible();
    await expect.poll(() => left(page, '1 of 1')).toBe(GUTTER);
    expect((await group(page, '1 of 1').boundingBox())?.width).toBe(PHONE.width - 2 * GUTTER);
    await expect(page.locator('[data-slot="swipe-peek"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="deck-pager"]')).toHaveCount(0);
  });

  test('the last card rests at the gutter with nothing peeking beside it', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`${harness.origin}?form=deck&cards=3`);
    const next = page.getByRole('button', { name: 'Next card' });
    await next.click();
    await next.click();
    await expect(group(page, '3 of 3')).toBeVisible();
    await expect.poll(() => left(page, '3 of 3')).toBe(GUTTER);
    await expect(page.locator('[data-slot="swipe-peek"]')).toHaveCount(0);
    await expect(next).toHaveAttribute('aria-disabled', 'true');
  });

  test('a card’s focus rings show whole, at one card and at several', async ({ page }) => {
    const none = { bottom: 0, left: 0, right: 0, top: 0 };
    const ringsOf = async (name: string) => {
      await expect.poll(() => left(page, name)).toBe(GUTTER);
      // A key press first, so focus shows its ring after a click elsewhere, as from the keyboard.
      await page.keyboard.press('Shift');
      await group(page, name).locator('[data-slot="feed-card-target"]').focus();
      expect(await clippedRing(page)).toEqual(none);
      // Tab moves from the card's target to its button.
      await page.keyboard.press('Tab');
      await expect(group(page, name).locator('[data-slot="feed-card-action"] > *')).toBeFocused();
      expect(await clippedRing(page)).toEqual(none);
    };
    await openDeck(page);
    await ringsOf('1 of 10');
    await page.getByRole('button', { exact: true, name: '1 card' }).click();
    await ringsOf('1 of 1');
    await page.getByRole('button', { exact: true, name: '4 cards' }).click();
    // The last card, with nothing peeking beside it.
    const next = page.getByRole('button', { name: 'Next card' });
    for (const _ of [1, 2, 3]) {
      await next.click();
    }
    await ringsOf('4 of 4');
  });

  test('a tap on the peek turns the deck and never presses the peeking card', async ({ page }) => {
    await openDeck(page);
    // Aim at the peeking card's own button, Clear stop on MMR-d9, under the peek's tap target.
    const button = page.locator('[data-deck-card="MMR-d9"] [data-slot="feed-card-action"] > *');
    const box = await button.boundingBox();
    expect(box?.x).toBeGreaterThan(PHONE.width - 46);
    await page.touchscreen.tap(PHONE.width - 20, (box?.y ?? 0) + (box?.height ?? 0) / 2);
    await expect(group(page, '2 of 10')).toBeVisible();
    await expect.poll(() => left(page, '2 of 10')).toBe(GUTTER);
    await expect(page.getByRole('button', { name: /Land MMR-d9/u })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('focus held in a card moves into the incoming card on every kind of turn', async ({
    page,
  }) => {
    await openDeck(page);
    await group(page, '1 of 10').locator('[data-slot="feed-card-target"]').focus();
    await swipe(page, { by: -200, from: 300 });
    await expect.poll(() => focusedCard(page)).toBe('2 of 10');
    const shown = await group(page, '2 of 10').boundingBox();
    await page.touchscreen.tap(PHONE.width - 20, (shown?.y ?? 0) + 40);
    await expect.poll(() => focusedCard(page)).toBe('3 of 10');
    await clickWithoutFocus(page, 'Next card');
    await expect.poll(() => focusedCard(page)).toBe('4 of 10');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedCard(page)).toBe('5 of 10');
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => focusedCard(page)).toBe('4 of 10');
  });

  test('a turn slides to rest, and at once under reduced motion', async ({ page }) => {
    await openDeck(page);
    await page.getByRole('button', { name: 'Next card' }).click();
    expect(await leftNextFrame(page, '2 of 10')).toBeGreaterThan(GUTTER);
    await expect.poll(() => left(page, '2 of 10')).toBe(GUTTER);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Next card' }).click();
    expect(await leftNextFrame(page, '3 of 10')).toBe(GUTTER);
    // A swipe tracks the finger, then settles at once.
    await drag(page, { by: -220, from: 300 });
    expect(await leftNextFrame(page, '4 of 10')).toBe(GUTTER);
  });
});

test.describe('desktop deck', () => {
  test('a turn from a focused card or a press that does not focus the arrow moves focus to the new page’s first card', async ({
    page,
  }) => {
    await openDeck(page, DESKTOP);
    await group(page, '2 of 10').locator('[data-slot="feed-card-target"]').focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedCard(page)).toBe('5 of 10');
    await clickWithoutFocus(page, 'Next page');
    await expect.poll(() => focusedCard(page)).toBe('9 of 10');
  });

  test('the head keeps 12 between the arrows and See all’s text', async ({ page }) => {
    await openDeck(page, DESKTOP);
    const gap = await page.evaluate(() => {
      const next = document.querySelector('[aria-label="Next page"]');
      const link = document.querySelector('[data-slot="section-see-all"]');
      if (next === null || link === null) {
        return null;
      }
      const text =
        link.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(link).paddingLeft);
      return Math.round(text - next.getBoundingClientRect().right);
    });
    expect(gap).toBe(12);
  });

  test('the head wraps its pager when its content widens with no resize of the head', async ({
    page,
  }) => {
    await openDeck(page, DESKTOP);
    const head = page.locator('h2', { hasText: 'Needs you' }).locator('..');
    // Narrow the page until the name, the pager, and See all only just fit at 10 cards.
    await page.evaluate(() => {
      // The name, the pager, and See all, with the head's two 12 gaps between them.
      const needed = [
        '[data-slot="section-name"]',
        '[data-slot="section-pager"] > *',
        '[data-slot="section-see-all"]',
      ].reduce(
        (sum, selector) =>
          sum + (document.querySelector(selector)?.getBoundingClientRect().width ?? 0),
        24,
      );
      const main = document.querySelector('main');
      if (main !== null) {
        // The main's 20 gutters each side, and 2 to spare.
        main.style.width = `${String(Math.ceil(needed) + 42)}px`;
      }
    });
    await expect(head).not.toHaveAttribute('data-wrapped');
    // A third digit in the count and the range widens the content; the head keeps its width.
    await page.getByRole('button', { name: '120 cards' }).click();
    await expect(page.getByRole('heading', { name: 'Needs you 120' })).toBeVisible();
    await expect(head).toHaveAttribute('data-wrapped', '');
    await page.getByRole('button', { name: '10 cards' }).click();
    await expect(head).not.toHaveAttribute('data-wrapped');
  });

  test('crossing 768 keeps the current card, and focus on it', async ({ page }) => {
    await openDeck(page, DESKTOP);
    await page.getByRole('button', { name: 'Next page' }).click();
    await group(page, '5 of 10').locator('[data-slot="feed-card-target"]').focus();
    await page.setViewportSize(PHONE);
    await expect(group(page, '5 of 10')).toBeVisible();
    await expect.poll(() => left(page, '5 of 10')).toBe(GUTTER);
    await expect.poll(() => focusedCard(page)).toBe('5 of 10');
    await page.setViewportSize(DESKTOP);
    await expect(page.getByText('of 10', { exact: false }).first()).toHaveText('5–8 of 10');
    await expect.poll(() => focusedCard(page)).toBe('5 of 10');
  });
});
