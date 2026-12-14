import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, pastTheSides, setTextSize, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The Tasks list's Sort (ADR 0013 and ADR 0019, MMR-944 refinements): Up
 * next is queue order, Ready to start opens on it, the phone Filter sheet's
 * four segments show whole at 320 and wrap at 200% text, and the desktop
 * Sort menu opens with the highlight on the checked sort.
 */

test.use({ actionTimeout: 15_000 });

/**
 * Three groomed, ready tasks, groomed in the order they were filed, so the
 * last groomed is the most recent: Recent reads them backwards and Up next in
 * the order they were filed, which is their rank.
 */
async function rankedBoard(fixture: PwaFixture, key: string) {
  await fixture.create({ key, name: 'Queue order', type: 'project' });
  const work = await fixture.create({ parent: key, title: 'Queue', type: 'initiative' });
  const titles = ['First in the queue', 'Second in the queue', 'Third in the queue'];
  for (const title of titles) {
    const { id } = await fixture.create({ parent: work.id, title, type: 'task' });
    await fixture.groom(id, 'groomed');
  }
  return titles;
}

/** Each Sort segment's label, and whether it shows whole inside its segment and the sheet. */
const segments = (sorts: Locator) =>
  sorts.getByRole('radio').evaluateAll((radios) =>
    radios.map((radio) => {
      const label = radio.firstElementChild as HTMLElement;
      const sheet = radio.closest('[role="dialog"]')?.getBoundingClientRect();
      const box = radio.getBoundingClientRect();
      return {
        label: radio.textContent,
        whole:
          radio.scrollWidth <= radio.clientWidth &&
          label.scrollWidth <= label.clientWidth &&
          sheet !== undefined &&
          box.left >= sheet.left &&
          box.right <= sheet.right,
      };
    }),
  );

async function openFilter(page: Page) {
  await page
    .getByRole('region', { name: 'Tasks' })
    .getByRole('button', { name: /^Filter/ })
    .tap();
  const filter = page.getByRole('dialog', { name: 'Filter tasks' });
  await atRest(filter);
  return filter;
}

const FOUR = ['Up next', 'Recent', 'Priority', 'Oldest'].map((label) => ({ label, whole: true }));

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('the Filter sheet’s four sorts show whole at 320, and Ready to start opens on Up next', async ({
    page,
    pwaFixture: fixture,
  }) => {
    await rankedBoard(fixture, 'SRT');
    await page.setViewportSize({ height: 568, width: 320 });
    await page.goto(`${fixture.origin}/p/SRT/tasks?show=ready`);
    const filter = await openFilter(page);
    const sorts = filter.getByRole('radiogroup', { name: 'Sort' });
    await sorts.scrollIntoViewIfNeeded();
    await expect(sorts.getByRole('radio', { name: 'Up next' })).toBeChecked();
    expect(await segments(sorts)).toStrictEqual(FOUR);
    expect(await pastTheSides(filter)).toBe(0);
  });

  test('at 200% text the four sorts keep every label whole, wrapping rather than clipping', async ({
    page,
    pwaFixture: fixture,
  }) => {
    await rankedBoard(fixture, 'SRW');
    await setTextSize(page, 32);
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}/p/SRW/tasks`);
    const filter = await openFilter(page);
    const sorts = filter.getByRole('radiogroup', { name: 'Sort' });
    await sorts.scrollIntoViewIfNeeded();
    expect(await segments(sorts)).toStrictEqual(FOUR);
    expect(await pastTheSides(filter)).toBe(0);
    expect(await sideways(page)).toBe(0);
  });
});

test('Ready to start lists its tasks in queue order, and Recent reverses them', async ({
  page,
  pwaFixture: fixture,
}) => {
  const titles = await rankedBoard(fixture, 'SRQ');
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`${fixture.origin}/p/SRQ/tasks?show=ready`);
  const rows = page.locator('[data-slot="feed-table-row"]');
  await expect(rows).toHaveCount(3);
  for (const [index, title] of titles.entries()) {
    await expect(rows.nth(index)).toContainText(title);
  }
  await page.goto(`${fixture.origin}/p/SRQ/tasks?show=ready&sort=recent`);
  await expect(rows.first()).toContainText(titles[2] ?? '');
  await expect(rows.last()).toContainText(titles[0] ?? '');
});

test('the desktop Sort menu opens with the highlight on the checked sort, by pointer and by keyboard', async ({
  page,
  pwaFixture: fixture,
}) => {
  await rankedBoard(fixture, 'SRM');
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`${fixture.origin}/p/SRM/tasks?sort=priority`);
  const trigger = page.getByRole('button', { name: 'Sort: Priority' });
  const menu = page.getByRole('menu', { name: 'Sort' });
  const highlighted = menu.locator('[data-highlighted]');

  await trigger.click();
  await expect(menu.getByRole('menuitemradio')).toHaveText([
    'Up next',
    'Recent',
    'Priority',
    'Oldest',
  ]);
  await expect(menu.getByRole('menuitemradio', { name: 'Priority' })).toBeFocused();
  await expect(highlighted).toHaveCount(1);
  await expect(highlighted).toHaveText('Priority');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(menu.getByRole('menuitemradio', { name: 'Priority' })).toBeFocused();
  await expect(highlighted).toHaveText('Priority');
  await page.keyboard.press('ArrowDown');
  await expect(highlighted).toHaveText('Oldest');
  await page.keyboard.press('Escape');

  await page.goto(`${fixture.origin}/p/SRM/tasks?show=ready`);
  await page.getByRole('button', { name: 'Sort: Up next' }).click();
  await expect(highlighted).toHaveText('Up next');
});

test('an arrow key pressed as the desktop Sort menu opens keeps its move, not the checked sort', async ({
  page,
  pwaFixture: fixture,
}) => {
  await rankedBoard(fixture, 'SRK');
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`${fixture.origin}/p/SRK/tasks?sort=priority`);
  const menu = page.getByRole('menu', { name: 'Sort' });

  await page.getByRole('button', { name: 'Sort: Priority' }).focus();
  await page.keyboard.press('Enter');
  // Inside the open transition, before the menu moves focus to the checked sort.
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(400);
  await expect(menu.getByRole('menuitemradio', { name: 'Recent' })).toBeFocused();
  await expect(menu.locator('[data-highlighted]')).toHaveText('Recent');
});
