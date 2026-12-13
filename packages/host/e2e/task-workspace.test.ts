import { join } from 'node:path';

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * Desktop Tasks (ADR 0050 and its MMR-971 refinement): the list fills the
 * workspace as a table of aligned columns under a compact toolbar, with no
 * room set aside beside it. A phone keeps the card stack.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.TASKS_TABLE_SHOTS;

/** A row cell's box, by its slot. */
type Cells = Record<'id' | 'title' | 'parent' | 'status' | 'age', DOMRect>;

/** Every table row's cell boxes, top to bottom. */
async function rowCells(list: Locator): Promise<Cells[]> {
  return list.locator('[data-slot="feed-table-row"]').evaluateAll((rows) =>
    rows.map((row) => {
      const box = (slot: string) =>
        (
          row.querySelector(`[data-slot="feed-table-${slot}"]`) as HTMLElement
        ).getBoundingClientRect();
      return {
        age: box('age'),
        id: box('id'),
        parent: box('parent'),
        status: box('status'),
        title: box('title'),
      };
    }),
  );
}

/** A control's left and right edges and its vertical middle. */
const edges = (control: Locator) =>
  control.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { left: box.left, middle: box.top + box.height / 2, right: box.right };
  });

/** The page scroller's horizontal overflow, which must be none. */
const sideways = (page: Page) =>
  page.getByTestId('record-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);

test('Tasks fills the workspace with its table while loading and after returning from a readable record', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'AUR', name: 'Aurora Mobile App', type: 'project' });
  const parent = await fixture.create({
    parent: 'AUR',
    title: 'Core Experience',
    type: 'initiative',
  });
  const title = 'Wire up the welcome carousel';
  const task = await fixture.create({
    description: 'A long description should stay easy to read. '.repeat(16),
    parent: parent.id,
    title,
    type: 'task',
  });

  await page.setViewportSize({ height: 900, width: 1440 });
  const loading = Promise.withResolvers<void>();
  await page.route('**/_serverFn/**', async (route) => {
    await loading.promise;
    await route.continue();
  });
  const tasks = page.getByRole('region', { name: 'Tasks' });
  const table = tasks.locator('[data-slot="feed-table"]');
  const search = page.getByRole('searchbox', { name: 'Search tasks' });
  const field = page.locator('label').filter({ has: search });
  let loadingBox: DOMRect;
  try {
    await page.goto(`${fixture.origin}/p/AUR/tasks`, { waitUntil: 'domcontentloaded' });
    await expect(tasks).toBeVisible();
    await expect(table).toHaveCount(0);
    await expect(tasks).toHaveCSS('width', '1144px');
    // The compact toolbar's search is 36 tall from the first paint.
    await expect(field).toHaveCSS('height', '36px');
    loadingBox = await field.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  } finally {
    loading.resolve();
  }
  const open = tasks.getByRole('link', { name: `Open ${task.id}` });
  await expect(open).toBeVisible();
  // The table takes the list's whole width: nothing is set aside for an inspector.
  await expect(table).toHaveCSS('width', '1144px');
  const loadedBox = await field.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  expect(loadedBox).toStrictEqual(loadingBox);
  expect(loadedBox.left).toBe(await table.evaluate((el) => el.getBoundingClientRect().left));
  await open.click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCSS('width', '860px');
  const prose = page.getByText(/^A long description/);
  await expect(prose).toBeVisible();
  expect(await prose.evaluate((p) => p.clientWidth)).toBeLessThan(860);

  await page.goBack();
  await expect(open).toBeVisible();
  await expect(table).toHaveCSS('width', '1144px');
});

test('the Tasks table keeps aligned columns and whole status words at 1024 and 1440 in both themes, and a phone keeps cards', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'GRD', name: 'Grid', type: 'project' });
  const parent = await fixture.create({ parent: 'GRD', title: 'Mobile app', type: 'initiative' });
  const make = async (title: string) =>
    (await fixture.create({ parent: parent.id, title, type: 'task' })).id;
  const running = await make('Fix crash on cold start');
  const reviewed = await make('Restore scroll position on the home feed');
  await make(
    'Keep the upload session alive across screen rotation, reconnect, and a backgrounded app on every supported device',
  );
  const parked = await make(`Sync ${'x'.repeat(80)}`);
  for (let n = 1; n <= 12; n += 1) {
    await make(`Ready task ${String(n)}`);
  }
  await fixture.move('start', running);
  await fixture.move('start', reviewed);
  await fixture.move('submit', reviewed);
  await fixture.move('park', parked);

  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`${fixture.origin}/p/GRD/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const rows = list.locator('[data-slot="feed-table-row"]');
  const search = page.getByRole('searchbox', { name: 'Search tasks' });
  const field = page.locator('label').filter({ has: search });
  const filter = page.getByRole('button', { name: /^Filter/ });
  await expect(rows).toHaveCount(16);
  await expect(list.getByRole('heading', { level: 2 })).toHaveText([
    'In progress 1',
    'Under review 1',
    'Ready 13',
    'Parked 1',
  ]);

  for (const width of [1024, 1440] as const) {
    for (const scheme of ['dark', 'light'] as const) {
      const at = `at ${String(width)}px, ${scheme}`;
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: 900, width });
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
      // The sidebar sits beside the page from 1024: the list keeps the 20 gutters either side.
      const room = width - 256 - 40;
      await expect(list, at).toHaveCSS('width', `${String(room)}px`);
      for (const table of await list.locator('[data-slot="feed-table"]').all()) {
        await expect(table, at).toHaveCSS('width', `${String(room)}px`);
      }
      expect(await sideways(page), at).toBe(0);

      // Every row, in every group, puts each column on the same edges, at one height.
      const cells = await rowCells(list);
      const first = cells[0];
      for (const row of cells) {
        for (const slot of ['id', 'title', 'parent', 'status'] as const) {
          expect(row[slot].left, `${slot} ${at}`).toBe(first[slot].left);
        }
        expect(row.age.right, at).toBe(first.age.right);
        expect(row.title.height, at).toBe(first.title.height);
        // No cell runs into the next.
        expect(row.id.right, at).toBeLessThanOrEqual(row.title.left);
        expect(row.title.right, at).toBeLessThanOrEqual(row.parent.left);
        expect(row.parent.right, at).toBeLessThanOrEqual(row.status.left);
        expect(row.status.right, at).toBeLessThanOrEqual(row.age.left);
      }
      // Each caption stands over its column, whole: none runs past its track.
      const captions = await list
        .locator('[data-slot="feed-table-captions"] > *')
        .evaluateAll((spans) =>
          spans.map((span) => ({
            clipped: span.scrollWidth > span.clientWidth,
            left: span.getBoundingClientRect().left,
            right: span.getBoundingClientRect().right,
          })),
        );
      expect(
        captions.map((caption) => caption.left),
        at,
      ).toStrictEqual([
        first.id.left,
        first.title.left,
        first.parent.left,
        first.status.left,
        first.age.left,
      ]);
      expect(captions.at(-1)?.right, at).toBe(first.age.right);
      expect(
        captions.filter((caption) => caption.clipped),
        at,
      ).toStrictEqual([]);
      const rowHeights = await rows.evaluateAll((items) =>
        items.map((item) => item.getBoundingClientRect().height),
      );
      expect(new Set(rowHeights).size, at).toBe(1);

      // Status words and IDs show whole; only a long title or parent gives way, with an ellipsis.
      const clipped = await list
        .locator('[data-slot="feed-table-status"], [data-slot="feed-table-id"]')
        .evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth).length);
      expect(clipped, at).toBe(0);
      const longTitle = list
        .getByRole('button', { name: /^Keep the upload session/ })
        .locator('xpath=ancestor::*[@data-slot="feed-table-title"]');
      expect(
        await longTitle.evaluate((cell) => {
          const text = cell.querySelector('button') as HTMLElement;
          return [getComputedStyle(text).textOverflow, text.scrollWidth > text.clientWidth];
        }),
        at,
      ).toStrictEqual(['ellipsis', true]);
      const status = list.locator(`[data-slot="feed-table-row"]`, { hasText: 'Under review' });
      await expect(status.getByText('Under review', { exact: true }), at).toHaveCSS(
        'font-weight',
        '600',
      );

      // The compact toolbar: a 36 search beside Filter, both whole inside the list.
      await expect(field, at).toHaveCSS('height', '36px');
      const listBox = await list.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
      const fieldBox = await edges(field);
      for (const control of [field, filter]) {
        const box = await edges(control);
        expect(box.left, at).toBeGreaterThanOrEqual(listBox.left);
        expect(box.right, at).toBeLessThanOrEqual(listBox.right);
        expect(box.middle, at).toBeCloseTo(fieldBox.middle, 0);
      }
      if (SHOTS !== undefined) {
        await page.screenshot({ path: join(SHOTS, `tasks-${String(width)}-${scheme}.png`) });
      }
    }
  }

  // Opening a row's preview marks it and moves nothing: the drawer lies over the page.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ height: 900, width: 1440 });
  const before = await rowCells(list);
  const target = list.getByRole('button', { name: 'Fix crash on cold start' });
  await target.click();
  await expect(page.getByRole('dialog', { name: 'Fix crash on cold start' })).toBeVisible();
  await expect(
    page.locator('[data-slot="feed-table-row"][data-selected]', { hasText: running }),
  ).toHaveCount(1);
  expect(await rowCells(list)).toStrictEqual(before);
  if (SHOTS !== undefined) {
    await page.screenshot({ path: join(SHOTS, 'tasks-1440-selected.png') });
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(target).toBeFocused();
  await expect(page.locator('[data-slot="feed-table-row"][data-selected]')).toHaveCount(0);

  // A filter change keeps the columns where they were; no match leaves no table.
  await search.fill('cold start');
  await expect(rows).toHaveCount(1);
  const [only] = await rowCells(list);
  expect(only?.id.left).toBe(before[0]?.id.left);
  expect(only?.status.left).toBe(before[0]?.status.left);
  await search.fill('nothing here matches');
  await expect(list.getByText('No tasks match.')).toBeVisible();
  await expect(list.locator('[data-slot="feed-table"]')).toHaveCount(0);

  // A phone keeps the card stack and its own 44 search row.
  await search.fill('');
  await page.setViewportSize({ height: 844, width: 390 });
  await expect(list.getByRole('article')).toHaveCount(16);
  await expect(list.locator('[data-slot="feed-table"]')).toHaveCount(0);
  await expect(field).toHaveCSS('height', '44px');
  expect(await sideways(page)).toBe(0);
  if (SHOTS !== undefined) {
    await page.screenshot({ path: join(SHOTS, 'tasks-390.png') });
  }
});

test('larger browser text leaves room for the task title, status and age', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TXT', name: 'Text sizing', type: 'project' });
  const parent = await fixture.create({ parent: 'TXT', title: 'Reading', type: 'initiative' });
  const task = await fixture.create({ parent: parent.id, title: 'Read more', type: 'task' });
  await fixture.move('start', task.id);
  await fixture.move('submit', task.id);

  const cdp = await page.context().newCDPSession(page);
  for (const standard of [24, 32]) {
    await cdp.send('Page.setFontSizes', { fontSizes: { standard } });
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${fixture.origin}/p/TXT/tasks`);
      const list = page.getByRole('region', { name: 'Tasks' });
      const title = list.getByRole('button', { name: 'Read more' });
      await expect(title).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const row = list.locator('[data-slot="feed-table-row"]');
      const bounds = await edges(row);
      for (const cell of [
        title,
        row.getByText('Under review'),
        row.locator('[data-slot="feed-table-age"]'),
      ]) {
        const box = await edges(cell);
        expect(box.left).toBeGreaterThanOrEqual(bounds.left);
        expect(box.right).toBeLessThanOrEqual(bounds.right);
        expect(await cell.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
      expect(await sideways(page)).toBe(0);
    }
  }
});
