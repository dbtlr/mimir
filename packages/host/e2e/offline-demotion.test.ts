import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { contrast, luminance, paintedAt } from './color';
import type { Rgb } from './color';
import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The offline page's dimming (DESIGN.md, Color roles; ADR 0019, MMR-771
 * refinement) in Chromium, in both themes, from the pixels it paints: a card
 * stands off the page as it does online, the page's ground loses its hue with
 * its cards, `ink-dim` keeps its online contrast on the page, and the bar under
 * the page keeps its online color. The page is the Needs you page over a
 * seeded read; `&offline` fails its next read.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const DESKTOP = { height: 900, width: 1280 };

/** Longer than the filter's 400ms transition. */
const SETTLE = 600;

async function openPage(page: Page, theme: string, state: 'online' | 'offline') {
  await page.setViewportSize(DESKTOP);
  await page.goto(
    `${harness.origin}?form=needs-you-page&theme=${theme}${state === 'offline' ? '&offline' : ''}`,
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Needs you' })).toBeVisible();
  const banner = page.getByRole('status').filter({ hasText: 'Offline — last synced' });
  if (state === 'offline') {
    await expect(banner).toBeVisible();
    await page.waitForTimeout(SETTLE);
  } else {
    await expect(banner).toHaveCount(0);
  }
}

/** The fill of the first card and the page ground beside it, as painted. */
async function cardAndGround(page: Page) {
  const box = await page.locator('[data-slot="feed-card"]').first().boundingBox();
  if (box === null) {
    throw new Error('the page shows no card');
  }
  return {
    // Inside the card's bottom left corner, clear of its text and its edge.
    card: await paintedAt(page, box.x + 8, box.y + box.height - 8),
    // In the page's gutter, clear of the card's shadow.
    ground: await paintedAt(page, box.x - 7, box.y + box.height / 2),
  };
}

/** A block of `ink-dim` at the top of the page's column, and the page ground beside it, as painted. */
async function inkDimAndGround(page: Page) {
  const box = await page.locator('main').evaluate((main) => {
    const swatch = document.createElement('div');
    swatch.style.cssText = 'width:16px;height:16px;background:var(--color-ink-dim)';
    main.firstElementChild?.prepend(swatch);
    const { x, y } = swatch.getBoundingClientRect();
    return { x, y };
  });
  return {
    ground: await paintedAt(page, box.x + 32, box.y + 8),
    ink: await paintedAt(page, box.x + 8, box.y + 8),
  };
}

/** How far a color is from grey: the gap between its highest and lowest channels. */
function hue({ r, g, b }: Rgb): number {
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/** A block of `accent` inside the first card, as painted: a hued color on a card. */
async function accentInCard(page: Page) {
  const box = await page
    .locator('[data-slot="feed-card"]')
    .first()
    .evaluate((card) => {
      const swatch = document.createElement('div');
      swatch.style.cssText = 'width:16px;height:16px;background:var(--color-accent)';
      card.prepend(swatch);
      const { x, y } = swatch.getBoundingClientRect();
      return { x, y };
    });
  return paintedAt(page, box.x + 8, box.y + 8);
}

/** The scroller's ground beside the page's column, where only the scroller itself paints. */
async function groundBesideColumn(page: Page) {
  const box = await page.locator('main').boundingBox();
  if (box === null) {
    throw new Error('the page shows no scroller');
  }
  return paintedAt(page, box.x + 10, box.y + box.height / 2);
}

/** The fill of the solid button in the bar under the page's scroller, as painted. */
async function barButton(page: Page) {
  const box = await page.getByRole('link', { name: /^Work through/u }).boundingBox();
  if (box === null) {
    throw new Error('the page shows no bar');
  }
  // Inside the button's left padding, clear of its label and its corners.
  return paintedAt(page, box.x + 6, box.y + box.height / 2);
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const theme of ['dark', 'light']) {
  test.describe(`in ${theme}`, () => {
    test('an offline card stands off the page as it does online', async ({ page }) => {
      await openPage(page, theme, 'online');
      const online = await cardAndGround(page);
      await openPage(page, theme, 'offline');
      const offline = await cardAndGround(page);

      expect(luminance(offline.card)).toBeGreaterThan(luminance(offline.ground));
      const drift = contrast(offline.card, offline.ground) - contrast(online.card, online.ground);
      expect(Math.abs(drift)).toBeLessThan(0.02);
    });

    test('an offline page’s ground loses its hue with its cards', async ({ page }) => {
      await openPage(page, theme, 'online');
      const online = { accent: await accentInCard(page), ground: await groundBesideColumn(page) };
      await openPage(page, theme, 'offline');
      const offline = { accent: await accentInCard(page), ground: await groundBesideColumn(page) };

      expect(hue(offline.ground)).toBeLessThan(hue(online.ground));
      expect(hue(offline.accent)).toBeLessThan(hue(online.accent));
    });

    test('ink-dim reads on an offline page as it does online, at 4.5:1 or better', async ({
      page,
    }) => {
      await openPage(page, theme, 'online');
      const online = await inkDimAndGround(page);
      await openPage(page, theme, 'offline');
      const offline = await inkDimAndGround(page);

      const ratio = contrast(offline.ink, offline.ground);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
      // Draining hue keeps a color's lightness to within rounding. The darkening it replaced moved
      // this by 1.6 in light and 2.1 in dark.
      expect(Math.abs(ratio - contrast(online.ink, online.ground))).toBeLessThan(0.2);
    });

    test('the bar under an offline page keeps its online color', async ({ page }) => {
      await openPage(page, theme, 'online');
      const online = await barButton(page);
      await openPage(page, theme, 'offline');

      expect(hue(online)).toBeGreaterThan(0);
      expect(await barButton(page)).toStrictEqual(online);
    });
  });
}
