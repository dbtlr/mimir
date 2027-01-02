import { expect } from '@playwright/test';

import { test } from './pwa-worker';

test('a concurrent description edit keeps the newer text and the open task draft', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TGU', name: 'Task edits', type: 'project' });
  const parent = await fixture.create({ parent: 'TGU', title: 'Imports', type: 'initiative' });
  const { id } = await fixture.create({
    description: 'Accept empty CSV files.',
    parent: parent.id,
    title: 'Read empty CSV files',
    type: 'task',
  });
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/TGU/${id.split('-')[1] ?? ''}`);
  await page.getByRole('button', { name: /^More actions/ }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit task' });
  const description = sheet.getByRole('textbox', { name: /Description/ });
  const draft = 'Return zero rows for empty CSV files. Add a regression test.';
  const newer = 'Return zero rows for empty CSV files. Keep the empty file fixture.';
  await description.fill(draft);
  await fixture.edit(id, { description: newer });
  await sheet.getByRole('button', { name: 'Save' }).click();

  await expect(sheet.getByText(/Keep the empty file fixture/)).toBeVisible();
  await expect(description).toHaveValue(draft);
  expect((await fixture.record(id)).description).toBe(newer);
});
