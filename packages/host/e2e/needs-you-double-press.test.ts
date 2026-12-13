import { expect } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * A double press on a Needs you card opens its record from 1024 (ADR 0019,
 * MMR-980 refinement). The first press opens the modal preview, whose backdrop
 * takes the second press's pointerdown and sends no click or dblclick after it,
 * so the card must count that pointerdown as the second press (MMR-980 review).
 */

test('a double press on a Needs you card opens its task at desktop widths', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'NYD', name: 'Needs you double press', type: 'project' });
  const initiative = await fixture.create({ parent: 'NYD', title: 'Core', type: 'initiative' });
  const title = 'Operator review required';
  const task = await fixture.create({ groomed: true, parent: initiative.id, title, type: 'task' });
  await fixture.blockOnYou(task.id, 'Approve the account');

  // The host is shared across a worker's suites: a task left needing you renames Home's switcher.
  try {
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ height: 900, width });
      for (const where of ['title', 'id'] as const) {
        await page.goto(`${fixture.origin}/needs-you`);
        const target = page.getByRole('button', { exact: true, name: title });
        const card = target.locator('xpath=ancestor::article');
        await (where === 'id' ? card.locator('[data-slot="feed-card-id"]') : target).dblclick();
        await expect(page).toHaveURL(`${fixture.origin}/p/NYD/${task.id.split('-')[1]}`);
      }
    }
  } finally {
    await fixture.unblock(task.id);
  }
});
