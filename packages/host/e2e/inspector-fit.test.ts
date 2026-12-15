import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The overlay inspector's fit in a short window (ADR 0050, MMR-1015
 * refinement; DESIGN.md, Desktop Tasks, Short window): below the toolbar
 * while the room there holds the panel's least view, else lifted to the top
 * of the visible scroller. Either way its actions show whole, the panel does
 * not scroll as a whole while it has that room, and the list stays put.
 */

test.use({ actionTimeout: 15_000 });

async function textSize(page: Page, standard: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setFontSizes', {
    fontSizes: { fixed: Math.round(standard * 0.8125), standard },
  });
  await expect(page.locator('html')).toHaveCSS('font-size', `${String(standard)}px`);
}

/** Files a project with an In progress task (one footer row) and an Under review one (two). */
async function board(
  fixture: PwaFixture,
  key: string,
): Promise<{ running: string; review: string }> {
  await fixture.create({ key, name: 'Fit', type: 'project' });
  const parent = await fixture.create({ parent: key, title: 'Release', type: 'initiative' });
  const review = await fixture.create({
    description: 'Second paragraph with more details about the release. '.repeat(8),
    parent: parent.id,
    title: 'Guard the upload session across reconnects, background resume and cold start',
    type: 'task',
  });
  await fixture.move('start', review.id);
  await fixture.move('submit', review.id);
  const running = await fixture.create({
    description: 'A running task whose description overflows the inspector body. '.repeat(8),
    parent: parent.id,
    title: 'Short running task',
    type: 'task',
  });
  await fixture.move('start', running.id);
  return { review: review.id, running: running.id };
}

/** The room below the toolbar at the page's top: from the list's top to the scroller's bottom. */
const roomBelowToolbar = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>('[data-testid="record-scroll"]')!;
    const body = document.querySelector<HTMLElement>('[data-slot="list-body"]')!;
    return (
      scroller.getBoundingClientRect().bottom -
      body.getBoundingClientRect().top -
      scroller.scrollTop
    );
  });

/** Resizes the window's height so the room below the toolbar is `room`. */
async function setRoom(page: Page, width: number, room: number): Promise<void> {
  const height = page.viewportSize()?.height ?? 900;
  await page.setViewportSize({
    height: Math.round(height + room - (await roomBelowToolbar(page))),
    width,
  });
  await expect.poll(async () => Math.round(await roomBelowToolbar(page))).toBe(room);
}

/** Whether a control lies whole inside every box that clips it, and nothing covers it. */
const shownWhole = (control: Locator) =>
  control.evaluate((el) => {
    const box = el.getBoundingClientRect();
    let [top, bottom] = [0, innerHeight];
    for (let at = el.parentElement; at !== null; at = at.parentElement) {
      if (getComputedStyle(at).overflowY !== 'visible') {
        const clip = at.getBoundingClientRect();
        [top, bottom] = [Math.max(top, clip.top), Math.min(bottom, clip.bottom)];
      }
    }
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return box.top >= top - 0.5 && box.bottom <= bottom + 0.5 && hit !== null && el.contains(hit);
  });

/** Whether the panel scrolls as a whole: its content is taller than its box. */
const panelScrolls = (panel: Locator) =>
  panel.evaluate((el) => el.scrollHeight > el.clientHeight + 1);

const panelTop = (panel: Locator) =>
  panel.evaluate((el) => Math.round(el.getBoundingClientRect().top));

const footerHeight = (panel: Locator) =>
  panel
    .locator('[data-slot="inspector-actions"]')
    .evaluate((el) => (el as HTMLElement).offsetHeight);

test('switching rows refits the inspector to each footer, and scrolling then moves nothing', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { running, review } = await board(fixture, 'IFS');
  try {
    await textSize(page, 32);
    await page.setViewportSize({ height: 900, width: 800 });
    await page.goto(`${fixture.origin}/p/IFS/tasks?show=in-flight`);
    const list = page.getByRole('region', { name: 'Tasks' });
    const scroller = page.getByTestId('record-scroll');
    const panel = list.getByRole('complementary');
    await expect(list.getByRole('link', { exact: true, name: `Open ${running}` })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Between the one-row footer's least view and the two-row footer's.
    await setRoom(page, 800, 450);
    const rowTop = () =>
      list
        .getByRole('link', { exact: true, name: `Open ${running}` })
        .evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const listAt = await rowTop();

    await list.getByRole('link', { exact: true, name: `Open ${review}` }).click();
    await expect(panel.getByRole('button', { name: 'Send back…' })).toBeVisible();
    const lifted = await panelTop(panel);
    await list.getByRole('link', { exact: true, name: `Open ${running}` }).click();
    await expect(panel.getByRole('button', { name: 'Send back…' })).toHaveCount(0);
    // One footer row leaves the least view inside the room: the panel rests level with the list.
    await expect.poll(() => panelTop(panel)).toBeGreaterThan(lifted);
    await list.getByRole('link', { exact: true, name: `Open ${review}` }).click();
    const sendBack = panel.getByRole('button', { name: 'Send back…' });
    await expect(sendBack).toBeVisible();

    // The second switch to the two-row footer lifts the panel as the first did.
    await expect.poll(() => panelTop(panel)).toBe(lifted);
    expect(await shownWhole(sendBack)).toBe(true);
    expect(
      await shownWhole(panel.getByRole('button', { name: `More actions for ${review}` })),
    ).toBe(true);
    expect(await panelScrolls(panel)).toBe(false);
    // Opening and switching scrolled nothing.
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0);
    expect(await rowTop()).toBe(listAt);

    // A small scroll of the list leaves the panel where it is.
    await scroller.evaluate((el) => {
      el.scrollTop = 2;
    });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(await panelTop(panel)).toBe(lifted);
  } finally {
    await textSize(page, 16);
  }
});

test('a room just past the old least view lifts the panel rather than clip its footer', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { running, review } = await board(fixture, 'IFL');
  try {
    await textSize(page, 32);
    for (const id of [running, review]) {
      await page.setViewportSize({ height: 1400, width: 1024 });
      await page.goto(`${fixture.origin}/p/IFL/tasks?show=in-flight`);
      const list = page.getByRole('region', { name: 'Tasks' });
      const panel = list.getByRole('complementary');
      await list.getByRole('link', { exact: true, name: `Open ${id}` }).click();
      await expect(panel.locator('[data-slot="inspector-actions"]')).toBeVisible();
      // The bar (52 and its rule) and the scroller's 96 floor beside a footer: 9.25rem and 1px.
      // A room 10 short of that, past the bar and the body's 138 alone, once left it clipped.
      const room = 9.25 * 32 + 1 + (await footerHeight(panel)) - 10;
      await setRoom(page, 1024, room);
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const at = `${id} in ${String(room)}`;
      expect(await panelScrolls(panel), at).toBe(false);
      for (const action of await panel.locator('[data-slot="inspector-actions"] button').all()) {
        expect(await shownWhole(action), `${at}: ${String(action)}`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
    }
  } finally {
    await textSize(page, 16);
  }
});
