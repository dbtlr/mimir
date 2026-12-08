import { expect, test } from '@playwright/test';

import { contrast, paintedAt } from './color';
import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * Settings › Devices' "Enter a code" (DESIGN.md, Color roles: a control's
 * edge meets 3:1 against the surface it sits on), in Chromium, in both
 * themes. It is an outline on the page ground (`well-900`), so it takes the
 * page outline's `ink-dim` edge (`pageOutline`), as a record header's
 * outline buttons do.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const theme of ['dark', 'light']) {
  // oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
  for (const width of [390, 1280]) {
    test(`in ${theme} at ${String(width)}, “Enter a code” draws its edge at 3:1 or better on the page`, async ({
      page,
    }) => {
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${harness.origin}?form=devices-loading&theme=${theme}`);
      const enter = page.getByRole('link', { exact: true, name: 'Enter a code' });
      await expect(enter).toBeVisible();
      await page.mouse.move(0, 0);
      const box = await enter.boundingBox();
      if (box === null) {
        throw new Error('No box to measure');
      }
      const x = box.x + box.width / 2;
      // The inset ring's top row, and the page 4px above the button.
      const edge = await paintedAt(page, x, box.y);
      const ground = await paintedAt(page, x, box.y - 4);
      expect(contrast(edge, ground)).toBeGreaterThanOrEqual(3);
    });
  }
}
