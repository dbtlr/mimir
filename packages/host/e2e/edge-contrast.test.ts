import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, edgeSides, shot } from './helpers';
import { test } from './kit-worker';

/*
 * An edge that says where a control or a floating menu is meets 3:1 against
 * the ground beside it, its own shadow included, and against its own fill
 * (DESIGN.md, Control edges; MMR-1047, MMR-1167). Measured on the painted page: a light
 * menu's shadow darkens the ground its edge sits on, which no token pair shows.
 */

const SHOTS = process.env.EDGE_CONTRAST_SHOTS;

async function expectEdges(page: Page, target: Locator, what: string) {
  for (const [side, { inside, outside }] of Object.entries(await edgeSides(page, target))) {
    expect.soft(outside, `${what}, ${side}, on its ground`).toBeGreaterThanOrEqual(3);
    expect.soft(inside, `${what}, ${side}, on its fill`).toBeGreaterThanOrEqual(3);
  }
}

/** An unavailable row's edge is still there, at 40% of its strength: about 1.6:1 to 1.7:1, where none is 1:1. */
function expectFaded(ratio: number) {
  expect(ratio).toBeGreaterThan(1.2);
  expect(ratio).toBeLessThan(2);
}

/** The popup with its opening move ended. */
async function settled(popup: Locator) {
  await expect(popup).toBeVisible();
  await popup.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
  return popup;
}

/** The row's inset edge, then its fill and label, as computed. */
const lookOf = (row: Locator) =>
  row.evaluate((el) => {
    const { backgroundColor, boxShadow, color } = getComputedStyle(el);
    return {
      color,
      edge: /0px 0px 0px (\d)px inset/.exec(boxShadow)?.[1],
      fill: backgroundColor,
    };
  });

for (const scheme of ['dark', 'light'] as const) {
  test(`in ${scheme}, every kind of floating menu's edge meets 3:1 on all four sides`, async ({
    kitUrl,
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(kitUrl);
    const main = page.getByRole('main');
    const menus = [
      ['Action menu', main.getByRole('button', { exact: true, name: 'More' }), 'menu-content'],
      ['Select', main.getByRole('combobox', { name: 'Sort order' }), 'select-content'],
      ['Combobox', main.getByRole('combobox', { name: 'Parent task' }).first(), 'combobox-content'],
      [
        'Record picker',
        main.getByRole('button', { name: /^Project MMR/ }).last(),
        'combobox-content',
      ],
    ] as const;
    for (const [what, opener, slot] of menus) {
      await opener.evaluate((el) => {
        el.scrollIntoView({ block: 'center' });
        // The next samples would lie under the popup, their own edges beside its edge.
        for (
          let at: Element | null = el;
          at !== null && at.tagName !== 'MAIN';
          at = at.parentElement
        ) {
          for (let next = at.nextElementSibling; next !== null; next = next.nextElementSibling) {
            (next as HTMLElement).style.visibility = 'hidden';
          }
        }
      });
      await opener.click();
      const popup = await settled(page.locator(`[data-slot="${slot}"]:visible`).last());
      await expectEdges(page, popup, what);
      await shot(page, SHOTS, `menu-${what.toLowerCase().replaceAll(' ', '-')}-${scheme}`);
      await page.keyboard.press('Escape');
      await expect(popup).toBeHidden();
      await page.reload();
    }
  });

  test(`in ${scheme}, a hued outline button's edge meets 3:1 at rest and hovered, on the page and on a card`, async ({
    kitUrl,
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(kitUrl);
    for (const ground of ['page', 'card']) {
      const group = page.getByRole('group', { name: `Hued outlines on the ${ground}` });
      await group.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      for (const name of ['Answer…', 'Unpair']) {
        const button = group.getByRole('button', { exact: true, name });
        await page.mouse.move(0, 0);
        await settled(button);
        await expectEdges(page, button, `${name} on the ${ground}`);
        await button.hover();
        await settled(button);
        await expectEdges(page, button, `${name} on the ${ground}, hovered`);
      }
      await page.mouse.move(0, 0);
      await shot(page, SHOTS, `outlines-${ground}-${scheme}`);
    }
  });

  test(`in ${scheme}, the Action menu's red row keeps its edge, says where the highlight is, and fades it while unavailable`, async ({
    kitUrl,
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(kitUrl);
    const main = page.getByRole('main');
    const menu = page.getByRole('menu');
    const openOn = async (name: string) => {
      const opener = main.getByRole('button', { exact: true, name });
      await opener.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await opener.click();
      await settled(menu);
    };

    await openOn('More');
    const red = menu.getByRole('menuitem', { name: 'Remove this browser' });
    await expectEdges(page, red, 'the red row');
    const rest = await lookOf(red);
    await page.keyboard.press('End');
    await expect(red).toHaveAttribute('data-highlighted');
    await settled(red);
    await expectEdges(page, red, 'the red row, highlighted');
    const lit = await lookOf(red);
    // Its edge doubles. Light adds a faint fill; dark takes none, which would sink the red label.
    expect(rest.edge).toBe('1');
    expect(lit.edge).toBe('2');
    expect(lit.fill === rest.fill).toBe(scheme === 'dark');
    await shot(page, SHOTS, `red-row-highlighted-${scheme}`);
    const live = (await edgeSides(page, red)).left.outside;
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    await openOn('More, unavailable');
    const abandon = menu.getByRole('menuitem', { name: 'Abandon…' });
    const edit = menu.getByRole('menuitem', { name: 'Edit' });
    const faded = (await edgeSides(page, abandon)).left.outside;
    expectFaded(faded);
    expect(faded).toBeLessThan(live);
    expect((await lookOf(abandon)).color).toBe((await lookOf(edit)).color);
    // Highlighted, it reads as any other unavailable row does.
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await expect(edit).toHaveAttribute('data-highlighted');
    await settled(edit);
    const { color, fill } = await lookOf(edit);
    await page.keyboard.press('End');
    await expect(abandon).toHaveAttribute('data-highlighted');
    await settled(abandon);
    expect(await lookOf(abandon)).toStrictEqual({ color, edge: '1', fill });
    await shot(page, SHOTS, `red-row-unavailable-${scheme}`);

    // The phone's sheet draws its rows itself.
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(kitUrl);
    const opener = main.getByRole('button', { exact: true, name: 'More, unavailable' });
    await opener.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await opener.click();
    const sheet = page.getByRole('dialog', { name: 'MMR-730' });
    await atRest(sheet);
    expectFaded(
      (await edgeSides(page, sheet.getByRole('button', { name: 'Abandon…' }))).left.outside,
    );
  });
}
