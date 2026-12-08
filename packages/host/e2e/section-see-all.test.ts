import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * See all on a feed section door (DESIGN.md, Feed blocks, Section head): its
 * text is right-aligned to the section's right edge, the edge its cards end
 * on, not inset by the link's own padding, and it keeps its 44 hit area on a
 * phone (MMR-932). Measured on a project's Work tab in Chromium.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

type Edges = {
  /** The right edge of See all's words. */
  text: number;
  /** The right edge of the section's block, which its cards fill. */
  section: number;
  /** The rightmost card's right edge, or null in a section without cards. */
  cards: number | null;
  /** See all's hit area height. */
  height: number;
};

/** See all's text edge and the section's edges, for the section headed `name`. */
function edges(page: Page, name: string): Promise<Edges> {
  return page.evaluate((title) => {
    const heading = [...document.querySelectorAll('h2')].find((h) =>
      h.textContent?.startsWith(title),
    );
    const section = heading?.closest('section');
    const link = section?.querySelector('[data-slot="section-see-all"]');
    if (section === null || section === undefined || link === null || link === undefined) {
      throw new Error(`No section door ${title} with See all`);
    }
    const words = document.createRange();
    words.selectNodeContents(link);
    const cards = [...section.querySelectorAll('[data-slot="feed-card"]')].map(
      (card) => card.getBoundingClientRect().right,
    );
    return {
      cards: cards.length === 0 ? null : Math.max(...cards),
      height: link.getBoundingClientRect().height,
      section: section.getBoundingClientRect().right,
      text: words.getBoundingClientRect().right,
    };
  }, name);
}

const DOORS = [
  { cards: true, name: 'Now' },
  { cards: true, name: 'Up next' },
  { cards: false, name: 'Shipped this week' },
] as const;

for (const { width, hit } of [
  { hit: 44, width: 390 },
  { hit: 36, width: 1280 },
]) {
  test.describe(`at ${String(width)}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${harness.origin}?form=section-doors`);
      await expect(page.getByRole('link', { name: 'See all in Shipped this week' })).toBeVisible();
    });

    for (const door of DOORS) {
      test(`${door.name}'s See all ends its text on the section's right edge`, async ({ page }) => {
        const at = await edges(page, door.name);
        expect(Math.round(at.text)).toBe(Math.round(at.section));
        if (door.cards) {
          expect(Math.round(at.text)).toBe(Math.round(at.cards ?? Number.NaN));
        }
      });

      test(`${door.name}'s See all keeps its ${String(hit)} hit area`, async ({ page }) => {
        expect(Math.round((await edges(page, door.name)).height)).toBe(hit);
      });
    }
  });
}
