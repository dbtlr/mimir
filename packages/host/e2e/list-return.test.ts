import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { shot } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Back to a list restores the entry it left (ADR 0050, MMR-973; MMR-1017):
 * leaving the Tasks list by a finished row, or the Artifacts list by an
 * artifact, keeps the loaded windows, the open and expanded day folds, the
 * scroll, focus and any open inspection, and Back puts them back. The entry
 * consumes what it kept, so coming back to it another way starts clean.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.LIST_RETURN_SHOTS;

const scrollOf = (page: Page) =>
  page.evaluate(() => document.querySelector('main')?.scrollTop ?? -1);

const countLine = (page: Page) => page.locator('[data-slot="list-count"]');

/** File a task and carry it through to done. */
async function finishTask(fixture: PwaFixture, parent: string, title: string): Promise<string> {
  const { id } = await fixture.create({ groomed: true, parent, title, type: 'task' });
  await fixture.move('start', id);
  await fixture.move('submit', id);
  await fixture.move('done', id);
  return id;
}

/** Whether `target` holds focus. */
const focused = (target: Locator) => target.evaluate((el) => el === document.activeElement);

test('a finished row in a mixed Tasks list keeps the inspection, the expanded day, scroll and focus for Back', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LRM', name: 'List return mixed', type: 'project' });
  const initiative = await fixture.create({ parent: 'LRM', title: 'Core', type: 'initiative' });
  for (let n = 1; n <= 8; n += 1) {
    await fixture.create({
      groomed: true,
      parent: initiative.id,
      title: `Live task ${String(n)}`,
      type: 'task',
    });
  }
  for (let n = 1; n <= 7; n += 1) {
    await finishTask(fixture, initiative.id, `Finished task ${String(n)}`);
  }
  await page.setViewportSize({ height: 600, width: 1280 });
  await page.goto(`${fixture.origin}/p/LRM/tasks?status=all`);
  const panel = page.locator('[data-slot="feed-inspector"]');
  await page.getByRole('button', { exact: true, name: 'Live task 3' }).click();
  await expect(panel).toHaveCount(1);

  // The newest finished is first, so the oldest sits behind the day's Show 2 more.
  await page.getByRole('button', { name: 'Show 2 more' }).click();
  const oldest = page.getByRole('link', { name: /: Finished task 1 / });
  await oldest.scrollIntoViewIfNeeded();
  const scroll = await scrollOf(page);
  expect(scroll).toBeGreaterThan(0);
  await shot(page, SHOTS, 'tasks-mixed-before');
  await oldest.click();
  await expect(page).not.toHaveURL(/tasks/);

  await page.goBack();
  await expect(panel).toHaveCount(1);
  await expect(panel).toContainText('Live task 3');
  await expect(page.locator('[data-slot="feed-table-row"][data-selected]')).toContainText(
    'Live task 3',
  );
  await expect(oldest).toBeVisible();
  await expect.poll(() => focused(oldest)).toBe(true);
  await expect.poll(() => scrollOf(page)).toBe(scroll);
  await shot(page, SHOTS, 'tasks-mixed-after');

  // The entry consumed what it kept: a reload or a later return to it starts clean.
  await page.goto(`${fixture.origin}/p/LRM/work`);
  await page.goBack();
  await expect(page.getByRole('button', { exact: true, name: 'Live task 3' })).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(oldest).toHaveCount(0);
  expect(await scrollOf(page)).toBe(0);
});

test('the 51st finished task keeps the loaded window, its day’s rows and scroll for Back', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LRF', name: 'List return finished', type: 'project' });
  const initiative = await fixture.create({ parent: 'LRF', title: 'Core', type: 'initiative' });
  for (let n = 1; n <= 51; n += 1) {
    await finishTask(fixture, initiative.id, `Done task ${String(n)}`);
  }
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/LRF/tasks?status=done`);
  await expect(countLine(page)).toHaveText('50 of 51 tasks');
  await page.getByRole('button', { name: /^Show 1 more finished task/ }).click();
  await expect(countLine(page)).toHaveText('51 tasks');
  await page.getByRole('button', { name: 'Show 46 more' }).click();
  const oldest = page.getByRole('link', { name: /: Done task 1 / });
  await oldest.scrollIntoViewIfNeeded();
  const scroll = await scrollOf(page);
  expect(scroll).toBeGreaterThan(1000);
  await oldest.click();
  await expect(page).not.toHaveURL(/tasks/);

  await page.goBack();
  await expect(countLine(page)).toHaveText('51 tasks');
  await expect(oldest).toBeVisible();
  await expect.poll(() => focused(oldest)).toBe(true);
  await expect.poll(() => scrollOf(page)).toBe(scroll);
  await shot(page, SHOTS, 'tasks-finished-after');
});

test('an artifact behind a filtered day’s Show more keeps the fold, scroll and focus for Back, on desktop and a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LRA', name: 'List return artifacts', type: 'project' });
  for (let n = 1; n <= 19; n += 1) {
    await fixture.attach({
      content: 'x',
      project: 'LRA',
      tags: ['marked'],
      title: `Marked artifact ${String(n)}`,
    });
  }
  await fixture.attach({ content: 'x', project: 'LRA', tags: [], title: 'Unmarked artifact' });
  const list = `${fixture.origin}/p/LRA/artifacts?tag=marked`;
  for (const viewport of [
    { height: 540, name: 'desktop', width: 1440 },
    { height: 844, name: 'phone', width: 390 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(list);
    await page.getByRole('button', { name: 'Show 14 more' }).click();
    const oldest = page.getByRole('link', { name: /^Marked artifact 1\b/ });
    await oldest.scrollIntoViewIfNeeded();
    const scroll = await scrollOf(page);
    expect(scroll, viewport.name).toBeGreaterThan(0);
    await oldest.click();
    await expect(page).not.toHaveURL(/artifacts/);

    await page.goBack();
    await expect(page).toHaveURL(list);
    await expect(oldest).toBeVisible();
    await expect.poll(() => focused(oldest), viewport.name).toBe(true);
    await expect.poll(() => scrollOf(page), viewport.name).toBe(scroll);
    await shot(page, SHOTS, `artifacts-${viewport.name}-after`);

    // The entry consumed what it kept: coming back to it another way shows the day capped at the top.
    await page.goto(`${fixture.origin}/p/LRA/work`);
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Show 14 more' })).toBeVisible();
    await expect(oldest).toHaveCount(0);
    expect(await scrollOf(page), viewport.name).toBe(0);
  }
});
