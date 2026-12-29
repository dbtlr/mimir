import { expect } from '@playwright/test';

import { FIELD_HUES, atRest, expectClearRing, recordPath, shot } from './helpers';
import { test } from './pwa-worker';

/*
 * A ring that is not a button's or a field's own sits as a button's does, 2px
 * clear and whole: a phone Action sheet's rows, and a list's heading while
 * focus rests on it (DESIGN.md, Radii; MMR-1167). The third such heading is
 * measured where focus lands on it, in `settings-notifications.test.ts`.
 * And the update check says so in words, with nothing turning beside them.
 */

test.use({ actionTimeout: 15_000 });

const SHOTS = process.env.CLEAR_RING_SHOTS;

for (const scheme of ['dark', 'light'] as const) {
  test(`in ${scheme}, sheet rows and list headings draw a whole ring 2px clear`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const { accent } = FIELD_HUES[scheme];
    const key = scheme === 'dark' ? 'CRD' : 'CRL';
    await fixture.create({ key, name: 'Clear rings', type: 'project' });
    const plan = await fixture.create({ parent: key, title: 'Rings', type: 'initiative' });
    const task = (await fixture.create({ parent: plan.id, title: 'Ring the rows', type: 'task' }))
      .id;
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });

    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}${recordPath(task)}`);
    await page
      .getByRole('main')
      .getByRole('button', { name: `More actions for ${task}` })
      .click();
    const sheet = page.getByRole('dialog', { name: 'Ring the rows' });
    await atRest(sheet);
    for (const name of ['Edit', 'Abandon…', 'Cancel']) {
      await expectClearRing(sheet.getByRole('button', { exact: true, name }), accent);
      await shot(page, SHOTS, `sheet-${name.replace('…', '').toLowerCase()}-${scheme}`);
    }

    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(`${fixture.origin}/settings/access-grants`);
    await expectClearRing(page.getByRole('heading', { level: 1 }), accent);
    await shot(page, SHOTS, `page-title-${scheme}`);

    // The project drawer's head shows while the project has a card that needs you.
    await fixture.groom(task, 'needs_answers', '- Which ring?');
    try {
      await page.setViewportSize({ height: 844, width: 390 });
      await page.goto(`${fixture.origin}/p/${key}`);
      await page.getByRole('button', { name: 'Open project menu' }).click();
      const drawer = page.getByRole('dialog', { name: 'Project' });
      await atRest(drawer);
      const slot = drawer.getByRole('group', { name: /^Needs you/ });
      await expectClearRing(slot.locator('[data-row-list-heading]'), accent);
      await shot(page, SHOTS, `drawer-head-${scheme}`);
    } finally {
      await fixture.groom(task, 'groomed');
    }
  });
}

test('while the installed console checks for updates, its icon keeps still', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.addInitScript(() => {
    // The refresh row is the installed console's, and the check never answers.
    const real = globalThis.matchMedia.bind(globalThis);
    globalThis.matchMedia = (query) =>
      real(query === '(display-mode: standalone)' ? '(min-width: 0px)' : query);
    ServiceWorkerRegistration.prototype.update = () => Promise.withResolvers<never>().promise;
  });
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}/projects`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.getByRole('button', { exact: true, name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Refresh console' }).click();
  const row = page.getByRole('menuitem', { name: 'Checking for updates' });
  await expect(row).toBeVisible();
  const turning = await row.evaluate((el) =>
    el
      .getAnimations({ subtree: true })
      .flatMap((a) => (a instanceof CSSAnimation ? [a.animationName] : [])),
  );
  expect(turning).toStrictEqual([]);
  await shot(page, SHOTS, 'checking');
});
