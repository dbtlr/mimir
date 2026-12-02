import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * An abandoned finished row's reason wraps (MMR-849): one long unbroken token
 * breaks inside the row instead of running under the time column or past the
 * row's edge. jsdom has no layout, so this measures real boxes in Chromium.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

/** The row's box, its text column's, and its time's, in px. */
function boxes(page: Page, row: string) {
  return page.evaluate((name) => {
    const link = document.querySelector(`[data-row="${name}"] a`);
    const time = link?.lastElementChild;
    const text = time?.previousElementSibling;
    if (link === null || link === undefined || time == null || text == null) {
      throw new Error(`No finished row ${name}`);
    }
    return {
      overflows: link.scrollWidth > link.clientWidth || text.scrollWidth > text.clientWidth,
      row: link.getBoundingClientRect().toJSON() as DOMRect,
      text: text.getBoundingClientRect().toJSON() as DOMRect,
      time: time.getBoundingClientRect().toJSON() as DOMRect,
    };
  }, row);
}

for (const width of [390, 1280]) {
  test.describe(`at ${width}px`, () => {
    test('a long abandon reason wraps clear of the time', async ({ page }) => {
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${harness.origin}?form=finished-row`);
      await expect(page.getByText('Dead end with a long reason')).toBeVisible();
      const abandoned = await boxes(page, 'abandoned');
      expect(abandoned.overflows).toBe(false);
      expect(abandoned.text.right).toBeLessThanOrEqual(abandoned.time.left);
      expect(abandoned.time.right).toBeLessThanOrEqual(abandoned.row.right);
      // The time sits on the row's first line, level with a done row's.
      const done = await boxes(page, 'done');
      expect(abandoned.time.top - abandoned.row.top).toBe(done.time.top - done.row.top);
    });
  });
}

// The reason is a meta line: 13 / 20, as DESIGN.md's meta lines set (MMR-849).
test('an abandon reason sets its lines at 13 / 20', async ({ page }) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto(`${harness.origin}?form=finished-row`);
  await expect(page.getByText('Dead end with a long reason')).toBeVisible();
  const reason = page
    .locator('[data-row="abandoned"]')
    .getByText(/superseded-by-/)
    .last();
  const { fontSize, lineHeight } = await reason.evaluate((element) => {
    const style = getComputedStyle(element);
    return { fontSize: style.fontSize, lineHeight: style.lineHeight };
  });
  expect(fontSize).toBe('13px');
  expect(lineHeight).toBe('20px');
});
