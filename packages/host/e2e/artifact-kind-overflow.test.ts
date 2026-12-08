import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * An artifact row's meta line on the Artifacts list (MMR-910; DESIGN.md,
 * Artifact row): a custom kind wider than the row gives way by truncating,
 * after the records' list has collapsed, and the "+N" stays. A short kind
 * keeps its whole name and the records beside it. jsdom has no layout, so this
 * measures real boxes in Chromium.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

/** A box's horizontal edges and whether its content runs past them, in px. */
type Edge = { left: number; right: number; width: number; clipped: boolean };

/** An element's edge, measured in the page. */
function edgeOf(element: Element): Edge {
  const box = element.getBoundingClientRect();
  return {
    clipped: element.scrollWidth > element.clientWidth,
    left: box.left,
    right: box.right,
    width: box.width,
  };
}

/** The edge of the one element `locator` finds, or undefined when there is none. */
async function edge(locator: Locator): Promise<Edge | undefined> {
  return (await locator.count()) === 0 ? undefined : locator.evaluate(edgeOf);
}

/** The row's meta line, its kind, its records' list, and its "+N", by the artifact's id. */
async function metaLine(page: Page, id: string) {
  const row = page.locator(`a[href$="/${id}"]`);
  const time = row.locator(':scope > :last-child');
  // The text column, beside the time, ends with the meta line.
  const meta = row.locator(':scope > :nth-last-child(2) > :last-child');
  const part = (text: RegExp) => meta.locator(':scope > span').filter({ hasText: text });
  return {
    kind: await edge(meta.locator(':scope > .text-ink')),
    meta: (await edge(meta)) as Edge,
    more: await edge(part(/^\+\d+$/)),
    records: await edge(part(/^On/)),
    row: (await edge(row)) as Edge,
    time: (await edge(time)) as Edge,
  };
}

async function openList(page: Page, width: number) {
  await page.setViewportSize({ height: 844, width });
  await page.goto(`${harness.origin}?form=artifacts-page`);
  await expect(page.getByText('A long kind on five records')).toBeVisible();
}

test.describe('at 390px', () => {
  test('a 64-character kind truncates inside its row, after the records, and keeps the +N', async ({
    page,
  }) => {
    await openList(page, 390);
    const line = await metaLine(page, 'a1');
    if (line.kind === undefined || line.more === undefined || line.records === undefined) {
      throw new Error('The long-kind row lacks its kind, records, or +N');
    }
    expect(line.meta.clipped).toBe(false);
    expect(line.row.clipped).toBe(false);
    // The records' list collapses first, then the kind truncates.
    expect(line.records.width).toBe(0);
    expect(line.kind.clipped).toBe(true);
    // The +N stays whole, inside the meta line, clear of the time.
    expect(line.more.clipped).toBe(false);
    expect(line.more.width).toBeGreaterThan(0);
    expect(line.more.right).toBeLessThanOrEqual(line.meta.right);
    expect(line.meta.right).toBeLessThanOrEqual(line.time.left);
    expect(line.time.right).toBeLessThanOrEqual(line.row.right);
    // With the records gone, the +N stands one gap (8) after the kind, not two.
    expect(line.more.left - line.kind.right).toBeCloseTo(8, 0);
  });

  test('a 64-character kind on no record truncates inside its row', async ({ page }) => {
    await openList(page, 390);
    const line = await metaLine(page, 'a2');
    if (line.kind === undefined) {
      throw new Error('The long-kind row lacks its kind');
    }
    expect(line.kind.clipped).toBe(true);
    expect(line.kind.right).toBeLessThanOrEqual(line.meta.right);
    expect(line.meta.clipped).toBe(false);
    expect(line.meta.right).toBeLessThanOrEqual(line.time.left);
  });

  test('a short kind keeps its name and its records whole', async ({ page }) => {
    await openList(page, 390);
    const line = await metaLine(page, 'a3');
    if (line.kind === undefined || line.more === undefined || line.records === undefined) {
      throw new Error('The short-kind row lacks its kind, records, or +N');
    }
    expect(line.kind.clipped).toBe(false);
    expect(line.records.clipped).toBe(false);
    expect(line.records.width).toBeGreaterThan(0);
    expect(line.more.clipped).toBe(false);
    // "On" stands 8 after the kind, as before.
    const on = await page
      .locator('a[href$="/a3"]')
      .getByText(/^On/)
      .evaluate((element) => {
        // The "On" text itself, not any box around it.
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const text = walker.nextNode();
        if (text === null) {
          throw new Error('No "On" text');
        }
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(text, 1);
        return range.getBoundingClientRect().left;
      });
    expect(on - line.kind.right).toBeCloseTo(8, 0);
    expect(line.meta.right).toBeLessThanOrEqual(line.time.left);
  });

  test('the page does not scroll sideways', async ({ page }) => {
    await openList(page, 390);
    const widths = await page.evaluate(() => ({
      main: document.querySelector('main')?.scrollWidth ?? 0,
      mainClient: document.querySelector('main')?.clientWidth ?? 0,
      page: document.documentElement.scrollWidth,
    }));
    expect(widths.page).toBeLessThanOrEqual(390);
    expect(widths.main).toBeLessThanOrEqual(widths.mainClient);
  });
});
