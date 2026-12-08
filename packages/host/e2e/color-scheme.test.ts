import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The parts the browser draws itself (a native picker, a native select, a
 * scrollbar where the console's scrollbar color is not honored) follow CSS
 * `color-scheme`, not the console's tokens (DESIGN.md, Color roles). The root
 * carries the theme's scheme, every element inherits it, and it moves with the
 * Appearance switch whichever scheme the system is set to.
 */

type Scheme = 'dark' | 'light';

const OPPOSITE: Record<Scheme, Scheme> = { dark: 'light', light: 'dark' };

const PICK_LABEL: Record<Scheme, string> = { dark: 'Dark', light: 'Light' };

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

/** The Appearance page beside the browser-drawn probes, with the system set to `system`. */
async function openAppearance(page: Page, system: Scheme) {
  await page.emulateMedia({ colorScheme: system });
  await page.goto(`${harness.origin}?form=color-scheme`);
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible();
}

/** The computed `color-scheme` of the root and of each browser-drawn probe. */
function schemes(page: Page) {
  return page.evaluate(() =>
    Object.fromEntries(
      [
        ['root', ':root'],
        ['date', '[data-probe=date]'],
        ['select', '[data-probe=select]'],
        ['scroller', '[data-probe=scroller]'],
      ].map(([part, selector]) => {
        const element = document.querySelector(selector);
        return [part, element === null ? 'missing' : getComputedStyle(element).colorScheme];
      }),
    ),
  );
}

/** Expects the document to be themed `scheme`: its attribute, and every part's color-scheme. */
async function expectScheme(page: Page, scheme: Scheme) {
  await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
  await expect
    .poll(() => schemes(page))
    .toEqual({
      date: scheme,
      root: scheme,
      scroller: scheme,
      select: scheme,
    });
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const system of ['dark', 'light'] as const) {
  test(`with no pick, the color-scheme follows a ${system} system`, async ({ page }) => {
    await openAppearance(page, system);
    await expectScheme(page, system);
  });

  test(`picking ${OPPOSITE[system]} on a ${system} system sets ${OPPOSITE[system]} color-scheme`, async ({
    page,
  }) => {
    const pick = OPPOSITE[system];
    await openAppearance(page, system);
    await page.getByRole('radio', { name: PICK_LABEL[pick] }).click();
    await expectScheme(page, pick);
    // The pick holds across a reload, against the system.
    await page.reload();
    await expectScheme(page, pick);
    // And switching back lands on the system's own scheme.
    await page.getByRole('radio', { name: PICK_LABEL[system] }).click();
    await expectScheme(page, system);
  });
}

test('Match system hands the color-scheme back to the system as it changes', async ({ page }) => {
  await openAppearance(page, 'dark');
  await page.getByRole('radio', { name: 'Light' }).click();
  await expectScheme(page, 'light');
  await page.getByRole('radio', { name: 'Match system' }).click();
  await expectScheme(page, 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expectScheme(page, 'light');
});
