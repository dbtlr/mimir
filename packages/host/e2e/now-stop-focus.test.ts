import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * Where focus lands when a scoped Work tab's Stop leaves or moves, in Chromium
 * (ADR 0019: focus never falls to the page body; ADR 0013, MMR-727
 * refinement: the run rides on its task's Now card, else its own row). A poll
 * that turns the run to stopping or ends it takes Stop away, under its
 * confirm or under focus; the card cap moves Stop between the card and the
 * row. The harness replaces the run with a `now-stop-run` event.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1024 };

const TASK = 'Show each clone’s last sync';

async function openPage(page: Page, query: string, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=now-stop${query}`);
  await expect(page.getByRole('heading', { name: /^Now/u })).toBeVisible();
}

/** Turn the run to stopping, or end it, as a poll would read it. */
async function pollRun(page: Page, change: 'stopping' | 'ended') {
  await page.evaluate((detail) => {
    globalThis.dispatchEvent(new CustomEvent('now-stop-run', { detail }));
  }, change);
}

/** Open Stop's confirm from the keyboard, as a keyboard operator would. */
async function openConfirm(page: Page) {
  await page.getByRole('button', { name: 'Stop run on MMR-640' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog', { name: 'Stop the agent on MMR-640?' })).toBeVisible();
}

/** Whether the page body holds focus. */
function bodyFocused(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.activeElement === null || document.activeElement === document.body,
  );
}

test.describe('Stop’s confirm, when the run starts stopping while it is open', () => {
  test('returns focus to the run’s card', async ({ page }) => {
    await openPage(page, '');
    await openConfirm(page);
    await pollRun(page, 'stopping');
    // Stop leaves the card under the open confirm.
    await expect(
      page.getByRole('button', { includeHidden: true, name: 'Stop run on MMR-640' }),
    ).toHaveCount(0);
    // The confirm opens on Keep running: Enter presses it.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: TASK })).toBeFocused();
    expect(await bodyFocused(page)).toBe(false);
  });

  test('returns focus to the card when the run ended under it', async ({ page }) => {
    await openPage(page, '');
    await openConfirm(page);
    await pollRun(page, 'ended');
    await page.getByRole('button', { name: 'Keep running' }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: TASK })).toBeFocused();
  });

  test('returns focus to the run’s row when its task has no card', async ({ page }) => {
    await openPage(page, '&nocard');
    await openConfirm(page);
    await pollRun(page, 'stopping');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByRole('link', { name: TASK })).toBeFocused();
  });

  test('lands on the page’s main region when the run ended and Now went with it', async ({
    page,
  }) => {
    await openPage(page, '&nocard');
    await openConfirm(page);
    await pollRun(page, 'ended');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page.getByRole('main')).toBeFocused();
  });
});

test.describe('a focused Stop', () => {
  test('hands focus to the run’s card when the run starts stopping', async ({ page }) => {
    await openPage(page, '');
    await page.getByRole('button', { name: 'Stop run on MMR-640' }).focus();
    await pollRun(page, 'stopping');
    await expect(page.getByRole('button', { name: TASK })).toBeFocused();
  });

  test('keeps focus as the card cap moves it from the card to the run’s row and back', async ({
    page,
  }) => {
    // Four newer tasks: the run's card is the fifth, shown from 768 (six cards), hidden on a phone (four).
    await openPage(page, '&cards=4');
    const card = page.locator('[data-slot="feed-card"]', { hasText: TASK });
    const stopOnCard = card.getByRole('button', { name: 'Stop run on MMR-640' });
    await stopOnCard.focus();
    await expect(stopOnCard).toBeFocused();

    await page.setViewportSize(PHONE);
    await expect(card).toHaveCount(0);
    const row = page.locator('[data-row-id="MMR-640"]');
    await expect(row.getByRole('button', { name: 'Stop run on MMR-640' })).toBeFocused();

    await page.setViewportSize(DESKTOP);
    await expect(row).toHaveCount(0);
    await expect(stopOnCard).toBeFocused();
  });

  test('hands focus to the page’s main region when Now leaves and Up next stays', async ({
    page,
  }) => {
    await openPage(page, '&nocard&keepbusy');
    await page.getByRole('button', { name: 'Stop run on MMR-640' }).focus();
    await pollRun(page, 'ended');
    await expect(page.getByRole('heading', { name: /^Now/u })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^Up next/u })).toBeVisible();
    await expect(page.getByRole('main')).toBeFocused();
  });

  test('keeps focus on Stop across the card cap while the run’s card is previewed', async ({
    page,
  }) => {
    await openPage(page, '&cards=4');
    await page.getByRole('button', { name: TASK }).click();
    await expect(page.getByRole('button', { name: 'Close preview' })).toBeVisible();
    await page.getByRole('button', { name: 'Stop run on MMR-640' }).focus();
    // The cap drops the previewed card: its preview closes as Stop moves to the run's row.
    await page.setViewportSize(PHONE);
    const row = page.locator('[data-row-id="MMR-640"]');
    await expect(row.getByRole('button', { name: 'Stop run on MMR-640' })).toBeFocused();
  });

  test('leaves focus alone when the operator had moved it off Stop', async ({ page }) => {
    await openPage(page, '&cards=4');
    await page.getByRole('button', { name: 'Stop run on MMR-640' }).focus();
    await page.getByRole('button', { name: 'Newer task 1' }).focus();
    await page.setViewportSize(PHONE);
    await expect(page.locator('[data-row-id="MMR-640"]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Newer task 1' })).toBeFocused();
  });
});
