import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * A right Drawer at rest leaves no stale marks in the viewport's last pixel
 * column (MMR-913; the preview's override in `src/components/ui/drawer.tsx`).
 * UI SDK keeps `will-change: translate` on a Drawer after its slide, and
 * while that hint holds the layer, Chromium may keep pixels it rastered
 * mid-slide: the preview drawer showed light marks at x=1279 beside its header
 * and footer hairlines (MMR-873). The Content sheet and the Form sheet are
 * checked here, each with content that reaches its footer, in more than one
 * shape, in both themes. Each mounts closed and opens from a button, as the
 * console opens it, and is checked once it comes to rest; the task edit sheet
 * opens without a slide, as it does in the console (MMR-s219). The marks
 * came with some content and not other, and not on every run: without its
 * override the preview drawer showed them on 3 to 5 runs in 6, and these
 * sheets, which keep the hint, showed none in 24 captures after their slide
 * (three sheets, both themes, four runs each).
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const DESKTOP = { height: 900, width: 1280 };

/** Waits until nothing but an endless pulse is moving, so the slide has landed. */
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
 * The rows, from the top of the viewport, where the last pixel column draws
 * other than the column beside it. A sheet's edge column is its padding, so
 * the two match on every row of a clean sheet.
 */
async function staleRows(page: Page): Promise<number[]> {
  const shot = await page.screenshot({
    clip: { height: DESKTOP.height, width: 2, x: DESKTOP.width - 2, y: 0 },
  });
  return page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error('no 2d canvas context');
    }
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, 2, image.height);
    const rows = [];
    for (let row = 0; row < image.height; row += 1) {
      const inner = data.slice(row * 8, row * 8 + 4).join(',');
      const last = data.slice(row * 8 + 4, row * 8 + 8).join(',');
      if (inner !== last) {
        rows.push(row);
      }
    }
    return rows;
  }, shot.toString('base64'));
}

/**
 * Each sheet, by its harness address, the width it opens at from `md`, and
 * whether it slides in. The task edit sheet keys its form by the opening
 * (`useOpeningKey`), so each opening mounts its Drawer already open, and it
 * appears at rest without a slide, as it does on a task's page.
 */
const SHEETS = [
  { form: 'content-prose', name: 'the Content sheet with prose', slides: true, width: 440 },
  {
    form: 'content-rows',
    name: 'the Content sheet with rows and two actions',
    slides: true,
    width: 440,
  },
  { form: 'form-long', name: 'a Form sheet with long text fields', slides: true, width: 640 },
  { form: 'task-edit&closed', name: 'the task edit Form sheet', slides: false, width: 640 },
] as const;

/**
 * Opens the sheet from its button, as the console does, and returns the left
 * edge the sheet's content drew at on each frame from the click until it came
 * to rest at the viewport's right edge.
 */
async function openAndSlide(page: Page, width: number): Promise<number[]> {
  await page.evaluate(() => {
    const lefts: number[] = [];
    const frame = () => {
      const content = document.querySelector('[data-slot="drawer-content"]');
      if (content !== null) {
        lefts.push(Math.round(content.getBoundingClientRect().x));
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    Object.assign(globalThis, { sheetLefts: lefts });
  });
  await page.getByRole('button', { name: 'Open the sheet' }).click();
  const content = page.locator('[data-slot="drawer-content"]');
  await expect(content).toHaveAttribute('data-side', 'right');
  await expect.poll(async () => (await content.boundingBox())?.x).toBe(DESKTOP.width - width);
  await expectAtRest(page);
  return page.evaluate(() => (globalThis as unknown as { sheetLefts: number[] }).sheetLefts);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`at rest after opening in ${theme}, at 1280`, () => {
    for (const sheet of SHEETS) {
      test(`${sheet.name} draws its last pixel column as the one beside it`, async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        await page.goto(`${harness.origin}?form=${sheet.form}&theme=${theme}`);
        await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0);
        const lefts = await openAndSlide(page, sheet.width);
        if (sheet.slides) {
          // It slid: it drew at more than one place between the viewport's edge and its own.
          const onTheWay = lefts.filter((left) => left > DESKTOP.width - sheet.width);
          expect(new Set(onTheWay).size).toBeGreaterThan(1);
        }
        const box = await page.locator('[data-slot="drawer-content"]').boundingBox();
        expect(box?.width).toBe(sheet.width);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBe(DESKTOP.width);
        expect(await staleRows(page)).toStrictEqual([]);
      });
    }
  });
}
