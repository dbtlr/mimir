import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The line heights the type tokens draw in Chromium (DESIGN.md, Type):
 * `text-body` is 14 / 23 for prose wherever it is used, and a label is not
 * prose, so it takes `text-label`'s 14 / 20 (MMR-749). jsdom computes no
 * Tailwind, so only a browser can tell a paired line height from the default.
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

test('body copy draws a 23px line with no line height of its own', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto(`${harness.origin}?form=type-rhythm`);
  await expect(page.locator('[data-probe=body]')).toHaveCSS('line-height', '23px');
  await expect(page.getByText('Nothing needs you.')).toHaveCSS('line-height', '23px');
});

test("a default ActionButton's label draws the label's 20px line", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto(`${harness.origin}?form=type-rhythm`);
  await expect(page.getByRole('button', { name: 'Resolve' })).toHaveCSS('line-height', '20px');
});

test("the project picker's name and the phone alert's count draw the label's 20px line", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(`${harness.origin}?form=touch-targets`);
  const alert = page.getByRole('link', { exact: true, name: '1 needs you' });
  await expect(alert).toHaveCSS('line-height', '20px');

  await page.setViewportSize(DESKTOP);
  const picker = page
    .getByRole('complementary', { name: 'Project' })
    .getByRole('button', { exact: true, name: 'MMR Mimir , In progress' });
  await expect(picker.getByText('Mimir', { exact: true })).toHaveCSS('line-height', '20px');
});

test("a bare text-meta line draws 13 / 20 whatever its ancestor's line, on a phone and a desktop", async ({
  page,
}) => {
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await page.goto(`${harness.origin}?form=type-rhythm`);
    for (const probe of ['meta-alone', 'meta-under-sm', 'meta-under-label']) {
      const meta = page.locator(`[data-probe=${probe}]`);
      await expect(meta).toHaveCSS('font-size', '13px');
      await expect(meta).toHaveCSS('line-height', '20px');
    }
  }
});

/**
 * Every `text-meta` element on the page that sets no leading of its own, with
 * the line height it computes, where that is not the role's 13 / 20.
 */
async function strayMetaLines(page: Page): Promise<string[]> {
  return page.locator('.text-meta').evaluateAll((elements) =>
    elements
      .filter((element) => !/(^|\s|:)leading-/.test(element.className))
      .map((element) => {
        const { fontSize, lineHeight } = getComputedStyle(element);
        return `${(element.textContent ?? '').trim().slice(0, 40)}: ${fontSize} / ${lineHeight}`;
      })
      .filter((line) => !line.endsWith(': 13px / 20px')),
  );
}

test('the sidebar and the drawer draw their text-meta rows at 13 / 20', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(`${harness.origin}?form=touch-targets`);
  const sidebar = page.getByRole('complementary', { name: 'Project' });
  await expect(sidebar.getByRole('link', { name: /^← Home/ })).toBeVisible();
  expect(await sidebar.locator('.text-meta').count()).toBeGreaterThan(0);
  expect(await strayMetaLines(page)).toEqual([]);

  await page.setViewportSize(PHONE);
  await page.goto(`${harness.origin}?form=touch-targets`);
  await page.getByRole('button', { name: 'Open project menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Project' });
  await expect(drawer.getByRole('link', { name: /^← Home/ })).toBeVisible();
  expect(await strayMetaLines(page)).toEqual([]);
});
