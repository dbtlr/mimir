import { expect } from '@playwright/test';
import type { Locator } from '@playwright/test';

import { atRest, recordPath } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Every overlay follows the light shadow ramp and casts none in dark (DESIGN.md,
 * Color roles, MMR-939): a Drawer takes `shadow-overlay` and an anchored Menu
 * `shadow-menu`, a floating menu's edge is `ink-faint` at radius 8 in both
 * themes, and a sheet with its own light elevation keeps it.
 */

const SHADOW_MENU = 'rgba(34, 32, 57, 0.12) 0px 8px 24px 0px';
const SHADOW_OVERLAY = 'rgba(34, 32, 57, 0.18) 0px 20px 48px 0px';
const SHEET_UP = 'rgba(34, 32, 57, 0.14) 0px -12px 32px 0px';

/** The shadows an element casts, less Tailwind's transparent ring and inset layers. */
const shadowOf = (target: Locator) =>
  target.evaluate((el) => {
    const cast = getComputedStyle(el)
      .boxShadow.split(/,(?![^(]*\))/)
      .map((layer) => layer.trim())
      .filter((layer) => layer !== 'none' && !layer.startsWith('rgba(0, 0, 0, 0)'));
    return cast.length === 0 ? 'none' : cast.join(', ');
  });

/** The open menu's edge and corner, and `ink-faint` as the page resolves it. */
const edgeOf = (menu: Locator) =>
  menu.evaluate((el) => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--color-ink-faint)';
    document.body.append(probe);
    const inkFaint = getComputedStyle(probe).color;
    probe.remove();
    const style = getComputedStyle(el);
    return { color: style.borderTopColor, inkFaint, radius: style.borderTopLeftRadius };
  });

async function seedTask(fixture: PwaFixture, key: string): Promise<string> {
  await fixture.create({ key, name: 'Overlay elevation', type: 'project' });
  const work = await fixture.create({ parent: key, title: 'Overlays', type: 'initiative' });
  return (await fixture.create({ parent: work.id, title: 'Tune the overlays', type: 'task' })).id;
}

for (const scheme of ['dark', 'light'] as const) {
  test(`in ${scheme}, the desktop More menu and the project drawer follow the ramp`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const task = await seedTask(fixture, scheme === 'dark' ? 'OVD' : 'OVL');
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(`${fixture.origin}${recordPath(task)}`);

    await page
      .getByRole('main')
      .getByRole('button', { name: `More actions for ${task}` })
      .click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    expect(await shadowOf(menu)).toBe(scheme === 'dark' ? 'none' : SHADOW_MENU);
    const edge = await edgeOf(menu);
    expect(edge.color).toBe(edge.inkFaint);
    expect(edge.radius).toBe('8px');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // Below `lg` the project's navigation is a Drawer from the left.
    await page.setViewportSize({ height: 900, width: 900 });
    await page.getByRole('button', { name: 'Open project menu' }).click();
    const drawer = page.getByRole('dialog', { name: 'Project' });
    await atRest(drawer);
    expect(await shadowOf(drawer)).toBe(scheme === 'dark' ? 'none' : SHADOW_OVERLAY);
  });
}

test.describe('by touch', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('in light, the phone Action menu sheet keeps its upward shadow; in dark it casts none', async ({
    page,
    pwaFixture: fixture,
  }) => {
    const task = await seedTask(fixture, 'OVP');
    await page.setViewportSize({ height: 844, width: 390 });
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${fixture.origin}${recordPath(task)}`);
      await page
        .getByRole('main')
        .getByRole('button', { name: `More actions for ${task}` })
        .tap();
      const sheet = page.getByRole('dialog', { name: 'Tune the overlays' });
      await atRest(sheet);
      expect(await shadowOf(sheet)).toBe(scheme === 'dark' ? 'none' : SHEET_UP);
    }
  });
});
