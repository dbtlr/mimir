import { expect } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * Desktop Seeds keeps a seed's From chip in its Seed cell while the inspector
 * shows another seed (DESIGN.md, Desktop Seeds; MMR-978 review).
 */

test.use({ actionTimeout: 10_000, navigationTimeout: 15_000 });

test('a cross-project From chip stays beside its title while another seed is inspected', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'SQD', name: 'Geometry and origin', type: 'project' });
  await fixture.create({ key: 'SQE', name: 'External requester', type: 'project' });
  await fixture.seed({ kind: 'idea', project: 'SQD', title: 'Inspect this one' });
  const external = await fixture.seed({
    kind: 'idea',
    project: 'SQD',
    requester: 'SQE',
    title: 'From another project',
  });
  const list = page.getByRole('region', { name: 'Seeds' });
  const chip = list.locator(
    `[data-slot="feed-table-row"][data-key="${external.id}"] [data-col="chips"]`,
  );
  const panel = list.getByRole('complementary');

  for (const width of [1024, 1440]) {
    await page.setViewportSize({ height: 800, width });
    await page.goto(`${fixture.origin}/p/SQD/seeds`);
    await expect(chip).toBeVisible();
    await list.getByRole('button', { exact: true, name: 'Inspect this one' }).click();
    await expect(panel).toBeVisible();
    await expect(chip).toBeVisible();
    await expect(chip).toContainText('SQE');
  }
});
