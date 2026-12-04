import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The inbox and its door in Chromium (ADR 0048; ADR 0013 and ADR 0019, MMR-869
 * refinements; DESIGN.md, Inbox): on a phone the drawer's Inbox row opens the
 * inbox and a row opens its brief's own page, `/p/KEY/bN`, which shows the
 * brief's pieces, each a 44 tap; a long project name wraps to two lines with
 * its detail line under it; and from `lg` up the rows and the sidebar's Inbox
 * row keep their desktop sizes.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 800, width: 1280 };

async function openHarness(page: Page, viewport: { width: number; height: number }, query = '') {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=inbox-page${query}`);
}

/** Open the phone's drawer and wait for it to rest; the left Drawer is still moving after it opens. */
async function openDrawer(page: Page) {
  await page.getByRole('button', { name: 'Open project menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'All projects' });
  await expect(drawer).toBeVisible();
  await expect.poll(async () => (await drawer.boundingBox())?.x).toBe(0);
  return drawer;
}

/** The Inbox row's one accessible name. */
const UNREAD_DOOR = 'Inbox, 3 unread';

const rows = (page: Page) => page.getByRole('list', { name: 'Unread briefs' }).getByRole('link');

test('opens a brief from the inbox on a phone, through the drawer’s Inbox row', async ({
  page,
}) => {
  await openHarness(page, PHONE);
  const drawer = await openDrawer(page);
  const door = drawer.getByRole('link', { exact: true, name: UNREAD_DOOR });
  expect((await door.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await door.click();
  // The drawer leaves the page inert until it has closed.
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
  await expect(page.getByText('3 unread briefs, newest first.')).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  for (const row of await rows(page).all()) {
    expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }

  await rows(page).first().click();
  await expect(page.getByTestId('brief-path')).toHaveText('/p/NORN/b7');
  await expect(page.getByRole('heading', { level: 3, name: 'Piece 1' })).toBeVisible();
  await expect(page.getByText('1 of 3')).toBeVisible();
});

test('wraps a long project name to two lines on a phone, its detail line under it', async ({
  page,
}) => {
  await openHarness(page, PHONE);
  await (await openDrawer(page)).getByRole('link', { name: /^Inbox/u }).click();
  const row = rows(page).nth(1);
  const name = row.getByText(/^Loom, the command line/u);
  const detail = row.locator('[data-slot="row-detail"]');
  // Two 22 lines of the 16 title.
  expect((await name.boundingBox())?.height).toBe(44);
  const [nameBox, detailBox, keyBox] = await Promise.all([
    name.boundingBox(),
    detail.boundingBox(),
    row.getByText('LM', { exact: true }).boundingBox(),
  ]);
  if (nameBox === null || detailBox === null || keyBox === null) {
    throw new Error('the row did not lay out');
  }
  expect(Math.round(detailBox.y)).toBe(Math.round(nameBox.y + nameBox.height));
  // The key sits on the name's first line, not centred on the row.
  expect(keyBox.y).toBeLessThan(nameBox.y + 22);
  // Nothing runs off the side of the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(PHONE.width);
});

test('says an empty inbox is empty in one line', async ({ page }) => {
  await openHarness(page, PHONE, '&empty');
  await (await openDrawer(page)).getByRole('link', { exact: true, name: 'Inbox' }).click();
  await expect(page.getByText('No unread briefs.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Unread briefs' })).toHaveCount(0);
});

test('keeps the desktop sizes: a 36 Inbox row in the sidebar, rows of two lines in a frame', async ({
  page,
}) => {
  await openHarness(page, DESKTOP);
  const sidebar = page.getByRole('complementary', { name: 'All projects' });
  const door = sidebar.getByRole('link', { exact: true, name: UNREAD_DOOR });
  expect((await door.boundingBox())?.height).toBe(36);
  await door.click();
  await expect(door).toHaveAttribute('aria-current', 'page');
  const first = rows(page).first();
  // 12 above and below the 22 name and the 20 detail line.
  expect((await first.boundingBox())?.height).toBe(66);
});
