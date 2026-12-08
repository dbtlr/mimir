import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The anchored Action menu, a record's More from 768 up (DESIGN.md, Sizes,
 * "Menu row, anchored"; MMR-933), in Chromium: its rows are 36 tall in 15px
 * type, and the menu is at least 240 wide.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const DESKTOP = { height: 800, width: 1280 };

const MENUS = [
  {
    record: 'a project',
    rows: ['Edit', 'Edit direction…', 'Archive project'],
    trigger: 'More actions for SMK',
  },
  {
    record: 'a task',
    rows: ['Edit', 'Park for later…', 'Mark blocked…', 'Abandon…'],
    trigger: 'More actions for SMK-1',
  },
];

for (const theme of ['dark', 'light']) {
  test.describe(`in ${theme}`, () => {
    for (const { record, rows, trigger } of MENUS) {
      test(`${record}'s More draws 36 rows in 15px type, 240 wide, at 1280`, async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        await page.goto(`${harness.origin}?form=action-menu-sheet&theme=${theme}`);
        await page.getByRole('button', { exact: true, name: trigger }).click();
        const menu = page.getByRole('menu', { exact: true, name: trigger });
        await expect(menu).toBeVisible();
        await expect(menu.getByRole('menuitem')).toHaveCount(rows.length);

        // Layout sizes, which the open transition's scale does not touch.
        expect(await menu.evaluate((node: HTMLElement) => node.offsetWidth)).toBeGreaterThanOrEqual(
          240,
        );
        for (const name of rows) {
          const row = menu.getByRole('menuitem', { exact: true, name });
          await expect(row).toHaveCSS('font-size', '15px');
          expect(await row.evaluate((node: HTMLElement) => node.offsetHeight)).toBe(36);
        }
      });
    }
  });
}

/*
 * A long menu opened low on a short screen stays inside the viewport, above
 * the home indicator's band, as a Select's menu does (DESIGN.md, Radii, "A
 * Select's menu, desktop"): it flips above, or caps its height and scrolls.
 * A notched phone held sideways is 844x390, its bottom inset 21.
 */
const LONG_ROWS = [
  'Edit',
  'Start in T3…',
  'Park for later…',
  'Mark blocked…',
  'Move to…',
  'Abandon…',
];
const LONG_TRIGGER = 'More actions for SMK-2';

test('a six-row menu opened low on a notched phone held sideways ends above its home indicator', async ({
  page,
}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', {
    insets: { bottom: 21, left: 59, right: 47, top: 0 },
  });
  const viewport = { height: 390, width: 844 };
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=action-menu-sheet&low`);
  const trigger = page.getByRole('button', { exact: true, name: LONG_TRIGGER });
  expect(Math.round((await trigger.boundingBox())?.y ?? 0) + 36).toBe(141);
  await trigger.click();
  const menu = page.getByRole('menu', { exact: true, name: LONG_TRIGGER });
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate((node) => node.getAnimations().length)).toBe(0);
  const box = await menu.boundingBox();
  expect(box).not.toBeNull();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport.height - 21 + 0.5);
  expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
  // Every row is still reached: the last scrolls into view under the keyboard.
  await page.keyboard.press('End');
  const last = menu.getByRole('menuitem', { exact: true, name: LONG_ROWS.at(-1) });
  await expect(last).toBeFocused();
  const lastBox = await last.boundingBox();
  expect((lastBox?.y ?? 0) + (lastBox?.height ?? 0)).toBeLessThanOrEqual(
    (box?.y ?? 0) + (box?.height ?? 0),
  );
});

test('the six-row menu opens whole below its trigger at 1280', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(`${harness.origin}?form=action-menu-sheet&low`);
  const trigger = page.getByRole('button', { exact: true, name: LONG_TRIGGER });
  await trigger.click();
  const menu = page.getByRole('menu', { exact: true, name: LONG_TRIGGER });
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate((node) => node.getAnimations().length)).toBe(0);
  await expect(menu).toHaveAttribute('data-side', 'bottom');
  const triggerBox = await trigger.boundingBox();
  const box = await menu.boundingBox();
  expect(Math.round(box?.y ?? 0)).toBe(
    Math.round((triggerBox?.y ?? 0) + (triggerBox?.height ?? 0) + 4),
  );
  // Uncapped: it shows every row with nothing to scroll.
  expect(await menu.evaluate((node) => node.scrollHeight - node.clientHeight)).toBe(0);
  await expect(menu.getByRole('menuitem')).toHaveCount(LONG_ROWS.length);
});

/** The computed type of a menu's group heading, and the ink it should draw in. */
async function headingType(page: Page, heading: Locator) {
  const inkDim = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.color = 'var(--color-ink-dim)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  const type = await heading.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      color: style.color,
      lineHeight: style.lineHeight,
      size: style.fontSize,
      tracking: style.letterSpacing,
      transform: style.textTransform,
      weight: style.fontWeight,
    };
  });
  return { inkDim, type };
}

/** A menu's group heading (DESIGN.md, Type): 13 / 20, 500, ink-dim, in sentence case. */
const GROUP_HEADING = {
  lineHeight: '20px',
  size: '13px',
  tracking: 'normal',
  transform: 'none',
  weight: '500',
};

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const [name, viewport] of [
  ['the anchored menu at 1280', DESKTOP],
  ['the phone sheet at 390', { height: 844, width: 390 }],
] as const) {
  test(`the top bar More’s Theme heading is a menu’s group heading in ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto(`${harness.origin}?form=shell-frame`);
    await page.getByRole('banner').getByRole('button', { exact: true, name: 'More' }).click();
    const heading = page.getByText('Theme', { exact: true });
    await expect(heading).toBeVisible();
    const { inkDim, type } = await headingType(page, heading);
    expect(type).toEqual({ ...GROUP_HEADING, color: inkDim });
  });
}
