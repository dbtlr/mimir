import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { alertOf, numberOn } from './helpers';
import { test } from './pwa-worker';

/*
 * Opening a record marks its inbox entry read, through the browser's own
 * preview, reads and writes to the host. Which views mark, and when, is
 * proved in src/test/opened-views.test.tsx and use-mark-opened.test.tsx.
 */

/** The number on the top bar's alert. */
const alertCount = async (page: Page) => numberOn(alertOf(page));

test('a light entry leaves the inbox and the badge once its preview opens, and its card stays', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'IRD', name: 'Inbox read', type: 'project' });
  const initiative = await fixture.create({ parent: 'IRD', title: 'Core', type: 'initiative' });
  const task = async (title: string) => {
    const { id } = await fixture.create({ parent: initiative.id, title, type: 'task' });
    await fixture.blockOnYou(id, 'Approve the account');
    return id;
  };
  const opened = await task('Open this one');
  const left = await task('Leave this one');

  // The host is shared across a worker's suites, so both tasks come off its Needs you list.
  try {
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(fixture.origin);
    const card = page.getByRole('button', { exact: true, name: 'Open this one' });
    await expect(card).toBeVisible();
    await expect.poll(() => alertCount(page)).toBeGreaterThanOrEqual(2);
    const before = await alertCount(page);
    // Home has listed both, and marked neither.
    expect(new Set(await fixture.inbox('IRD'))).toEqual(new Set([opened, left]));

    await card.click();
    const preview = page.getByRole('dialog', { name: 'Open this one' });
    await expect(preview.getByText('Approve the account')).toBeVisible();
    await preview.getByRole('button', { name: 'Close preview' }).click();
    await expect(preview).toHaveCount(0);

    await expect.poll(() => fixture.inbox('IRD')).toEqual([left]);
    await expect.poll(() => alertCount(page)).toBe(before - 1);
    expect(await fixture.status(opened)).toBe('blocked');
    await page.goto(`${fixture.origin}/needs-you`);
    await expect(card).toBeVisible();
  } finally {
    await fixture.unblock(opened);
    await fixture.unblock(left);
  }
});

test('a preview closed before its record loads marks nothing, though the record lands as it slides away', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'IBC', name: 'Inbox closed', type: 'project' });
  const parent = await fixture.create({ parent: 'IBC', title: 'Core', type: 'initiative' });
  const { id } = await fixture.create({
    parent: parent.id,
    title: 'Tapped by mistake',
    type: 'task',
  });
  await fixture.blockOnYou(id, 'Approve the account');
  try {
    await page.setViewportSize({ height: 900, width: 1280 });
    // The record's own reads wait until the preview has started to close.
    const closing = Promise.withResolvers<void>();
    await page.route('**/_serverFn/**', async (route) => {
      const request = route.request();
      if (request.method() === 'GET' && request.url().includes(id)) {
        await closing.promise;
      }
      await route.continue();
    });
    await page.goto(`${fixture.origin}/needs-you`);
    await page.getByRole('button', { exact: true, name: 'Tapped by mistake' }).click();
    const preview = page.getByRole('dialog', { name: 'Tapped by mistake' });
    await expect(preview.getByText('Loading this task’s details.')).toBeAttached();
    // The slide is held still, so the record always lands during it.
    await page.addStyleTag({
      content: '[data-slot="drawer-content"] { transition-duration: 5s !important; }',
    });
    const landed = page.waitForResponse((response) => response.url().includes(id));
    await preview.getByRole('button', { name: 'Close preview' }).click();
    closing.resolve();
    await landed;
    await expect(preview.getByText('Loading this task’s details.')).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(await fixture.inbox('IBC')).toEqual([id]);
  } finally {
    await fixture.unblock(id);
  }
});

test('a question’s page answers it: Answer… opens its walkthrough, which returns focus there', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'IBQ', name: 'Inbox question', type: 'project' });
  const parent = await fixture.create({ parent: 'IBQ', title: 'Core', type: 'initiative' });
  const { id } = await fixture.create({ parent: parent.id, title: 'Pick a store', type: 'task' });
  await fixture.groom(id, 'needs_answers', '1. Which store?');
  try {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}/p/IBQ/${id.split('-')[1] ?? ''}`);
    const banner = page.getByRole('region', { name: 'Question' });
    await expect(banner.getByText('Which store?')).toBeVisible();
    await expect.poll(() => fixture.inbox('IBQ')).toEqual([]);
    const answer = banner.getByRole('link', { name: 'Answer…' });
    expect(Math.round((await answer.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await answer.focus();
    await answer.press('Enter');
    await expect(page).toHaveURL(/mode=questions$/u);
    await page.getByRole('button', { name: 'Close' }).first().click();
    await expect(page).not.toHaveURL(/mode=/u);
    await expect(answer).toBeFocused();
  } finally {
    await fixture.groom(id, 'groomed');
  }
});
