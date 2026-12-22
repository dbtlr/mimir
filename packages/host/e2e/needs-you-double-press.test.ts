import { expect } from '@playwright/test';

import { recordPath } from './helpers';
import { test } from './pwa-worker';

/*
 * A double press on a Needs you card opens its record from 1024. The first press opens the
 * modal preview, whose backdrop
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
    // The top-bar alert counts it too, through the host's own inbox and kind settings.
    await page.goto(`${fixture.origin}/needs-you`);
    await expect(page.getByRole('link', { name: /^\d+ needs? you$/u })).toBeVisible();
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

/*
 * The preview a card's first press opens can come to rest under the pointer,
 * so a double press's second press can land on one of its controls. That
 * press is still the double press: it opens the card's record and never works
 * the control, such as Start (MMR-1028, from MMR-s291). Reduced motion puts
 * the preview at rest at once, the case the review reproduced at 60 ms.
 */
test('a double press whose second press lands on the preview’s Start opens the task and starts nothing', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WDP', name: 'Work double press', type: 'project' });
  const initiative = await fixture.create({ parent: 'WDP', title: 'Core', type: 'initiative' });
  for (let n = 1; n <= 8; n += 1) {
    await fixture.create({
      groomed: true,
      parent: initiative.id,
      title: `Ready task ${String(n)}`,
      type: 'task',
    });
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ height: 640, width: 1024 });
  await page.goto(`${fixture.origin}/p/WDP`);

  /**
   * Where the preview puts Start, the same for every ready task's preview. Space opens it, as a
   * second press in the same place moments later would be a double press.
   */
  const startSpot = async () => {
    await page.getByRole('button', { exact: true, name: 'Ready task 1' }).focus();
    await page.keyboard.press('Space');
    const start = page.getByRole('dialog').getByRole('button', { name: /^Start/u });
    await expect(start).toBeVisible();
    const box = await start.boundingBox();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(box).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  };

  // Start sits at a fixed height above the window's foot, so size the window to bring it over
  // the middle of the second card, right of that card's own Start.
  const first = await startSpot();
  const second = page.getByRole('button', { exact: true, name: 'Ready task 2' }).locator('..');
  const cardBox = await second.boundingBox();
  expect(cardBox).not.toBeNull();
  await page.setViewportSize({
    height: Math.round(cardBox!.y + cardBox!.height / 2 + (640 - first.y)),
    width: 1024,
  });
  const spot = await startSpot();

  // The card under that spot, pressed on its own stretched target, not a control.
  const under = await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    const card = hit?.closest('[data-slot="feed-card"]');
    return {
      id: card?.querySelector('[data-slot="feed-card-id"]')?.textContent?.trim() ?? null,
      onTarget: hit?.closest('[data-slot="feed-card-target"]') !== null,
    };
  }, spot);
  expect(under, 'an Up next card lies under the preview’s Start').toMatchObject({ onTarget: true });
  const id = under.id!;

  await page.mouse.click(spot.x, spot.y);
  // The second press comes once Start is under the pointer, inside the double-press window.
  await page.waitForFunction(
    ({ x, y }) =>
      document.elementFromPoint(x, y)?.closest('button')?.textContent?.startsWith('Start') === true,
    spot,
    { polling: 'raf', timeout: 400 },
  );
  await page.mouse.click(spot.x, spot.y, { clickCount: 2 });

  await expect(page).toHaveURL(`${fixture.origin}${recordPath(id)}`);
  expect(await fixture.status(id)).toBe('ready');
});
