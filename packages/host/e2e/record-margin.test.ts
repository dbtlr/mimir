import { join } from 'node:path';

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Desktop record pages (ADR 0019, MMR-980 refinement): from 1024 a task's and
 * a seed's tabs span the record column, and the panel sits beside a 240
 * margin 24 under the tabs' hairline that holds what Details held, on every
 * tab, with no trail. 768 to 1023 keeps the Details tab. A Work card previews
 * on a press and opens its record on a double press, through the preview its
 * first press opened.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.RECORD_MARGIN_SHOTS;

/** An unbroken branch name longer than the margin's value column. */
const BRANCH = 'rec-1-silent-push-delivery-receipts-round-trip-through-ingestion-service';
const WORKER = 'claude-code/7f3a0c1d4be29a770123456789abcdef';
const TITLE = 'Silent push delivery receipts round-trip through ingestion';

type Board = { task: string; seed: string };

let board: Board | undefined;

/** REC: an initiative, a phase, and a task an agent is at work on, and a seed. */
async function seed(fixture: PwaFixture): Promise<Board> {
  if (board !== undefined) {
    return board;
  }
  await fixture.create({ key: 'REC', name: 'Records project', type: 'project' });
  const initiative = await fixture.create({ parent: 'REC', title: 'Core', type: 'initiative' });
  const phase = await fixture.create({ parent: initiative.id, title: 'Push', type: 'phase' });
  const task = await fixture.create({
    description:
      'Log a delivery receipt back to the ingestion service when a silent push wakes the app.',
    groomed: true,
    parent: phase.id,
    priority: 'p1',
    size: 'medium',
    summary:
      'Delivery receipts now round-trip through the ingestion service; added retry-with-backoff for the three transient failure codes we saw in staging. Tests green, ready for a look.',
    tags: ['push', 'receipts', 'release-2.4'],
    title: TITLE,
    type: 'task',
  });
  await fixture.startWith(task.id, {
    branch: BRANCH,
    harness: 'claude',
    session: 'main-session',
    workerHarness: 'claude',
    workerSession: WORKER,
  });
  const filed = await fixture.seed({
    kind: 'bug',
    project: 'REC',
    title: 'Receipt retry storms the ingestion service when the device clock jumps back',
  });
  board = { seed: filed.id, task: task.id };
  return board;
}

/** An element's box. */
const box = async (locator: Locator) => {
  const rect = await locator.boundingBox();
  if (rect === null) {
    throw new Error('not laid out');
  }
  return rect;
};

/** The page scroller's horizontal overflow, which must be none. */
const sideways = (page: Page) =>
  page.getByTestId('record-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);

const taskPath = (id: string) => `/p/REC/${id.split('-')[1] ?? ''}`;
const seedPath = (id: string) => `/p/REC/s${id.split('-s')[1] ?? ''}`;

for (const [width, prose] of [
  [1024, 440],
  [1440, 572],
] as const) {
  for (const scheme of ['dark', 'light'] as const) {
    test(`a task reads at ${String(prose)} beside its 240 margin on every tab at ${String(width)}, ${scheme}`, async ({
      page,
      pwaFixture: fixture,
    }) => {
      const { task } = await seed(fixture);
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${fixture.origin}${taskPath(task)}`);

      const margin = page.getByRole('complementary', { name: 'About this task' });
      await expect(margin.getByRole('region', { name: 'Run' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Ancestors' })).toHaveCount(0);
      await expect(page.getByRole('tab')).toHaveText(['Work', /^Timeline/]);

      // The tabs span the record column: the header's width.
      const header = await box(page.locator('main header').first());
      const tabs = await box(page.getByRole('tablist', { name: 'Record views' }));
      expect(Math.round(tabs.width)).toBe(Math.round(header.width));
      // The margin is 240, 24 under the tabs' hairline; the panel takes the reading column.
      const side = await box(margin);
      expect(Math.round(side.width)).toBe(240);
      expect(Math.round(side.y - (tabs.y + tabs.height))).toBe(24);
      const panel = await box(page.getByRole('tabpanel'));
      expect(Math.round(panel.width)).toBe(prose);
      expect(Math.round(panel.y)).toBe(Math.round(side.y));
      // The summary stops at the reading column's edge.
      const summary = await box(page.locator('main header p').first());
      expect(summary.x + summary.width).toBeLessThanOrEqual(panel.x + panel.width + 0.5);

      // A long unbroken branch and worker wrap inside the margin rather than run past it.
      for (const value of [BRANCH, WORKER]) {
        const fact = await box(margin.getByText(value));
        expect(fact.x + fact.width).toBeLessThanOrEqual(side.x + side.width + 0.5);
        expect(fact.height).toBeGreaterThan(20);
      }
      expect(await sideways(page)).toBe(0);
      if (SHOTS !== undefined) {
        await page.screenshot({ path: join(SHOTS, `agent-${String(width)}-${scheme}.png`) });
      }

      // The margin stays, in place, beside the Timeline.
      await page.getByRole('tab', { name: /^Timeline/ }).click();
      await expect(page).toHaveURL(/tab=timeline/);
      const again = await box(margin);
      expect(Math.round(again.x)).toBe(Math.round(side.x));
      expect(Math.round(again.y)).toBe(Math.round(side.y));
      expect(await sideways(page)).toBe(0);
    });
  }

  test(`a seed reads beside its 240 margin at ${String(width)}`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const { seed: id } = await seed(fixture);
    await page.setViewportSize({ height: 900, width });
    await page.goto(`${fixture.origin}${seedPath(id)}`);

    const margin = page.getByRole('complementary', { name: 'About this seed' });
    await expect(margin.getByText('Requested by')).toBeVisible();
    expect(Math.round((await box(margin)).width)).toBe(240);
    await expect(page.getByRole('tab')).toHaveText(['Work', /^Timeline/]);
    expect(Math.round((await box(page.getByRole('tabpanel'))).width)).toBe(prose);
    expect(await sideways(page)).toBe(0);
  });
}

test('the facts move between the Details tab at 1023 and the margin at 1024', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 1023 });
  await page.goto(`${fixture.origin}${taskPath(task)}`);

  await expect(page.getByRole('tab')).toHaveText(['Work', 'Details', /^Timeline/]);
  await expect(page.getByRole('navigation', { name: 'Ancestors' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'About this task' })).toHaveCount(0);

  await page.setViewportSize({ height: 900, width: 1024 });
  await expect(page.getByRole('complementary', { name: 'About this task' })).toBeVisible();
  await expect(page.getByRole('tab')).toHaveText(['Work', /^Timeline/]);
  await expect(page.getByRole('navigation', { name: 'Ancestors' })).toHaveCount(0);
});

test('a Work card previews on a press and opens its record on a double press, and Back returns', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}/p/REC`);

  const card = page.getByRole('button', { name: TITLE });
  await card.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).toHaveURL(/\/p\/REC$/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await card.dblclick();
  await expect(page).toHaveURL(new RegExp(`${taskPath(task)}$`));
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/p\/REC$/);
  await expect(page.getByRole('button', { name: TITLE })).toBeVisible();

  // Enter on the card opens the record too.
  await page.getByRole('button', { name: TITLE }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${taskPath(task)}$`));
});
