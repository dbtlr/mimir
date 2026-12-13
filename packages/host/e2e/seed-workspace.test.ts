import { join } from 'node:path';

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Desktop Seeds (ADR 0050, MMR-978 refinement): from 1024, beside the
 * sidebar, the seeds are the Tasks table with a seed's columns under the
 * compact toolbar, inspected beside the list, and File a seed heads the view.
 * 768 to 1023 and a phone keep the lane groups of cards.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.SEEDS_TABLE_SHOTS;

/** A board with a seed in every lane, one filed from another board and one with a long title. */
async function seedBoard(fixture: PwaFixture, key: string) {
  await fixture.create({ key, name: 'Aurora Mobile App', type: 'project' });
  await fixture.create({ key: `${key}B`, name: 'Beacon Analytics', type: 'project' });
  const home = await fixture.create({ parent: key, title: 'Core Experience', type: 'initiative' });
  const file = async (title: string, kind: 'idea' | 'bug' | 'feature', requester?: string) =>
    (
      await fixture.seed({
        description: `${title}.\n\nThe second paragraph says more about it.`,
        kind,
        project: key,
        title,
        ...(requester === undefined ? {} : { requester }),
      })
    ).id;
  const ready = await file('Add haptic feedback to primary buttons', 'feature');
  const task = await fixture.seedPromote(ready, home.id);
  await fixture.move('start', task);
  await fixture.move('submit', task);
  await fixture.move('done', task);
  const promoted = await file('Guard the upload session across rotation', 'bug');
  await fixture.seedPromote(promoted, home.id);
  const parked = await file('Someday a widget for the lock screen', 'idea');
  await fixture.seedPark(parked);
  const first = await file('Offline-first drafts for the support form', 'idea');
  const long = await file(
    'Receipt retry storms the ingestion service when the device clock jumps back across a DST change',
    'bug',
    `${key}B`,
  );
  const last = await file('Crash when rotating during an upload in iPad split view', 'bug');
  return { first, last, long };
}

/** A box, as the page lays it out now. */
const boxOf = (locator: Locator) =>
  locator.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);

/** Each row's top and its ID's and title's left edges: the anchors the inspector never moves. */
const anchors = (list: Locator) =>
  list.locator('[data-slot="feed-table-row"]').evaluateAll((rows) =>
    rows.map((row) => {
      const left = (slot: string) =>
        (row.querySelector(`[data-slot="${slot}"]`) as HTMLElement).getBoundingClientRect().left;
      return {
        id: left('feed-table-id'),
        title: left('feed-table-target'),
        top: row.getBoundingClientRect().top,
      };
    }),
  );

/** The page scroller's horizontal overflow, which must be none. */
const sideways = (page: Page) =>
  page.getByTestId('record-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);

test('the Seeds table keeps its measures, whole lane words and the inspector’s geometry at 1024, 1280 and 1440 in both themes', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { long } = await seedBoard(fixture, 'SDA');
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/SDA/seeds`);
  const list = page.getByRole('region', { name: 'Seeds' });
  const rows = list.locator('[data-slot="feed-table-row"]');
  await expect(rows).toHaveCount(5);
  // The live lanes in order, then the Parked fold closed after the table.
  await expect(list.locator('[data-slot="feed-table-status"]')).toHaveText([
    'Untriaged',
    'Untriaged',
    'Untriaged',
    'Ready to resolve',
    'Promoted',
  ]);
  await expect(list.getByRole('button', { name: 'Parked 1' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  const fileSeed = page.getByRole('button', { name: 'File a seed' });
  const toolbar = page.locator('[data-slot="list-toolbar"]');
  const table = list.locator('[data-slot="feed-table"]');

  for (const width of [1024, 1280, 1440] as const) {
    for (const scheme of ['dark', 'light'] as const) {
      const at = `at ${String(width)}px, ${scheme}`;
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: 800, width });
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
      const room = width - 256 - 40;
      const wide = room >= 1000;
      await expect(list, at).toHaveCSS('width', `${String(room)}px`);
      await expect(table, at).toHaveCSS('width', `${String(room)}px`);
      expect(await sideways(page), at).toBe(0);
      await expect(fileSeed, at).toHaveAttribute('data-variant', 'action');
      // The Tasks table's measures for the list's width: 48 rows below 62.5rem of list, 52 from it.
      for (const row of await rows.all()) {
        await expect(row, at).toHaveCSS('height', wide ? '52px' : '48px');
      }
      // The 80 ID track in unadjusted 12.5 mono, and every lane word whole on one line in its 136.
      const ids = await list.locator('[data-slot="feed-table-id"]').evaluateAll((cells) =>
        cells.map((cell) => ({
          size: getComputedStyle(cell).fontSize,
          width: cell.getBoundingClientRect().width,
        })),
      );
      for (const id of ids) {
        expect(id, at).toStrictEqual({ size: '12.5px', width: 80 });
      }
      const lanes = await list.locator('[data-slot="feed-table-status"]').evaluateAll((cells) =>
        cells.map((cell) => {
          const word = cell.firstElementChild as HTMLElement;
          return {
            height: word.getBoundingClientRect().height,
            whole: word.scrollWidth <= cell.clientWidth,
            width: cell.getBoundingClientRect().width,
          };
        }),
      );
      for (const lane of lanes) {
        expect(lane, at).toStrictEqual({ height: 20, whole: true, width: 136 });
      }

      const closed = await anchors(list);
      const target = list.getByRole('button', { exact: true, name: /^Receipt retry storms/ });
      await target.click();
      const panel = list.getByRole('complementary');
      await expect(panel, at).toBeVisible();
      await expect(panel.getByRole('link', { name: `Open seed ${long}` }), at).toBeVisible();
      // While the inspector offers Promote, File a seed steps back to the page outline.
      await expect(fileSeed, at).toHaveAttribute('data-variant', 'pageOutline');
      const panelBox = await boxOf(panel);
      const tableBox = await boxOf(table);
      expect(panelBox.width, at).toBe(wide ? 384 : 320);
      expect(panelBox.left - tableBox.right, at).toBe(wide ? 24 : 16);
      expect(panelBox.top, at).toBe((await boxOf(toolbar)).top);
      expect(await anchors(list), at).toStrictEqual(closed);
      await expect(panel.locator('[data-slot="inspector-actions"] button'), at).toHaveText([
        'Promote',
        'Reject…',
        'Park…',
        'More',
      ]);
      if (SHOTS !== undefined) {
        await page.screenshot({
          path: join(SHOTS, `seeds-${String(width)}-${scheme}-inspect.png`),
        });
      }
      await page.keyboard.press('Escape');
      await expect(panel, at).toHaveCount(0);
      await expect(target, at).toBeFocused();
      if (SHOTS !== undefined) {
        await page.screenshot({ path: join(SHOTS, `seeds-${String(width)}-${scheme}.png`) });
      }
    }
  }
});

test('the Seeds inspector overlays the list’s right edge below 712px of list', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seedBoard(fixture, 'SDB');
  await page.setViewportSize({ height: 768, width: 1024 });
  await page.goto(`${fixture.origin}/p/SDB/seeds`);
  // Take 20 px from the list's right, as a scrollbar would: 708 of list.
  await page.addStyleTag({
    content: `[data-testid="record-scroll"] > div { padding-right: calc(1.25rem + 20px) !important; }`,
  });
  const list = page.getByRole('region', { name: 'Seeds' });
  await expect(list).toHaveCSS('width', '708px');
  await list.getByRole('button', { exact: true, name: /^Offline-first drafts/ }).click();
  const panel = list.getByRole('complementary');
  await expect(panel).toBeVisible();
  await expect(page.locator('[data-slot="list-inspector"]')).toHaveCSS('position', 'absolute');
  const table = await boxOf(list.locator('[data-slot="feed-table"]'));
  const over = await boxOf(panel);
  expect(over.left).toBeLessThan(table.right);
  // The Lane column hides beside it, and the title stops before it.
  await expect(list.locator('[data-slot="feed-table-status"]').first()).toBeHidden();
  if (SHOTS !== undefined) {
    await page.screenshot({ path: join(SHOTS, 'seeds-1024-708-overlay.png') });
  }
});

test('a write from the inspector hands focus to the next seed, Enter opens it, and Back restores the list', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { first, long, last } = await seedBoard(fixture, 'SDC');
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/SDC/seeds?show=to-triage`);
  const list = page.getByRole('region', { name: 'Seeds' });
  const row = (title: RegExp) => list.getByRole('button', { exact: true, name: title });
  await row(/^Offline-first drafts/).click();
  const panel = list.getByRole('complementary');
  await expect(panel.getByRole('link', { name: `Open seed ${first}` })).toBeVisible();

  // Cancelling Reject… writes nothing and returns focus to it.
  const reject = panel.getByRole('button', { name: 'Reject…' });
  await reject.click();
  const dialog = page.getByRole('dialog', { name: 'Reject seed' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(reject).toBeFocused();

  // Park… leaves the view's lane: the selection and focus move to the row that followed it.
  await panel.getByRole('button', { name: 'Park…' }).click();
  await page
    .getByRole('dialog', { name: 'Park seed' })
    .getByRole('button', { name: 'Park' })
    .click();
  await expect(panel.getByRole('link', { name: `Open seed ${long}` })).toBeVisible();
  await expect(row(/^Receipt retry storms/)).toBeFocused();
  await expect(row(/^Offline-first drafts/)).toHaveCount(0);

  await page.keyboard.press('ArrowDown');
  await expect(panel.getByRole('link', { name: `Open seed ${last}` })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/p/SDC/s${last.split('-s')[1] ?? ''}$`));
  await page.goBack();
  await expect(panel.getByRole('link', { name: `Open seed ${last}` })).toBeVisible();
  await expect(row(/^Crash when rotating/)).toBeFocused();
});

test('768 to 1023 and a phone keep the lane groups of cards and the count line’s File a seed', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seedBoard(fixture, 'SDD');
  for (const width of [390, 900] as const) {
    await page.setViewportSize({ height: 844, width });
    await page.goto(`${fixture.origin}/p/SDD/seeds`);
    const list = page.getByRole('region', { name: 'Seeds' });
    await expect(list.locator('[data-slot="feed-card"]')).toHaveCount(5);
    await expect(list.locator('[data-slot="feed-table"]')).toHaveCount(0);
    await expect(list.getByRole('heading', { level: 2 })).toHaveText([
      'To triage 3',
      'Ready to resolve 1',
      'Promoted 1',
    ]);
    await expect(list.getByRole('button', { name: 'File a seed' })).toBeVisible();
    if (SHOTS !== undefined) {
      await page.screenshot({ path: join(SHOTS, `seeds-${String(width)}.png`) });
    }
  }
});
