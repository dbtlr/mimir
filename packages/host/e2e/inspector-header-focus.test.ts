import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * The inspector's crowded header (ADR 0050, MMR-1015 refinement): when the
 * room changes across the crowding threshold, the header and its pinned bar
 * swap, and Open task and Close move between them. A keyboard user's focus
 * moves with the control it was on, never back to the page's start.
 */

test.use({ actionTimeout: 15_000 });

/** Sets the browser's default text size, as a person enlarging text does. */
async function textSize(page: Page, standard: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setFontSizes', {
    fontSizes: { fixed: Math.round(standard * 0.8125), standard },
  });
  await expect(page.locator('html')).toHaveCSS('font-size', `${String(standard)}px`);
}

const bar = (panel: Locator) => panel.locator('[data-slot="inspector-bar"]');

test('focus stays on Close or Open task while the inspector swaps its header and bar', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'IHF', name: 'Header focus', type: 'project' });
  const parent = await fixture.create({ parent: 'IHF', title: 'Uploads', type: 'initiative' });
  for (let n = 1; n <= 6; n += 1) {
    const { id } = await fixture.create({
      parent: parent.id,
      title: `Running ${String(n)}`,
      type: 'task',
    });
    await fixture.move('start', id);
  }
  const { id } = await fixture.create({
    description: 'A long paragraph about the upload session. '.repeat(40),
    parent: parent.id,
    title:
      'Guard the upload session across rotation, reconnect and a backgrounded app on every device',
    type: 'task',
  });
  await fixture.move('start', id);
  await fixture.move('submit', id);

  try {
    // A resize across the threshold: crowded at 768, the full header at 1600.
    await textSize(page, 32);
    await page.setViewportSize({ height: 768, width: 1024 });
    await page.goto(`${fixture.origin}/p/IHF/tasks?show=in-flight`);
    const list = page.getByRole('region', { name: 'Tasks' });
    await list.getByRole('link', { exact: true, name: `Open ${id}` }).click();
    const panel = list.getByRole('complementary');
    const close = panel.getByRole('button', { name: 'Close inspector' });
    const open = panel.getByRole('link', { name: `Open task ${id}` });
    await expect(bar(panel)).toHaveCount(1);

    await open.focus();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.setViewportSize({ height: 1600, width: 1024 });
    await expect(bar(panel)).toHaveCount(0);
    await expect(close).toBeFocused();
    // A keyboard user still sees where they are.
    expect(await close.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
    await page.setViewportSize({ height: 768, width: 1024 });
    await expect(bar(panel)).toHaveCount(1);
    await expect(close).toBeFocused();

    await open.focus();
    await page.setViewportSize({ height: 1600, width: 1024 });
    await expect(bar(panel)).toHaveCount(0);
    await expect(open).toBeFocused();

    // Enlarging the text crosses it too: the full header at 16px, the bar at 32px.
    await textSize(page, 16);
    await page.setViewportSize({ height: 768, width: 1024 });
    await expect(bar(panel)).toHaveCount(0);
    await close.focus();
    await textSize(page, 32);
    await expect(bar(panel)).toHaveCount(1);
    await expect(close).toBeFocused();
    // The next Tab goes on from Close, into the panel, not back to the page's start.
    await page.keyboard.press('Tab');
    expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  } finally {
    await textSize(page, 16);
  }
});
