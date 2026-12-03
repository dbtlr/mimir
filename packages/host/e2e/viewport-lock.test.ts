import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The console holds its size on a phone, as an installed app does: two fingers
 * spreading on it do not zoom the page. The harness document's viewport tag
 * carries no scale limit, and Chromium under Playwright zooms on a pinch
 * whatever the tag says, so what these tests prove is the stylesheet's own
 * lock (`touch-action` on every element), the one iOS obeys. The console's
 * viewport tag also stops iOS zooming on a focused field, which only a real
 * iPhone shows. jsdom has no touch input and no visual viewport.
 *
 * Each surface is pinched twice: locked, the scale stays 1; with the lock
 * lifted, the same pinch zooms, which proves the gesture is one the browser
 * acts on there. Chromium reads the root's value for a zoom, but WebKit starts
 * over at each scroll container, so the scrolling list's test also checks that
 * the scroll container carries the lock itself.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

test.use({ hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } });

type Point = { x: number; y: number };

const scale = (page: Page) => page.evaluate(() => window.visualViewport?.scale);

/**
 * Two fingers that land 60 apart around `centre` and spread to 260 apart, side
 * to side or, with `axis` `y`, up and down: the drawer reads a sideways drag
 * as its own swipe to close.
 */
async function spread(page: Page, centre: Point, axis: 'x' | 'y' = 'x') {
  const session = await page.context().newCDPSession(page);
  const fingers = (half: number) =>
    [-half, half].map((offset, id) => ({
      id,
      x: centre.x + (axis === 'x' ? offset : 0),
      y: centre.y + (axis === 'y' ? offset : 0),
    }));
  await session.send('Input.dispatchTouchEvent', { touchPoints: fingers(30), type: 'touchStart' });
  for (let half = 40; half <= 130; half += 10) {
    await session.send('Input.dispatchTouchEvent', {
      touchPoints: fingers(half),
      type: 'touchMove',
    });
  }
  await session.send('Input.dispatchTouchEvent', { touchPoints: [], type: 'touchEnd' });
  await session.detach();
}

/** Lift the stylesheet's lock from every element. */
async function liftLock(page: Page) {
  await page.addStyleTag({
    content: '*, ::before, ::after, ::backdrop { touch-action: auto !important; }',
  });
}

/** A pinch at `point` leaves the scale alone, and zooms once the lock is lifted. */
async function expectLocked(page: Page, point: Point, axis: 'x' | 'y' = 'x') {
  await spread(page, point, axis);
  expect(await scale(page)).toBe(1);

  await liftLock(page);
  await spread(page, point, axis);
  expect(await scale(page), 'the same pinch zooms an unlocked page').toBeGreaterThan(1);
}

const PAGE = '?form=touch-targets&projects=many&project=MMR';

const drawer = (page: Page) => page.getByRole('dialog', { name: 'Project' });

/** Open the drawer and wait for it to settle at the left edge; its settled width. */
async function openDrawer(page: Page): Promise<number> {
  await page.goto(`${harness.origin}${PAGE}`);
  await page.getByRole('button', { name: 'Open project menu' }).click();
  await expect.poll(async () => (await drawer(page).boundingBox())?.x).toBe(0);
  const box = await drawer(page).boundingBox();
  if (!box) {
    throw new Error('the drawer has no box');
  }
  return box.width;
}

test('a pinch on the page does not zoom it', async ({ page }) => {
  await page.goto(`${harness.origin}${PAGE}`);
  await expect(page.getByRole('button', { name: 'Open project menu' })).toBeVisible();
  await expectLocked(page, { x: 195, y: 500 });
});

test('a pinch on an open drawer does not zoom the page', async ({ page }) => {
  const width = await openDrawer(page);
  await expectLocked(page, { x: width / 2, y: 600 }, 'y');
});

test("a pinch on an open drawer's scrim does not zoom the page", async ({ page }) => {
  const width = await openDrawer(page);
  // The scrim is the strip right of the drawer; the fingers land on it and spread past it.
  expect(390 - width, 'the scrim has room for two fingers').toBeGreaterThanOrEqual(80);
  await expectLocked(page, { x: width + (390 - width) / 2, y: 500 });
});

test('a pinch inside a scrolling list does not zoom the page', async ({ page }) => {
  await openDrawer(page);
  await drawer(page).getByRole('button', { name: /^MMR / }).click();
  const list = page.getByRole('listbox', { name: 'Projects' });
  await expect(list).toBeVisible();
  const scroller = list.locator('xpath=..');
  const box = await scroller.boundingBox();
  if (!box) {
    throw new Error('the switcher list has no box');
  }
  // WebKit reads a zoom against the nearest scroll container, not the root, so the
  // scroll container carries the lock itself.
  const own = await scroller.evaluate((node) => {
    const style = getComputedStyle(node);
    return { overflowY: style.overflowY, touchAction: style.touchAction };
  });
  expect(own).toEqual({ overflowY: 'auto', touchAction: 'pan-x pan-y' });

  await expectLocked(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 'y');
});

test('the page does not pass a pull past its top or bottom edge on to the browser', async ({
  page,
}) => {
  await page.goto(`${harness.origin}${PAGE}`);
  await expect(page.getByRole('button', { name: 'Open project menu' })).toBeVisible();
  // Headless Chromium has no pull to refresh to watch, so the proof is the value the
  // viewport takes, which is the root's.
  const chained = await page.evaluate(
    () => getComputedStyle(document.documentElement).overscrollBehaviorY,
  );
  expect(chained).toBe('none');
});
