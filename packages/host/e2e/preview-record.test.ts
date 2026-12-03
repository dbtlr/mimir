import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { contrast, paintedAt } from './color';
import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * A task's record in its preview (ADR 0019, MMR-873 refinement; DESIGN.md,
 * Preview panel): the leading note, the one-line updates, About and its
 * disclosure, the failed read, and the block spacing, over the console's real
 * shell. Lines, wrapping, scrolling, and target sizes are Chromium's.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const DESKTOP = { height: 900, width: 1280 };
const PHONE = { height: 844, width: 390 };

/** The page's feed, at `viewport`; `text=200` doubles the root font size (preview-panel-page.tsx). */
async function openFeed(page: Page, viewport = DESKTOP, query = '') {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=preview-drawer${query === '' ? '' : `&${query}`}`);
  await expect(page.getByRole('button', { exact: true, name: 'A short preview' })).toBeVisible();
}

/** Waits until nothing but an endless pulse is moving. */
async function expectAtRest(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((animation) => animation.effect?.getTiming().iterations !== Infinity).length,
      ),
    )
    .toBe(0);
}

async function openPreview(page: Page, title: string): Promise<Locator> {
  await page.getByRole('button', { exact: true, name: title }).click();
  const drawer = page.getByRole('dialog', { name: title });
  await expect(drawer).toBeVisible();
  await expectAtRest(page);
  return drawer;
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('No box to measure');
  }
  return box;
}

const LONG_NOTE = 'A task with a long note';
const QUESTION = 'Access profile log lines repeat on management config reads and writes';

const rows = (drawer: Locator) =>
  drawer.getByRole('list', { name: 'Earlier updates' }).getByRole('listitem');

for (const [name, query, line] of [
  ['at its usual text', '', 23],
  ['at 200% text', 'text=200', 46],
] as const) {
  test.describe(`the updates ${name}`, () => {
    test('each stay on one line, and a long one ends in an ellipsis', async ({ page }) => {
      await openFeed(page, DESKTOP, query);
      const drawer = await openPreview(page, LONG_NOTE);
      await expect(rows(drawer)).toHaveCount(4);
      for (const row of await rows(drawer).all()) {
        // One line: the baseline-aligned time may add a rounding pixel, never a second line.
        const { height } = await boxOf(row);
        expect(height).toBeGreaterThanOrEqual(line);
        expect(height).toBeLessThan(line + 2);
      }
      const words = rows(drawer).nth(1).locator('time + div');
      await expect(words).toContainText('Note Ruling: the owner chose');
      const cut = await words.evaluate((element) => ({
        clipped: element.scrollWidth > element.clientWidth,
        overflow: getComputedStyle(element).textOverflow,
      }));
      expect(cut).toEqual({ clipped: true, overflow: 'ellipsis' });
    });

    test('leave nothing wider than the drawer', async ({ page }) => {
      await openFeed(page, DESKTOP, query);
      const drawer = await openPreview(page, LONG_NOTE);
      const body = drawer.locator('[data-slot="preview-body"]');
      const widths = await body.evaluate((element) => ({
        client: element.clientWidth,
        scroll: element.scrollWidth,
      }));
      expect(widths.scroll).toBeLessThanOrEqual(widths.client);
    });
  });
}

test.describe('a long note leading the drawer', () => {
  test('wraps in full, and the body scrolls under the pinned header and footer', async ({
    page,
  }) => {
    await openFeed(page);
    const drawer = await openPreview(page, LONG_NOTE);
    const lead = drawer.locator('[data-slot="preview-note"] [data-lead]');
    await expect(lead).toContainText('Point 6 of the task agreement');
    expect((await boxOf(lead)).height).toBeGreaterThan(25 * 6);
    const header = drawer.locator('header');
    const footer = drawer.locator('[data-slot="preview-footer"]');
    const body = drawer.locator('[data-slot="preview-body"]');
    const before = [await boxOf(header), await boxOf(footer)];
    await expect(footer).toHaveAttribute('data-continues', '');
    await body.evaluate((element) => {
      element.scrollTop = 400;
    });
    await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect([await boxOf(header), await boxOf(footer)]).toEqual(before);
    await body.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(footer).not.toHaveAttribute('data-continues');
  });
});

test.describe('the blocks', () => {
  test('lie 20 above and 20 below each hairline, the first at the body’s top padding', async ({
    page,
  }) => {
    await openFeed(page);
    const drawer = await openPreview(page, LONG_NOTE);
    const gaps = await drawer.locator('[data-slot="preview-body"]').evaluate((body) => {
      const blocks = [...body.querySelectorAll<HTMLElement>('[data-preview-block]')];
      return blocks.map((block, index) => {
        const box = block.getBoundingClientRect();
        const content = block.querySelector('[data-rest]')?.getBoundingClientRect();
        const above = blocks[index - 1]?.getBoundingClientRect();
        return {
          above: above === undefined ? null : Math.round(box.top - above.bottom),
          below: Math.round(
            (content?.top ?? 0) -
              box.top -
              Number.parseFloat(getComputedStyle(block).borderTopWidth),
          ),
          hairline: getComputedStyle(block).borderTopWidth,
        };
      });
    });
    expect(gaps).toEqual([
      { above: null, below: 0, hairline: '0px' },
      { above: 20, below: 20, hairline: '1px' },
      { above: 20, below: 20, hairline: '1px' },
      { above: 20, below: 20, hairline: '1px' },
    ]);
  });
});

test.describe('the disclosure', () => {
  for (const [name, viewport, height] of [
    ['from 768', DESKTOP, 36],
    ['at 390', PHONE, 44],
  ] as const) {
    test(`is a ${String(height)} target ${name}, and opens the rest of the description in place`, async ({
      page,
    }) => {
      await openFeed(page, viewport);
      const drawer = await openPreview(page, LONG_NOTE);
      const more = drawer.getByRole('button', { name: 'Show the full description' });
      await more.scrollIntoViewIfNeeded();
      expect((await boxOf(more)).height).toBe(height);
      await expect(drawer.getByText('The second paragraph.')).toBeHidden();
      await more.click();
      await expect(drawer.getByText('The second paragraph.')).toBeVisible();
      await expect(drawer.getByRole('button', { name: 'Show less' })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });
  }
});

test.describe('the loading bars', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`read as loading on the drawer in ${theme}: at least 1.5:1, quieter than text`, async ({
      page,
    }) => {
      // The shell's theme follows the system's.
      await page.emulateMedia({ colorScheme: theme });
      await openFeed(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const drawer = await openPreview(page, 'A task whose details are loading');
      const bar = await boxOf(drawer.locator('[data-slot="preview-loading"] [aria-hidden]').nth(1));
      const fill = await paintedAt(page, bar.x + bar.width / 2, bar.y + bar.height / 2);
      const ground = await paintedAt(page, bar.x + bar.width / 2, bar.y - 6);
      const ratio = contrast(fill, ground);
      expect(ratio).toBeGreaterThanOrEqual(1.5);
      expect(ratio).toBeLessThan(3);
    });
  }
});

test.describe('the failed read', () => {
  for (const [name, viewport, height] of [
    ['from 768', DESKTOP, 36],
    ['at 390', PHONE, 44],
  ] as const) {
    test(`says so, and offers Try again ${String(height)} tall ${name}`, async ({ page }) => {
      await openFeed(page, viewport);
      const drawer = await openPreview(page, 'A task whose details fail');
      await expect(drawer.getByText('This task’s details did not load.')).toBeVisible();
      await expect(drawer.getByText('Open still leads to its page.')).toBeVisible();
      expect((await boxOf(drawer.getByRole('button', { name: 'Try again' }))).height).toBe(height);
      await expect(drawer.getByRole('link', { name: 'Open MMR-11' })).toBeVisible();
    });
  }
});

test.describe('the question sheet at 390', () => {
  test('shows Open and Answer… whole, side by side in the footer', async ({ page }) => {
    await openFeed(page, PHONE);
    const drawer = await openPreview(page, QUESTION);
    await expect(drawer.getByRole('list', { name: 'Earlier updates' })).toContainText('Note');
    const open = await boxOf(drawer.getByRole('link', { name: 'Open MMR-12' }));
    const answer = await boxOf(drawer.getByRole('button', { name: 'Answer MMR-12' }));
    for (const box of [open, answer]) {
      expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(open.y).toBe(answer.y);
    expect(open.x + open.width).toBeLessThan(answer.x);
  });
});
