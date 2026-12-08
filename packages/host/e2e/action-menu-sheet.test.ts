import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The Action menu's phone sheet has one left edge (DESIGN.md, Actions › More;
 * MMR-911), in Chromium: its heading, the record's title and its ID line,
 * starts where its rows' labels start, 20 in from the sheet's edge.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PHONE = { height: 844, width: 390 };

/** The rows' inset from the sheet's edge, in CSS pixels. */
const INSET = 20;

/** Where an element's first line of text starts, in viewport pixels. */
function textLeft(element: Locator): Promise<number> {
  return element.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects()[0]?.left ?? Number.NaN;
  });
}

for (const theme of ['dark', 'light']) {
  test.describe(`in ${theme}`, () => {
    test("the sheet's heading and rows share the 20 inset at 390", async ({ page }) => {
      await page.setViewportSize(PHONE);
      await page.goto(`${harness.origin}?form=action-menu-sheet&theme=${theme}`);
      await page.getByRole('button', { exact: true, name: 'More actions for SMK' }).click();
      const sheet = page.getByRole('dialog', { name: 'Smoke' });
      await expect(sheet).toHaveAccessibleDescription('Project key SMK');

      const edge = (await sheet.boundingBox())?.x ?? Number.NaN;
      const title = sheet.getByRole('heading', { name: 'Smoke' });
      const idLine = sheet.getByText('Project key');
      const rows = ['Edit', 'Edit direction…', 'Archive project', 'Cancel'].map((name) =>
        sheet.getByRole('button', { exact: true, name }),
      );

      const lefts = await Promise.all([title, idLine, ...rows].map(textLeft));
      for (const left of lefts) {
        expect(left - edge).toBeCloseTo(INSET, 0);
      }
    });
  });
}
