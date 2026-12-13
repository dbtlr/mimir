import { expect } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * A desktop task page's margin holds a long tag inside its value track: the tag
 * wraps, and the record never scrolls sideways (MMR-980 review).
 */

const LONG_TAG = 'workspace_unconsolidated_migration'.repeat(3);
test('a long task tag wraps inside the margin and the record does not scroll sideways', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TGT', name: 'Tags', type: 'project' });
  const ini = await fixture.create({ parent: 'TGT', title: 'Core', type: 'initiative' });
  const task = await fixture.create({
    parent: ini.id,
    tags: [LONG_TAG],
    title: 'Tagged task',
    type: 'task',
  });
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ height: 800, width });
    await page.goto(`${fixture.origin}/p/TGT/${task.id.split('-')[1]}`);
    await expect(page.getByText(LONG_TAG)).toBeVisible();
    const sideways = await page
      .getByTestId('record-scroll')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways).toBe(0);
  }
});
