import { join } from 'node:path';

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * A double press anywhere on a desktop table row opens its record once
 * (ADR 0050, MMR-973 refinement; MMR-1016). With the inspector closed, the
 * first press inspects at once, and the inspector it opens covers the right
 * of the row, in the split from 44.5rem of list and as the overlay below it.
 * The second press then lands on the panel, so it must still open the row's
 * record once, and Back must restore the list as the double press found it.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.DOUBLE_PRESS_SHOTS;

/** A spot on a row right of its title, where the opening inspector can land. */
type Spot = 'status' | 'age' | 'right edge';

const SPOTS: readonly Spot[] = ['status', 'age', 'right edge'];

/** Where a spot is on `row`, in view coordinates. */
const spotOf = (row: Locator, spot: Spot) =>
  row.evaluate((el, which) => {
    const rect =
      which === 'right edge'
        ? el.getBoundingClientRect()
        : (
            el.querySelector(`[data-slot="feed-table-${which}"]`) as HTMLElement
          ).getBoundingClientRect();
    const x = which === 'right edge' ? rect.right - 6 : rect.left + rect.width / 2;
    return { x, y: rect.top + rect.height / 2 };
  }, spot);

/** Which row the spot is on, if any, whether it is on a control, and the inspector's layout once it shows. */
const atSpot = (page: Page, point: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    const control = 'a, button, input, select, textarea, [role="menuitem"], [role="option"]';
    const slot = document.querySelector('.feed-inspector-slot');
    return {
      layout: slot !== null && getComputedStyle(slot).position === 'absolute' ? 'overlay' : 'split',
      onControl: hit?.closest(control) !== null,
      onRow: hit?.closest('[data-slot="feed-table-row"]')?.getAttribute('data-key') ?? null,
    };
  }, point);

/** Run `body` at 200% text, where 1440 leaves the list under 44.5rem, so the inspector overlays it. */
async function atLargeText<T>(page: Page, body: () => Promise<T>): Promise<T> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setFontSizes', { fontSizes: { fixed: 26, standard: 32 } });
  try {
    return await body();
  } finally {
    await cdp.send('Page.setFontSizes', { fontSizes: { fixed: 13, standard: 16 } });
    await cdp.detach();
  }
}

/** Where the page is in its history: the router's index, which grows by one per record opened. */
const historyAt = (page: Page) =>
  page.evaluate(() => (history.state as { __TSR_index: number }).__TSR_index);

/**
 * Double-press each spot on `key`'s row at each width, with the inspector
 * closed, and check one record opens, Back restores the list, a single press
 * there inspects at once and opens nothing, and the panel's own controls keep
 * their presses. Returns the layouts the presses met.
 */
async function pressEverySpot(
  page: Page,
  {
    list,
    key,
    recordPath,
    widths,
    name,
  }: {
    list: string;
    key: string;
    recordPath: string;
    widths: readonly number[];
    name: string;
  },
) {
  const met = new Set<string>();
  const region = page.getByRole('region', { name });
  const row = region.locator(`[data-slot="feed-table-row"][data-key="${key}"]`);
  const panel = page.locator('[data-slot="feed-inspector"]');
  for (const width of widths) {
    await page.setViewportSize({ height: 800, width });
    for (const spot of SPOTS) {
      await page.goto(list);
      await expect(row).toBeVisible();
      await expect(panel).toHaveCount(0);
      await row.scrollIntoViewIfNeeded();
      const point = await spotOf(row, spot);
      expect(await atSpot(page, point), `${spot} at ${String(width)}`).toMatchObject({
        onRow: key,
      });
      const baseline = await historyAt(page);

      // A single press inspects at once and opens nothing, even once the double click could have come.
      await page.mouse.click(point.x, point.y);
      await expect(panel).toHaveCount(1);
      const covered = await atSpot(page, point);
      // Where the inspector now covers the spot, the second press lands on it, not the row.
      met.add(`${covered.layout}${covered.onRow === null ? ' covering' : ''}`);
      await page.waitForTimeout(600);
      expect(new URL(page.url()).pathname).toBe(new URL(list).pathname);
      expect(await historyAt(page)).toBe(baseline);
      if (SHOTS !== undefined && spot === 'status') {
        await page.screenshot({ path: join(SHOTS, `${name}-${String(width)}-single.png`) });
      }
      // A later press at the same spot is the panel's, not a double press. A control there takes
      // its own press, which can open a form, so only a spot off the controls is pressed again.
      if (covered.onRow === null && !covered.onControl) {
        await page.mouse.click(point.x, point.y);
        await page.waitForTimeout(100);
        expect(new URL(page.url()).pathname, `${spot} at ${String(width)}`).toBe(
          new URL(list).pathname,
        );
        expect(await historyAt(page)).toBe(baseline);
      }
      await panel.getByRole('button', { name: 'Close inspector' }).first().click();
      await expect(panel).toHaveCount(0);

      // A double press from the closed panel opens the record once.
      await page.mouse.dblclick(point.x, point.y);
      await expect(page).toHaveURL(new RegExp(`${recordPath}$`));
      expect(await historyAt(page), `${spot} at ${String(width)}`).toBe(baseline + 1);

      // Back restores the list as the double press found it: the row selected, the panel closed.
      await page.goBack();
      await expect(row).toHaveAttribute('data-selected', '');
      await expect(panel).toHaveCount(0);
      expect(new URL(page.url()).pathname).toBe(new URL(list).pathname);
    }

    // The panel's own controls keep their presses: Close closes it, Open opens the record once.
    const at = `controls at ${String(width)}`;
    await page.goto(list);
    await row.scrollIntoViewIfNeeded();
    const status = await spotOf(row, 'status');
    await page.mouse.click(status.x, status.y);
    await expect(panel, at).toHaveCount(1);
    await panel.getByRole('button', { name: 'Close inspector' }).first().click();
    await expect(panel, at).toHaveCount(0);
    expect(new URL(page.url()).pathname, at).toBe(new URL(list).pathname);
    await row.getByRole('button').first().click();
    await expect(panel, at).toHaveCount(1);
    const baseline = await historyAt(page);
    await panel
      .getByRole('link', { name: /^Open (task|seed) / })
      .first()
      .click();
    await expect(page).toHaveURL(new RegExp(`${recordPath}$`));
    expect(await historyAt(page), at).toBe(baseline + 1);
    // Open leaves from the open panel, so Back shows it again.
    await page.goBack();
    await expect(panel, at).toHaveCount(1);
  }
  return met;
}

test('a double press on a Tasks row’s Status, Updated or right edge opens the task once, in the split and the overlay', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TDP', name: 'Table double press', type: 'project' });
  const initiative = await fixture.create({ parent: 'TDP', title: 'Core', type: 'initiative' });
  let target = '';
  for (let n = 1; n <= 6; n += 1) {
    const { id } = await fixture.create({
      groomed: true,
      parent: initiative.id,
      title: `Ready task ${String(n)}`,
      type: 'task',
    });
    if (n === 3) {
      target = id;
    }
  }
  const tasks = {
    key: target,
    list: `${fixture.origin}/p/TDP/tasks`,
    name: 'Tasks',
    recordPath: `/p/TDP/${target.split('-')[1] ?? ''}`,
  };
  const met = await pressEverySpot(page, { ...tasks, widths: [780, 1024, 1440, 1920] });
  for (const layout of await atLargeText(page, () =>
    pressEverySpot(page, { ...tasks, widths: [1440] }),
  )) {
    met.add(layout);
  }
  // The presses met the panel over the spot in both layouts.
  expect(met).toContain('overlay covering');
  expect(met).toContain('split covering');
});

test('a double press on a Seeds row’s Lane, Filed or right edge opens the seed once, in the split and the overlay', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'SDP', name: 'Seed double press', type: 'project' });
  let target = '';
  for (let n = 1; n <= 4; n += 1) {
    const { id } = await fixture.seed({
      description: `Seed ${String(n)}.`,
      kind: 'idea',
      project: 'SDP',
      title: `Seed number ${String(n)}`,
    });
    if (n === 2) {
      target = id;
    }
  }
  const seeds = {
    key: target,
    list: `${fixture.origin}/p/SDP/seeds`,
    name: 'Seeds',
    recordPath: `/p/SDP/s${target.split('-s')[1] ?? ''}`,
  };
  const met = await pressEverySpot(page, { ...seeds, widths: [1024, 1180, 1440] });
  for (const layout of await atLargeText(page, () =>
    pressEverySpot(page, { ...seeds, widths: [1440] }),
  )) {
    met.add(layout);
  }
  expect(met).toContain('overlay covering');
  expect(met).toContain('split covering');
});
