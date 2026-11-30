import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * A finger in the phone's Navigation drawer (MMR-799, MMR-810): a drag up the
 * project switcher's long list scrolls the list, and a drag toward the left
 * edge on the drawer's own surface still closes the drawer. jsdom has no
 * touch scrolling, so only Chromium's touch input shows either. `isMobile`
 * makes the pointer coarse, as on a phone, where UI SDK's drawer listens to
 * every touch move. Drive the finger with `Input.dispatchTouchEvent`:
 * `Input.synthesizeScrollGesture` scrolls no list in headless Chromium.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

test.use({ hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } });

const drawer = (page: Page) => page.getByRole('dialog', { name: 'Project' });
const projectList = (page: Page) => page.getByRole('listbox', { name: 'Projects' });

/** Open the drawer and wait for it to settle at the left edge, so a measured point is on it. */
async function openDrawer(page: Page) {
  await page.goto(`${harness.origin}?form=touch-targets&projects=many&project=MMR`);
  await page.getByRole('button', { name: 'Open project menu' }).click();
  await expect.poll(async () => (await drawer(page).boundingBox())?.x).toBe(0);
}

/** A point on the settled drawer's surface, right of centre and clear of the switcher. */
async function drawerPoint(page: Page) {
  const box = await drawer(page).boundingBox();
  if (!box) {
    throw new Error('the drawer has no box');
  }
  const point = { x: box.x + box.width - 40, y: box.y + box.height / 2 };
  const onDrawer = await drawer(page).evaluate(
    (element, { x, y }) => element.contains(element.ownerDocument.elementFromPoint(x, y)),
    point,
  );
  expect(onDrawer, 'the drag starts on the drawer').toBe(true);
  return point;
}

/**
 * A finger's drag from `from` by `by`, through Chromium's touch input, a frame
 * between moves and held still before it lifts, so no fling runs on after it.
 */
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { touchPoints: [from], type: 'touchStart' });
    for (let step = 1; step <= 12; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        touchPoints: [{ x: from.x + (by.x * step) / 12, y: from.y + (by.y * step) / 12 }],
        type: 'touchMove',
      });
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(150);
    await cdp.send('Input.dispatchTouchEvent', { touchPoints: [], type: 'touchEnd' });
  } finally {
    await cdp.detach();
  }
}

test('a drag up the switcher’s long list in the drawer scrolls the list', async ({ page }) => {
  await openDrawer(page);
  await drawer(page).getByRole('button', { name: /^MMR / }).click();
  await expect(projectList(page)).toBeVisible();
  const scroller = projectList(page).locator('xpath=..');
  const box = await scroller.boundingBox();
  if (!box) {
    throw new Error('the switcher list has no box');
  }
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(0);

  await drag(page, { x: box.x + box.width / 2, y: box.y + box.height - 40 }, { x: 0, y: -200 });

  await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(100);
  // The drag scrolled the list; it did not close the drawer or the switcher.
  // An exit transition would still show either, so let one finish first.
  await page.waitForTimeout(500);
  await expect(drawer(page)).toBeVisible();
  await expect(projectList(page)).toBeVisible();
});

test('a drag toward the left edge on the drawer’s surface closes it', async ({ page }) => {
  await openDrawer(page);

  await drag(page, await drawerPoint(page), { x: -220, y: 0 });

  await expect(drawer(page)).toHaveCount(0);
});

test('a drag up or down the drawer’s surface leaves it open', async ({ page }) => {
  await openDrawer(page);

  for (const y of [-220, 220]) {
    await drag(page, await drawerPoint(page), { x: 0, y });
    // Give a close the time its slide out takes before counting the drawer.
    await page.waitForTimeout(500);
    await expect(drawer(page), `after a drag by ${y}`).toHaveCount(1);
  }
});
