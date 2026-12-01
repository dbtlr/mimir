import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The invalid edge on the multiple Combobox and the Select (DESIGN.md, Color
 * roles: an invalid control takes the `status-blocked` edge, hovered or not),
 * in Chromium, in both themes. The chips box draws the edge its inner input's
 * invalid state sets, so hover must not warm it to `ink-dim`; the Select's
 * trigger must leave its `ink-faint` resting edge. Record-picker-edge.test.ts
 * covers the edit sheet's own controls.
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

/** Resolve the theme's blocked edge through Chromium's computed color serialization. */
function blockedColor(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--color-status-blocked)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
}

const CONTROLS = [
  { name: 'the multiple Combobox’s chips box', probe: 'chips' },
  { name: 'the Select’s trigger', probe: 'select' },
];

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const theme of ['dark', 'light']) {
  // oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
  for (const { name, probe } of CONTROLS) {
    test(`an invalid field gives ${name} the blocked edge in ${theme}, hovered or not`, async ({
      page,
    }) => {
      await page.setViewportSize({ height: 800, width: 1280 });
      await page.goto(`${harness.origin}?form=invalid-edges&theme=${theme}`);
      const control = page.locator(`[data-probe="${probe}"]`);
      await control.waitFor();
      const blocked = await blockedColor(page);

      await page.mouse.move(0, 0);
      await page.waitForTimeout(SETTLE);
      await expect(control).toHaveCSS('border-top-color', blocked);
      await control.hover();
      await page.waitForTimeout(SETTLE);
      await expect(control).toHaveCSS('border-top-color', blocked);
    });
  }
}
