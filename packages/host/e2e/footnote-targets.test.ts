import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, shot } from './helpers';
import { test } from './pwa-worker';

/*
 * Every Markdown body anchors its own footnotes (MMR-1008). A task preview
 * shows its leading note above its description, each a body numbering its
 * footnotes from 1: each reference reaches its own note and focuses it, each
 * "↑" returns to its own reference, every id on the page is unique, and each
 * reference is described by its own body's "Footnotes" label.
 */

test.use({ actionTimeout: 15_000 });

const SHOTS = process.env.FOOTNOTE_TARGET_SHOTS;

const NOTE = 'Checked the cold start on a phone.[^1]\n\n[^1]: The note’s own footnote.';
const DESCRIPTION = 'Map each path to its screen.[^1]\n\n[^1]: The description’s own footnote.';

/** The ids repeated on the page, so a run names any duplicate it finds. */
async function duplicateIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
    return ids.filter((id, index) => ids.indexOf(id) !== index);
  });
}

/** Follow a body's reference and its "↑", and check each lands, focused, on its own target. */
async function followBothWays(body: Locator, text: string): Promise<void> {
  const reference = body.locator('a[data-footnote-ref]');
  await expect(reference).toHaveAccessibleName('1');
  await expect(reference).toHaveAccessibleDescription('Footnotes');
  await reference.click();
  const note = body.locator('[data-footnotes] li');
  await expect(note).toBeFocused();
  await expect(note).toContainText(text);
  await expect(note).toBeInViewport();
  const back = note.getByRole('link', { name: 'Back to reference 1' });
  await back.click();
  await expect(reference).toBeFocused();
  await expect(reference).toBeInViewport();
}

/** Check one open preview: its note's and its description's footnotes each stay their own. */
async function checkPreview(page: Page, preview: Locator): Promise<void> {
  const bodies = preview.locator('article');
  await expect(bodies).toHaveCount(2);
  const note = bodies.filter({ hasText: 'Checked the cold start' });
  const description = bodies.filter({ hasText: 'Map each path' });
  expect(await duplicateIds(page)).toStrictEqual([]);
  await followBothWays(description, 'The description’s own footnote.');
  await followBothWays(note, 'The note’s own footnote.');
  await expect(preview.getByRole('heading', { name: 'Footnotes' })).toHaveCount(2);
}

test('a preview’s note and description each follow their own footnotes, on a desktop and a phone, in both themes', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'FNT', name: 'Footnote targets', type: 'project' });
  const work = await fixture.create({ parent: 'FNT', title: 'Notes', type: 'initiative' });
  const task = await fixture.create({
    description: DESCRIPTION,
    parent: work.id,
    title: 'Cited twice',
    type: 'task',
  });
  await fixture.annotate(task.id, NOTE);

  for (const scheme of ['dark', 'light'] as const) {
    await test.step(`desktop, ${scheme}`, async () => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: 900, width: 1440 });
      await page.goto(`${fixture.origin}/p/FNT/tasks`);
      const list = page.getByRole('region', { name: 'Tasks' });
      await list.getByRole('button', { exact: true, name: 'Cited twice' }).click();
      const panel = list.getByRole('complementary', { name: 'Cited twice' });
      await expect(panel).toBeVisible();
      await checkPreview(page, panel);
      await shot(page, SHOTS, `footnote-targets-1440-${scheme}`);
    });

    await test.step(`phone, ${scheme}`, async () => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: 844, width: 390 });
      await page.goto(`${fixture.origin}/p/FNT/tasks`);
      const list = page.getByRole('region', { name: 'Tasks' });
      const url = page.url();
      await list.getByRole('button', { exact: true, name: 'Cited twice' }).click();
      const drawer = page.getByRole('dialog', { name: 'Cited twice' });
      await atRest(drawer);
      await checkPreview(page, drawer);
      // Following in place moves no history, so the drawer stays open on the list.
      await expect(drawer).toBeVisible();
      expect(page.url()).toBe(url);
      await shot(page, SHOTS, `footnote-targets-390-${scheme}`);
    });
  }
});
