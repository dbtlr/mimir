import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { contrast, paintedAt } from './color';
import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The line Skeleton (DESIGN.md, Color roles; MMR-912) in Chromium, in both
 * themes: a loading line on a card, on a right Drawer (the Content sheet), in
 * the preview drawer's loading body, and in Settings › Devices' list panels
 * reads at 2:1 or better against the `well-850` it sits on, through the part's
 * own fill. The placeholder card's
 * `well-850` fill showed only its ring there.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const DESKTOP = { height: 900, width: 1280 };

/** The ratio a loading line must reach against its ground. */
const LEGIBLE = 2;

/** Waits until nothing but an endless pulse is moving, so a slide has landed. */
async function expectAtRest(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((animation) => animation.effect?.getTiming().iterations !== Infinity).length,
      ),
    )
    .toBe(0);
}

/**
 * Each line's painted fill against the ground painted 4 below it, in the gap
 * between lines, so the ratio is the one a reader sees.
 */
async function lineContrasts(lines: Locator): Promise<number[]> {
  const page = lines.page();
  const ratios = [];
  for (const line of await lines.all()) {
    const box = await line.boundingBox();
    if (box === null) {
      throw new Error('a loading line has no box');
    }
    // 8 in from the start, or the middle of a mark narrower than 16 (a status dot's stand-in).
    const x = box.x + Math.min(8, box.width / 2);
    const fill = await paintedAt(page, x, box.y + box.height / 2);
    const ground = await paintedAt(page, x, box.y + box.height + 4);
    ratios.push(contrast(fill, ground));
  }
  return ratios;
}

/** Opens a harness page in `theme`, with the OS scheme to match. */
async function open(page: Page, form: string, theme: 'dark' | 'light') {
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize(DESKTOP);
  await page.goto(`${harness.origin}?form=${form}&theme=${theme}`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`a loading line in ${theme}`, () => {
    for (const ground of ['card', 'drawer'] as const) {
      test(`reads at 2:1 or better on a ${ground}`, async ({ page }) => {
        await open(page, 'skeleton-line', theme);
        await expectAtRest(page);
        const lines = page.locator(`[data-ground="${ground}"] [data-slot="skeleton"]`);
        await expect(lines).toHaveCount(3);
        for (const ratio of await lineContrasts(lines)) {
          expect(ratio).toBeGreaterThanOrEqual(LEGIBLE);
        }
      });
    }

    test('reads at 2:1 or better in the preview drawer, through the part', async ({ page }) => {
      await open(page, 'preview-drawer', theme);
      await page
        .getByRole('button', { exact: true, name: 'A task whose details are loading' })
        .click();
      await expectAtRest(page);
      const lines = page.locator('[data-slot="preview-loading"] [data-slot="skeleton"]');
      await expect(lines).toHaveCount(4);
      for (const line of await lines.all()) {
        await expect(line).toHaveAttribute('data-variant', 'line');
      }
      for (const ratio of await lineContrasts(lines)) {
        expect(ratio).toBeGreaterThanOrEqual(LEGIBLE);
      }
    });

    for (const [list, count, heights] of [
      ['Waiting', 3, { 1280: 40, 375: 40 }],
      ['Paired', 4, { 1280: 48, 375: 74 }],
    ] as const) {
      test(`reads at 2:1 or better in Settings › Devices' ${list} panel`, async ({ page }) => {
        await open(page, 'devices-loading', theme);
        const lines = page.getByRole('region', { name: list }).locator('[data-slot="skeleton"]');
        await expect(lines).toHaveCount(count);
        for (const line of await lines.all()) {
          await expect(line).toHaveAttribute('data-variant', 'line');
        }
        for (const ratio of await lineContrasts(lines)) {
          expect(ratio).toBeGreaterThanOrEqual(LEGIBLE);
        }
      });

      if (list === 'Paired') {
        // A placeholder is shaped like the text it stands in for: Unpair's
        // stand-in is a 12px line bar about its label's width, fully rounded,
        // set in a 28 slot where the button sits, 12 in from the row's end as
        // the label is; not a slab the button's size.
        test("draws Unpair's stand-in as a line the label's shape, in the button's slot", async ({
          page,
        }) => {
          for (const width of [1280, 375] as const) {
            await open(page, 'devices-loading', theme);
            await page.setViewportSize({ height: 800, width });
            const row = page.getByRole('region', { name: list }).getByRole('status');
            const bar = row.locator('[data-slot="skeleton"]').last();
            const shape = await bar.evaluate((element) => {
              const box = element.getBoundingClientRect();
              const slot = element.parentElement?.getBoundingClientRect();
              const rowBox = element.closest('[role="status"]')?.getBoundingClientRect();
              return {
                height: box.height,
                radius: Number.parseFloat(getComputedStyle(element).borderTopLeftRadius),
                right: (rowBox?.right ?? 0) - 16 - box.right,
                slot: slot?.height,
                width: box.width,
              };
            });
            expect(shape.height).toBe(12);
            expect(shape.radius).toBeGreaterThanOrEqual(6);
            expect(shape.width).toBeGreaterThanOrEqual(32);
            expect(shape.width).toBeLessThanOrEqual(48);
            expect(shape.slot).toBe(28);
            expect(shape.right).toBe(12);
          }
        });
      }

      // The loading row stands as tall as the row that replaces it: a Waiting row
      // with a short name is 40; a Paired row is 48 on one line, and 74 on a phone,
      // where its Unpair wraps under the name and detail.
      test(`stands as tall as a loaded ${list} row at 1280 and 375`, async ({ page }) => {
        for (const width of [1280, 375] as const) {
          await open(page, 'devices-loading', theme);
          await page.setViewportSize({ height: 800, width });
          const row = page.getByRole('region', { name: list }).getByRole('status');
          const box = await row.boundingBox();
          expect(box?.height).toBe(heights[width]);
        }
      });
    }
  });
}
