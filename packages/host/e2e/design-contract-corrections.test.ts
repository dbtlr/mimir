import { expect } from '@playwright/test';

import { atRest, recordPath, shot } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Four of the UI SDK review's contract breaks, measured on the rendered page
 * (MMR-1022): a task's dates in the record margin are mono, as timestamps used
 * as data are (DESIGN.md, Type); the Settings title is a page title (28 / 36,
 * 700); the Jump palette's rows are 44 tall on a phone (DESIGN.md, Control
 * sizes); and its desktop panel takes a Dialog's 8 radius (DESIGN.md, Radii).
 */

const SHOTS = process.env.CONTRACT_SHOTS;

let task: string | undefined;

/** The suite's one task, filed on first use so each test can run alone. */
async function seededTask(fixture: PwaFixture): Promise<string> {
  if (task === undefined) {
    await fixture.create({ key: 'DCC', name: 'Contract', type: 'project' });
    const ini = await fixture.create({ parent: 'DCC', title: 'Core', type: 'initiative' });
    task = (await fixture.create({ parent: ini.id, title: 'Dated task', type: 'task' })).id;
  }
  return task;
}

for (const scheme of ['dark', 'light'] as const) {
  test(`in ${scheme}, a task's dates in the record margin are mono`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const id = await seededTask(fixture);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(`${fixture.origin}${recordPath(id)}`);
    const margin = page.getByRole('complementary', { name: 'About this task' });
    const record = margin.getByRole('region', { name: 'Record' });
    for (const label of ['Created', 'Updated']) {
      const value = record.locator('dt', { hasText: label }).locator('+ dd time');
      await expect(value).toBeVisible();
      const family = await value.evaluate((el) => getComputedStyle(el).fontFamily);
      console.log('MEASURE', { family, label, scheme });
      expect(family).toMatch(/^"?JetBrains Mono/);
    }
    await shot(page, SHOTS, `record-1280-${scheme}`);
  });

  test(`in ${scheme}, the Settings title is a page title`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${fixture.origin}/settings`);
      const title = page.getByRole('heading', { level: 1, name: 'Settings' });
      await expect(title).toBeVisible();
      const type = await title.evaluate((el) => {
        const style = getComputedStyle(el);
        return [style.fontSize, style.lineHeight, style.fontWeight];
      });
      console.log('MEASURE', { scheme, type, width });
      expect(type).toEqual(['28px', '36px', '700']);
      await shot(page, SHOTS, `settings-${String(width)}-${scheme}`);
    }
  });

  test(`in ${scheme}, the Jump palette's rows are 44 tall on a phone`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const id = await seededTask(fixture);
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}/settings`);
    await page.getByRole('button', { name: 'Jump to…' }).click();
    const palette = page.getByRole('dialog', { name: /Jump/ });
    const rows = palette.getByRole('option');
    await expect(rows.first()).toBeVisible();
    // Measured once the opening move has finished, not while it still scales the panel.
    await atRest(palette);
    const heights = await rows.evaluateAll((els) =>
      els.map((el) => [el.textContent, el.getBoundingClientRect().height] as const),
    );
    console.log('MEASURE', { heights, scheme });
    expect(heights.length).toBeGreaterThan(0);
    for (const [, height] of heights) {
      expect(height).toBeGreaterThanOrEqual(44);
    }
    await shot(page, SHOTS, `palette-390-${scheme}`);
    // A search hit, a record's row, takes the same 44.
    await palette.getByRole('combobox').fill('Dated task');
    const hit = palette.getByRole('option', { name: new RegExp(id) });
    await expect(hit).toBeVisible();
    const hitHeight = await hit.evaluate((el) => el.getBoundingClientRect().height);
    console.log('MEASURE', { hitHeight, scheme });
    expect(hitHeight).toBeGreaterThanOrEqual(44);
    await shot(page, SHOTS, `palette-390-search-${scheme}`);
  });

  test(`in ${scheme}, the desktop Jump palette takes a Dialog's 8 radius`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(`${fixture.origin}/settings`);
    await page
      .getByRole('button', { name: /^Jump to/ })
      .first()
      .click();
    const palette = page.getByRole('dialog', { name: /Jump/ });
    await expect(palette).toBeVisible();
    await atRest(palette);
    const radius = await palette.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
    console.log('MEASURE', { radius, scheme });
    expect(radius).toBe('8px');
    await shot(page, SHOTS, `palette-1280-${scheme}`);
  });
}
