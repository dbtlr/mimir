import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, boxOf, pastTheSides, recordPath, setTextSize, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * A task whose check against the rules is missing or out of date (MMR-1108),
 * over the real host: what its page says, the held Start and the way from it
 * to the reason, the sheet of changed words, and the check that clears it,
 * accepted and refused. The words for each state are
 * src/server/task-standing.test.ts's, and the reads that fail
 * src/test/task-standing-page.test.tsx's.
 */

test.use({ actionTimeout: 15_000 });

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1280 };
const LAST_RULE = 'End with a summary';

test.afterEach(async ({ page }) => {
  await setTextSize(page, 16);
});

const startOf = (page: Page) => page.getByRole('button', { exact: true, name: 'Start' });
/** A held control still takes a press; Playwright waits for it to be enabled unless forced. */
const pressHeld = (control: Locator) => control.click({ force: true });
const bannerOf = (page: Page, title: string) => page.getByRole('region', { name: title });
const rulesOf = (page: Page) => page.getByRole('list', { exact: true, name: 'Changed rules' });

async function open(page: Page, fixture: PwaFixture, id: string, search = '') {
  await page.goto(`${fixture.origin}${recordPath(id)}${search}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

test('each state shows its banner, its chip, and a held Start, and a checked task shows none', async ({
  page,
  pwaFixture: fixture,
}) => {
  const board = await fixture.taskChecks('TSM', 'Standing states');
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    for (const [id, title, chip, rows, button] of [
      [board.fiveChanged, '5 rules have changed', '5 rules changed', 5, 'None of these affect it…'],
      [board.twoChanged, '2 rules have changed', '2 rules changed', 2, 'None of these affect it…'],
      [
        board.editedAndChanged,
        '2 rules have changed',
        '2 rules changed',
        2,
        'It still fits the rules…',
      ],
      [
        board.edited,
        'Edited since its check',
        'Edited since its check',
        0,
        'It still fits the rules…',
      ],
      [board.neverChecked, 'Never checked against the rules', 'Not checked', 0, undefined],
    ] as const) {
      await open(page, fixture, id);
      const banner = bannerOf(page, title);
      await expect(banner).toBeVisible();
      await expect(rulesOf(page).getByRole('button')).toHaveCount(rows);
      await expect(page.locator('header').getByText(chip, { exact: true })).toBeVisible();
      await expect(startOf(page)).toHaveAttribute('aria-disabled', 'true');
      await (button === undefined
        ? expect(banner.getByRole('button')).toHaveCount(0)
        : expect(banner.getByRole('button', { exact: true, name: button })).toBeVisible());
      expect(await sideways(page)).toBe(0);
    }
    for (const id of [board.current, board.withException]) {
      await open(page, fixture, id);
      await expect(startOf(page)).not.toHaveAttribute('aria-disabled');
      await expect(page.getByText(/^(Not checked|\d rules? changed|Edited since)/u)).toHaveCount(0);
    }
  }
  // The task that departs from one rule relies on the other alone; one never checked has no facts.
  const facts = page.getByRole('region', { exact: true, name: 'Guidance' });
  await expect(facts.getByText('1 rule', { exact: true })).toBeVisible();
  await open(page, fixture, board.neverChecked);
  await expect(page.getByRole('region', { exact: true, name: 'Record' })).toBeVisible();
  await expect(facts).toHaveCount(0);
  await page.setViewportSize(PHONE);
  await open(page, fixture, board.fiveChanged, '?tab=details');
  await expect(facts.getByText('2 rules', { exact: true })).toBeVisible();
});

test('by keyboard, a held Start says why, and leads from another tab to the banner without starting', async ({
  page,
  pwaFixture: fixture,
}) => {
  const board = await fixture.taskChecks('TSB', 'Standing keyboard');
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, board.twoChanged, '?tab=timeline');
  const start = startOf(page);
  await start.focus();
  await expect(start).toBeFocused();
  await expect(start).toHaveAccessibleDescription(
    'Start is held: 2 rules have changed since this task was checked.',
  );
  await page.keyboard.press('Enter');
  const banner = bannerOf(page, '2 rules have changed');
  await expect(banner).toBeFocused();
  await expect(banner).toHaveCSS('outline-style', 'solid');
  await expect(page.getByRole('tab', { name: 'Work' })).toHaveAttribute('aria-selected', 'true');
  // From the banner, Tab reaches the first rule.
  await page.keyboard.press('Tab');
  await expect(rulesOf(page).getByRole('button').first()).toBeFocused();
  // On the Work tab itself a click leads there too, and rings it until focus moves on.
  await pressHeld(start);
  await expect(banner).toBeFocused();
  await expect(banner).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Tab');
  await expect(banner).toHaveCSS('outline-style', 'none');
  expect(await fixture.status(board.twoChanged)).toBe('ready');
});

test('a held Start in the inspector, on an Up next card, and in its preview opens the task at the banner', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { fiveChanged } = await fixture.taskChecks('TSC', 'Standing elsewhere');
  const title = 'Import a CSV of orders';
  const banner = bannerOf(page, '5 rules have changed');

  await page.setViewportSize({ height: 900, width: 1536 });
  await page.goto(`${fixture.origin}/p/TSC/tasks`);
  await page.getByRole('button', { exact: true, name: title }).click();
  const inspector = page.getByRole('complementary', { name: title });
  await expect(inspector.getByText('5 rules changed', { exact: true })).toBeVisible();
  await pressHeld(startOf(page));
  await expect(banner).toBeFocused();
  await page.goBack();
  await expect(inspector).toBeVisible();

  await page.setViewportSize(PHONE);
  await page.goto(`${fixture.origin}/p/TSC`);
  const start = page.getByRole('button', { name: `Start ${fiveChanged}` });
  await expect(start).toHaveAttribute('aria-disabled', 'true');
  await expect(start).toHaveAccessibleDescription(/^Start is held: 5 rules have changed/u);
  await pressHeld(start);
  await expect(banner).toBeFocused();

  await page.goto(`${fixture.origin}/p/TSC`);
  await page.getByRole('button', { exact: true, name: title }).click();
  const preview = page.getByRole('dialog', { name: title });
  await atRest(preview);
  await expect(preview.getByText('5 rules changed', { exact: true })).toBeVisible();
  await pressHeld(preview.getByRole('button', { name: `Start ${fiveChanged}` }));
  await expect(preview).toHaveCount(0);
  await expect(banner).toBeFocused();
  expect(await fixture.status(fiveChanged)).toBe('ready');
});

test('another state’s banner keeps the one place, and a held Start then says why in a Notice', async ({
  page,
  pwaFixture: fixture,
}) => {
  const board = await fixture.taskChecks('TSD', 'Standing yields');
  await page.setViewportSize(DESKTOP);
  await fixture.groom(board.twoChanged, 'needs_answers', 'Which sheet is the first one?');
  await fixture.blockOnYou(board.fiveChanged, 'Which orders count?');
  try {
    await open(page, fixture, board.twoChanged);
    await expect(bannerOf(page, 'Question')).toBeVisible();
    await expect(bannerOf(page, '2 rules have changed')).toHaveCount(0);
    await expect(page.locator('header').getByText('2 rules changed')).toBeVisible();
    await pressHeld(startOf(page));
    await expect(
      page.getByText('Start is held: 2 rules have changed since this task was checked.').last(),
    ).toBeVisible();

    await open(page, fixture, board.fiveChanged);
    await expect(bannerOf(page, 'Blocked on you')).toBeVisible();
    await expect(bannerOf(page, '5 rules have changed')).toHaveCount(0);
    await expect(page.locator('header').getByText('5 rules changed')).toBeVisible();

    // A task that waits offers Start in More alone, where the held row says why in place.
    await fixture.depend(board.neverChecked, [board.current]);
    await open(page, fixture, board.neverChecked);
    await expect(bannerOf(page, 'Never checked against the rules')).toBeVisible();
    await page.getByRole('button', { name: /^More actions for/u }).click();
    const row = page.getByRole('menuitem', { name: 'Start Held: not checked' });
    await expect(row).toHaveAttribute('aria-disabled', 'true');
    await pressHeld(row);
    expect(await fixture.status(board.neverChecked)).toBe('awaiting');
  } finally {
    await fixture.groom(board.twoChanged, 'groomed');
    await fixture.unblock(board.fiveChanged);
  }
});

for (const [device, viewport] of [
  ['phone', PHONE],
  ['desktop', DESKTOP],
] as const) {
  test(`on a ${device}, the last of five rules opens the sheet at its words, and closing returns to its row`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const key = device === 'phone' ? 'TSE' : 'TSF';
    const { fiveChanged } = await fixture.taskChecks(key, `Standing sheet ${device}`);
    await page.setViewportSize(viewport);
    await open(page, fixture, fiveChanged);
    const row = rulesOf(page).getByRole('button').last();
    await expect(row).toHaveAccessibleName(new RegExp(`^${LAST_RULE} New ${key}-g7`, 'u'));
    await row.click();
    const sheet = page.getByRole('dialog', { name: 'What changed' });
    await atRest(sheet);
    await expect(sheet.getByRole('heading', { name: LAST_RULE })).toBeFocused();
    await expect(sheet.getByRole('heading', { name: LAST_RULE })).toBeInViewport({ ratio: 1 });
    await expect(sheet.getByRole('list', { name: 'Marks' }).getByRole('listitem')).toHaveText([
      'Added',
      'Removed',
    ]);
    // A retired rule names the one that took over, and that one names it back.
    const items = sheet.locator('[data-sheet-item]');
    await expect(items).toHaveCount(5);
    await expect(items.nth(1)).toContainText(`(${key}-g6) took over from it.`);
    await expect(items.nth(3)).toContainText(
      `It takes over from “Read dates in the board’s zone” (${key}-g4).`,
    );
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(row).toBeFocused();
  });
}

test('clearing the check takes the reason, frees Start, and leaves focus on the page rather than on Start', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { edited } = await fixture.taskChecks('TSG', 'Standing cleared');
  await page.setViewportSize(PHONE);
  await open(page, fixture, edited);
  const banner = bannerOf(page, 'Edited since its check');
  await expect(banner).toContainText('The description has changed.');
  const button = banner.getByRole('button', { name: 'It still fits the rules…' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Clear this task to start?' });
  const commit = dialog.getByRole('button', { name: 'It still fits the rules' });
  await expect(commit).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(button).toBeFocused();

  await button.click();
  await page.keyboard.type('Only the order of the list moved.');
  await commit.click();
  await expect(dialog).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  await expect(startOf(page)).not.toHaveAttribute('aria-disabled');
  await expect(page.locator('main')).toBeFocused();
  expect(await fixture.standing(edited)).toStrictEqual({
    reason: 'Only the order of the list moved.',
    state: 'current',
  });
  expect(await fixture.status(edited)).toBe('ready');
});

test('a check refused because a rule and the text moved keeps the words, shows what moved, and can be sent again', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { twoChanged } = await fixture.taskChecks('TSH', 'Standing refused');
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, twoChanged);
  await bannerOf(page, '2 rules have changed')
    .getByRole('button', { name: 'None of these affect it…' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Clear this task to start?' });
  await dialog.getByRole('textbox').fill('A spreadsheet has no rows to skip.');
  await fixture.settleRule('TSH', 'Name the sheet that failed');
  await fixture.edit(twoChanged, { title: 'Import a spreadsheet or a sheet' });
  await dialog.getByRole('button', { name: 'None of these affect it' }).click();

  const moved = dialog.getByRole('list', { name: 'What moved' });
  await expect(moved.getByRole('listitem')).toHaveCount(2);
  await expect(moved).toContainText('Name the sheet that failed');
  await expect(moved.locator('[data-mark="added"]').last()).toContainText('or a sheet');
  await expect(dialog.getByRole('status')).toContainText('This moved while you were writing');
  await expect(dialog.getByRole('textbox')).toHaveValue('A spreadsheet has no rows to skip.');
  expect((await fixture.standing(twoChanged)).state).toBe('outdated');

  const again = dialog.getByRole('button', { name: 'It still fits the rules' });
  await expect(again).toBeFocused();
  await again.click();
  await expect(dialog).toHaveCount(0);
  expect(await fixture.standing(twoChanged)).toStrictEqual({
    reason: 'A spreadsheet has no rows to skip.',
    state: 'current',
  });
});

test('after a refusal, neither a held Enter nor a second press in half a second sends the new reading', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { twoChanged } = await fixture.taskChecks('TSL', 'Standing held key');
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, twoChanged);
  await page.getByRole('button', { name: 'None of these affect it…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Clear this task to start?' });
  const commit = dialog.getByRole('button', { name: 'None of these affect it' });
  const moved = dialog.getByRole('list', { name: 'What moved' });
  await dialog.getByRole('textbox').fill('Because.');
  await expect(commit).not.toHaveAttribute('aria-disabled');

  await fixture.settleRule('TSL', 'Settled while Enter was held');
  await commit.focus();
  // Playwright sends a repeat for each press of a key that is already down.
  await page.keyboard.down('Enter');
  await expect(moved).toContainText('Settled while Enter was held');
  await expect(async () => {
    await page.keyboard.down('Enter');
    await expect(commit).toBeFocused({ timeout: 50 });
  }).toPass({ intervals: [33] });
  for (let held = 0; held < 10; held += 1) {
    await page.keyboard.down('Enter');
  }
  await page.keyboard.up('Enter');
  await expect(moved).toBeVisible();
  expect((await fixture.standing(twoChanged)).state).toBe('outdated');

  await fixture.settleRule('TSL', 'Settled before two presses');
  await page.keyboard.press('Enter');
  await expect(moved).toContainText('Settled before two presses');
  await page.keyboard.press('Enter');
  await expect(commit).toBeFocused();
  expect((await fixture.standing(twoChanged)).state).toBe('outdated');

  // A press of its own, once the reading has been on screen, sends it.
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect((await fixture.standing(twoChanged)).state).toBe('current');
});

test('a title edited after the page loaded shows before the reason is sent, and the check covers it', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { edited } = await fixture.taskChecks('TSK', 'Standing edited under');
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, edited);
  const button = page.getByRole('button', { name: 'It still fits the rules…' });
  await expect(button).not.toHaveAttribute('aria-disabled');
  await fixture.edit(edited, { title: 'Say which rows were left out' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Clear this task to start?' });
  const moved = dialog.getByRole('list', { name: 'What moved' });
  await expect(moved.getByRole('listitem')).toHaveCount(1);
  await expect(moved.locator('[data-mark="added"]')).toContainText('left out');
  await expect(dialog.getByRole('status')).toContainText('Something moved since you last');
  await expect(page.locator('h1')).toHaveText('Say which rows were left out');
  await dialog.getByRole('textbox').fill('The new title says the same thing.');
  await dialog.getByRole('button', { name: 'It still fits the rules' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await fixture.standing(edited)).state).toBe('current');
});

test('offline, the way to clear the check is held and says why', async ({
  context,
  page,
  pwaFixture: fixture,
}) => {
  const { edited } = await fixture.taskChecks('TSI', 'Standing offline');
  await open(page, fixture, edited);
  const button = page.getByRole('button', { name: 'It still fits the rules…' });
  await expect(button).not.toHaveAttribute('aria-disabled');
  await button.focus();
  await context.setOffline(true);
  try {
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toBeFocused();
    await expect(button).toHaveAccessibleDescription(/^You’re offline/u);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally {
    await context.setOffline(false);
  }
});

test('at 200% text the banner, its rows, and the dialog wrap inside a phone and a desktop', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { fiveChanged } = await fixture.taskChecks('TSJ', 'Standing text');
  await setTextSize(page, 32);
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open(page, fixture, fiveChanged);
    const banner = bannerOf(page, '5 rules have changed');
    await expect(rulesOf(page).getByRole('button')).toHaveCount(5);
    expect(await sideways(page)).toBe(0);
    expect(await pastTheSides(banner)).toBe(0);
    // The age gives the heading its line rather than squeeze it a word at a time.
    const heading = banner.getByRole('heading', { name: '5 rules have changed' });
    expect((await boxOf(heading)).height).toBeLessThanOrEqual(2 * 44);
    const room = await boxOf(banner);
    const button = banner.getByRole('button', { name: 'None of these affect it…' });
    expect((await boxOf(button)).right).toBeLessThanOrEqual(room.right);
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Clear this task to start?' });
    expect(await pastTheSides(dialog)).toBe(0);
    const commit = dialog.getByRole('button', { name: 'None of these affect it' });
    await commit.scrollIntoViewIfNeeded();
    const box = await boxOf(dialog);
    expect((await boxOf(commit)).right).toBeLessThanOrEqual(box.right);
    expect((await boxOf(commit)).left).toBeGreaterThanOrEqual(box.left);
  }
});
