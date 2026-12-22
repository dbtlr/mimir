import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * Opening a record marks its inbox entry read, through the browser's own
 * preview, reads and writes to the host. Which views mark, and when, is
 * proved in src/test/opened-views.test.tsx and use-mark-opened.test.tsx.
 */

/** The top bar's alert count, 0 while it shows none. */
async function alertCount(page: Page): Promise<number> {
  const alert = page.getByRole('link', { name: /^\d+ needs? you$/u });
  return (await alert.count()) === 0
    ? 0
    : Number.parseInt((await alert.getAttribute('aria-label')) ?? '', 10);
}

test('a light entry leaves the inbox and the badge once its preview opens, and its card stays', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'IBR', name: 'Inbox read', type: 'project' });
  const initiative = await fixture.create({ parent: 'IBR', title: 'Core', type: 'initiative' });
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
    expect(new Set(await fixture.inbox('IBR'))).toEqual(new Set([opened, left]));

    await card.click();
    const preview = page.getByRole('dialog', { name: 'Open this one' });
    await expect(preview.getByText('Approve the account')).toBeVisible();
    await preview.getByRole('button', { name: 'Close preview' }).click();
    await expect(preview).toHaveCount(0);

    await expect.poll(() => fixture.inbox('IBR')).toEqual([left]);
    await expect.poll(() => alertCount(page)).toBe(before - 1);
    expect(await fixture.status(opened)).toBe('blocked');
    await page.goto(`${fixture.origin}/needs-you`);
    await expect(card).toBeVisible();
  } finally {
    await fixture.unblock(opened);
    await fixture.unblock(left);
  }
});
