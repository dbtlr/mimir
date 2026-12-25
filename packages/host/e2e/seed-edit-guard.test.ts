import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Seed Edit against a real host while another session writes the same seed
 * (MMR-990). Save guards what each saved field held when Edit opened, so a
 * description saved elsewhere meanwhile refuses the whole save: the refusal
 * toasts, the sheet keeps the draft, and the newer text stays stored. A change
 * elsewhere to a field the save leaves alone lets it through. The seed page and
 * the desktop Seeds inspector open the same sheet; each is proved here.
 */

test.use({ actionTimeout: 15_000 });

const OPENED = 'Old description.';
const NEWER = 'New description saved from another session.';
const REFUSAL = /description changed after this edit began, so nothing was saved/;

async function fileSeed(fixture: PwaFixture, key: string): Promise<string> {
  await fixture.create({ key, name: 'Seed guard', type: 'project' });
  const { id } = await fixture.seed({
    description: OPENED,
    kind: 'bug',
    project: key,
    title: 'Scroll snaps to top',
  });
  return id;
}

/** The refusal's toast; a live region repeats its words for a moment. */
const refusalOn = (page: Page) =>
  page.getByRole('region', { name: 'Notifications' }).getByText(REFUSAL);

/** Open More › Edit from `scope` and answer the sheet. */
async function openEdit(page: Page, scope: Locator | Page) {
  await scope.getByRole('button', { name: /^More actions/ }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  return page.getByRole('dialog', { name: 'Edit seed' });
}

/** Append to the open sheet's description and save; answer the description box. */
async function appendAndSave(page: Page, note: string) {
  const sheet = page.getByRole('dialog', { name: 'Edit seed' });
  const description = sheet.getByRole('textbox', { name: /Description/ });
  await description.fill(`${await description.inputValue()}${note}`);
  await sheet.getByRole('button', { name: 'Save' }).click();
  return description;
}

test('the seed page refuses an Edit over a description saved elsewhere, and saves past an unrelated rename', async ({
  page,
  pwaFixture: fixture,
}) => {
  const id = await fileSeed(fixture, 'SGP');
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/SGP/s${id.split('-s')[1] ?? ''}`);
  await expect(page.getByText(OPENED)).toBeVisible();

  await test.step('a description saved elsewhere refuses the save and keeps the draft', async () => {
    const sheet = await openEdit(page, page);
    await fixture.seedUpdate({ description: NEWER, id });
    const description = await appendAndSave(page, ' My note.');
    await expect(refusalOn(page)).toBeVisible();
    await expect(sheet).toBeVisible();
    await expect(description).toHaveValue(`${OPENED} My note.`);
    expect(await fixture.seedText(id)).toEqual({
      description: NEWER,
      title: 'Scroll snaps to top',
    });
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await expect(sheet).toHaveCount(0);
  });

  await test.step('a rename elsewhere leaves a description save free to land', async () => {
    const sheet = await openEdit(page, page);
    await fixture.seedUpdate({ id, title: 'Renamed by an agent' });
    await appendAndSave(page, ' My note.');
    await expect(sheet).toHaveCount(0);
    expect(await fixture.seedText(id)).toEqual({
      description: `${NEWER} My note.`,
      title: 'Renamed by an agent',
    });
  });
});

test('the desktop Seeds inspector refuses an Edit over a description saved elsewhere', async ({
  page,
  pwaFixture: fixture,
}) => {
  const id = await fileSeed(fixture, 'SGI');
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/SGI/seeds?show=to-triage`);
  const list = page.getByRole('region', { name: 'Seeds' });
  await list.getByRole('button', { exact: true, name: 'Scroll snaps to top' }).click();
  const panel = list.getByRole('complementary');
  await expect(panel.getByText(OPENED)).toBeVisible();

  const sheet = await openEdit(page, panel);
  await fixture.seedUpdate({ description: NEWER, id });
  const description = await appendAndSave(page, ' My note.');
  await expect(refusalOn(page)).toBeVisible();
  await expect(sheet).toBeVisible();
  await expect(description).toHaveValue(`${OPENED} My note.`);
  expect((await fixture.seedText(id)).description).toBe(NEWER);
});

test('the desktop Seeds inspector keeps a refused draft open after its seed leaves the filtered view', async ({
  page,
  pwaFixture: fixture,
}) => {
  const id = await fileSeed(fixture, 'SGF');
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/SGF/seeds?kind=bug`);
  const list = page.getByRole('region', { name: 'Seeds' });
  const row = list.getByRole('button', { exact: true, name: 'Scroll snaps to top' });
  await row.click();
  const panel = list.getByRole('complementary');
  await expect(panel.getByText(OPENED)).toBeVisible();

  const sheet = await openEdit(page, panel);
  // Another session files it as a feature, so the refusal's refresh drops its row from the bug view.
  await fixture.seedUpdate({ description: NEWER, id, kind: 'feature' });
  const description = await appendAndSave(page, ' My note.');
  await expect(refusalOn(page)).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(description).toHaveValue(`${OPENED} My note.`);

  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Inspector' })).toBeFocused();
});
