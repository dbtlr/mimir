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
  const notice = sheet.getByRole('region', { name: 'Task changed while you edited' });
  await expect(notice).toBeFocused();
  const retry = sheet.getByRole('button', { name: 'Replace description' });
  await fixture.edit(id, { title: 'Read CSV input' });
  await retry.click();
  await expect(sheet.getByRole('region', { name: 'Task changed again' })).toBeFocused();
  await expect(description).toHaveValue(draft);
  await expect(sheet.getByRole('textbox', { name: 'Title' })).toHaveValue('Read CSV input');

  const merged = `${newer} Add a regression test.`;
  await description.fill(merged);
  await retry.click();
  await expect(sheet).toHaveCount(0);
  expect(await fixture.record(id)).toMatchObject({ description: merged, title: 'Read CSV input' });
});

test('a phone keeps a clear through a new approval and an offline interval', async ({
  context,
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TGA', name: 'Task approval', type: 'project' });
  const parent = await fixture.create({ parent: 'TGA', title: 'Imports', type: 'initiative' });
  const { id } = await fixture.create({
    description: 'Keep the sample.',
    parent: parent.id,
    title: 'Import a CSV',
    type: 'task',
  });
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto(`${fixture.origin}/p/TGA/${id.split('-')[1] ?? ''}`);
  await page.getByRole('button', { name: /^More actions/ }).click();
  await page.getByRole('button', { exact: true, name: 'Edit' }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit task' });
  const description = sheet.getByRole('textbox', { name: /Description/ });
  await description.clear();
  const terms = 'Verify empty input locally.';
  await fixture.approveLocalTask(id, terms);
  await sheet.getByRole('button', { exact: true, name: 'Save' }).click();
  await expect(sheet.getByText(terms)).toBeVisible();
  await expect(sheet.getByText('Puts the current approval out of date.')).toBeVisible();
  await expect(description).toHaveValue('');
  const retry = sheet.getByRole('button', { name: 'Clear description' });
  await expect(retry).toBeEnabled();
  await context.setOffline(true);
  try {
    await expect(retry).toBeDisabled();
  } finally {
    await context.setOffline(false);
  }
  await expect(retry).toBeEnabled();
  expect((await fixture.record(id)).description).toBe('Keep the sample.');
  await fixture.annotate(id, 'Checked the import.');
  await retry.click();
  await expect(sheet).toHaveCount(0);
  expect((await fixture.record(id)).description).toBeNull();
});
