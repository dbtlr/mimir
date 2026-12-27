import { expect } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * The desktop artifact reader's margin holds a long tag inside its value track:
 * the tag wraps, and the page never scrolls sideways (MMR-979 review).
 */

const LONG_TAG = 'workspace_unconsolidated';

test.use({ actionTimeout: 10_000, navigationTimeout: 15_000 });

test('a long tag wraps inside the reader’s margin and the page does not scroll sideways', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'MTG', name: 'Margin tags', type: 'project' });
  const home = await fixture.create({ parent: 'MTG', title: 'Release', type: 'initiative' });
  const task = await fixture.create({ parent: home.id, title: 'A task', type: 'task' });
  const artifact = await fixture.attach({
    content: '# Notes\n\nA short body.',
    links: [task.id],
    tags: [LONG_TAG],
    title: 'Tagged notes',
  });

  for (const width of [1024, 1440]) {
    await page.setViewportSize({ height: 540, width });
    await page.goto(`${fixture.origin}/p/MTG/${artifact.id.split('-')[1]}`);
    const details = page.getByRole('region', { name: 'Details' });
    const badge = details.getByText(LONG_TAG, { exact: true });
    await expect(badge).toBeVisible();

    const scroll = page.getByTestId('record-scroll');
    const sideways = await scroll.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBe(0);
    const tag = await badge.boundingBox();
    const value = await badge.locator('xpath=ancestor::dd').boundingBox();
    expect((tag?.x ?? 0) + (tag?.width ?? 0)).toBeLessThanOrEqual(
      (value?.x ?? 0) + (value?.width ?? 0) + 0.5,
    );
  }
});
