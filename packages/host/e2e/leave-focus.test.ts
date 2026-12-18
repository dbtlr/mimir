import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { shot } from './helpers';
import { test } from './pwa-worker';

/*
 * The console's one rule for where focus goes when the control holding it
 * leaves (ADR 0019, MMR-788), proved after a real unmount in Chromium on the
 * navigation drawer's Needs you slot: a poll of the review report drops a card's row or
 * See all while it holds focus. The choice of landing is proved in
 * src/test/leave-focus.test.tsx; this suite proves focus reaches it.
 */

test.use({ actionTimeout: 15_000 });

/** Where a run that asks for screenshots of the landings saves them. */
const SHOTS = process.env.LEAVE_FOCUS_SHOTS;

/** One review poll (POLL_MS) and the page's settle, with room for a loaded host. */
const AFTER_POLL = { timeout: 30_000 };

const TITLES = [
  'Approve the staging cut',
  'Choose the backup region',
  'Pick the retention window',
  'Sign off the migration plan',
  'Unblock the release train',
];

/** The slot in the navigation drawer, where it shows below 1024 (ADR 0013, MMR-804). */
const slotOf = (page: Page) => page.getByRole('dialog').getByRole('group', { name: /^Needs you/ });

/** The titles of the rows the slot shows, in order. */
async function shownTitles(slot: Locator): Promise<string[]> {
  const rows = await slot.locator('[data-row-id]').allInnerTexts();
  return rows.map((text) => TITLES.find((title) => text.includes(title)) ?? text);
}

const rowLink = (slot: Locator, title: string) =>
  slot.getByRole('link', { name: new RegExp(title) });

test('focus on a Needs you row or See all that a poll drops moves on by the one rule', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LVF', name: 'Leave focus', type: 'project' });
  const initiative = await fixture.create({ parent: 'LVF', title: 'Launch', type: 'initiative' });
  const ids = new Map<string, string>();
  for (const title of TITLES) {
    // oxlint-disable-next-line no-await-in-loop -- each card is filed in order
    const { id } = await fixture.create({ parent: initiative.id, title, type: 'task' });
    ids.set(title, id);
    // oxlint-disable-next-line no-await-in-loop -- each card is filed in order
    await fixture.blockOnYou(id, 'Needs your call');
  }
  const lift = async (title: string) => {
    const id = ids.get(title);
    if (id !== undefined) {
      ids.delete(title);
      await fixture.unblock(id);
    }
  };
  try {
    await page.setViewportSize({ height: 900, width: 900 });
    await page.goto(`${fixture.origin}/p/LVF/tasks`);
    // From the keyboard, as the operator this rule serves: focus rings show only for keyboard use.
    await page.getByRole('button', { name: 'Open project menu' }).focus();
    await page.keyboard.press('Enter');
    const slot = slotOf(page);
    const heading = slot.locator('[data-row-list-heading]');
    await expect(slot.getByRole('link', { name: /^See all 5/ })).toBeVisible();

    // The last shown row leaves and a hidden card moves up into its place: that row takes focus.
    const before = await shownTitles(slot);
    expect(before).toHaveLength(3);
    const third = before[2] ?? '';
    await rowLink(slot, third).focus();
    await lift(third);
    const seeAll = slot.getByRole('link', { name: /^See all 4/ });
    await expect(seeAll).toBeVisible(AFTER_POLL);
    const movedUp = (await shownTitles(slot))[2] ?? '';
    expect(before).not.toContain(movedUp);
    await expect(rowLink(slot, movedUp)).toBeFocused();

    // See all leaves once the cards fit: focus goes to the slot's head.
    const shown = await shownTitles(slot);
    expect(shown).toHaveLength(3);
    const hidden = TITLES.find((title) => !shown.includes(title)) ?? '';
    await seeAll.focus();
    await lift(hidden);
    await expect(heading).toBeFocused(AFTER_POLL);
    await shot(page, SHOTS, 'needs-you-head-focused-900-light');

    // A row that leaves hands focus to the row after it.
    const [first, second] = await shownTitles(slot);
    await rowLink(slot, first ?? '').focus();
    await lift(first ?? '');
    await expect(rowLink(slot, second ?? '')).toBeFocused(AFTER_POLL);

    // The last row that leaves hands focus to the slot's head.
    const remaining = await shownTitles(slot);
    expect(remaining).toHaveLength(2);
    const last = remaining.at(-1) ?? '';
    await page.emulateMedia({ colorScheme: 'dark' });
    await rowLink(slot, last).focus();
    await lift(last);
    await expect(slot.locator('[data-row-id]')).toHaveCount(1, AFTER_POLL);
    await expect(heading).toBeFocused();
    await shot(page, SHOTS, 'needs-you-head-focused-900-dark');

    // The last card leaves with the slot itself while its head holds focus: focus goes to the
    // next control Tab would reach past the slot.
    const only = (await shownTitles(slot))[0] ?? '';
    const link = rowLink(slot, only);
    await link.focus();
    await page.keyboard.press('Tab');
    const next = await page.evaluate(() => document.activeElement?.outerHTML ?? '');
    await heading.focus();
    await lift(only);
    await expect(slot).toHaveCount(0, AFTER_POLL);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.outerHTML ?? ''))
      .toBe(next);
  } finally {
    // A Map keeps iterating correctly while `lift` deletes the entry it is on.
    for (const title of ids.keys()) {
      // oxlint-disable-next-line no-await-in-loop -- leave the shared host as it was found
      await lift(title);
    }
  }
});
