import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * Between feed sections (DESIGN.md, Spacing): the Needs you deck and a feed
 * card list keep the 32 between feed sections after the block above them,
 * in their card state and their quiet state, and take none when they lead
 * their column (MMR-833). Both wrap their section in the feed's preview
 * wrapper, so this measures real layout in Chromium.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

/** Between feed sections, in px. */
const FEED_SECTION_GAP = 32;

/**
 * The gap above a column's feed block: from the bottom of Home's notifications card above it, or
 * from the column's top when the block leads it. The block's first box is
 * its section, or its quiet line.
 */
function gapAbove(page: Page, column: string): Promise<number> {
  return page.evaluate((name) => {
    const box = document.querySelector(`[data-column="${name}"]`);
    if (box === null) {
      throw new Error(`No column ${name}`);
    }
    const feed = box.querySelector('[data-slot="feed-preview"]');
    const first = feed?.querySelector('section, p');
    if (first === null || first === undefined) {
      throw new Error(`No feed block in ${name}`);
    }
    // Only a column the feed leads measures from its top; any other must hold the card.
    const leads = name.endsWith('-first');
    const card = box.querySelector('[data-sibling] > *');
    if (!leads && card === null) {
      throw new Error(`No notifications card above the feed block in ${name}`);
    }
    const above =
      leads || card === null
        ? box.getBoundingClientRect().top
        : card.getBoundingClientRect().bottom;
    return Math.round(first.getBoundingClientRect().top - above);
  }, column);
}

for (const width of [390, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${harness.origin}?form=feed-spacing`);
      await expect(page.getByText('Nothing needs you.').first()).toBeVisible();
    });

    for (const block of ['deck', 'list']) {
      for (const state of ['quiet', 'cards']) {
        test(`a ${block} in its ${state} state keeps 32 below Home's notifications card`, async ({
          page,
        }) => {
          expect(await gapAbove(page, `${block}-${state}-after`)).toBe(FEED_SECTION_GAP);
        });

        test(`a ${block} in its ${state} state takes no gap first in its column`, async ({
          page,
        }) => {
          expect(await gapAbove(page, `${block}-${state}-first`)).toBe(0);
        });
      }

      test(`a ${block} keeps 32, not twice it, below the card in a flex column`, async ({
        page,
      }) => {
        expect(await gapAbove(page, `${block}-cards-flex`)).toBe(FEED_SECTION_GAP);
      });
    }
  });
}
