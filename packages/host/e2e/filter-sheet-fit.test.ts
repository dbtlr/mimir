import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The phone Filter sheet's fit in Chromium (DESIGN.md, List page: the Filter
 * sheet's Body): the Seeds Filter at 320 × 844, at 100% and 200% text, on load
 * and through a resize of the viewport or of the text (100% to 200% while
 * open). Its first view ends a field gap (24) below the last
 * field that fits whole, any field past it starts at or below the body's end,
 * and fitting raises no ResizeObserver loop error on `window` (MMR-848: the
 * fit wrote the body's height inside its own observer's callback).
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PHONE = { height: 844, width: 320 };

/**
 * Another phone size the sheet passes through, still below `md`, tall enough
 * that Show fits whole at 200% text (on a shorter phone not even the first
 * field fits, so the body is left uncapped and cuts it, as `firstViewEnd` says).
 */
const RESIZED = { height: 812, width: 375 };

/** Longer than a sheet's slide in. */
const SHEET_MOTION = 600;

/** The Body's field gap, in CSS pixels. */
const FIELD_GAP = 24;

type Fields = { body: { top: number; bottom: number }; fields: { top: number; bottom: number }[] };

/** The sheet body's box and each field's, in viewport pixels. */
function fieldsOf(page: Page): Promise<Fields> {
  return page.locator('[data-slot="filter-sheet-body"]').evaluate((body) => {
    const box = body.getBoundingClientRect();
    return {
      body: { bottom: box.bottom, top: box.top },
      fields: [...body.querySelectorAll('[data-form-block]')].map((field) => {
        const rect = field.getBoundingClientRect();
        return { bottom: rect.bottom, top: rect.top };
      }),
    };
  });
}

/** Lets the observers' frames run after a layout change. */
async function settle(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  await page.waitForTimeout(100);
}

async function openSeedFilter(page: Page, largeText: boolean) {
  await page.setViewportSize(PHONE);
  await page.addInitScript((large) => {
    const errors: string[] = [];
    Object.assign(globalThis, { harnessErrors: errors });
    globalThis.addEventListener('error', (event) => {
      errors.push(event instanceof ErrorEvent ? event.message : event.type);
    });
    if (large) {
      // An operator's 200% text setting doubles the root font size.
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = '200%';
      });
    }
  }, largeText);
  await page.goto(`${harness.origin}?form=seed-filter`);
  await page.getByRole('radiogroup').first().waitFor();
  await page.waitForTimeout(SHEET_MOTION);
}

function errorsOf(page: Page): Promise<string[]> {
  return page.evaluate(() => (globalThis as unknown as { harnessErrors: string[] }).harnessErrors);
}

/** Checks the first view ends a field gap below the last whole field, with the rest wholly below it. */
async function expectFirstViewFits(page: Page, where: string) {
  const { body, fields } = await fieldsOf(page);
  expect(fields.length, where).toBeGreaterThan(0);
  const inView = fields.filter((field) => field.top < body.bottom - 1);
  expect(inView.length, `${where}: the first field shows`).toBeGreaterThan(0);
  for (const [index, field] of inView.entries()) {
    // Each box rounds to whole px on its own, so allow the one px that can part them.
    expect(
      body.bottom - field.bottom,
      `${where}: field ${String(index + 1)} of ${String(fields.length)} is not cut (${JSON.stringify({ body, field })})`,
    ).toBeGreaterThanOrEqual(FIELD_GAP - 1);
  }
  for (const field of fields.slice(inView.length)) {
    expect(field.top, `${where}: a later field starts below the body`).toBeGreaterThanOrEqual(
      body.bottom - 1,
    );
  }
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const largeText of [false, true]) {
  const text = largeText ? '200%' : '100%';
  test(`the Seeds Filter sheet fits its first view with no ResizeObserver error at ${text} text`, async ({
    page,
  }) => {
    await openSeedFilter(page, largeText);
    await settle(page);
    await expectFirstViewFits(page, `on load at ${text}`);
    expect(await errorsOf(page), `on load at ${text}`).toEqual([]);

    await page.setViewportSize(RESIZED);
    await settle(page);
    await expectFirstViewFits(page, `at 375 × 812, ${text}`);
    await page.setViewportSize(PHONE);
    await settle(page);
    await expectFirstViewFits(page, `back at 320 × 844, ${text}`);
    expect(await errorsOf(page), `through a resize at ${text}`).toEqual([]);

    if (!largeText) {
      // Chromium need not report the loop error again on a page that already
      // raised it, so this step proves the resize on a page that has not: the
      // text grows to 200% while the sheet is open.
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      await settle(page);
      await expectFirstViewFits(page, 'after the text grows to 200%');
      expect(await errorsOf(page), 'as the text grows to 200%').toEqual([]);
    }
  });
}
