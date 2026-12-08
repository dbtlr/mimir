import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { contrast, paintedAt } from './color';
import type { Rgb } from './color';
import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * A disabled outline button (DESIGN.md, Color roles; MMR-936) in Chromium, in
 * both themes, on an offline Needs you page at phone width: a card's write
 * (Clear stop, Answer…) is `aria-disabled`, keeps its faded edge, and draws its
 * label in `ink-dim` at full opacity, 4.5:1 or better on the card. Beside an
 * enabled card button it still reads as disabled: a dimmer label and a fainter
 * edge.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PHONE = { height: 844, width: 390 };

/** Longer than the offline filter's 400ms transition. */
const SETTLE = 600;

async function openOffline(page: Page, theme: string) {
  await page.setViewportSize(PHONE);
  await page.goto(`${harness.origin}?form=needs-you-page&theme=${theme}&offline`);
  await expect(page.getByRole('status').filter({ hasText: 'Offline — last synced' })).toBeVisible();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(SETTLE);
}

/** A card's outline button, disabled or enabled, scrolled into view. */
async function cardButton(page: Page, disabled: boolean): Promise<Locator> {
  const button = page
    .locator('[data-slot="feed-card-action"] > button')
    .and(page.locator(disabled ? '[aria-disabled="true"]' : ':not([aria-disabled])'))
    .first();
  await button.scrollIntoViewIfNeeded();
  return button;
}

function rgb(color: string): Rgb {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return { b, g, r };
}

/**
 * The computed label color of `button`, composited at the opacity of every
 * layer from the button up to its card, against the card's computed ground.
 */
async function labelContrast(button: Locator): Promise<number> {
  const colors = await button.evaluate((element) => {
    const card = element.closest('[data-slot="feed-card"]');
    if (card === null) {
      throw new Error('the button sits on no card');
    }
    let opacity = 1;
    for (let at: Element | null = element; at !== null && at !== card; at = at.parentElement) {
      opacity *= Number(getComputedStyle(at).opacity);
    }
    return {
      ground: getComputedStyle(card).backgroundColor,
      label: getComputedStyle(element).color,
      opacity: opacity * Number(getComputedStyle(card).opacity),
    };
  });
  const ground = rgb(colors.ground);
  const label = rgb(colors.label);
  const over = (channel: keyof Rgb) =>
    label[channel] * colors.opacity + ground[channel] * (1 - colors.opacity);
  return contrast({ b: over('b'), g: over('g'), r: over('r') }, ground);
}

/** The painted contrast of `button`'s top edge against the card just above it. */
async function edgeContrast(page: Page, button: Locator): Promise<number> {
  const box = await button.boundingBox();
  if (box === null) {
    throw new Error('the button is not laid out');
  }
  const x = box.x + box.width / 2;
  // The inset ring's top row, and the card 4px above the button.
  return contrast(await paintedAt(page, x, box.y), await paintedAt(page, x, box.y - 4));
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const theme of ['dark', 'light']) {
  test.describe(`in ${theme}`, () => {
    test('an offline card’s disabled outline button draws its label at 4.5:1 or better on the card', async ({
      page,
    }) => {
      await openOffline(page, theme);
      const held = await cardButton(page, true);
      await expect(held).toHaveText(/^(Clear stop|Answer…)$/u);

      expect(await held.evaluate((element) => getComputedStyle(element).opacity)).toBe('1');
      expect(await labelContrast(held)).toBeGreaterThanOrEqual(4.5);
    });

    test('a disabled outline button still reads as disabled beside an enabled one', async ({
      page,
    }) => {
      await openOffline(page, theme);
      const held = await cardButton(page, true);
      const heldLabel = await labelContrast(held);
      const heldEdge = await edgeContrast(page, held);
      const live = await cardButton(page, false);
      const liveLabel = await labelContrast(live);
      const liveEdge = await edgeContrast(page, live);

      expect(liveLabel - heldLabel).toBeGreaterThan(2);
      expect(heldEdge).toBeLessThan(liveEdge);
      expect(heldEdge).toBeLessThan(1.6);
    });
  });
}
