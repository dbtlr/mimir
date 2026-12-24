import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, boxOf, setTextSize } from './helpers';
import { test } from './kit-worker';

/*
 * Form controls and their labels follow the browser's text size (DESIGN.md,
 * Type), measured on `/kit`, which holds every shared control: at a 32px
 * default each sets its text and its line at twice what it does at 16px. A
 * form's footer after a save that partly failed is measured here too, as only
 * the kit shows that state without a failing write.
 */

test.use({ actionTimeout: 15_000 });

const DEFAULT = 16;
const DOUBLE = 32;

/** What a person reads or types in: a field, its label, a choice's label, an option. */
const CONTROLS =
  'input:not([type="hidden"], [type="radio"], [type="checkbox"]), textarea, label, [role="combobox"], [role="option"], [contenteditable="true"], [data-slot="select-trigger"], [data-slot="field-label"]';

type Text = { line: number; name: string; size: number };

/** The type size and line height of every control shown in `scope`, in order. */
const controlText = (scope: Locator): Promise<Text[]> =>
  scope.evaluate(
    (root, selector) =>
      [...root.querySelectorAll<HTMLElement>(selector)]
        .filter((control) => control.checkVisibility() && control.offsetWidth > 1)
        .map((control) => {
          const style = getComputedStyle(control);
          return {
            line: Number.parseFloat(style.lineHeight),
            name: `${control.tagName.toLowerCase()} ${control.getAttribute('aria-label') ?? control.textContent.slice(0, 40)}`,
            size: Number.parseFloat(style.fontSize),
          };
        }),
    CONTROLS,
  );

/** Measures `scope` at both text sizes and expects the second to be twice the first. */
async function expectDoubles(page: Page, scope: Locator, atLeast: number) {
  await setTextSize(page, DEFAULT);
  await expect(page.locator('html')).toHaveCSS('font-size', '16px');
  const before = await controlText(scope);
  expect(before.length).toBeGreaterThanOrEqual(atLeast);
  await setTextSize(page, DOUBLE);
  await expect(page.locator('html')).toHaveCSS('font-size', '32px');
  const after = await controlText(scope);
  expect(after).toEqual(
    before.map(({ line, name, size }) => ({ line: line * 2, name, size: size * 2 })),
  );
}

test.afterEach(async ({ page }) => {
  await setTextSize(page, DEFAULT);
});

test('a form sheet’s fields, labels, tags and picker follow the browser text size', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize({ height: 900, width: 1600 });
  await page.goto(kitUrl);
  await page.getByRole('button', { exact: true, name: 'Edit task…' }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit task' });
  await atRest(sheet);
  await expectDoubles(page, sheet, 8);
});

test('a Select’s value and options follow the browser text size', async ({ kitUrl, page }) => {
  await page.setViewportSize({ height: 900, width: 1600 });
  await page.goto(kitUrl);
  const status = page.getByRole('combobox', { name: 'Status' }).first();
  await expectDoubles(page, status.locator('xpath=..'), 1);
  await status.click();
  await expectDoubles(page, page.locator('[data-slot="select-content"][data-open]'), 4);
});

test('a record picker’s rows follow the browser text size', async ({ kitUrl, page }) => {
  await page.setViewportSize({ height: 900, width: 1600 });
  await page.goto(kitUrl);
  await page
    .getByRole('button', { name: /^Project/ })
    .first()
    .click();
  await expectDoubles(page, page.locator('[data-slot="combobox-content"][data-open]'), 3);
});

test('a checkbox’s label follows the browser text size, and its row keeps its place', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize({ height: 900, width: 1600 });
  await page.goto(kitUrl);
  await page.getByRole('button', { exact: true, name: 'New project…' }).click();
  const sheet = page.getByRole('dialog', { name: 'New project' });
  await atRest(sheet);
  await sheet.getByRole('button', { name: 'Advanced' }).click();
  const label = sheet.getByText('Plan first');
  await expect(label).toBeVisible();
  await expectDoubles(page, label.locator('xpath=..'), 1);
  // The row pulls back the tap area around its line, so it takes the line's height in the form.
  const taken = await label.locator('xpath=..').evaluate((row) => {
    const style = getComputedStyle(row);
    return (row as HTMLElement).offsetHeight + Number.parseFloat(style.marginTop) * 2;
  });
  expect(taken).toBeCloseTo(44, 0);
});

test('a growing text box shows four whole lines before it scrolls, at both text sizes', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize({ height: 900, width: 1600 });
  await page.goto(kitUrl);
  const box = page.getByRole('textbox', { exact: true, name: 'Add a note' }).first();
  for (const [standard, height] of [
    [DEFAULT, 110],
    [DOUBLE, 218],
  ] as const) {
    await setTextSize(page, standard);
    await box.fill('one\ntwo\nthree\nfour');
    await expect.poll(() => box.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(height);
    expect(await box.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    await box.fill('one\ntwo\nthree\nfour\nfive');
    expect(await box.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(height);
  }
});

test('a form’s Close and Save stay together under a note that leaves them no room', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize({ height: 900, width: 1600 });
  await setTextSize(page, DOUBLE);
  await page.goto(kitUrl);
  await page.getByRole('button', { exact: true, name: 'Edit task…' }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit task' });
  await atRest(sheet);
  const footer = sheet.locator('[data-slot="form-sheet-footer"]');
  const note = await boxOf(footer.getByText('Size and tags saved.'));
  const close = await boxOf(footer.getByRole('button', { name: 'Close' }));
  const save = await boxOf(footer.getByRole('button', { name: 'Save' }));
  expect(close.top).toBe(save.top);
  expect(note.bottom).toBeLessThanOrEqual(close.top);
});
