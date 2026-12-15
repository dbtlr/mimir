import { join } from 'node:path';

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, boxOf, followerOf, layersGone, rowKeys, rowTitle, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Desktop Tasks (ADR 0050 and its MMR-971 and MMR-972 refinements): the list
 * fills the workspace as one table of aligned columns under a compact
 * toolbar, with no room set aside beside it until a row is inspected. A
 * phone keeps the card stack.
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
  const open = tasks.getByRole('link', { exact: true, name: `Open ${task.id}` });
  await expect(open).toBeVisible();
  // A modified press leaves the ID to its link: the record opens in a new tab and the list stays.
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    open.click({ modifiers: ['ControlOrMeta'] }),
  ]);
  await expect(tab).toHaveURL(new RegExp(`/p/AUR/${task.id.split('-')[1] ?? ''}$`));
  await tab.close();
  await expect(tasks.getByRole('complementary')).toHaveCount(0);
  // The table takes the list's whole width: nothing is set aside for an inspector.
  await expect(table).toHaveCSS('width', '1144px');
  const loadedBox = await field.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  expect(loadedBox).toStrictEqual(loadingBox);
  expect(loadedBox.left).toBe(await table.evaluate((el) => el.getBoundingClientRect().left));
  // A plain press inspects; the inspector's Open task is the record's real link.
  await open.click();
  await page.getByRole('link', { exact: true, name: `Open task ${task.id}` }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCSS('width', '860px');
  const prose = page.getByText(/^A long description/);
  await expect(prose).toBeVisible();
  expect(await prose.evaluate((p) => p.clientWidth)).toBeLessThan(860);

  await page.goBack();
  await expect(open).toBeVisible();
  // Back restores the inspector it was opened from (MMR-973) beside a narrower table; closing it gives the table its width.
  const inspector = tasks.getByRole('complementary', { name: title });
  await expect(inspector).toBeVisible();
  await expect(
    inspector.getByRole('link', { exact: true, name: `Open task ${task.id}` }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(inspector).toHaveCount(0);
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
  // One table in the status groups' order, with no headings between its rows.
  await expect(list.getByRole('heading', { level: 2 })).toHaveCount(0);
  await expect(list.locator('[data-slot="feed-table"]')).toHaveCount(1);
  const statuses = await list.locator('[data-slot="feed-table-status"]').allTextContents();
  expect(statuses.slice(0, 2)).toStrictEqual(['In progress', 'Under review']);
  expect(statuses.at(-1)).toBe('Parked');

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

  // Inspecting a row marks it, and Escape keeps the mark (the inspector's own checks follow below).
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ height: 900, width: 1440 });
  const before = await rowCells(list);
  const target = list.getByRole('button', { name: 'Fix crash on cold start' });
  await target.click();
  await expect(list.getByRole('complementary', { name: 'Fix crash on cold start' })).toBeVisible();
  await expect(
    page.locator('[data-slot="feed-table-row"][data-selected]', { hasText: running }),
  ).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(list.getByRole('complementary')).toHaveCount(0);
  await expect(target).toBeFocused();
  await expect(page.locator('[data-slot="feed-table-row"][data-selected]')).toHaveCount(1);
  expect(await rowCells(list)).toStrictEqual(before);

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

/**
 * Whether a control shows whole: inside the view and every box that clips it,
 * and on top at its middle and both ends, so nothing (a strip's clip, the
 * inspector) hides any of it.
 */
const shownWhole = (control: Locator) =>
  control.evaluate((el) => {
    const box = el.getBoundingClientRect();
    let [left, top, right, bottom] = [0, 0, innerWidth, innerHeight];
    for (let at = el.parentElement; at !== null; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const clip = at.getBoundingClientRect();
        [left, top] = [Math.max(left, clip.left), Math.max(top, clip.top)];
        [right, bottom] = [Math.min(right, clip.right), Math.min(bottom, clip.bottom)];
      }
    }
    const inside =
      box.width > 0 &&
      box.left >= left - 0.5 &&
      box.top >= top - 0.5 &&
      box.right <= right + 0.5 &&
      box.bottom <= bottom + 0.5;
    const middle = box.top + box.height / 2;
    const inset = Math.min(box.height / 2, box.width / 2);
    const onTop = [box.left + inset, box.left + box.width / 2, box.right - inset].every((x) => {
      const hit = document.elementFromPoint(x, middle);
      return hit !== null && el.contains(hit);
    });
    return inside && onTop;
  });

/** Whether the empty search field's prompt fits its input whole. */
const promptWhole = (search: Locator) =>
  search.evaluate((input) => {
    const field = input as HTMLInputElement;
    const style = getComputedStyle(field);
    const context = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const room =
      field.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    return field.value === '' && context.measureText(field.placeholder).width <= room + 0.5;
  });

/** The desktop toolbar's controls, each of which must show whole: the search, Filter, Sort and the toggle. */
const toolbarControls = (page: Page) => [
  page.getByRole('searchbox', { name: 'Search tasks' }),
  page.getByRole('button', { name: /^Filter/ }),
  page.getByRole('button', { name: /^Sort/ }),
  page.getByRole('button', { exact: true, name: 'Inspector' }),
];

test('larger browser text keeps every column, the whole toolbar and a usable inspector at 1024 and 1440', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TXT', name: 'Text sizing', type: 'project' });
  const parent = await fixture.create({ parent: 'TXT', title: 'Reading', type: 'initiative' });
  const task = await fixture.create({ parent: parent.id, title: 'Read more', type: 'task' });
  await fixture.move('start', task.id);
  await fixture.move('submit', task.id);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  try {
    for (const standard of [24, 32]) {
      await cdp.send('Page.setFontSizes', { fontSizes: { standard } });
      for (const width of [1024, 1440]) {
        const at = `at ${String(width)}px, ${String(standard)}px text`;
        await page.setViewportSize({ height: 900, width });
        // A preset adds a removable chip, which must not crowd Filter.
        await page.goto(`${fixture.origin}/p/TXT/tasks?show=in-flight`);
        await expect(page.locator('html'), at).toHaveCSS('font-size', `${String(standard)}px`);
        const list = page.getByRole('region', { name: 'Tasks' });
        const title = list.getByRole('button', { name: 'Read more' });
        await expect(title, at).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const row = list.locator('[data-slot="feed-table-row"]', { hasText: 'Read more' });
        const bounds = await edges(row);
        for (const cell of [
          row.locator('[data-slot="feed-table-id"]'),
          title,
          row.getByText('Under review'),
          row.locator('[data-slot="feed-table-parent"] a'),
          row.locator('[data-slot="feed-table-age"]'),
        ]) {
          await expect(cell, at).toBeVisible();
          const box = await edges(cell);
          expect(box.left, at).toBeGreaterThanOrEqual(bounds.left);
          expect(box.right, at).toBeLessThanOrEqual(bounds.right);
          expect(await cell.evaluate((el) => el.scrollWidth <= el.clientWidth), at).toBe(true);
        }
        expect(await sideways(page), at).toBe(0);
        const toolbar = page.locator('[data-slot="list-toolbar"]');
        const closedToolbar = await boxOf(toolbar);
        for (const control of toolbarControls(page)) {
          expect(await shownWhole(control), `${at}: ${String(control)}`).toBe(true);
        }
        expect(await promptWhole(page.getByRole('searchbox', { name: 'Search tasks' })), at).toBe(
          true,
        );

        // Inspecting keeps the rows, the toolbar and its controls whole, and the panel usable.
        const closed = await anchors(list);
        await title.click();
        const panel = list.getByRole('complementary', { name: 'Read more' });
        await expect(panel, at).toBeVisible();
        if (SHOTS !== undefined) {
          await page.screenshot({
            path: join(SHOTS, `inspect-${String(width)}-text-${String(standard)}.png`),
          });
        }
        expect(await anchors(list), at).toStrictEqual(closed);
        const openToolbar = await boxOf(toolbar);
        const panelBox = await boxOf(panel);
        expect(openToolbar, at).toMatchObject({
          height: closedToolbar.height,
          left: closedToolbar.left,
          top: closedToolbar.top,
        });
        if (closedToolbar.width >= 40 * standard) {
          expect(panelBox.top, at).toBe(openToolbar.top);
          expect(panelBox.left - openToolbar.right, at).toBeCloseTo(standard, 0);
        } else {
          expect(openToolbar.width, at).toBe(closedToolbar.width);
        }
        // Below the toolbar when the room there holds the panel's least view; otherwise from the
        // visible scroller's top, over the toolbar's end (MMR-1015).
        const lifted = panelBox.top < openToolbar.bottom && closedToolbar.width < 40 * standard;
        if (lifted) {
          const scrollerBox = await boxOf(page.getByTestId('record-scroll'));
          expect(Math.abs(panelBox.top - scrollerBox.top), at).toBeLessThanOrEqual(1);
          expect(Math.abs(panelBox.bottom - scrollerBox.bottom), at).toBeLessThanOrEqual(1);
        }
        for (const control of toolbarControls(page)) {
          if (!lifted || (await boxOf(control)).right <= panelBox.left) {
            expect(await shownWhole(control), `${at}: ${String(control)}`).toBe(true);
          }
        }
        for (const control of [
          panel.getByRole('link', { name: /^Open task / }),
          panel.getByRole('button', { name: 'Close inspector' }),
        ]) {
          expect(await shownWhole(control), `${at}: ${String(control)}`).toBe(true);
        }
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth), at).toBe(true);
        expect(await sideways(page), at).toBe(0);
        await panel.getByRole('button', { name: 'Close inspector' }).click();
        await expect(panel, at).toHaveCount(0);
        expect(await anchors(list), at).toStrictEqual(closed);
      }
    }
  } finally {
    await cdp.send('Page.setFontSizes', { fontSizes: { fixed: 13, standard: 16 } });
  }
});

/** What must not move while a row is inspected: each row's top and height, and its ID's and title's starts. */
type Anchor = { top: number; height: number; id: number; title: number };

/** Every table row's anchors, top to bottom. */
const anchors = (list: Locator): Promise<Anchor[]> =>
  list.locator('[data-slot="feed-table-row"]').evaluateAll((rows) =>
    rows.map((row) => {
      const box = row.getBoundingClientRect();
      const left = (slot: string) =>
        (row.querySelector(`[data-slot="${slot}"]`) as HTMLElement).getBoundingClientRect().left;
      return {
        height: box.height,
        id: left('feed-card-id'),
        title: left('feed-table-target'),
        top: box.top,
      };
    }),
  );

/** The project sidebar's box, which inspecting never moves. */
const sidebarBox = (page: Page) => boxOf(page.getByRole('navigation').first());

/** Seed a project with an initiative of tasks long enough to scroll, one of each status the table shows. */
async function seedLongList(fixture: PwaFixture, key: string) {
  await fixture.create({ key, name: 'Inspector', type: 'project' });
  const parent = await fixture.create({
    parent: key,
    title: 'Push Notifications',
    type: 'initiative',
  });
  const make = async (title: string, description?: string) =>
    (
      await fixture.create({
        parent: parent.id,
        title,
        type: 'task',
        ...(description === undefined ? {} : { description }),
      })
    ).id;
  const running = await make('Silent push delivery receipts', 'About the receipts.');
  const reviewed = await make(
    'Guard the upload session across screen rotation, reconnect and a backgrounded app on every device',
    'About the upload session.',
  );
  const ids: string[] = [];
  for (let n = 1; n <= 22; n += 1) {
    ids.push(await make(`Ready task ${String(n)}`, `About ready task ${String(n)}.`));
  }
  await make('Unrelated chore');
  await fixture.move('start', running);
  await fixture.move('start', reviewed);
  await fixture.move('submit', reviewed);
  return { ids, parent: parent.id, reviewed, running };
}

test('inspecting rows keeps the sidebar, every row and its ID and title in place at 1024 and 1440 in both themes, and closing restores the list', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { parent } = await seedLongList(fixture, 'INA');
  await page.setViewportSize({ height: 800, width: 1440 });
  // A filtered list: the container chip and a search, so the toolbar carries chips.
  await page.goto(`${fixture.origin}/p/INA/tasks?in=${parent}&q=e`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const rows = list.locator('[data-slot="feed-table-row"]');
  await expect(rows).toHaveCount(25);
  await expect(page.getByRole('button', { name: 'Remove In Push Notifications' })).toBeVisible();
  const scroller = page.getByTestId('record-scroll');
  const toolbar = page.locator('[data-slot="list-toolbar"]');
  const url = page.url();

  for (const width of [1024, 1440] as const) {
    for (const scheme of ['dark', 'light'] as const) {
      const at = `at ${String(width)}px, ${scheme}`;
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: 800, width });
      await scroller.evaluate((el) => {
        el.scrollTop = 0;
      });
      await scroller.evaluate((el) => {
        el.scrollTop = 260;
      });
      const scrolled = await scroller.evaluate((el) => el.scrollTop);
      expect(scrolled, at).toBe(260);
      const closed = await anchors(list);
      const side = await sidebarBox(page);
      const toolbarBox = await boxOf(toolbar);
      const tableBox = await boxOf(list.locator('[data-slot="feed-table"]'));
      expect(tableBox.width, `${at}: the closed table takes the list's width`).toBe(
        width - 256 - 40,
      );

      // Inspect a row, then switch rapidly, out of order, without closing, among rows in view.
      const inView = await rows.evaluateAll((items) =>
        items
          .filter((row) => {
            const box = row.getBoundingClientRect();
            return box.top > 200 && box.bottom < innerHeight - 8;
          })
          .map((row) => ({
            id: (row.querySelector('[data-slot="feed-card-id"]') as HTMLElement).textContent ?? '',
            title:
              (row.querySelector('[data-slot="feed-table-target"]') as HTMLElement).textContent ??
              '',
          })),
      );
      expect(inView.length, at).toBeGreaterThanOrEqual(5);
      const picks = [inView[3], inView[0], inView[4], inView[1]] as { id: string; title: string }[];
      for (const { id } of picks) {
        await list.getByRole('link', { exact: true, name: `Open ${id}` }).click();
        await expect(list.getByRole('complementary'), at).toHaveCount(1);
        expect(await anchors(list), `${at}: ${id}`).toStrictEqual(closed);
        expect(await sidebarBox(page), at).toStrictEqual(side);
        expect(await scroller.evaluate((el) => el.scrollTop), at).toBe(scrolled);
      }
      const { id: last, title: lastTitle } = picks.at(-1) as { id: string; title: string };
      const panel = list.getByRole('complementary', { name: lastTitle });
      await expect(panel, at).toBeVisible();
      await expect(panel.getByRole('heading', { level: 2 }), at).toHaveText(lastTitle);
      await expect(rows.and(page.locator('[data-selected]')), at).toHaveCount(1);
      await expect(rows.and(page.locator('[data-selected]')), at).toContainText(last);
      // The toolbar keeps its row and height; the panel starts level with it and stays inside the page.
      const open = await boxOf(toolbar);
      expect(open.top, at).toBe(toolbarBox.top);
      expect(open.height, at).toBe(toolbarBox.height);
      const panelBox = await boxOf(panel);
      expect(panelBox.top, at).toBeGreaterThanOrEqual(open.top - 1);
      expect(panelBox.right, at).toBeLessThanOrEqual(width - 20);
      expect(panelBox.bottom, at).toBeLessThanOrEqual(800);
      // Split: the table and the panel sit side by side, neither under the other.
      const narrowed = await boxOf(list.locator('[data-slot="feed-table"]'));
      expect(narrowed.right, at).toBeLessThanOrEqual(panelBox.left);
      expect(await sideways(page), at).toBe(0);
      // Parent goes; at 1440 Updated stays, at 1024 it goes too; Status shows whole.
      await expect(rows.first().locator('[data-slot="feed-table-parent"]'), at).toBeHidden();
      await expect(rows.first().locator('[data-slot="feed-table-status"]'), at).toBeVisible();
      if (width === 1440) {
        await expect(rows.first().locator('[data-slot="feed-table-age"]'), at).toBeVisible();
      } else {
        await expect(rows.first().locator('[data-slot="feed-table-age"]'), at).toBeHidden();
      }
      // The long title takes two lines in the row's own height.
      const long = list.getByRole('button', { name: /^Guard the upload session/ });
      await long.scrollIntoViewIfNeeded();
      await scroller.evaluate((el, top) => {
        el.scrollTop = top;
      }, scrolled);
      const lines = await long.evaluate(
        (el) =>
          el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight),
      );
      expect(Math.round(lines), at).toBe(2);
      if (SHOTS !== undefined) {
        await page.screenshot({ path: join(SHOTS, `inspect-${String(width)}-${scheme}.png`) });
      }

      // Escape puts it away, keeps the selection, the filters and the scroll, and returns focus to the row.
      await page.keyboard.press('Escape');
      await expect(list.getByRole('complementary'), at).toHaveCount(0);
      await expect(list.getByRole('button', { exact: true, name: lastTitle }), at).toBeFocused();
      await expect(rows.and(page.locator('[data-selected]')), at).toContainText(last);
      expect(await anchors(list), at).toStrictEqual(closed);
      expect(await scroller.evaluate((el) => el.scrollTop), at).toBe(scrolled);
      expect(page.url(), at).toBe(url);
      // The toggle shows the same task again (pressed in place: a pointer press would scroll it into view); Close puts it away.
      await page.getByRole('button', { exact: true, name: 'Inspector' }).evaluate((el) => {
        (el as HTMLElement).click();
      });
      await panel.getByRole('button', { name: 'Close inspector' }).click();
      await expect(list.getByRole('complementary'), at).toHaveCount(0);
      await expect(list.getByRole('button', { exact: true, name: lastTitle }), at).toBeFocused();
      expect(await anchors(list), at).toStrictEqual(closed);
      expect(await scroller.evaluate((el) => el.scrollTop), at).toBe(scrolled);
    }
  }
});

/** Narrow the list by `reserve` px at its right edge, as a scrollbar or an inset takes it. */
const reserveRight = (page: Page, reserve: number) =>
  page.addStyleTag({
    content: `[data-testid="record-scroll"] > div { padding-right: calc(1.25rem + ${String(reserve)}px) !important; }`,
  });

test('the inspector splits from 712px of list and overlays the right edge at 711, each with the toolbar whole', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { reviewed } = await seedLongList(fixture, 'INB');
  await page.setViewportSize({ height: 768, width: 1024 });
  await page.goto(`${fixture.origin}/p/INB/tasks?show=in-flight&sort=oldest`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const toolbar = page.locator('[data-slot="list-toolbar"]');
  await expect(list.locator('[data-slot="feed-table-row"]')).toHaveCount(2);

  for (const [usable, layout] of [
    [712, 'split'],
    [711, 'overlay'],
  ] as const) {
    const at = `at ${String(usable)}px of list`;
    const style = await reserveRight(page, 728 - usable);
    await expect(list, at).toHaveCSS('width', `${String(usable)}px`);
    const closed = await anchors(list);
    const toolbarBox = await boxOf(toolbar);
    for (const control of [
      ...toolbarControls(page),
      page.getByRole('button', { name: 'Remove In flight' }),
    ]) {
      expect(await shownWhole(control), `${at}, closed: ${String(control)}`).toBe(true);
    }
    expect(await promptWhole(page.getByRole('searchbox', { name: 'Search tasks' })), at).toBe(true);
    if (SHOTS !== undefined) {
      await page.screenshot({ path: join(SHOTS, `filter-1024-${String(usable)}-preset.png`) });
    }
    await list.getByRole('button', { name: /^Guard the upload session/ }).click();
    const panel = list.getByRole('complementary');
    await expect(panel, at).toBeVisible();
    expect(await anchors(list), at).toStrictEqual(closed);
    const panelBox = await boxOf(panel);
    const listBox = await boxOf(list);
    // The toolbar keeps its place and rows, its first row 36 tall.
    const open = await boxOf(toolbar);
    expect([open.top, open.height], at).toStrictEqual([toolbarBox.top, toolbarBox.height]);
    expect(panelBox.top, at).toBe(open.top);
    await expect(page.locator('label').filter({ has: page.getByRole('searchbox') }), at).toHaveCSS(
      'height',
      '36px',
    );
    // Every toolbar control shows whole, as it did before: the whole search prompt, Filter,
    // Sort, the toggle and the preset's chip, on its own row where the list is narrow.
    const preset = page.getByRole('button', { name: 'Remove In flight' });
    for (const control of [...toolbarControls(page), preset]) {
      expect(await shownWhole(control), `${at}: ${String(control)}`).toBe(true);
      expect((await boxOf(control)).right, at).toBeLessThanOrEqual(panelBox.left - 16);
    }
    expect(await promptWhole(page.getByRole('searchbox', { name: 'Search tasks' })), at).toBe(true);
    if (layout === 'split') {
      expect(panelBox.width, at).toBe(320);
      expect(panelBox.right, at).toBe(listBox.right);
      const tableBox = await boxOf(list.locator('[data-slot="feed-table"]'));
      expect(panelBox.left - tableBox.right, at).toBe(16);
    } else {
      // Over the list's right edge to the page's, beside the toolbar, with no scrim: the rows
      // beside it still take presses. However short the list, it reaches the scroller's
      // bottom, above the version footer.
      expect(panelBox.width, at).toBe(340);
      expect(panelBox.right, at).toBe(listBox.right + 20);
      const scrollerBox = await boxOf(page.getByTestId('record-scroll'));
      expect(Math.abs(panelBox.bottom - scrollerBox.bottom), at).toBeLessThanOrEqual(1);
      expect(
        await page.getByTestId('record-scroll').evaluate((el) => el.scrollHeight - el.clientHeight),
        at,
      ).toBe(0);
      await expect(page.locator('[data-slot="drawer-backdrop"]'), at).toHaveCount(0);
      const titles = await list
        .locator('[data-slot="feed-table-target"]')
        .evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().right));
      for (const right of titles) {
        expect(right, at).toBeLessThanOrEqual(panelBox.left - 8);
      }
      await expect(list.locator('[data-slot="feed-table-status"]').first(), at).toBeHidden();
      await list.getByRole('button', { name: 'Silent push delivery receipts' }).click();
      await expect(
        list.getByRole('complementary', { name: 'Silent push delivery receipts' }),
        at,
      ).toBeVisible();
      await expect(
        list.locator('[data-slot="feed-table-row"][data-selected]', { hasText: 'Silent push' }),
        at,
      ).toHaveCount(1);
    }
    expect(await sideways(page), at).toBe(0);
    if (SHOTS !== undefined) {
      await page.screenshot({ path: join(SHOTS, `inspect-1024-${String(usable)}.png`) });
    }
    await page.keyboard.press('Escape');
    await expect(panel, at).toHaveCount(0);
    await style.evaluate((el) => {
      (el as Element).remove();
    });
  }
  // A reviewed row has its own ID link name: a sanity check that the seeded one is listed.
  await expect(list.getByRole('link', { exact: true, name: `Open ${reviewed}` })).toBeVisible();
});

test('the overlay reaches the bottom of the page scroller however short the list, and scrolls long content to its end', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { parent } = await seedLongList(fixture, 'INE');
  const longTitle = 'Write the long migration note';
  await fixture.create({
    description: 'A long paragraph about the migration. '.repeat(120),
    parent,
    title: longTitle,
    type: 'task',
  });
  await page.setViewportSize({ height: 600, width: 1024 });
  await page.goto(`${fixture.origin}/p/INE/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const scroller = page.getByTestId('record-scroll');
  await reserveRight(page, 728 - 711);
  await expect(list).toHaveCSS('width', '711px');
  const target = list.getByRole('button', { exact: true, name: longTitle });
  await target.click();
  const panel = list.getByRole('complementary', { name: longTitle });
  await expect(panel.getByText(/^A long paragraph/)).toBeVisible();
  /** Scroll the panel's body to its end; whether that end then shows above the scroller's bottom. */
  const bodyEndShows = () =>
    panel.evaluate((el) => {
      const view = (
        document.querySelector('[data-testid="record-scroll"]') as HTMLElement
      ).getBoundingClientRect().bottom;
      const bodies = [...el.querySelectorAll<HTMLElement>('*')].filter(
        (box) => getComputedStyle(box).overflowY === 'auto' && box.scrollHeight > box.clientHeight,
      );
      return (
        bodies.length === 1 &&
        bodies.every((box) => {
          box.scrollTop = box.scrollHeight;
          const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
          return end && box.getBoundingClientRect().bottom <= view + 0.5;
        })
      );
    });
  // At rest the overlay runs from the toolbar to the scroller's bottom, above the version footer.
  const reachesBottom = async (at: string) => {
    const [panelBox, scrollerBox] = [await boxOf(panel), await boxOf(scroller)];
    expect(Math.abs(panelBox.bottom - scrollerBox.bottom), at).toBeLessThanOrEqual(1);
    expect(panelBox.top, at).toBeGreaterThanOrEqual(scrollerBox.top - 0.5);
  };
  await reachesBottom('at rest');
  expect((await boxOf(panel)).top).toBe(
    (await boxOf(list.locator('[data-slot="list-toolbar"]'))).top,
  );
  // Its body scrolls to the end of the note, the pinned actions' edge marking more below (MMR-974).
  const continuation = panel.locator('[data-slot="inspector-actions"][data-continues]');
  await expect(continuation).toBeVisible();
  await expect(continuation).not.toHaveCSS('box-shadow', 'none');
  expect(await bodyEndShows()).toBe(true);
  await expect(continuation).toHaveCount(0);
  // At the end of a long list it sticks to the scroller's top and still reaches its bottom.
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect
    .poll(async () => Math.round((await boxOf(panel)).top))
    .toBe(Math.round((await boxOf(scroller)).top));
  await reachesBottom('at the end of the list');
  expect(await shownWhole(panel.getByRole('button', { name: 'Close inspector' }))).toBe(true);
  expect(await bodyEndShows()).toBe(true);
  if (SHOTS !== undefined) {
    await page.screenshot({ path: join(SHOTS, 'inspect-1024-711-long.png') });
  }
});

test('the toggle returns focus to the selected row without scrolling, and a phone leaves Escape to the page', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seedLongList(fixture, 'INF');
  await page.setViewportSize({ height: 600, width: 1024 });
  await page.goto(`${fixture.origin}/p/INF/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const scroller = page.getByTestId('record-scroll');
  const target = list.getByRole('button', { exact: true, name: 'Silent push delivery receipts' });
  await target.click();
  const panel = list.getByRole('complementary', { name: 'Silent push delivery receipts' });
  await expect(panel).toBeVisible();
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  // The toggle puts it away and returns focus to the selected row, which is out of view, without scrolling.
  const scrolled = await scroller.evaluate((el) => el.scrollTop);
  expect(await target.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(
    (await boxOf(scroller)).top,
  );
  // Pressed from the keyboard, in place: a pointer press would scroll it into view.
  await page.getByRole('button', { exact: true, name: 'Inspector' }).evaluate((el) => {
    (el as HTMLElement).focus({ preventScroll: true });
    (el as HTMLElement).click();
  });
  await expect(panel).toHaveCount(0);
  await expect(target).toBeFocused();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(scrolled);

  // On a phone the hidden inspection leaves Escape alone, and comes back with the table.
  await page.getByRole('button', { exact: true, name: 'Inspector' }).evaluate((el) => {
    (el as HTMLElement).click();
  });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Close inspector' }).focus();
  await page.setViewportSize({ height: 844, width: 390 });
  await expect(list.getByRole('article').first()).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
  await page.evaluate(() => {
    const seen = globalThis as unknown as { escapePrevented?: boolean };
    globalThis.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        seen.escapePrevented = event.defaultPrevented;
      }
    });
  });
  await scroller.focus();
  await page.keyboard.press('Escape');
  expect(
    await page.evaluate(
      () => (globalThis as unknown as { escapePrevented?: boolean }).escapePrevented,
    ),
  ).toBe(false);
  await page.setViewportSize({ height: 600, width: 1024 });
  await expect(panel).toBeVisible();
});

test('polling hands focus from the inspected row or panel to the toggle, even when the list empties', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { parent, running, reviewed } = await seedLongList(fixture, 'FOC');
  const last = await fixture.create({ parent, title: 'Last task', type: 'task' });
  await fixture.move('start', last.id);
  await page.clock.install();
  await page.goto(`${fixture.origin}/p/FOC/tasks?show=in-flight`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const toggle = list.getByRole('button', { exact: true, name: 'Inspector' });
  await list.getByRole('button', { name: 'Silent push delivery receipts' }).click();
  const panel = list.getByRole('complementary');
  await panel.getByRole('link', { name: /^Open task/ }).focus();
  await fixture.move('park', running);
  await page.clock.fastForward(10_001);
  await expect(panel).toHaveCount(0);
  await expect(toggle).toBeFocused();
  const row = list.getByRole('button', { name: /^Guard the upload session/ });
  await row.click();
  await expect(row).toBeFocused();
  await fixture.move('done', reviewed);
  await page.clock.fastForward(10_001);
  await expect(row).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await fixture.move('park', last.id);
  await page.clock.fastForward(10_001);
  await expect(toggle).toBeDisabled();
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel).toHaveCount(0);
});

test('a zoomed short window and 200% text keep the inspector readable beside a usable list, and a phone keeps its sheet', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { running } = await seedLongList(fixture, 'INC');
  // 175% zoom on a 1366 × 768 screen: 780 × 439 CSS px, no sidebar, 740 of list, so the split stays.
  await page.setViewportSize({ height: 439, width: 780 });
  await page.goto(`${fixture.origin}/p/INC/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  await expect(list.locator('[data-slot="feed-table-row"]').first()).toBeVisible();
  const guard = list.getByRole('button', { name: /^Guard the upload session/ });
  await guard.scrollIntoViewIfNeeded();
  const closed = await anchors(list);
  await guard.click();
  const panel = list.getByRole('complementary');
  await expect(panel.getByText('About the upload session.')).toBeVisible();
  expect(await anchors(list)).toStrictEqual(closed);
  const panelBox = await boxOf(panel);
  expect(panelBox.width).toBe(320);
  expect(panelBox.bottom).toBeLessThanOrEqual(439);
  // The whole title shows, and Close and Open task stay reachable.
  const heading = panel.getByRole('heading', { level: 2 });
  expect(await heading.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await expect(panel.getByRole('button', { name: 'Close inspector' })).toBeInViewport();
  await expect(panel.getByRole('link', { name: /^Open task / })).toBeInViewport();
  expect(await sideways(page)).toBe(0);
  if (SHOTS !== undefined) {
    await page.screenshot({ path: join(SHOTS, 'inspect-780x439.png') });
  }
  // No focus trap: Tab runs from Close out of the panel.
  await panel.getByRole('button', { name: 'Close inspector' }).focus();
  for (let n = 0; n < 6; n += 1) {
    await page.keyboard.press('Tab');
  }
  expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // 200% text at 1440: the list is under 44.5rem, so the inspector overlays and the titles beside it stay readable.
  await page.setViewportSize({ height: 900, width: 1440 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setFontSizes', { fontSizes: { fixed: 26, standard: 32 } });
  try {
    await page.reload();
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    await expect(list.locator('[data-slot="feed-table-row"]').first()).toBeVisible();
    // The closed table's own fit at this text size is MMR-971's; the ID shows whole, and inspects.
    await list.getByRole('link', { exact: true, name: `Open ${running}` }).click();
    const big = list.getByRole('complementary', { name: 'Silent push delivery receipts' });
    await expect(big).toBeVisible();
    const bigBox = await boxOf(big);
    if (SHOTS !== undefined) {
      await page.screenshot({ path: join(SHOTS, 'inspect-1440-text-200.png') });
    }
    expect(bigBox.right).toBeLessThanOrEqual(1440);
    const titleWidths = await list
      .locator('[data-slot="feed-table-target"]')
      .evaluateAll((buttons) =>
        buttons.map((b) => {
          const box = b.getBoundingClientRect();
          return box.right <= 1440 - 20 ? box.width : 0;
        }),
      );
    expect(titleWidths.filter((width) => width < 160)).toStrictEqual([]);
    await expect(page.getByRole('searchbox', { name: 'Search tasks' })).toBeInViewport();
    expect(await sideways(page)).toBe(0);
  } finally {
    await cdp.send('Page.setFontSizes', { fontSizes: { fixed: 13, standard: 16 } });
  }

  // A phone keeps the card stack and opens the preview sheet, never the inspector.
  await page.setViewportSize({ height: 844, width: 390 });
  await page.reload();
  await list.getByRole('button', { name: 'Silent push delivery receipts' }).click();
  await expect(page.getByRole('dialog', { name: 'Silent push delivery receipts' })).toBeVisible();
  await expect(list.getByRole('complementary')).toHaveCount(0);
});

/** Whether a server function request reads the record `id`. */
const reads = (id: string) => (request: { url: () => string; postData: () => string | null }) =>
  decodeURIComponent(`${request.url()} ${request.postData() ?? ''}`).includes(`"${id}"`);

test('a slow, failed or out-of-order read never shows another task, and the list stays usable', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { ids } = await seedLongList(fixture, 'IND');
  const [first, second, third] = ids as [string, string, string];
  await page.setViewportSize({ height: 900, width: 1440 });
  // Hold the first task's record reads; fail the second's.
  const held = Promise.withResolvers<void>();
  await page.route('**/_serverFn/**', async (route) => {
    if (reads(first)(route.request())) {
      await held.promise;
      await route.continue();
    } else if (reads(second)(route.request())) {
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await page.goto(`${fixture.origin}/p/IND/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  await list.getByRole('button', { exact: true, name: 'Ready task 1' }).click();
  const panel = list.getByRole('complementary');
  await expect(panel.getByRole('status')).toContainText('Loading this task’s details.');
  await list.getByRole('button', { exact: true, name: 'Ready task 2' }).click();
  await expect(panel.getByText('This task’s details did not load.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(panel.getByRole('link', { exact: true, name: `Open task ${second}` })).toBeVisible();
  await list.getByRole('button', { exact: true, name: 'Ready task 3' }).click();
  await expect(panel.getByText('About ready task 3.')).toBeVisible();
  // The first read lands last; the panel keeps the last selection.
  held.resolve();
  await page.waitForTimeout(300);
  await expect(list.getByRole('complementary')).toHaveCount(1);
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Ready task 3');
  await expect(panel.getByText('About ready task 1.')).toHaveCount(0);
  await expect(panel.getByRole('link', { exact: true, name: `Open task ${third}` })).toBeVisible();
  await expect(list.locator('[data-slot="feed-table-row"][data-selected]')).toHaveCount(1);
});

/*
 * Opening a full record from desktop Tasks and coming back (ADR 0050, MMR-973
 * refinement): ↑ and ↓ move the selection, a double press, Enter or Open task
 * opens one record, and Back restores the list as it was left.
 */

/** The browser history's length, which only an open may grow. */
const historyLength = (page: Page) => page.evaluate(() => history.length);

/** The rows marked selected, by title. */
const selectedTitles = (list: Locator) =>
  list
    .locator('[data-slot="feed-table-row"][data-selected] [data-slot="feed-table-target"]')
    .allTextContents();

test('a scrolled, filtered list opens one record by double-click, Enter, the ID or Open task, and Back restores it', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { ids, parent } = await seedLongList(fixture, 'INN');
  await page.setViewportSize({ height: 800, width: 1280 });
  const origin = `${fixture.origin}/p/INN/tasks?in=${parent}&q=e&sort=oldest`;
  await page.goto(origin);
  const list = page.getByRole('region', { name: 'Tasks' });
  const rows = list.locator('[data-slot="feed-table-row"]');
  await expect(rows).toHaveCount(25);
  const scroller = page.getByTestId('record-scroll');
  const panel = list.getByRole('complementary');
  const row = (n: number) =>
    list.getByRole('button', { exact: true, name: `Ready task ${String(n)}` });
  const record = (n: number) =>
    page.getByRole('heading', { exact: true, level: 1, name: `Ready task ${String(n)}` });
  const baseline = await historyLength(page);

  // Back where it was left: the address, the rows, the scroll, the selection, the panel and focus.
  const expectRestored = async (
    scrolled: number,
    selected: string,
    focused: Locator,
    open: boolean,
  ) => {
    await expect(rows).toHaveCount(25);
    expect(page.url()).toBe(origin);
    await expect(page.getByRole('searchbox', { name: 'Search tasks' })).toHaveValue('e');
    await expect(page.getByRole('button', { name: 'Remove In Push Notifications' })).toBeVisible();
    await expect(focused).toBeFocused();
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(scrolled);
    expect(await selectedTitles(list)).toStrictEqual([selected]);
    await expect(panel).toHaveCount(open ? 1 : 0);
    expect(await historyLength(page)).toBe(baseline + 1);
  };

  await scroller.evaluate((el) => {
    el.scrollTop = 260;
  });
  await row(5).click();
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Ready task 5');
  // ↓ moves the selection and the open panel with it, and adds no history.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(row(7)).toBeFocused();
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Ready task 7');
  expect(await selectedTitles(list)).toStrictEqual(['Ready task 7']);
  // Escape closes it; ↑ moves the selection and leaves it closed.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('ArrowUp');
  await expect(row(6)).toBeFocused();
  await expect(panel).toHaveCount(0);
  expect(await selectedTitles(list)).toStrictEqual(['Ready task 6']);
  expect(page.url()).toBe(origin);
  expect(await historyLength(page)).toBe(baseline);

  // A double press opens the full record once.
  let scrolled = await scroller.evaluate((el) => el.scrollTop);
  await row(6).dblclick();
  await expect(record(6)).toBeVisible();
  expect(await historyLength(page)).toBe(baseline + 1);
  await page.goBack();
  await expectRestored(scrolled, 'Ready task 6', row(6), false);
  if (SHOTS !== undefined) {
    await page.screenshot({ path: join(SHOTS, 'back-closed-1280.png') });
  }

  // Enter on the row that is already selected, with the panel closed.
  await page.keyboard.press('Enter');
  await expect(record(6)).toBeVisible();
  expect(await historyLength(page)).toBe(baseline + 1);
  await page.goBack();
  await expectRestored(scrolled, 'Ready task 6', row(6), false);

  // Open task from the panel comes back to the open panel, focus on Open task.
  await row(8).click();
  const openTask = panel.getByRole('link', { exact: true, name: `Open task ${ids[7] ?? ''}` });
  await expect(openTask).toBeVisible();
  scrolled = await scroller.evaluate((el) => el.scrollTop);
  await openTask.click();
  await expect(record(8)).toBeVisible();
  await page.goBack();
  await expectRestored(scrolled, 'Ready task 8', openTask, true);
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Ready task 8');
  if (SHOTS !== undefined) {
    await page.screenshot({ path: join(SHOTS, 'back-open-1280.png') });
  }

  // A double press on the ID opens its record once, and comes back to its ID.
  const id = list.getByRole('link', { exact: true, name: `Open ${ids[8] ?? ''}` });
  await id.scrollIntoViewIfNeeded();
  scrolled = await scroller.evaluate((el) => el.scrollTop);
  await id.dblclick();
  await expect(record(9)).toBeVisible();
  await page.goBack();
  await expectRestored(scrolled, 'Ready task 9', id, true);
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Ready task 9');

  // At 175% zoom the project header measures its actions again on Back.
  await page.setViewportSize({ height: 439, width: 780 });
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await id.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  scrolled = await scroller.evaluate((el) => el.scrollTop);
  await id.press('Enter');
  await expect(record(9)).toBeVisible();
  await page.goBack();
  await expectRestored(scrolled, 'Ready task 9', id, false);
});

test('Ctrl- or Cmd-click on a row, its title or its ID opens one new tab and leaves the list in place', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { ids } = await seedLongList(fixture, 'INT');
  await page.setViewportSize({ height: 800, width: 1440 });
  await page.goto(`${fixture.origin}/p/INT/tasks?q=Ready`);
  const list = page.getByRole('region', { name: 'Tasks' });
  await list.getByRole('button', { exact: true, name: 'Ready task 2' }).click();
  const url = page.url();
  const baseline = await historyLength(page);
  const tabs: Page[] = [];
  page.context().on('page', (tab) => {
    tabs.push(tab);
  });
  const opens = async (press: () => Promise<void>, id: string) => {
    const before = tabs.length;
    const [tab] = await Promise.all([page.context().waitForEvent('page'), press()]);
    await expect(tab).toHaveURL(new RegExp(`/p/INT/${id.split('-')[1] ?? ''}$`));
    await page.waitForTimeout(300);
    expect(tabs.length).toBe(before + 1);
    await tab.close();
  };
  const target = list.getByRole('button', { exact: true, name: 'Ready task 4' });
  // The title, a spot on the row beside it, and the ID.
  await opens(() => target.click({ modifiers: ['ControlOrMeta'] }), ids[3] ?? '');
  // A spot on the row beside the title, where the row's stretched press target lies over the status.
  const status = await boxOf(
    list
      .locator('[data-slot="feed-table-row"]', {
        has: page.getByRole('button', { exact: true, name: 'Ready task 4' }),
      })
      .locator('[data-slot="feed-table-status"]'),
  );
  await opens(async () => {
    await page.keyboard.down('ControlOrMeta');
    await page.mouse.click(status.left + status.width / 2, status.top + status.height / 2);
    await page.keyboard.up('ControlOrMeta');
  }, ids[3] ?? '');
  await opens(
    () =>
      list
        .getByRole('link', { exact: true, name: `Open ${ids[4] ?? ''}` })
        .click({ modifiers: ['ControlOrMeta'] }),
    ids[4] ?? '',
  );
  expect(page.url()).toBe(url);
  expect(await historyLength(page)).toBe(baseline);
  expect(await selectedTitles(list)).toStrictEqual(['Ready task 2']);
  await expect(list.getByRole('complementary').getByRole('heading', { level: 2 })).toHaveText(
    'Ready task 2',
  );
});

test('the parent link, the search, Sort and the Filter sheet act on their own, and a phone keeps its sheet', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seedLongList(fixture, 'INP');
  await page.setViewportSize({ height: 800, width: 1440 });
  const origin = `${fixture.origin}/p/INP/tasks`;
  await page.goto(origin);
  const list = page.getByRole('region', { name: 'Tasks' });
  const panel = list.getByRole('complementary');
  const target = list.getByRole('button', { exact: true, name: 'Ready task 3' });
  await target.click();
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Ready task 3');
  // At 1440 the open panel drops the Parent column; the arrows below find the panel closed.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  const baseline = await historyLength(page);

  // Arrows in the search move its caret, not the selection.
  const searchbox = page.getByRole('searchbox', { name: 'Search tasks' });
  await searchbox.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect(searchbox).toBeFocused();
  // Sort's menu takes its own arrows and Escape.
  await page.getByRole('button', { name: /^Sort/ }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  // So does the Filter sheet.
  await page.getByRole('button', { name: /^Filter/ }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(await selectedTitles(list)).toStrictEqual(['Ready task 3']);
  expect(page.url()).toBe(origin);
  expect(await historyLength(page)).toBe(baseline);

  // A double press on the parent link goes to the parent, once, and Back comes back to the list.
  const parentLink = list
    .locator('[data-slot="feed-table-row"]', {
      has: page.getByRole('button', { exact: true, name: 'Ready task 3' }),
    })
    .getByRole('link', { name: 'Push Notifications' });
  await parentLink.dblclick();
  await expect(
    page.getByRole('heading', { exact: true, level: 1, name: 'Push Notifications' }),
  ).toBeVisible();
  await page.waitForTimeout(300);
  expect(await historyLength(page)).toBe(baseline + 1);
  await page.goBack();
  expect(page.url()).toBe(origin);
  await expect(parentLink).toBeFocused();
  expect(await selectedTitles(list)).toStrictEqual(['Ready task 3']);
  await expect(panel).toHaveCount(0);

  // The saved view belongs to the record trip. Returning from Work must not replay it.
  await list.getByRole('button', { exact: true, name: 'Ready task 4' }).click();
  await expect(panel).toBeVisible();
  await page.getByRole('link', { exact: true, name: 'Work' }).click();
  await expect(page.getByRole('heading', { exact: true, level: 1, name: 'Work' })).toBeVisible();
  await page.goBack();
  await expect(target).toBeVisible();
  expect(await selectedTitles(list)).toStrictEqual([]);
  await expect(panel).toHaveCount(0);
  await page.reload();
  await expect(target).toBeVisible();
  expect(await selectedTitles(list)).toStrictEqual([]);

  // A phone keeps the preview sheet and adds no history.
  await page.setViewportSize({ height: 844, width: 390 });
  await list.getByRole('button', { exact: true, name: 'Ready task 5' }).click();
  await expect(page.getByRole('dialog', { name: 'Ready task 5' })).toBeVisible();
  expect(page.url()).toBe(origin);
  expect(await historyLength(page)).toBe(baseline + 1);
});

/*
 * Acting on the inspected task (ADR 0050, MMR-974 refinement): the inspector
 * pins the task's actions in a two-column footer below its content, and the
 * record header offers the same ones on every tab.
 */

/** Seed a project of tasks under review, one ready, and one long note under review. */
async function seedReviews(fixture: PwaFixture, key: string) {
  await fixture.create({ key, name: 'Reviews', type: 'project' });
  const parent = await fixture.create({
    parent: key,
    title: 'Push Notifications',
    type: 'initiative',
  });
  const review = async (title: string, description: string) => {
    const { id } = await fixture.create({ description, parent: parent.id, title, type: 'task' });
    await fixture.move('start', id);
    await fixture.move('submit', id);
    return id;
  };
  const staged = await review(
    'Retry push token registration when the app comes back online',
    'Retry on reconnect, with backoff.',
  );
  const done = await review('Group notification settings by channel', 'One switch per channel.');
  const returned = await review(
    'Deep link from a notification into the right conversation',
    'Open the thread, not the inbox.',
  );
  const long = await review(
    'Guard the upload session across screen rotation, reconnect and a backgrounded app on every device',
    'A long paragraph about the upload session and what the review checked. '.repeat(40),
  );
  const ready = (
    await fixture.create({
      parent: parent.id,
      title: 'Quiet hours for marketing pushes',
      type: 'task',
    })
  ).id;
  return { done, long, ready, returned, staged };
}

/** The inspector footer's controls, by name, in reading order. */
const footerNames = (panel: Locator) =>
  panel
    .locator('[data-slot="inspector-actions"] button')
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent));

test('the inspector’s Stage, Mark done and Send back… reach their statuses on the host, keep focus and give New task back its fill', async ({
  page,
  pwaFixture: fixture,
}) => {
  const ids = await seedReviews(fixture, 'ACT');
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/ACT/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const newTask = page.getByRole('button', { exact: true, name: 'New task' });
  await expect(newTask).toHaveAttribute('data-variant', 'action');
  const rowNamed = (title: string) => list.getByRole('button', { exact: true, name: title });
  const statusOf = (id: string) =>
    list.locator(`[data-slot="feed-table-row"][data-key="${id}"] [data-slot="feed-table-status"]`);

  // Stage: the task stays live and staged, and focus moves from the leaving Stage to More.
  const closed = await anchors(list);
  const listBox = await boxOf(list);
  await rowNamed('Retry push token registration when the app comes back online').click();
  let panel = list.getByRole('complementary', {
    name: 'Retry push token registration when the app comes back online',
  });
  await expect(panel.getByText('Retry on reconnect, with backoff.')).toBeVisible();
  expect(await footerNames(panel)).toStrictEqual([
    'Stage',
    'Mark done',
    'Send back…',
    `More actions for ${ids.staged}`,
  ]);
  // The primary action takes the fill; New task steps back without moving the list.
  await expect(newTask).toHaveAttribute('data-variant', 'pageOutline');
  expect((await boxOf(list)).top).toBe(listBox.top);
  expect((await anchors(list)).map((row) => row.top)).toStrictEqual(closed.map((row) => row.top));
  await panel.getByRole('button', { name: 'Stage' }).click();
  await expect.poll(() => fixture.status(ids.staged)).toBe('staged');
  await expect(statusOf(ids.staged)).toHaveText('Staged');
  await expect(panel.getByRole('button', { name: `More actions for ${ids.staged}` })).toBeFocused();
  expect(await footerNames(panel)).toStrictEqual([`More actions for ${ids.staged}`]);
  await expect(newTask).toHaveAttribute('data-variant', 'action');

  // Send back…: Escape writes nothing; Confirm returns the task to in progress with its reason.
  await rowNamed('Deep link from a notification into the right conversation').click();
  panel = list.getByRole('complementary', {
    name: 'Deep link from a notification into the right conversation',
  });
  const sendBack = panel.getByRole('button', { name: 'Send back…' });
  await sendBack.click();
  let dialog = page.getByRole('dialog', { name: 'Send back' });
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await dialog.getByRole('textbox').fill('Not this one');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(sendBack).toBeFocused();
  // Escape closed the dialog alone; the inspector stays.
  await expect(panel).toBeVisible();
  expect(await fixture.status(ids.returned)).toBe('under_review');
  await sendBack.click();
  dialog = page.getByRole('dialog', { name: 'Send back' });
  await expect(dialog.getByRole('textbox')).toHaveValue('');
  await dialog.getByRole('textbox').fill('Open the thread itself');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => fixture.status(ids.returned)).toBe('in_progress');
  await expect(dialog).toHaveCount(0);
  await expect(statusOf(ids.returned)).toHaveText('In progress');
  await expect(
    panel.getByRole('button', { name: `More actions for ${ids.returned}` }),
  ).toBeFocused();

  // Mark done: the task finishes and leaves the live list; the selection moves to the row that
  // followed it, whose title takes focus (MMR-976).
  await rowNamed('Group notification settings by channel').click();
  panel = list.getByRole('complementary', { name: 'Group notification settings by channel' });
  const order = await rowKeys(list);
  await panel.getByRole('button', { name: 'Mark done' }).click();
  await expect.poll(() => fixture.status(ids.done)).toBe('done');
  await expect(panel).toHaveCount(0);
  const next = followerOf(order, ids.done);
  await expect(rowTitle(list, next)).toBeFocused();
  await expect(rowTitle(list, next)).toHaveAttribute('aria-current', 'true');
  await expect(list.locator('[data-slot="feed-inspector"]')).toHaveCount(1);

  // More opens as a menu anchored to its trigger, and Escape returns to it.
  await rowNamed('Quiet hours for marketing pushes').click();
  panel = list.getByRole('complementary', { name: 'Quiet hours for marketing pushes' });
  expect(await footerNames(panel)).toStrictEqual(['Start', `More actions for ${ids.ready}`]);
  await expect(newTask).toHaveAttribute('data-variant', 'pageOutline');
  const more = panel.getByRole('button', { name: `More actions for ${ids.ready}` });
  await more.click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
  for (const name of ['Edit', 'Park for later…', 'Mark blocked…', 'Abandon…']) {
    // The menu is fixed to its trigger, so the panel's clip does not cut it.
    await expect(menu.getByRole('menuitem', { name }), name).toBeInViewport({ ratio: 1 });
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(panel).toBeVisible();
});

test('a write that takes the inspected task out of the list moves to the next task, writes nothing to it, and closes on the last match', async ({
  page,
  pwaFixture: fixture,
}) => {
  const ids = await seedReviews(fixture, 'RSN');
  await page.setViewportSize({ height: 800, width: 1280 });
  const list = page.getByRole('region', { name: 'Tasks' });
  const toggle = list.getByRole('button', { exact: true, name: 'Inspector' });
  const inspector = list.locator('[data-slot="feed-inspector"]');
  const inspect = async (title: string) => {
    await list.getByRole('button', { exact: true, name: title }).click();
    return list.getByRole('complementary', { name: title });
  };
  const reasonFromMore = async (panel: Locator, id: string, item: string, title: RegExp) => {
    await panel.getByRole('button', { name: `More actions for ${id}` }).click();
    await page.getByRole('menuitem', { name: item }).click();
    const dialog = page.getByRole('dialog', { name: title });
    await dialog.getByRole('textbox').fill('Not needed');
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    return dialog;
  };

  // The default list: Park… keeps the task listed, so focus returns to More.
  await page.goto(`${fixture.origin}/p/RSN/tasks`);
  let panel = await inspect('Quiet hours for marketing pushes');
  let dialog = await reasonFromMore(panel, ids.ready, 'Park for later…', /Park/);
  await expect.poll(() => fixture.status(ids.ready)).toBe('parked');
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole('button', { name: `More actions for ${ids.ready}` })).toBeFocused();

  // Abandon… takes the task off the default list: the next row is inspected and its title takes focus.
  panel = await inspect('Group notification settings by channel');
  let order = await rowKeys(list);
  dialog = await reasonFromMore(panel, ids.done, 'Abandon…', /Abandon/);
  await expect.poll(() => fixture.status(ids.done)).toBe('abandoned');
  await expect(panel).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await expect(rowTitle(list, followerOf(order, ids.done))).toBeFocused();
  await expect(inspector).toHaveCount(1);

  // A list filtered to reviews, by keyboard alone: Send back… moves on to the next review.
  await page.goto(`${fixture.origin}/p/RSN/tasks?status=under_review`);
  panel = await inspect('Deep link from a notification into the right conversation');
  order = await rowKeys(list);
  expect(order).toHaveLength(3);
  await panel.getByRole('button', { name: 'Send back…' }).focus();
  await page.keyboard.press('Enter');
  dialog = page.getByRole('dialog', { name: 'Send back' });
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await page.keyboard.type('Open the thread itself');
  await dialog.getByRole('button', { name: 'Confirm' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => fixture.status(ids.returned)).toBe('in_progress');
  await expect(dialog).toHaveCount(0);
  let next = followerOf(order, ids.returned);
  await expect(rowTitle(list, next)).toBeFocused();
  await expect(inspector).toHaveCount(1);

  // Mark done pressed twice by keyboard writes once, to its own task; the next one keeps its status.
  order = await rowKeys(list);
  const current = next;
  next = followerOf(order, current);
  await inspector.getByRole('button', { name: 'Mark done' }).focus();
  // Hold the host's answers until both presses are in, so the second lands while the write is pending.
  const held = Promise.withResolvers<void>();
  await page.route('**/_serverFn/**', async (route) => {
    await held.promise;
    await route.continue();
  });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  held.resolve();
  await expect.poll(() => fixture.status(current)).toBe('done');
  await page.unrouteAll({ behavior: 'wait' });
  await expect(rowTitle(list, next)).toBeFocused();
  expect(await fixture.status(next)).toBe('under_review');

  // The last match: Stage takes it out of the reviews, the inspector closes and the toggle takes focus.
  await expect.poll(() => rowKeys(list)).toStrictEqual([next]);
  await inspector.getByRole('button', { name: 'Stage' }).click();
  await expect.poll(() => fixture.status(next)).toBe('staged');
  await expect(inspector).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await expect(list.getByText('No tasks match.')).toBeVisible();
});

test('the inspector footer keeps its two columns, spacing and edge at 1024, 1280 and 1440 in both themes as long content scrolls', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { long } = await seedReviews(fixture, 'ACG');
  await page.setViewportSize({ height: 800, width: 1440 });
  await page.goto(`${fixture.origin}/p/ACG/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  await list.getByRole('button', { exact: true, name: /^Guard the upload session/ }).click();
  const panel = list.getByRole('complementary', { name: /^Guard the upload session/ });
  const footer = panel.locator('[data-slot="inspector-actions"]');
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [1024, 1280, 1440]) {
      const at = `${scheme} ${String(width)}`;
      await page.setViewportSize({ height: 800, width });
      await expect(panel.getByText(/^A long paragraph/)).toBeVisible();
      const geometry = await footer.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const buttons = [...el.querySelectorAll('button')].map(
          (b) => b.getBoundingClientRect().toJSON() as DOMRect,
        );
        return {
          box: box.toJSON() as DOMRect,
          buttons,
          columnGap: style.columnGap,
          paddingBottom: style.paddingBottom,
          paddingLeft: style.paddingLeft,
          paddingTop: style.paddingTop,
          rowGap: style.rowGap,
        };
      });
      expect([geometry.paddingTop, geometry.paddingBottom, geometry.paddingLeft], at).toStrictEqual(
        ['12px', '12px', '16px'],
      );
      expect([geometry.rowGap, geometry.columnGap], at).toStrictEqual(['12px', '12px']);
      const [stage, done, back, more] = geometry.buttons;
      if (stage === undefined || done === undefined || back === undefined || more === undefined) {
        throw new Error(`${at}: four footer controls`);
      }
      // Stage and Mark done share the first row, Send back… and More the second, in equal columns.
      expect(stage.top, at).toBe(done.top);
      expect(back.top, at).toBe(more.top);
      expect(back.top - stage.bottom, at).toBeCloseTo(12, 0);
      expect(stage.left, at).toBe(back.left);
      expect(done.left - stage.right, at).toBeCloseTo(12, 0);
      expect(stage.width, at).toBeCloseTo(done.width, 0);
      expect(stage.height, at).toBe(done.height);
      expect(back.height, at).toBe(more.height);
      for (const button of geometry.buttons) {
        expect(button.height, at).toBeGreaterThanOrEqual(36);
      }
      // Pinned: the footer shows whole at the panel's bottom while the note continues above it.
      expect(Math.abs(geometry.box.bottom - (await boxOf(panel)).bottom), at).toBeLessThanOrEqual(
        1.5,
      );
      for (const name of ['Stage', 'Mark done', 'Send back…', `More actions for ${long}`]) {
        expect(await shownWhole(panel.getByRole('button', { name })), `${at} ${name}`).toBe(true);
      }
      await expect(footer, at).toHaveAttribute('data-continues', '');
      await expect(footer, at).not.toHaveCSS('box-shadow', 'none');
      if (SHOTS !== undefined) {
        await page.screenshot({
          path: join(SHOTS, `actions-inspector-${String(width)}-${scheme}.png`),
        });
      }
    }
  }
  // At the end of the note only the hairline remains.
  await panel
    .locator('[data-slot="preview-body"], [data-slot="preview-scroller"]')
    .evaluateAll((boxes) => {
      for (const box of boxes) {
        box.scrollTop = box.scrollHeight;
      }
    });
  await expect(footer).not.toHaveAttribute('data-continues');
  await expect(footer).toHaveCSS('box-shadow', 'none');
  await page.emulateMedia({ colorScheme: 'dark' });
});

/** The page scroller's scroll and every row's anchors: what opening, switching and closing the inspector must not move. */
const listPlace = async (page: Page, list: Locator) => ({
  anchors: await anchors(list),
  scrollTop: await page.getByTestId('record-scroll').evaluate((el) => el.scrollTop),
});

/** The inspector's content under its pinned bar (the scroller, which holds the scrolling header and body): its scroll, and whether it reached its end. */
const bodyScroll = (panel: Locator) =>
  panel.locator('[data-slot="preview-scroller"]').evaluate((el) => ({
    atEnd: el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
    overflows: el.scrollHeight > el.clientHeight + 1,
    top: el.scrollTop,
  }));

test('200% text in a short window fits the inspector to the visible list, pins its task ID, Open task, Close and actions, and moves no row', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { long } = await seedReviews(fixture, 'ACZ');
  const parent = await fixture.create({ parent: 'ACZ', title: 'Media', type: 'initiative' });
  for (let n = 1; n <= 10; n += 1) {
    const { id } = await fixture.create({
      parent: parent.id,
      title: `Running task ${String(n)}`,
      type: 'task',
    });
    await fixture.move('start', id);
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setFontSizes', { fontSizes: { fixed: 26, standard: 32 } });
  const actionNames = ['Stage', 'Mark done', 'Send back…', `More actions for ${long}`];
  try {
    for (const [width, theme] of [
      [1024, 'dark'],
      [800, 'light'],
    ] as const) {
      const at = `at ${String(width)} × 768, ${theme}`;
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ height: 768, width });
      await page.goto(`${fixture.origin}/p/ACZ/tasks?show=in-flight`);
      await expect(page.locator('html'), at).toHaveCSS('font-size', '32px');
      const list = page.getByRole('region', { name: 'Tasks' });
      const scroller = page.getByTestId('record-scroll');
      const id = list.getByRole('link', { exact: true, name: `Open ${long}` });
      await expect(id, at).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      // The row low in the window, the list scrolled part-way, as MMR-s246 found it.
      await id.scrollIntoViewIfNeeded();
      expect(await scroller.evaluate((el) => el.scrollTop), at).toBeGreaterThan(0);
      const before = await listPlace(page, list);

      await id.click();
      const panel = list.getByRole('complementary', { name: /^Guard the upload session/ });
      await expect(panel, at).toBeVisible();
      await expect(panel.getByText(/^A long paragraph/), at).toBeVisible();
      expect(await listPlace(page, list), `${at}: open`).toStrictEqual(before);

      // The panel fills the visible scroller, from its top to its bottom, and never scrolls as a whole.
      const [panelBox, scrollerBox] = [await boxOf(panel), await boxOf(scroller)];
      expect(Math.abs(panelBox.top - scrollerBox.top), at).toBeLessThanOrEqual(1);
      expect(Math.abs(panelBox.bottom - scrollerBox.bottom), at).toBeLessThanOrEqual(1);
      expect(await panel.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), at).toBe(true);

      // The bar holds the plain task ID, Open task and Close; the status word scrolls with the title.
      const bar = panel.locator('[data-slot="inspector-bar"]');
      await expect(bar, at).toHaveText(new RegExp(`^${long}\\s*Open task$`));
      await expect(bar.getByText('Under review'), at).toHaveCount(0);
      await expect(
        panel.locator('[data-slot="preview-scroller"]').getByText('Under review'),
        at,
      ).toBeVisible();
      // 52 at the default size, with its hairline under it.
      expect(Math.round((await boxOf(bar)).height), at).toBe(52 * 2 + 1);
      const open = panel.getByRole('link', { name: `Open task ${long}` });
      const close = panel.getByRole('button', { name: 'Close inspector' });
      const pinned = [bar.getByText(long, { exact: true }), open, close];
      const reachable = async (when: string) => {
        for (const control of pinned) {
          expect(await shownWhole(control), `${at}, ${when}: ${String(control)}`).toBe(true);
        }
        for (const name of actionNames) {
          expect(
            await shownWhole(panel.getByRole('button', { name })),
            `${at}, ${when}: ${name}`,
          ).toBe(true);
        }
      };
      await reachable('on open');
      if (SHOTS !== undefined) {
        await page.screenshot({ path: join(SHOTS, `short-${String(width)}-${theme}-open.png`) });
      }

      // The wheel scrolls the body alone to its end, the list staying where it was.
      expect((await bodyScroll(panel)).overflows, at).toBe(true);
      const body = panel.locator('[data-slot="preview-body"]');
      await body.hover();
      for (let n = 0; n < 40 && !(await bodyScroll(panel)).atEnd; n += 1) {
        await page.mouse.wheel(0, 400);
      }
      await expect.poll(async () => (await bodyScroll(panel)).atEnd, at).toBe(true);
      await expect(bar, at).toHaveAttribute('data-scrolled', '');
      await expect(panel.locator('[data-slot="inspector-actions"]'), at).not.toHaveAttribute(
        'data-continues',
      );
      await reachable('at the end');
      expect(await listPlace(page, list), `${at}: wheel`).toStrictEqual(before);
      if (SHOTS !== undefined) {
        await page.screenshot({ path: join(SHOTS, `short-${String(width)}-${theme}-end.png`) });
      }

      // By keyboard: Open task, Close, the Details region, then each action, then out.
      await open.focus();
      await page.keyboard.press('Tab');
      await expect(close, at).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(body, at).toBeFocused();
      await page.keyboard.press('Home');
      await expect.poll(async () => (await bodyScroll(panel)).top, at).toBe(0);
      await expect(panel.locator('[data-slot="inspector-actions"]'), at).toHaveAttribute(
        'data-continues',
        '',
      );
      await reachable('back at the top');
      await page.keyboard.press('End');
      await expect.poll(async () => (await bodyScroll(panel)).atEnd, at).toBe(true);
      const reached: string[] = [];
      for (let n = 0; n < 4; n += 1) {
        await page.keyboard.press('Tab');
        const focused = page.locator(':focus');
        reached.push(
          await focused.evaluate((el) => el.getAttribute('aria-label') ?? el.textContent ?? ''),
        );
        expect(await shownWhole(focused), `${at}: ${reached.at(-1) ?? ''}`).toBe(true);
      }
      expect(reached, at).toStrictEqual(actionNames);
      await page.keyboard.press('Tab');
      expect(await panel.evaluate((el) => el.contains(document.activeElement)), at).toBe(false);
      expect(await listPlace(page, list), `${at}: keyboard`).toStrictEqual(before);

      // Switching rows keeps the list in place. At 1024 the panel covers the whole list, so ↑
      // from the inspected row switches it, as at 800 a press on another row's ID does.
      const keys = await rowKeys(list);
      const above = keys[keys.indexOf(long) - 1] ?? '';
      const aboveTitle = (await rowTitle(list, above).textContent()) ?? '';
      if (width === 1024) {
        await rowTitle(list, long).focus();
        await page.keyboard.press('ArrowUp');
      } else {
        await list.getByRole('link', { exact: true, name: `Open ${above}` }).click();
      }
      const switched = list.getByRole('complementary', { name: aboveTitle });
      await expect(switched, at).toBeVisible();
      // A task whose header leaves the body room keeps the full header; either way its ID shows.
      await expect(switched.getByText(above, { exact: true }), at).toBeVisible();
      expect(await listPlace(page, list), `${at}: switch`).toStrictEqual(before);

      for (const control of [
        switched.getByRole('link', { name: `Open task ${above}` }),
        switched.getByRole('button', { name: 'Close inspector' }),
      ]) {
        expect(await shownWhole(control), `${at}, switched: ${String(control)}`).toBe(true);
      }
      expect(await listPlace(page, list), `${at}: switch`).toStrictEqual(before);

      // Back to the long task: a long ID wraps in the bar, and Open task and Close stay whole beside it.
      await rowTitle(list, above).focus();
      await page.keyboard.press('ArrowDown');
      await expect(panel, at).toBeVisible();
      const barId = panel.locator('[data-slot="inspector-id"]');
      await barId.evaluate((el) => {
        el.textContent = 'ACZW-1234567890123456789012';
      });
      expect(await barId.evaluate((el) => el.scrollWidth <= el.clientWidth), at).toBe(true);
      for (const control of [open, close]) {
        expect(await shownWhole(control), `${at}, long ID: ${String(control)}`).toBe(true);
      }
      expect(await sideways(page), at).toBe(0);

      // Escape closes it, focus back on the row, and nothing in the list moved.
      await close.focus();
      await page.keyboard.press('Escape');
      await expect(panel, at).toHaveCount(0);
      await expect(rowTitle(list, long), at).toBeFocused();
      expect(await listPlace(page, list), `${at}: close`).toStrictEqual(before);
    }
  } finally {
    await cdp.send('Page.setFontSizes', { fontSizes: { fixed: 13, standard: 16 } });
    await page.emulateMedia({ colorScheme: 'dark' });
  }
});

test('a window with room keeps the inspector’s full header level with the toolbar at 200% text and at the default size', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { long } = await seedReviews(fixture, 'ACY');
  await page.setViewportSize({ height: 1400, width: 1024 });
  await page.goto(`${fixture.origin}/p/ACY/tasks?show=in-flight`);
  const list = page.getByRole('region', { name: 'Tasks' });
  await list.getByRole('link', { exact: true, name: `Open ${long}` }).click();
  const panel = list.getByRole('complementary', { name: /^Guard the upload session/ });
  await expect(panel).toBeVisible();
  // The ordinary header: the status line with the ID beside Open task and Close, no bar.
  await expect(panel.locator('[data-slot="inspector-bar"]')).toHaveCount(0);
  const header = panel.locator('header');
  await expect(header.getByText('Under review')).toBeVisible();
  await expect(header.getByText(long, { exact: true })).toBeVisible();
  expect((await boxOf(panel)).top).toBe(
    (await boxOf(list.locator('[data-slot="list-toolbar"]'))).top,
  );
});

test('the record header offers Stage, Mark done, Send back… and More on every tab, centred on the title’s first line', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { staged } = await seedReviews(fixture, 'ACR');
  const seq = staged.split('-')[1] ?? '';
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [768, 1024, 1280, 1440]) {
      const at = `${scheme} ${String(width)}`;
      await page.setViewportSize({ height: 800, width });
      for (const tab of ['work', 'details', 'timeline']) {
        await page.goto(`${fixture.origin}/p/ACR/${seq}${tab === 'work' ? '' : `?tab=${tab}`}`);
        const header = page
          .locator('header')
          .filter({ has: page.getByRole('heading', { level: 1 }) });
        const actions = header.locator('[data-slot="record-actions"]');
        await expect(actions.getByRole('button', { name: 'Stage' })).toBeVisible();
        const names = await actions
          .locator('button')
          .evaluateAll((buttons) =>
            buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent),
          );
        expect(names, `${at} ${tab}`).toStrictEqual([
          'Stage',
          'Mark done',
          'Send back…',
          `More actions for ${staged}`,
        ]);
        const title = await boxOf(header.getByRole('heading', { level: 1 }));
        const row = await actions
          .locator('button')
          .evaluateAll((buttons) =>
            buttons.map((b) => b.getBoundingClientRect().toJSON() as DOMRect),
          );
        for (const button of row) {
          expect(button.height, at).toBe(36);
        }
        if ((await actions.getAttribute('data-beside')) === '') {
          // Beside the title: centred on its 28px first line, 4 above and below it, the title keeping 440.
          expect(row[0]?.top, at).toBeCloseTo(title.top - 4, 0);
          expect(title.width, at).toBeGreaterThanOrEqual(440);
        } else {
          expect(row[0]?.top ?? 0, at).toBeGreaterThan(title.bottom);
        }
        if (SHOTS !== undefined && tab === 'work') {
          await page.screenshot({
            path: join(SHOTS, `actions-record-${String(width)}-${scheme}.png`),
          });
        }
      }
    }
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  // A phone keeps Approve and Send back…, with Stage in More.
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto(`${fixture.origin}/p/ACR/${seq}`);
  const header = page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) });
  await expect(header.getByRole('button', { name: 'Approve' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Stage' })).toHaveCount(0);
});

test.describe('by touch', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('a tap on the scrim above a phone’s preview returns focus to the card that opened it, with or without motion', async ({
    page,
    pwaFixture: fixture,
  }) => {
    await fixture.create({ key: 'SCR', name: 'Scrim taps', type: 'project' });
    const initiative = await fixture.create({ parent: 'SCR', title: 'Scrim', type: 'initiative' });
    await fixture.create({ parent: initiative.id, title: 'Tap above the sheet', type: 'task' });
    await page.setViewportSize({ height: 844, width: 390 });
    // Motion takes UI SDK's scroll-snap driver, whose viewport takes the tap; reduced motion
    // takes the pointer driver, whose backdrop does.
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion });
      await page.goto(`${fixture.origin}/p/SCR/tasks`);
      const card = page
        .getByRole('region', { name: 'Tasks' })
        .getByRole('button', { exact: true, name: 'Tap above the sheet' });
      await card.tap();
      const preview = page.getByRole('dialog', { name: 'Tap above the sheet' });
      await atRest(preview);
      const sheet = await boxOf(preview);
      await page.touchscreen.tap(195, sheet.top / 2);
      await layersGone(page);
      await expect(card, reducedMotion).toBeFocused();
    }
  });
});
