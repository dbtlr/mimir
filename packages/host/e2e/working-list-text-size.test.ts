import { expect } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * Desktop Seeds (MMR-978) and Artifacts (MMR-979) take the page's width once the
 * sidebar sits beside the page, on the same 1024px query as their layout. A
 * larger browser text size must not leave them capped at 900 beside the sidebar
 * (MMR-979 review): the column's rem breakpoint would otherwise lag the px one.
 */

const SIZE = 24;

for (const view of ['artifacts', 'seeds'] as const) {
  test(`desktop ${view} takes the page's width at a ${String(SIZE)}px browser text size`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const key = view === 'artifacts' ? 'TSA' : 'TSS';
    await fixture.create({ key, name: 'Text size', type: 'project' });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Page.enable');
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: SIZE } });
    // Beside the sidebar (1024px and up) but below 64rem at this text size (1536px).
    await page.setViewportSize({ height: 900, width: 1500 });
    await page.goto(`${fixture.origin}/p/${key}/${view}`);

    const list = page.getByRole('region', { name: view === 'artifacts' ? 'Artifacts' : 'Seeds' });
    await expect(list).toBeVisible();
    const listBox = await list.boundingBox();
    const mainBox = await page.getByTestId('record-scroll').boundingBox();
    // The page's width less its two 1.25rem gutters, not the 900 cap.
    expect(listBox?.width).toBeCloseTo((mainBox?.width ?? 0) - 2 * 1.25 * SIZE, 0);
  });
}
