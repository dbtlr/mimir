import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * Where a page scrolls, in the console's real shell (DESIGN.md, Scale under
 * touch: a pull past the page's edge does not drag the frame). Every page
 * column scrolls inside its `<main>`, so the frame (the top bar, the version
 * footer) stays put and the document is exactly the viewport's height: the
 * focus queue scrolls a long card to its actions, and screen-reader-only
 * text deep in a page (a row's status word, a hidden line) cannot stretch
 * the document past the frame.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PORTRAIT = { height: 844, width: 390 };
const LANDSCAPE = { height: 390, width: 844 };
const DESKTOP = { height: 900, width: 1280 };

async function open(page: Page, query: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=shell-frame&${query}`);
}

/** The document's scroll height and the viewport's height. */
function documentHeight(page: Page) {
  return page.evaluate(() => ({
    scroll: document.scrollingElement?.scrollHeight,
    viewport: window.innerHeight,
  }));
}

/** The version footer's top edge. */
async function footerTop(page: Page): Promise<number> {
  const box = await page.locator('footer').last().boundingBox();
  if (box === null) {
    throw new Error('No version footer');
  }
  return box.y;
}

for (const [name, viewport] of [
  ['upright on a phone', PORTRAIT],
  ['sideways on a phone', LANDSCAPE],
] as const) {
  test.describe(`the focus queue ${name}`, () => {
    test('scrolls inside its main, so a long card’s actions and Up next come into view above the footer', async ({
      page,
    }) => {
      await open(page, 'page=focus', viewport);
      const skip = page.getByRole('button', { exact: true, name: 'Skip' });
      await expect(skip).toBeAttached();
      const main = page.locator('main');
      expect(
        await main.evaluate((element) => ({
          overflow: getComputedStyle(element).overflowY,
          scrolls: element.scrollHeight > element.clientHeight,
        })),
      ).toEqual({ overflow: 'auto', scrolls: true });

      await skip.scrollIntoViewIfNeeded();
      const bottom = await footerTop(page);
      const skipBox = await skip.boundingBox();
      expect((skipBox?.y ?? Infinity) + (skipBox?.height ?? 0)).toBeLessThanOrEqual(bottom);

      const next = page.getByRole('region', { name: 'Up next' });
      await next.scrollIntoViewIfNeeded();
      const nextBox = await next.boundingBox();
      expect((nextBox?.y ?? Infinity) + (nextBox?.height ?? 0)).toBeLessThanOrEqual(bottom);
      expect(await documentHeight(page)).toEqual({
        scroll: viewport.height,
        viewport: viewport.height,
      });
    });
  });
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const [name, viewport] of [
  ['at 390', PORTRAIT],
  ['at 844 by 390', LANDSCAPE],
  ['at 1280', DESKTOP],
] as const) {
  test(`a Work tab’s screen-reader-only words leave the document the viewport’s height ${name}`, async ({
    page,
  }) => {
    await open(page, 'page=work', viewport);
    await expect(page.getByText('Task in flight 1', { exact: true })).toBeAttached();
    // The page's own column runs past the viewport, so it is the one that scrolls.
    expect(
      await page
        .getByTestId('record-scroll')
        .evaluate((element) => element.scrollHeight > element.clientHeight),
    ).toBe(true);
    expect(await documentHeight(page)).toEqual({
      scroll: viewport.height,
      viewport: viewport.height,
    });
  });
}
