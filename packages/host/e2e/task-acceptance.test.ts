import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, boxOf, pastTheSides, recordPath, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * A rule that changes after a task has started (MMR-1110), over the real host:
 * the verbs it holds and the ways through them, the exception only the
 * operator grants, and the staged tasks a delivery names before its merge.
 * Which verb each state holds, and the words, are
 * src/server/task-standing.test.ts's; the check banner itself is
 * task-standing.test.ts's.
 */

test.use({ actionTimeout: 15_000 });

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1280 };
/** A link on the reason's first line, right under the rule's own. */
const LINKED = 'https://example.com/importer';
/** A page opened again may show what this browser last saved, until its next 10 s poll. */
const AFTER_A_POLL = { timeout: 15_000 };
const NEW_RULE = 'Name the board in every report';

const button = (page: Page, name: string) => page.getByRole('button', { exact: true, name });
/** A held control still takes a press; Playwright waits for it to be enabled unless forced. */
const pressHeld = (control: Locator) => control.click({ force: true });
const bannerOf = (page: Page, title: string) => page.getByRole('region', { name: title });

async function open(page: Page, fixture: PwaFixture, path: string) {
  await page.goto(`${fixture.origin}${path}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** Opens a task's More and answers its rows. */
async function more(page: Page) {
  await page.getByRole('button', { name: /^More actions/u }).click();
  const sheet = page.getByRole('dialog');
  return (name: RegExp) =>
    page.getByRole('menuitem', { name }).or(sheet.getByRole('button', { name }));
}

/** Clears the check of the task on the page, with a reason. */
async function clear(page: Page, words: string) {
  await button(page, `${words}…`).click();
  const dialog = page.getByRole('dialog', { name: /^Clear this task / });
  await dialog.getByRole('textbox').fill('Its work already does this.');
  await dialog.getByRole('button', { name: words }).click();
  await expect(dialog).toHaveCount(0);
}

/** How much of a link takes a press, down a line 10 in from its left edge. */
const pressable = (link: Locator) =>
  link.evaluate((element) => {
    element.scrollIntoView({ block: 'center' });
    const { bottom, left, top } = element.getBoundingClientRect();
    let taken = 0;
    for (let y = top; y < bottom; y += 0.5) {
      taken += document.elementFromPoint(left + 10, y) === element ? 0.5 : 0;
    }
    return { height: bottom - top, taken };
  });

test('a rule that changes during review holds Stage and Mark done, under the review’s own banner, until it is cleared', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { current } = await fixture.taskChecks('TPA', 'Acceptance held');
  await fixture.accept([current], 'under_review');
  await fixture.settleRule('TPA', NEW_RULE);
  const review = bannerOf(page, 'Submitted for review');
  const banner = bannerOf(page, '1 rule has changed');

  await page.setViewportSize(PHONE);
  await open(page, fixture, recordPath(current));
  await expect(banner).toContainText('Stage and Approve are held until this is checked');
  await pressHeld(button(page, 'Approve'));
  await expect(banner).toBeFocused();
  expect(await sideways(page)).toBe(0);
  const over = await boxOf(review);
  expect((await boxOf(banner)).y - (over.y + over.height)).toBeCloseTo(12, 0);
  const row = await more(page);
  await expect(row(/^Stage/u)).toContainText('Held: 1 rule changed');
  await page.keyboard.press('Escape');

  await page.setViewportSize(DESKTOP);
  await open(page, fixture, `${recordPath(current)}?tab=timeline`);
  for (const label of ['Stage', 'Mark done']) {
    await expect(button(page, label)).toHaveAccessibleDescription(
      `${label} is held: 1 rule has changed since this task was checked.`,
    );
  }
  await pressHeld(button(page, 'Mark done'));
  await expect(banner).toBeFocused();
  expect(await fixture.status(current)).toBe('under_review');

  await clear(page, 'This doesn’t affect it');
  await expect(banner).toHaveCount(0);
  await expect(review).toBeVisible();
  await button(page, 'Stage').click();
  await expect(page.locator('header').getByText('Staged', { exact: true })).toBeVisible();
  expect(await fixture.status(current)).toBe('staged');
});

test('an abandoned task cannot be reopened until its check is cleared, then can', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { edited, twoChanged } = await fixture.taskChecks('TPB', 'Acceptance reopened');
  await fixture.move('abandon', twoChanged);
  await fixture.move('abandon', edited);
  await page.setViewportSize(PHONE);
  await open(page, fixture, recordPath(twoChanged));
  await expect(bannerOf(page, '2 rules have changed')).toContainText('Reopen is held until');
  let row = await more(page);
  await expect(row(/^Reopen/u)).toContainText('Held: 2 rules changed');
  await page.keyboard.press('Escape');
  await clear(page, 'None of these affect it');
  row = await more(page);
  await row(/^Reopen/u).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
  await expect(page.locator('header').getByText('In progress', { exact: true })).toBeVisible();
  expect(await fixture.status(twoChanged)).toBe('in_progress');

  // An edit alone holds Reopen too, as it would hold a Start.
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, recordPath(edited));
  await expect(bannerOf(page, 'Edited since its check')).toContainText('Reopen is held until');
  await expect(button(page, 'Make an exception…')).toHaveCount(0);
});

test('an exception lets one task finish, a second one under the same rule stays held, and Details keeps the reason', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { current, withException } = await fixture.taskChecks('TPC', 'Acceptance excepted');
  await fixture.accept([current, withException], 'under_review');
  await fixture.settleRule('TPC', NEW_RULE);
  const dialog = page.getByRole('dialog', { name: 'Make an exception?' });
  const commit = dialog.getByRole('button', { name: 'Make an exception' });
  const facts = page.getByRole('region', { exact: true, name: 'Guidance' });

  await page.setViewportSize(PHONE);
  await open(page, fixture, recordPath(current));
  await button(page, 'Make an exception…').click();
  await atRest(dialog);
  await expect(dialog.getByRole('checkbox', { name: new RegExp(NEW_RULE, 'u') })).toBeChecked();
  await expect(commit).toBeDisabled();
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await dialog.getByRole('textbox').fill(`See ${LINKED}, which is read beside the board.`);

  // A rule settled while the reason is typed is shown, and is not ticked.
  const late = 'Date every report';
  await fixture.settleRule('TPC', late);
  await commit.click();
  await expect(dialog.getByRole('list', { name: 'What moved' })).toContainText(late);
  await expect(dialog.getByRole('checkbox', { name: new RegExp(late, 'u') })).not.toBeChecked();
  await expect(dialog).toContainText('The rules you leave unticked are recorded as fitting.');
  await expect(commit).toBeFocused();
  expect((await fixture.standing(current)).state).toBe('outdated');
  await commit.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('main')).toBeFocused();

  await page.getByRole('tab', { name: 'Details' }).click();
  await expect(facts.getByRole('link', { name: NEW_RULE })).toBeVisible();
  await expect(facts).toContainText('is read beside the board.');
  const excepted = facts.getByRole('link', { name: NEW_RULE });
  const named = facts.getByRole('link', { name: LINKED });
  expect((await pressable(excepted)).taken).toBeGreaterThanOrEqual(43.5);
  // The reason's own link keeps its whole line, over the target above it.
  const line = await pressable(named);
  expect(line.taken).toBeGreaterThanOrEqual(line.height - 0.5);
  await expect(facts).not.toContainText(late);

  await page.setViewportSize(DESKTOP);
  await open(page, fixture, recordPath(current));
  await expect(facts.getByRole('link', { name: NEW_RULE })).toBeVisible(AFTER_A_POLL);
  expect((await pressable(excepted)).taken).toBeGreaterThanOrEqual(35.5);
  await button(page, 'Mark done').click();
  await expect(page.locator('header').getByText('Done', { exact: true })).toBeVisible();
  expect(await fixture.status(current)).toBe('done');

  await open(page, fixture, recordPath(withException));
  await expect(bannerOf(page, '2 rules have changed')).toBeVisible();
  await expect(button(page, 'Mark done')).toHaveAttribute('aria-disabled', 'true');
  // With several rules none is ticked, so the dialog opens on the choice of them.
  await button(page, 'Make an exception…').click();
  await expect(dialog.getByRole('checkbox').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Make an exception…')).toBeFocused();
  // Its own exception, from another rule, still stands.
  await expect(facts.getByRole('link', { name: 'Import a file as one change' })).toBeVisible();
});

test('an exception granted elsewhere refuses the clear being written, is listed with its reason, and can then be sent with', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { edited } = await fixture.taskChecks('TPE', 'Acceptance elsewhere');
  const dialog = page.getByRole('dialog', { name: 'Clear this task to start?' });
  const commit = dialog.getByRole('button', { name: 'It still fits the rules' });
  const moved = dialog.getByRole('list', { name: 'What moved' });
  const { description, title } = await fixture.record(edited);
  /** Lets another session check the task over an edit that is taken back, so it still waits here. */
  const elsewhere = async (how: Parameters<PwaFixture['check']>[1]) => {
    await fixture.edit(edited, { title: 'Say which rows it skipped' });
    await fixture.check(edited, how);
    await fixture.edit(edited, { description: description ?? '', title });
  };
  await page.setViewportSize(PHONE);
  await open(page, fixture, recordPath(edited));
  await button(page, 'It still fits the rules…').click();
  await dialog.getByRole('textbox').fill('Only the order moved.');
  await expect(commit).not.toHaveAttribute('aria-disabled');

  await elsewhere({ except: { reason: 'The report has no board.', rule: 'TPE-g1' } });
  await commit.click();
  await expect(moved.getByRole('listitem')).toHaveCount(1);
  await expect(moved).toContainText('Import a file as one change');
  await expect(moved).toContainText('Exception granted');
  await expect(moved).toContainText('The report has no board.');
  expect((await fixture.standing(edited)).reason).toBe('The report has no board.');

  await expect(commit).toBeFocused();
  await elsewhere({ relies_on: ['TPE-g1'] });
  await commit.click();
  await expect(moved).toContainText('Exception ended');
  await expect(commit).toBeFocused();
  await commit.click();
  await expect(dialog).toHaveCount(0);
  expect(await fixture.standing(edited)).toStrictEqual({
    reason: 'Only the order moved.',
    state: 'current',
  });
});

test('a delivery names the staged tasks a rule has overtaken, leads to each, and keeps them in its journal once landed', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { current, withException } = await fixture.taskChecks('TPD', 'Acceptance delivered');
  const { id } = await fixture.delivery({
    agreement: 'Both import a file.',
    phase: 'TPD-2',
    tasks: [current, withException],
    title: 'Imports, first part',
  });
  await fixture.milestone(id);
  await fixture.accept([current, withException], 'staged');
  const banner = bannerOf(page, '2 staged tasks need a check');
  const path = `/p/TPD/${id.slice(id.indexOf('-') + 1)}`;

  await page.setViewportSize(DESKTOP);
  await open(page, fixture, path);
  await expect(page.getByText('Nothing in this run needs you.')).toBeVisible();
  await expect(banner).toHaveCount(0);

  const rule = await fixture.settleRule('TPD', NEW_RULE);
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await open(page, fixture, path);
    const rows = banner.getByRole('link');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('1 rule changed');
    await expect(banner.getByRole('button')).toHaveCount(0);
    expect(await sideways(page)).toBe(0);
    await rows.filter({ hasText: 'Undo an import' }).click();
    await expect(bannerOf(page, '1 rule has changed')).toContainText('Nothing is held.');
  }
  await clear(page, 'This doesn’t affect it');
  await page.goBack();
  await expect(bannerOf(page, '1 staged task needs a check')).toBeVisible();

  await fixture.land(id);
  await open(page, fixture, path);
  await expect(page.locator('header').getByText('Landed', { exact: true })).toBeVisible(
    AFTER_A_POLL,
  );
  await expect(page.getByRole('region', { name: /needs? a check$/u })).toHaveCount(0);
  await page.getByRole('tab', { name: /^Journal/u }).click();
  await expect(
    page.getByText(`rules no check covered: ${withException} (${rule} new)`).first(),
  ).toBeVisible();
});

test('why a task was sent back sits between its state’s banner and its check, and a long reason wraps on a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { current } = await fixture.taskChecks('TPR', 'Acceptance sent back');
  await fixture.startWith(current, { harness: 'codex', session: 'rework' });
  await fixture.move('submit', current);
  const path = `https://example.com/${'a-long-path-'.repeat(12)}`;
  await fixture.sendBack(current, `Two fixes:\n\n1. Cover the empty file.\n2. Follow ${path}`);
  await fixture.settleRule('TPR', NEW_RULE);

  const stack = ['Agent at work', 'Sent back', '1 rule has changed'];
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open(page, fixture, recordPath(current));
    const sentBack = bannerOf(page, 'Sent back');
    await expect(sentBack.getByRole('listitem')).toHaveCount(2);
    await expect(bannerOf(page, '1 rule has changed')).toBeVisible();
    const [agent, reason, check] = await Promise.all(
      stack.map((title) => boxOf(bannerOf(page, title))),
    );
    expect(reason!.top - agent!.bottom).toBeCloseTo(12, 0);
    expect(check!.top - reason!.bottom).toBeCloseTo(12, 0);
    expect(await sideways(page)).toBe(0);
    expect(await pastTheSides(sentBack)).toBe(0);
  }
});
