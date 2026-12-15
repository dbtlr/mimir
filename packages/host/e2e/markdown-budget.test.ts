import { expect } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * The Markdown budget against a real host (MMR-993). A description an earlier
 * build stored past the budget opens at once as plain text, its source whole,
 * where parsing it would freeze the page (MMR-s215). An edit that would save
 * one is refused by the Engine before it writes: the refusal stands under
 * Description, the sheet keeps the draft, and the stored text stays.
 */

test.use({ actionTimeout: 15_000 });

/** Lists nested 3,000 deep: seconds of parsing per render without the guard. */
const STORED = `${'- '.repeat(3000)}stored before writes were checked`;
const DRAFT = `Steps:\n\n${'> '.repeat(33)}too deep`;
const REFUSAL =
  'Not saved: description nests quotes, lists, or footnotes more than 32 levels deep on line 3.';

test('a stored over-budget description opens as text, and an over-budget edit is refused with the draft kept', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'MKB', name: 'Markdown budget', type: 'project' });
  const initiative = await fixture.create({ parent: 'MKB', title: 'Plan', type: 'initiative' });
  const task = await fixture.create({
    description: 'Ordinary prose.',
    parent: initiative.id,
    title: 'Hostile description',
    type: 'task',
  });
  await fixture.damageStore(
    'UPDATE node SET description = ? WHERE project_key = ? AND seq = ?',
    STORED,
    'MKB',
    task.id.split('-')[1] ?? '',
  );
  await page.setViewportSize({ height: 800, width: 1280 });

  await test.step('the stored description opens as plain text', async () => {
    await page.goto(`${fixture.origin}/p/MKB/${task.id.split('-')[1] ?? ''}`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Hostile description' }),
    ).toBeVisible();
    await expect(
      page.getByText(/^Shown as plain text: it nests quotes, lists, or footnotes/).first(),
    ).toBeVisible({ timeout: 5000 });
    await expect(page.getByText(/stored before writes were checked$/).first()).toBeVisible();
  });

  await test.step('an over-budget edit is refused, the draft kept and the stored text left', async () => {
    await page.getByRole('button', { name: /^More actions/ }).click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    const sheet = page.getByRole('dialog', { name: 'Edit task' });
    const description = sheet.getByRole('textbox', { name: /Description/ });
    await description.fill(DRAFT);
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(description).toHaveAccessibleDescription(REFUSAL);
    await expect(sheet).toBeVisible();
    await expect(description).toHaveValue(DRAFT);
    expect((await fixture.record(task.id)).description).toBe(STORED);
  });
});
