import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { boxOf, dropWrites, layersGone } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The inbox page over a real host (MMR-1125): where focus lands once a
 * dismissed row, a group, or the whole list has gone, what a refused dismiss
 * leaves, and the entry held under its open preview. jsdom settles focus
 * differently after an unmount, and lays nothing out.
 */

test.use({ actionTimeout: 15_000 });

/** One inbox poll (POLL_MS) and the page's settle, with room for a loaded host. */
const AFTER_POLL = { timeout: 30_000 };

const rows = (page: Page) => page.locator('[data-slot="row-entry"]');
const target = (page: Page, title: string) =>
  page.getByRole('button', { exact: true, name: title });
const dismiss = (page: Page, title: string) =>
  page.getByRole('button', { exact: true, name: `Dismiss ${title}` });
const press = async (control: Locator) => {
  await control.focus();
  await control.press('Enter');
};

/** The entries' titles, top to bottom. */
const titles = (page: Page) => page.locator('[data-slot="row-entry-target"]').allInnerTexts();

type Entry = { title: string; as: 'blocked' | 'question' };

/**
 * An inbox that lists `entries` alone, opened at `width`, for `run`; the tasks
 * leave the shared host's needs-you set once it ends. A blocked task counts
 * toward the badge, a question does not. Two entries of one kind can open in the
 * same check, so a test reads which one leads (`titles`).
 */
async function withInbox(
  { page, fixture, key, width }: { page: Page; fixture: PwaFixture; key: string; width: number },
  entries: readonly Entry[],
  run: (ids: ReadonlyMap<string, string>) => Promise<void>,
): Promise<void> {
  const ids = new Map<string, string>();
  await fixture.create({ key, name: `Inbox ${key}`, type: 'project' });
  const { id: parent } = await fixture.create({ parent: key, title: 'Core', type: 'initiative' });
  await fixture.clearInbox();
  try {
    for (const { as, title } of entries) {
      // oxlint-disable-next-line no-await-in-loop -- entries are filed in order
      const { id } = await fixture.create({ parent, title, type: 'task' });
      ids.set(title, id);
      // oxlint-disable-next-line no-await-in-loop -- entries are filed in order
      await (as === 'blocked'
        ? fixture.blockOnYou(id, 'Which one should it be?')
        : fixture.groom(id, 'needs_answers', '1. Which one should it be?'));
    }
    await page.setViewportSize({ height: 900, width });
    await page.goto(`${fixture.origin}/inbox`);
    await expect(rows(page)).toHaveCount(entries.length);
    await run(ids);
  } finally {
    for (const { as, title } of entries) {
      const id = ids.get(title);
      if (id !== undefined) {
        // oxlint-disable-next-line no-await-in-loop -- leave the shared host as it was found
        await (as === 'blocked' ? fixture.unblock(id) : fixture.groom(id, 'groomed'));
      }
    }
  }
}

for (const width of [390, 1280]) {
  test(`at ${String(width)}, focus follows each dismissed row to the end of the inbox`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const entries: Entry[] = [
      { as: 'blocked', title: 'Pick a store' },
      { as: 'blocked', title: 'Pick a region' },
      { as: 'question', title: 'Only question' },
    ];
    await withInbox(
      { fixture, key: width === 390 ? 'IBP' : 'IBD', page, width },
      entries,
      async () => {
        const [first = '', last = ''] = await titles(page);
        const badge = page.getByRole('heading', { name: /^Counts toward your badge/u });
        await expect(page.getByText('3 entries, heaviest first.')).toBeVisible();

        // A group's last row hands focus to its heading.
        await press(dismiss(page, last));
        await expect(rows(page)).toHaveCount(2);
        await expect(badge).toBeFocused();
        await expect(badge).toHaveText(/1$/u);

        // A group's only row takes the group along: the next group's first name.
        await press(dismiss(page, first));
        await expect(badge).toHaveCount(0);
        await expect(target(page, 'Only question')).toBeFocused();
        await expect(page.getByText('1 entry.')).toBeVisible();

        // The last entry leaves no row and no heading: the page itself, a Tab from what still waits.
        await press(dismiss(page, 'Only question'));
        await expect(rows(page)).toHaveCount(0);
        await expect(
          page.getByText(/^Nothing in your inbox\. \d+ cards still need you\.$/u),
        ).toBeVisible();
        await expect(page.locator('main')).toBeFocused();
        const open = page.getByRole('link', { name: 'Open Needs you' });
        expect(Math.round((await boxOf(open)).height)).toBe(width === 390 ? 44 : 36);
        await page.keyboard.press('Tab');
        await expect(open).toBeFocused();
      },
    );
  });
}

test('a refused dismiss keeps the row and its focus, says so, and can be sent again', async ({
  page,
  pwaFixture: fixture,
}) => {
  await withInbox(
    { fixture, key: 'IBR', page, width: 390 },
    [
      { as: 'blocked', title: 'Pick a store' },
      { as: 'blocked', title: 'Pick a region' },
    ],
    async () => {
      const [first = '', last = ''] = await titles(page);
      const dropped = await dropWrites(page, 1);
      await press(dismiss(page, first));
      await expect(page.getByText(`Couldn’t dismiss ${first}.`)).toBeVisible();
      expect(dropped()).toBe(1);
      await expect(rows(page)).toHaveCount(2);
      await expect(dismiss(page, first)).toBeFocused();
      await expect(dismiss(page, first)).not.toHaveAttribute('aria-disabled');

      await page.keyboard.press('Enter');
      await expect(rows(page)).toHaveCount(1);
      await expect(target(page, last)).toBeFocused();
    },
  );
});

test('the last entry leaving under a Notice hands focus to the page, not to the Notice', async ({
  page,
  pwaFixture: fixture,
}) => {
  await withInbox(
    { fixture, key: 'IBN', page, width: 1280 },
    [{ as: 'blocked', title: 'Only one' }],
    async () => {
      const notice = page
        .getByRole('region', { name: 'Notifications' })
        .getByText('Couldn’t dismiss Only one.');
      await dropWrites(page, 1);
      await press(dismiss(page, 'Only one'));
      await expect(notice).toBeVisible();
      await expect(dismiss(page, 'Only one')).not.toHaveAttribute('aria-disabled');
      await page.keyboard.press('Enter');
      await expect(rows(page)).toHaveCount(0);
      await expect(notice).toBeVisible();
      await expect(page.locator('main')).toBeFocused();
    },
  );
});

test('an entry read under its open preview stays until the preview closes, then focus moves on', async ({
  page,
  pwaFixture: fixture,
}) => {
  await withInbox(
    { fixture, key: 'IBH', page, width: 1280 },
    [
      { as: 'question', title: 'Which store?' },
      { as: 'question', title: 'Which region?' },
    ],
    async (ids) => {
      const [first = '', last = ''] = await titles(page);
      await target(page, first).focus();
      const id = ids.get(first) ?? '';
      // Opening it marks it read, so an inbox read that follows no longer names the task.
      const dropped = page.waitForResponse(async (response) => {
        const answer = response.url().includes('/_serverFn/') ? await response.text() : '';
        return answer.includes('awaiting_on') && !answer.includes(`"${id}"`);
      }, AFTER_POLL);
      await page.keyboard.press('Space');
      const preview = page.getByRole('dialog', { name: first });
      await expect(preview).toBeVisible();
      await dropped;
      await expect(page.getByText('1 entry.')).toBeAttached();
      await expect(rows(page)).toHaveCount(2);
      await expect(preview).toBeVisible();

      await page.keyboard.press('Escape');
      await layersGone(page);
      await expect(rows(page)).toHaveCount(1);
      await expect(target(page, last)).toBeFocused();
    },
  );
});

test('a walkthrough opened from a row’s preview returns focus to the row, or to the page once reading cleared it', async ({
  page,
  pwaFixture: fixture,
}) => {
  await withInbox(
    { fixture, key: 'IBW', page, width: 1280 },
    [{ as: 'question', title: 'Only question' }],
    async () => {
      const { id: initiative } = await fixture.create({
        parent: 'IBW',
        title: 'Runs',
        type: 'initiative',
      });
      const { id: phase } = await fixture.create({
        parent: initiative,
        title: 'Now',
        type: 'phase',
      });
      const { id: member } = await fixture.create({ parent: phase, title: 'Work', type: 'task' });
      const { id: delivery } = await fixture.delivery({
        agreement: 'Ship it',
        phase,
        tasks: [member],
        title: 'The run',
      });
      const { id: decision } = await fixture.decide({
        class: 'product',
        delivery,
        options: ['Here', 'There'],
        question: 'Where does it live?',
        recommended: 1,
      });
      await fixture.milestone(delivery);
      const back = async (title: string, action: RegExp, mode: string) => {
        await target(page, title).focus();
        await page.keyboard.press('Space');
        await page.getByRole('dialog').getByRole('button', { name: action }).click();
        await expect(page).toHaveURL(new RegExp(`mode=${mode}$`, 'u'));
        await page.getByRole('button', { name: 'Close' }).first().click();
        await expect(page).toHaveURL(`${fixture.origin}/inbox`);
      };
      try {
        await expect(rows(page)).toHaveCount(2, AFTER_POLL);
        // Decisions at a milestone stay until settled, so their row is there to return to.
        await back('The run', /^Review/u, 'decisions');
        await expect(target(page, 'The run')).toBeFocused();
        // A question clears once it is read, and the walkthrough read it.
        await back('Only question', /^Answer/u, 'questions');
        await expect(target(page, 'Only question')).toHaveCount(0);
        await expect(page.locator('main')).toBeFocused();
      } finally {
        await fixture.confirm(decision);
      }
    },
  );
});

test('at 320 a long title and a long reason wrap inside the page', async ({
  page,
  pwaFixture: fixture,
}) => {
  const title =
    'Set the backfill window for InternationalizationInfrastructureMigrationPlan before the freeze';
  await withInbox(
    { fixture, key: 'IBL', page, width: 320 },
    [{ as: 'blocked', title }],
    async () => {
      const main = page.locator('main');
      expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      const row = await boxOf(rows(page));
      const button = await boxOf(dismiss(page, title));
      expect([button.width, button.height]).toEqual([44, 44]);
      expect(button.right).toBeLessThanOrEqual(row.right + 1);
    },
  );
});
