import { expect } from '@playwright/test';

import { recordPath } from './helpers';
import { test } from './pwa-worker';

/*
 * Groomed leads with a drawn check, 12 square and centred on its label's
 * x-height (DESIGN.md, Chip row, MMR-919). jsdom has no layout, so the
 * centring is read here from the face's own metrics.
 */

test('the Groomed chip’s check is 12 square and sits on the label’s x-height', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'CHM', name: 'Chip marks', type: 'project' });
  const work = await fixture.create({ parent: 'CHM', title: 'Chips', type: 'initiative' });
  const { id } = await fixture.create({ parent: work.id, title: 'Mark the chips', type: 'task' });
  await fixture.groom(id, 'groomed');
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}${recordPath(id)}`);

  const chip = page.getByRole('main').getByText('Groomed', { exact: true }).first();
  await expect(chip).toBeVisible();
  const read = await chip.evaluate((el) => {
    const mark = el.querySelector('svg')!.getBoundingClientRect();
    const label = [...el.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!;
    const range = document.createRange();
    range.selectNodeContents(label);
    // A text range's box runs from the face's ascent to its descent.
    const line = range.getBoundingClientRect();
    const style = getComputedStyle(el);
    const context = document.createElement('canvas').getContext('2d')!;
    // Layout rounds the descent at the label's size; the x-height is read at
    // 100px, where its rounding is negligible.
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const baseline = line.bottom - context.measureText('x').fontBoundingBoxDescent;
    context.font = `${style.fontWeight} 100px ${style.fontFamily}`;
    const xHeight =
      (context.measureText('x').actualBoundingBoxAscent * parseFloat(style.fontSize)) / 100;
    return {
      height: mark.height,
      offset: (mark.top + mark.bottom) / 2 - (baseline - xHeight / 2),
      width: mark.width,
    };
  });
  expect(read.width).toBe(12);
  expect(read.height).toBe(12);
  expect(Math.abs(read.offset)).toBeLessThanOrEqual(0.5);
});
