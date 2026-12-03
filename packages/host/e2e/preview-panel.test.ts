import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The preview panel's pinned header (DESIGN.md, Preview panel, Height;
 * MMR-762): the header and footer stay put while the body scrolls, until a
 * long title at a large text size on a short viewport would leave the body too
 * little room. Then the header scrolls with the body, so the footer's Open and
 * the card's action stay whole and reachable. Layout and scrolling are
 * Chromium's, so this runs here.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

/** A landscape phone wide enough for the desktop drawer (from 768), and one under it, which gets the bottom sheet. */
const LANDSCAPE_PANEL = { height: 390, width: 844 };
const LANDSCAPE_SHEET = { height: 375, width: 667 };
const PORTRAIT = { height: 844, width: 390 };

async function openPreview(
  page: Page,
  viewport: { width: number; height: number },
  query: string,
): Promise<Locator> {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=preview-panel&${query}`);
  const panel = page.locator('[data-slot="drawer-content"]');
  await expect(panel).toBeVisible();
  // The sheet rises before it rests; measure it at rest.
  await expect.poll(() => panel.evaluate((element) => element.getAnimations().length)).toBe(0);
  return panel;
}

const header = (panel: Locator) => panel.locator('header');
const footer = (panel: Locator) => panel.locator('[data-slot="preview-footer"]');
const open = (page: Page) => page.getByRole('link', { name: 'Open MMR-762' });
const action = (page: Page) => page.getByRole('button', { name: 'Start MMR-762' });
const close = (page: Page) => page.getByRole('button', { name: 'Close preview' });

/** The panel's scroll container: the element under the header that scrolls. */
function scroller(panel: Locator): Locator {
  return panel.locator('[data-slot="preview-scroller"]');
}

/** Scrolls the panel to its end with real wheel input over the part that scrolls. */
async function wheelToEnd(page: Page, panel: Locator) {
  const box = await scroller(panel).boundingBox();
  if (box === null) {
    throw new Error('The scroller has no box');
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 8);
  for (let turn = 0; turn < 20; turn += 1) {
    await page.mouse.wheel(0, 400);
  }
  // Wheel scrolling animates, and runs on past the end it clamps at: wait until
  // whichever part scrolls has rested at its end for a few frames.
  await expect
    .poll(() =>
      panel.evaluate(
        (element) =>
          new Promise<boolean>((resolve) => {
            const parts = [...element.querySelectorAll<HTMLElement>('[data-slot^="preview-"]')];
            const tops = () => parts.map((part) => part.scrollTop).join(',');
            const before = tops();
            setTimeout(() => {
              const atEnd = parts.some(
                (part) =>
                  getComputedStyle(part).overflowY === 'auto' &&
                  part.scrollHeight > part.clientHeight + 1 &&
                  part.scrollHeight - part.clientHeight - part.scrollTop < 1,
              );
              resolve(atEnd && tops() === before);
            }, 250);
          }),
      ),
    )
    .toBe(true);
}

/** Waits until no part of the panel has scrolled for a few frames. */
async function expectScrollSettled(panel: Locator) {
  await expect
    .poll(() =>
      panel.evaluate(
        (element) =>
          new Promise<boolean>((resolve) => {
            const parts = [...element.querySelectorAll<HTMLElement>('[data-slot^="preview-"]')];
            const tops = () => parts.map((part) => part.scrollTop).join(',');
            const before = tops();
            setTimeout(() => {
              resolve(tops() === before);
            }, 250);
          }),
      ),
    )
    .toBe(true);
}

/** The footer's box lies whole inside the panel and the viewport. */
async function expectFooterWhole(page: Page, panel: Locator) {
  const viewport = page.viewportSize();
  const sheet = await panel.boundingBox();
  const bar = await footer(panel).boundingBox();
  if (viewport === null || sheet === null || bar === null) {
    throw new Error('No box to measure');
  }
  expect(bar.height).toBeGreaterThan(0);
  expect(bar.y).toBeGreaterThanOrEqual(sheet.y - 0.5);
  expect(bar.y + bar.height).toBeLessThanOrEqual(sheet.y + sheet.height + 0.5);
  expect(bar.y + bar.height).toBeLessThanOrEqual(viewport.height + 0.5);
  await expect(open(page)).toBeInViewport({ ratio: 1 });
  await expect(action(page)).toBeInViewport({ ratio: 1 });
  // A trial click checks that the button itself, not a clipped neighbour, takes the press.
  await open(page).click({ trial: true });
  await action(page).click({ trial: true });
}

for (const [name, viewport] of [
  ['the desktop drawer', LANDSCAPE_PANEL],
  ['the bottom sheet', LANDSCAPE_SHEET],
] as const) {
  test.describe(`${name} on a landscape phone at 200% text with a long title`, () => {
    test('keeps the footer whole, with Open and the action clickable', async ({ page }) => {
      const panel = await openPreview(page, viewport, 'title=long&text=200');
      await expectFooterWhole(page, panel);
    });

    test('scrolls the header away with the body, uncued, and keeps the footer’s cue', async ({
      page,
    }) => {
      const panel = await openPreview(page, viewport, 'title=long&text=200');
      await expect(footer(panel)).toHaveAttribute('data-continues', '');
      await wheelToEnd(page, panel);
      await expect(header(panel)).not.toBeInViewport();
      await expect(header(panel)).not.toHaveAttribute('data-scrolled');
      await expect(footer(panel)).not.toHaveAttribute('data-continues');
      await expectFooterWhole(page, panel);
      await action(page).click();
      await expect(panel).toBeHidden();
    });

    test('brings Close back into view when the keyboard focuses it', async ({ page }) => {
      const panel = await openPreview(page, viewport, 'title=long&text=200');
      await wheelToEnd(page, panel);
      await expect(close(page)).not.toBeInViewport();
      await open(page).focus();
      await page.keyboard.press('Shift+Tab');
      // The Details region, between Close and the footer, takes focus without moving the scroll.
      const before = await scroller(panel).evaluate((element) => element.scrollTop);
      await expect(page.getByRole('region', { name: 'Details' })).toBeFocused();
      expect(await scroller(panel).evaluate((element) => element.scrollTop)).toBe(before);
      await page.keyboard.press('Shift+Tab');
      await expect(close(page)).toBeFocused();
      await expect(close(page)).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Enter');
      await expect(panel).toBeHidden();
    });

    test('scrolls by keyboard from the Details region', async ({ page }) => {
      const panel = await openPreview(page, viewport, 'title=long&text=200');
      await page.getByRole('region', { name: 'Details' }).focus();
      const before = await scroller(panel).evaluate((element) => element.scrollTop);
      await page.keyboard.press('PageDown');
      await expect
        .poll(() => scroller(panel).evaluate((element) => element.scrollTop))
        .toBeGreaterThan(before);
    });

    test('opens at its top, header and all, when a press opens it', async ({ page }) => {
      const panel = await openPreview(page, viewport, 'title=long&text=200');
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await page.getByRole('button', { name: 'Show preview' }).click();
      await expect(panel).toBeVisible();
      await expect(page.getByRole('heading', { name: /^Move the installation/u })).toBeFocused();
      // Past the open slide and the drawer's reveal of the focused title, the view stays at the top.
      await page.waitForTimeout(1000);
      expect(await scroller(panel).evaluate((element) => element.scrollTop)).toBe(0);
      await expect(close(page)).toBeInViewport({ ratio: 1 });
    });

    test('closes on Escape with the header scrolled away', async ({ page }) => {
      const panel = await openPreview(page, viewport, 'title=long&text=200');
      await wheelToEnd(page, panel);
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
    });
  });
}

// Both are modal Drawers, so Tab wraps from the footer to Close in each (MMR-873).
for (const [name, viewport] of [
  ['the desktop drawer', LANDSCAPE_PANEL],
  ['the bottom sheet', LANDSCAPE_SHEET],
] as const) {
  test.describe(`${name} on a landscape phone at 200% text with a long title`, () => {
    test('reveals Close when Tab wraps to it from the footer', async ({ page }) => {
      const panel = await openPreview(page, viewport, 'title=long&text=200');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('region', { name: 'Details' })).toBeFocused();
      await page.keyboard.press('End');
      await expectScrollSettled(panel);
      await expect(close(page)).not.toBeInViewport();
      // Open, the action, then the focus trap wraps to Close at the top of the header.
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(close(page)).toBeFocused();
      await expectScrollSettled(panel);
      const room = await scroller(panel).boundingBox();
      const button = await close(page).boundingBox();
      if (room === null || button === null) {
        throw new Error('No box to measure');
      }
      expect(button.y).toBeGreaterThanOrEqual(room.y - 0.5);
      expect(button.y + button.height).toBeLessThanOrEqual(room.y + room.height + 0.5);
      await expect(close(page)).toBeInViewport({ ratio: 1 });
    });
  });
}

test.describe('the normal case', () => {
  for (const [name, viewport, query] of [
    ['a phone at its usual text with a long title', PORTRAIT, 'title=long'],
    ['a phone at 200% text with a short title', PORTRAIT, 'text=200'],
    ['the landscape panel at its usual text', LANDSCAPE_PANEL, ''],
  ] as const) {
    test(`${name} keeps the header pinned, with its scroll shadow`, async ({ page }) => {
      const panel = await openPreview(page, viewport, query);
      await expect(header(panel)).not.toHaveAttribute('data-scrolled');
      await expect(footer(panel)).toHaveAttribute('data-continues', '');
      const pinned = await header(panel).boundingBox();
      await wheelToEnd(page, panel);
      await expect(header(panel)).toHaveAttribute('data-scrolled', '');
      await expect(footer(panel)).not.toHaveAttribute('data-continues');
      expect(await header(panel).boundingBox()).toEqual(pinned);
      await expectFooterWhole(page, panel);
    });
  }
});

/*
 * Text size (DESIGN.md, Preview panel; MMR-839): the reason, the fact values,
 * and Close grow with the operator's text size. At 200% text a fixed line
 * height leaves the lines of 32px glyphs 25 apart, so they overlap; a relative
 * one keeps them apart. At the usual text size the numbers stay DESIGN.md's.
 */
const DESKTOP = { height: 900, width: 1280 };

type TextMeasure = { font: number; line: number; overlaps: string[] };

/**
 * The computed font size and line height of the first element `selector`
 * matches in the panel, and every pair of its glyph boxes on different lines
 * that overlap: each text node's line fragments, from a Range, against every
 * other's.
 */
async function measureText(panel: Locator, selector: string): Promise<TextMeasure> {
  return panel
    .locator(selector)
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element);
      const boxes: { text: string; box: DOMRect }[] = [];
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if ((node.textContent ?? '').trim() === '') {
          continue;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) {
          boxes.push({ box, text: (node.textContent ?? '').slice(0, 20) });
        }
      }
      const overlaps: string[] = [];
      for (const [index, a] of boxes.entries()) {
        for (const b of boxes.slice(index + 1)) {
          const otherLine = Math.abs(a.box.top - b.box.top) > 2;
          const across = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
          const down = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
          if (otherLine && across > 0 && down > 0.5) {
            overlaps.push(`"${a.text}" and "${b.text}" by ${down.toFixed(1)}`);
          }
        }
      }
      return {
        font: Number.parseFloat(style.fontSize),
        line: Number.parseFloat(style.lineHeight),
        overlaps,
      };
    });
}

for (const [name, viewport, closeSize, glyphSize, closeRight] of [
  ['the desktop drawer', DESKTOP, 36, 18, 22],
  ['the bottom sheet', PORTRAIT, 44, 20, 8],
] as const) {
  for (const [scale, query] of [
    [1, ''],
    [2, 'text=200'],
  ] as const) {
    test.describe(`${name} at ${String(scale * 100)}% text`, () => {
      test('sets the reason and the fact values in line heights that scale with the text', async ({
        page,
      }) => {
        const panel = await openPreview(page, viewport, query);
        const reason = await measureText(panel, '[data-slot="preview-reason"]');
        expect(reason).toEqual({ font: 16 * scale, line: 25 * scale, overlaps: [] });
        const facts = panel.locator('[data-slot="preview-fact"] dd');
        await expect(facts).toHaveCount(5);
        for (let index = 0; index < 5; index += 1) {
          const value = await measureText(
            panel,
            `[data-slot="preview-fact"]:nth-child(${String(index + 1)}) dd`,
          );
          expect(value).toEqual({ font: 14 * scale, line: 22 * scale, overlaps: [] });
        }
      });

      test('sizes Close and its glyph with the text, centred on the status line', async ({
        page,
      }) => {
        const panel = await openPreview(page, viewport, query);
        const hit = await close(page).boundingBox();
        const glyph = await close(page).locator('svg').boundingBox();
        const sheet = await panel.boundingBox();
        const status = await header(panel).locator('> div').first().boundingBox();
        const statusLine = await header(panel)
          .locator('> div')
          .first()
          .evaluate((element) => Number.parseFloat(getComputedStyle(element).lineHeight));
        if (hit === null || glyph === null || sheet === null || status === null) {
          throw new Error('No box to measure');
        }
        expect(hit.width).toBeCloseTo(closeSize * scale, 0);
        expect(hit.height).toBeCloseTo(closeSize * scale, 0);
        expect(glyph.width).toBeCloseTo(glyphSize * scale, 0);
        expect(glyph.height).toBeCloseTo(glyphSize * scale, 0);
        expect(sheet.x + sheet.width - (hit.x + hit.width)).toBeCloseTo(closeRight * scale, 0);
        expect(hit.y + hit.height / 2).toBeCloseTo(status.y + statusLine / 2, 0);
      });
    });
  }
}
