import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, boxOf, contrast, setTextSize } from './helpers';
import type { Rgb } from './helpers';
import { test } from './kit-worker';

/*
 * What guidance adds to the patterns, measured on `/kit` (DESIGN.md, Changed
 * words, and each pattern's own table): the marks' looks and contrast, Reason
 * with `roomy`, a Walkthrough row without Back, and the warning banner's edge.
 */

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1280 };

/** The color a CSS value paints over the ground behind `target`, and its text's own color, as the browser blends them. */
const painted = (target: Locator): Promise<{ ground: Rgb; text: Rgb }> =>
  target.evaluate((element) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) {
      throw new Error('no canvas');
    }
    const layers: string[] = [];
    for (let at: Element | null = element; at !== null; at = at.parentElement) {
      layers.unshift(getComputedStyle(at).backgroundColor);
    }
    const pixel = (): [number, number, number] => {
      const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
      return [r, g, b];
    };
    const paint = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    };
    for (const layer of layers) {
      paint(layer);
    }
    const ground = pixel();
    paint(getComputedStyle(element).color);
    return { ground, text: pixel() };
  });

const open = async (page: Page, name: string, dialog: string) => {
  await page.getByRole('button', { exact: true, name }).click();
  const layer = page.getByRole('dialog', { name: dialog });
  await atRest(layer);
  return layer;
};

for (const scheme of ['dark', 'light'] as const) {
  test(`in ${scheme}, each mark reads at 4.5:1 and by its shape, with no hue`, async ({
    kitUrl,
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(PHONE);
    await page.goto(kitUrl);
    const marks = page.locator('[data-kit="marks"]');
    for (const [mark, line, style, weight] of [
      ['added', 'underline', 'solid', '400'],
      ['removed', 'line-through', 'solid', '400'],
      ['late', 'underline', 'wavy', '600'],
    ] as const) {
      const run = marks.locator(`[data-mark="${mark}"]`).first();
      await expect(run).toHaveCSS('text-decoration-line', line);
      await expect(run).toHaveCSS('text-decoration-style', style);
      await expect(run).toHaveCSS('font-weight', weight);
      const { ground, text } = await painted(run);
      expect(contrast(text, ground)).toBeGreaterThanOrEqual(4.5);
      // The ink's own cast is the most a mark may carry: teal, green, and violet each say something else.
      expect(Math.max(...ground) - Math.min(...ground)).toBeLessThan(32);
      const inCode = await painted(marks.locator(`pre [data-mark="${mark}"]`).first());
      expect(contrast(inCode.text, inCode.ground)).toBeGreaterThanOrEqual(4.5);
    }
    // A late edit stands out from the added words around it by more than its underline.
    const added = await painted(marks.locator('[data-mark="added"]').first());
    const late = await painted(marks.locator('[data-mark="late"]').first());
    expect(contrast(late.ground, added.ground)).toBeGreaterThan(1.1);
    // A marked run wraps with its line rather than widen a phone.
    expect(await marks.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
}

test('Reason with roomy has 44 buttons on a phone and 36 from 768, and without it keeps its own', async ({
  kitUrl,
  page,
}) => {
  for (const [viewport, height] of [
    [PHONE, 44],
    [DESKTOP, 36],
  ] as const) {
    await page.setViewportSize(viewport);
    await page.goto(kitUrl);
    const dialog = await open(page, 'Send the change back…', 'Send this change back?');
    await expect(dialog).toHaveCSS('padding-top', '20px');
    for (const name of ['Cancel', 'Send back']) {
      expect((await boxOf(dialog.getByRole('button', { name }))).height).toBe(height);
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    const plain = await open(page, 'Reject…', 'Reject MMR-219');
    expect((await boxOf(plain.getByRole('button', { name: 'Cancel' }))).height).toBeLessThan(32);
  }
});

test('a Walkthrough row without Back gives the commit the phone’s row, and its own column from 768', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(kitUrl);
  let layer = await open(page, 'Show the refusal…', 'Only a host owns a board’s store');
  const commit = () => boxOf(layer.getByRole('button', { name: 'Send for a new check' }));
  await expect(layer.getByRole('button', { name: 'Back' })).toHaveCount(0);
  expect((await commit()).width).toBe(PHONE.width - 2 * 20);

  await page.setViewportSize(DESKTOP);
  await page.goto(kitUrl);
  layer = await open(page, 'Show the refusal…', 'Only a host owns a board’s store');
  const wide = await commit();
  expect(wide.width).toBe(220);
  // The 600 column's right edge, where every other step's commit ends.
  expect(wide.x + wide.width).toBe(48 + 600);

  // At 200% text the same width is under 48rem, so the button fills the row as a phone's does.
  await setTextSize(page, 32);
  await page.goto(kitUrl);
  layer = await open(page, 'Show the refusal…', 'Only a host owns a board’s store');
  const row = await boxOf(
    layer.getByRole('button', { name: 'Send for a new check' }).locator('..'),
  );
  expect((await commit()).width).toBe(row.width);
});

test('the rail names its closing step as the caller does, and the editor its second tab', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(kitUrl);
  const layer = await open(page, 'Review the rule…', 'Only a host owns a board’s store');
  const steps = layer.getByRole('navigation', { name: 'Steps' });
  await expect(steps.getByRole('button', { name: 'Your call' })).toBeDisabled();
  await layer.getByRole('button', { name: 'Close the walkthrough' }).click();

  const sheet = await open(page, 'Edit the draft…', 'Edit the draft');
  await sheet.getByRole('tab', { name: 'What changed' }).click();
  await expect(sheet.locator('[data-mark="removed"]').first()).toBeVisible();
  await sheet.getByRole('tab', { name: 'Write' }).click();
  await expect(sheet.getByRole('textbox', { name: 'Wording' })).toBeVisible();
});

test('the warning banner takes the red edge at 40%', async ({ kitUrl, page }) => {
  await page.goto(kitUrl);
  const banner = page.getByRole('region', { name: 'Changed after its check' });
  await expect(banner).toHaveCSS('border-top-color', /0\.4\)$/u);
});
