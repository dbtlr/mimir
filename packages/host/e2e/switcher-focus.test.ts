import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * Where focus goes when the project switcher closes (MMR-800). Its search box
 * sits in the popup and unmounts with it, so Chromium drops focus to the body
 * unless the switcher hands it back to its header button. jsdom does not move
 * focus off a removed element the same way, so only a browser shows this.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1280 };

/** The switcher in `scope`: the page, or the phone drawer, which holds its own. */
const switcher = (scope: Page | Locator) =>
  scope.getByRole('button', { exact: true, name: 'MMR Mimir , In progress' });
const search = (page: Page) => page.getByRole('combobox', { name: 'Find a project' });

async function openSwitcher(page: Page, scope: Page | Locator = page) {
  await switcher(scope).click();
  await expect(search(page)).toBeFocused();
}

test('Escape from the search box returns focus to the switcher', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(`${harness.origin}?form=touch-targets`);
  await openSwitcher(page);
  await page.keyboard.press('Escape');
  await expect(search(page)).toHaveCount(0);
  await expect(switcher(page)).toBeFocused();
});

test('Escape from + New project returns focus to the switcher', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(`${harness.origin}?form=touch-targets`);
  await openSwitcher(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '+ New project' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search(page)).toHaveCount(0);
  await expect(switcher(page)).toBeFocused();
});

test('Escape in the phone drawer closes the switcher alone and returns focus to it', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(`${harness.origin}?form=touch-targets`);
  await page.getByRole('button', { name: 'Open project menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Project' });
  await openSwitcher(page, drawer);
  await page.keyboard.press('Escape');
  await expect(search(page)).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await expect(switcher(drawer)).toBeFocused();
});
