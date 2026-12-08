import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { contrast } from './color';
import type { Rgb } from './color';
import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The top bar's Jump to (DESIGN.md, Color roles: a control's edge meets 3:1;
 * MMR-908) in Chromium, in both themes. From `md` up it is drawn as a small
 * field, and its 1px edge takes the sidebar Jump to's `ink-dim`, 3:1 or better
 * against the bar's `well-950` ground. The sidebar's own Jump to, beside the
 * page from `lg` up, keeps its size and its `ink-dim` edge.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const DESKTOP = { height: 900, width: 1280 };

async function open(page: Page, theme: string, width: number) {
  await page.setViewportSize({ height: 900, width });
  await page.goto(`${harness.origin}?form=touch-targets&theme=${theme}`);
  await expect(page.getByRole('link', { exact: true, name: '1 needs you' })).toBeVisible();
  await page.mouse.move(0, 0);
}

function rgb(color: string): Rgb {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return { b, g, r };
}

/** The computed color of a theme token, as Chromium resolves it. */
async function token(page: Page, name: string): Promise<string> {
  return page.evaluate((property) => {
    const probe = document.createElement('div');
    probe.style.color = `var(${property})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);
}

/** The control's computed edge color, all four sides alike, and the ground of its closest `ground` ancestor. */
async function edgeOn(control: Locator, ground: string) {
  return control.evaluate((element, selector) => {
    const style = getComputedStyle(element);
    const surface = element.closest(selector);
    if (surface === null) {
      throw new Error(`the control sits in no ${selector}`);
    }
    return {
      edges: [
        style.borderTopColor,
        style.borderRightColor,
        style.borderBottomColor,
        style.borderLeftColor,
      ],
      ground: getComputedStyle(surface).backgroundColor,
      width: style.borderTopWidth,
    };
  }, ground);
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const theme of ['dark', 'light']) {
  test.describe(`in ${theme}`, () => {
    // oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
    for (const width of [768, 1024]) {
      test(`the top bar’s Jump to draws an ink-dim edge at 3:1 or better on the bar at ${String(width)}`, async ({
        page,
      }) => {
        await open(page, theme, width);
        const jump = page.getByRole('banner').getByRole('button', { name: 'Jump to…' });
        const { edges, ground, width: edgeWidth } = await edgeOn(jump, 'header');

        expect(edgeWidth).toBe('1px');
        expect(new Set(edges).size).toBe(1);
        expect(edges[0]).toBe(await token(page, '--color-ink-dim'));
        expect(ground).toBe(await token(page, '--color-well-950'));
        expect(contrast(rgb(edges[0] ?? ''), rgb(ground))).toBeGreaterThanOrEqual(3);
        // Still the small field from `md`: 32 tall, with its words and shortcut.
        expect((await jump.boundingBox())?.height).toBe(32);
        await expect(jump).toContainText('Jump to…');
      });
    }

    test('the sidebar’s Jump to keeps its size and its ink-dim edge from lg', async ({ page }) => {
      await open(page, theme, DESKTOP.width);
      const jump = page
        .getByRole('complementary', { name: 'Project' })
        .getByRole('button', { name: 'Jump to…' });
      const { edges, ground } = await edgeOn(jump, 'aside');

      expect(new Set(edges).size).toBe(1);
      expect(edges[0]).toBe(await token(page, '--color-ink-dim'));
      expect(contrast(rgb(edges[0] ?? ''), rgb(ground))).toBeGreaterThanOrEqual(3);
      const box = await jump.boundingBox();
      expect([box?.width, box?.height]).toEqual([231, 36]);
    });
  });
}
