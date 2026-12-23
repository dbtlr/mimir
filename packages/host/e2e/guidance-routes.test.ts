import { expect } from '@playwright/test';

import type { GuidanceBoard } from './guidance-board';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * How the operator reaches guidance: a bare ID, the project's views at both
 * widths, and what waits on them in the Needs you list.
 */

let board: GuidanceBoard | undefined;

const seed = async (fixture: PwaFixture): Promise<GuidanceBoard> => {
  board ??= await fixture.guidance('GDR', 'Guidance routes');
  return board;
};

test.afterAll(async ({ pwaFixture: fixture }) => {
  if (board !== undefined) {
    await fixture.settleGuidance('GDR');
  }
});

test('a change and a rule open from their bare IDs, under the Guidance view and its count', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { awaitingTwoRewords, ruleWithHistory } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}/${awaitingTwoRewords.toLowerCase()}`);
  await expect(page).toHaveURL(`${fixture.origin}/p/GDR/${awaitingTwoRewords.slice(4)}`);
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { level: 1, name: 'Only a host owns a board’s store' }),
  ).toBeVisible();
  await expect(main.getByText('Your call')).toBeVisible();
  const view = page
    .getByRole('complementary', { name: 'Project' })
    .getByRole('link', { name: /^Guidance ?, 10 in force$/u });
  await expect(view).toHaveAttribute('aria-current', 'true');

  await page.goto(`${fixture.origin}/${ruleWithHistory}`);
  await expect(main.getByText('In force')).toBeVisible();
  await view.click();
  await expect(page).toHaveURL(`${fixture.origin}/p/GDR/guidance`);
  await expect(page.getByRole('heading', { level: 1, name: 'Guidance' })).toBeVisible();
});

test('a phone keeps Guidance in the project’s tabs, and a change that waits opens its own page', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { awaitingAddAndRetire } = await seed(fixture);
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto(`${fixture.origin}/p/GDR/guidance`);
  await expect(page.getByRole('tab', { name: 'Guidance 10', selected: true })).toBeInViewport();

  await page.goto(`${fixture.origin}/p/GDR`);
  await page
    .getByRole('main')
    .getByRole('button', { exact: true, name: 'Reading an entry never changes the work' })
    .click();
  const preview = page.getByRole('dialog');
  await expect(preview.getByText('from the CLI')).toHaveCount(0);
  await preview.getByRole('link', { name: /^Open/u }).click();
  await expect(page).toHaveURL(`${fixture.origin}/p/GDR/${awaitingAddAndRetire.slice(4)}`);
});
