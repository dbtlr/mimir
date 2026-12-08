import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The record header trail's give-way order on a phone (MMR-726, MMR-934): the
 * project step truncates first, to 120, and the parent keeps its whole name
 * until it alone overflows. jsdom has no layout, so this measures real boxes
 * in Chromium.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

type Box = { left: number; right: number; width: number };
type Step = Box & { truncated: boolean };

/** A case's trail box, its overflow, and each step link's box and whether its label truncates. */
function trailOf(page: Page, name: string) {
  return page.evaluate((key) => {
    const nav = document.querySelector<HTMLElement>(`[data-case="${key}"] nav`);
    if (nav === null) {
      throw new Error(`No trail in case ${key}`);
    }
    const steps = [...nav.querySelectorAll('a')].map((link) => {
      const label = link.querySelector('span');
      if (label === null) {
        throw new Error(`No label in a ${key} step`);
      }
      const { left, right, width } = link.getBoundingClientRect();
      return { left, right, truncated: label.scrollWidth > label.clientWidth, width };
    });
    const { left, right, width } = nav.getBoundingClientRect();
    return {
      nav: { left, right, width },
      overflows: nav.scrollWidth > nav.clientWidth,
      steps,
    };
  }, name) as Promise<{ nav: Box; overflows: boolean; steps: Step[] }>;
}

test.describe('at 390px', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${harness.origin}?form=record-trail`);
    await expect(page.locator('[data-case="short"] nav')).toBeVisible();
  });

  test('a long project truncates to 120 so the parent keeps its whole name', async ({ page }) => {
    const { nav, overflows, steps } = await trailOf(page, 'long-project');
    const [project, parent] = steps;
    expect(overflows).toBe(false);
    expect(project?.truncated).toBe(true);
    expect(project?.width).toBeGreaterThanOrEqual(120);
    expect(parent?.truncated).toBe(false);
    expect(parent?.right).toBeLessThanOrEqual(nav.right);
    // The project takes the room the parent leaves, not just its 120.
    expect(nav.right - (parent?.right ?? 0)).toBeLessThan(2);
  });

  test('a short project keeps its own width, short of 120', async ({ page }) => {
    const { overflows, steps } = await trailOf(page, 'short');
    const [project, parent] = steps;
    expect(overflows).toBe(false);
    expect(project?.truncated).toBe(false);
    expect(project?.width).toBeLessThan(120);
    expect(parent?.truncated).toBe(false);
    // The separator and its gaps sit between the steps; nothing pads the project out.
    expect((parent?.left ?? 0) - (project?.right ?? 0)).toBeLessThan(30);
  });

  test('a parent that alone overflows truncates, and the project stays whole', async ({ page }) => {
    const { nav, overflows, steps } = await trailOf(page, 'long-parent');
    const [project, parent] = steps;
    expect(overflows).toBe(false);
    expect(project?.truncated).toBe(false);
    expect(parent?.truncated).toBe(true);
    expect(parent?.right).toBeLessThanOrEqual(nav.right);
  });

  test('a long project and a long parent: the project holds 120, the parent truncates', async ({
    page,
  }) => {
    const { nav, overflows, steps } = await trailOf(page, 'long-both');
    const [project, parent] = steps;
    expect(overflows).toBe(false);
    expect(project?.truncated).toBe(true);
    expect(Math.round(project?.width ?? 0)).toBe(120);
    expect(parent?.truncated).toBe(true);
    expect(parent?.right).toBeLessThanOrEqual(nav.right);
  });

  test('the steps between the project and the parent fold into "…"', async ({ page }) => {
    const trail = page.locator('[data-case="middles"] nav');
    await expect(trail.getByRole('button', { name: 'Show 1 more ancestor' })).toBeVisible();
    await expect(trail.getByRole('link')).toHaveText(['Mimir', 'Console readability']);
    const { overflows } = await trailOf(page, 'middles');
    expect(overflows).toBe(false);
  });

  test('an opened trail wraps with each step whole and its own 44 × 44 target', async ({
    page,
  }) => {
    const trail = page.locator('[data-case="many-middles"] nav');
    await trail.getByRole('button', { name: 'Show 3 more ancestors' }).click();
    await expect(trail.getByRole('link')).toHaveCount(5);
    const { steps } = await trailOf(page, 'many-middles');
    expect(steps.map((one) => one.truncated)).toStrictEqual([false, false, false, false, false]);
    // Each link owns the 44 × 44 box centred on its text: a press anywhere in
    // it lands on that link, not on a step from the next line. Boxes on
    // neighbouring lines touch, so the shared edge pixel is left out.
    const misses = await page.evaluate(() => {
      const nav = document.querySelector('[data-case="many-middles"] nav');
      const links = [...(nav?.querySelectorAll('a') ?? [])];
      const lines = new Set(links.map((link) => Math.round(link.getBoundingClientRect().top)));
      const found: string[] = [];
      for (const link of links) {
        const box = link.getBoundingClientRect();
        const centreX = box.left + box.width / 2;
        const centreY = box.top + box.height / 2;
        const half = Math.max(box.width, 44) / 2;
        for (let dy = -21; dy <= 21; dy += 1) {
          for (const dx of [-half + 1, 0, half - 1]) {
            const hit = document.elementFromPoint(centreX + dx, centreY + dy)?.closest('a');
            if (hit !== link) {
              found.push(`${link.textContent ?? ''} at ${String(dx)},${String(dy)}`);
            }
          }
        }
      }
      return { found, lines: lines.size };
    });
    expect(misses.lines).toBeGreaterThan(1);
    expect(misses.found).toStrictEqual([]);
  });
});

test('at 1280px a long project and its parent both show whole', async ({ page }) => {
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${harness.origin}?form=record-trail`);
  await expect(page.locator('[data-case="short"] nav')).toBeVisible();
  const { overflows, steps } = await trailOf(page, 'long-project');
  expect(overflows).toBe(false);
  expect(steps.map((one) => one.truncated)).toStrictEqual([false, false]);
});
