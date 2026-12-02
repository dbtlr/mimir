import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The selected card's button edge (DESIGN.md, Preview panel › The selected
 * card), in Chromium, in both themes. On the selected card's accent wash the
 * card's outline button steps its edge from `ink-faint` to `ink-dim`; the
 * agent's Stop that a scoped Now card carries (MMR-727) keeps the red hairline
 * it wears everywhere else (MMR-805).
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

/** Longer than a control's color transition. */
const SETTLE = 400;

/** The box shadow Chromium computes for an element carrying `classes`, so the test reads the theme's own tokens. */
function shadowOf(page: Page, classes: string) {
  return page.evaluate((className) => {
    const probe = document.createElement('span');
    probe.className = className;
    document.body.append(probe);
    const shadow = getComputedStyle(probe).boxShadow;
    probe.remove();
    return shadow;
  }, classes);
}

/** A feed card, by its title. */
function card(page: Page, title: string) {
  return page.locator('[data-slot="feed-card"]', { hasText: title });
}

/** Open a card's preview, so the card is the selected one, and move the pointer off every button. */
async function select(page: Page, title: string) {
  await page.getByRole('button', { name: title }).click();
  await expect(card(page, title)).toHaveAttribute('data-selected', '');
  await page.mouse.move(0, 0);
  await page.waitForTimeout(SETTLE);
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const theme of ['dark', 'light']) {
  test.describe(`in ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ height: 900, width: 1280 });
      await page.goto(`${harness.origin}?form=selected-card&theme=${theme}`);
      await page.getByRole('button', { name: 'Stop run on MMR-640' }).waitFor();
    });

    test('a selected Now card’s Stop keeps its red hairline', async ({ page }) => {
      const red = await shadowOf(page, 'inset-ring inset-ring-status-blocked/35');
      const stop = card(page, 'Show each clone’s last sync').getByRole('button', {
        name: 'Stop run on MMR-640',
      });
      await expect(stop).toHaveCSS('box-shadow', red);

      await select(page, 'Show each clone’s last sync');

      await expect(stop).toHaveCSS('box-shadow', red);
    });

    test('a selected card’s outline button steps its edge to ink-dim', async ({ page }) => {
      const faint = await shadowOf(page, 'inset-ring inset-ring-ink-faint');
      const dim = await shadowOf(page, 'inset-ring inset-ring-ink-dim');
      expect(dim).not.toBe(faint);
      const start = card(page, 'A card with an outline button').getByRole('button', {
        name: 'Start MMR-1',
      });
      await expect(start).toHaveCSS('box-shadow', faint);

      await select(page, 'A card with an outline button');

      await expect(start).toHaveCSS('box-shadow', dim);
    });
  });
}
