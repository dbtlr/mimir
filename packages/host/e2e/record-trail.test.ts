import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * A record's trail: below 1024 it is
 * one line of ancestors. On desktop the whole trail shows whenever it fits,
 * whatever width the page loaded or resized at; a middle step folds into "…"
 * only once the line runs out of room. On a phone the middle steps always fold.
 */

test.use({ actionTimeout: 15_000 });

const PROJECT = 'Operations platform migration and observability overhaul';

type Board = {
  between: string;
  fits: string;
  moves: string;
  overflows: string;
  /** The phase above the task that fits, and the initiative above that. */
  steps: { above: string; fits: string };
};

let board: Board | undefined;

/**
 * TRL: a task whose three-step trail fits a 780 page, one whose long middle and
 * parent names cannot share the line at any width, one that needs more than 780
 * and less than 900, and one to move between the first two's phases.
 */
async function seed(fixture: PwaFixture): Promise<Board> {
  if (board !== undefined) {
    return board;
  }
  await fixture.create({ key: 'TRL', name: PROJECT, type: 'project' });
  const usability = await fixture.create({
    parent: 'TRL',
    title: 'Console usability',
    type: 'initiative',
  });
  const readability = await fixture.create({
    parent: usability.id,
    title: 'Console readability',
    type: 'phase',
  });
  const fits = await fixture.create({
    parent: readability.id,
    title: 'Feed rows keep one rhythm',
    type: 'task',
  });
  const workflows = await fixture.create({
    parent: 'TRL',
    title: 'Console usability, navigation, and operator workflows on every surface',
    type: 'initiative',
  });
  const feed = await fixture.create({
    parent: workflows.id,
    title: 'Console readability: one feed system for phone and desktop',
    type: 'phase',
  });
  const overflows = await fixture.create({
    parent: feed.id,
    title: 'Feed cards share one header',
    type: 'task',
  });
  const triage = await fixture.create({ parent: 'TRL', title: 'Bug triage', type: 'initiative' });
  const reports = await fixture.create({
    parent: triage.id,
    title: 'Crash reports: every device and system version we ship',
    type: 'phase',
  });
  const between = await fixture.create({
    parent: reports.id,
    title: 'Group crashes by cause',
    type: 'task',
  });
  const moves = await fixture.create({
    parent: feed.id,
    title: 'Feed rows move house',
    type: 'task',
  });
  const steps = { above: usability.id, fits: readability.id };
  board = { between: between.id, fits: fits.id, moves: moves.id, overflows: overflows.id, steps };
  return board;
}

const taskPath = (id: string) => `/p/TRL/${id.split('-')[1] ?? ''}`;

const trailOf = (page: Page) => page.getByRole('navigation', { name: 'Ancestors' });

/** The trail shows every step, in order, with no "…". */
async function expectWhole(page: Page, steps: readonly string[]) {
  const trail = trailOf(page);
  await expect(trail.getByRole('link')).toHaveText([...steps]);
  await expect(trail.getByRole('button', { name: /^Show \d+ more ancestor/ })).toHaveCount(0);
  expect(await sideways(page)).toBe(0);
}

const FEED_PHASE = 'Console readability: one feed system for phone and desktop';

/** The trail shows its project and parent alone, whole enough to read, with "…" between them. */
async function expectFolded(page: Page, parent: string) {
  const trail = trailOf(page);
  await expect(trail.getByRole('button', { name: 'Show 1 more ancestor' })).toBeVisible();
  await expect(trail.getByRole('link')).toHaveText([PROJECT, parent]);
  expect(await sideways(page)).toBe(0);
}

/** Resize to `width` and wait until the trail has its new room. */
async function resizeTo(page: Page, width: number) {
  const trail = trailOf(page);
  const before = await trail.evaluate((el) => el.clientWidth);
  await page.setViewportSize({ height: 900, width });
  await expect.poll(() => trail.evaluate((el) => el.clientWidth)).not.toBe(before);
}

/** Give the open task another parent through More › Edit. */
async function moveTo(page: Page, parent: string) {
  await page.getByRole('button', { name: /^More actions for/u }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit task' });
  await sheet.getByRole('button', { name: /^Parent/ }).click();
  await page.getByRole('option', { name: new RegExp(`${parent}$`, 'u') }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(trailOf(page).getByRole('link', { exact: true, name: parent })).toBeVisible();
}

const SHORT = [PROJECT, 'Console usability', 'Console readability'] as const;

/**
 * A cold load: the page lays out in the fallback face and the web font swaps
 * in later, so the trail's first measurement sees other step widths than it
 * ends with.
 */
async function slowFonts(page: Page) {
  await page.route('**/*.woff2', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
}

test('a three-step trail that fits a 780 page shows whole on load, on reload, and back from 900', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { fits } = await seed(fixture);
  await slowFonts(page);
  await page.setViewportSize({ height: 900, width: 780 });
  await page.goto(`${fixture.origin}${taskPath(fits)}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Feed rows keep one rhythm');
  await page.evaluate(() => document.fonts.ready);
  await expectWhole(page, SHORT);

  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Feed rows keep one rhythm');
  await expectWhole(page, SHORT);

  await page.setViewportSize({ height: 900, width: 900 });
  await expectWhole(page, SHORT);
  await page.setViewportSize({ height: 900, width: 780 });
  await expectWhole(page, SHORT);
});

test('a trail that cannot fit folds its middle step, and the keyboard opens it', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { overflows } = await seed(fixture);
  await slowFonts(page);
  await page.setViewportSize({ height: 900, width: 780 });
  await page.goto(`${fixture.origin}${taskPath(overflows)}`);
  await page.evaluate(() => document.fonts.ready);
  const trail = trailOf(page);
  const more = trail.getByRole('button', { name: 'Show 1 more ancestor' });
  await expect(more).toBeVisible();
  await expect(trail.getByRole('link')).toHaveText([
    PROJECT,
    'Console readability: one feed system for phone and desktop',
  ]);
  expect(await sideways(page)).toBe(0);

  await trail.getByRole('link', { name: PROJECT }).focus();
  await page.keyboard.press('Tab');
  await expect(more).toBeFocused();

  // A new font subset can load while the trail is still folded.
  await page.evaluate(() => {
    document.fonts.dispatchEvent(new Event('loadingdone'));
  });
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(trail.getByRole('link')).toHaveText([
    PROJECT,
    'Console usability, navigation, and operator workflows on every surface',
    'Console readability: one feed system for phone and desktop',
  ]);
  expect(await sideways(page)).toBe(0);
  // The button that held the focus is gone, so the first step it showed takes it.
  await expect(
    trail.getByRole('link', {
      name: 'Console usability, navigation, and operator workflows on every surface',
    }),
  ).toBeFocused();
});

test('a folded trail measures again as the page widens, and unfolds only once every step fits', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { between, overflows } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 780 });
  await page.goto(`${fixture.origin}${taskPath(overflows)}`);
  await page.evaluate(() => document.fonts.ready);
  await expectFolded(page, FEED_PHASE);
  for (const width of [785, 820]) {
    await resizeTo(page, width);
    await expectFolded(page, FEED_PHASE);
  }

  await page.setViewportSize({ height: 900, width: 780 });
  await page.goto(`${fixture.origin}${taskPath(between)}`);
  await page.evaluate(() => document.fonts.ready);
  const reports = 'Crash reports: every device and system version we ship';
  await expectFolded(page, reports);
  await trailOf(page).getByRole('button').focus();
  await resizeTo(page, 900);
  await expectWhole(page, [PROJECT, 'Bug triage', reports]);
  // The fold's button goes with the fold, and hands the focus to the step it stood for.
  await expect(trailOf(page).getByRole('link', { name: 'Bug triage' })).toBeFocused();
  // Folding again takes that step away, and hands the focus back.
  await resizeTo(page, 780);
  await expectFolded(page, reports);
  await expect(trailOf(page).getByRole('button')).toBeFocused();
});

test('a trail measures again when its record moves to another parent', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { moves } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 780 });
  await page.goto(`${fixture.origin}${taskPath(moves)}`);
  await page.evaluate(() => document.fonts.ready);
  await expectFolded(page, FEED_PHASE);
  await moveTo(page, 'Console readability');
  await expectWhole(page, SHORT);
  await moveTo(page, FEED_PHASE);
  await expectFolded(page, FEED_PHASE);
});

/** Another session moves the record, and the operator comes back to the tab, which reads the tree again. */
async function movedElsewhere(page: Page, move: Promise<void>, steps: readonly string[]) {
  await move;
  await expect(async () => {
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    });
    await expect(trailOf(page).getByRole('link')).toHaveText([...steps], { timeout: 500 });
  }).toPass({ timeout: 15_000 });
}

test('focus on a trail step stays in the trail when an agent moves the record', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { between, steps } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 900 });
  await page.goto(`${fixture.origin}${taskPath(between)}`);
  const step = (name: string) => trailOf(page).getByRole('link', { exact: true, name });
  await step('Bug triage').focus();
  await movedElsewhere(page, fixture.reparent(between, steps.fits), SHORT);
  await expect(step('Console usability')).toBeFocused();

  // Moved up a level, the focused step is the parent now.
  await movedElsewhere(page, fixture.reparent(between, steps.above), [
    PROJECT,
    'Console usability',
  ]);
  await expect(step('Console usability')).toBeFocused();
});

test('a phone folds the middle step and a wide desktop page shows the whole trail', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { fits } = await seed(fixture);
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto(`${fixture.origin}${taskPath(fits)}`);
  const trail = trailOf(page);
  await expect(trail.getByRole('button', { name: 'Show 1 more ancestor' })).toBeVisible();
  await expect(trail.getByRole('link')).toHaveText([PROJECT, 'Console readability']);

  await page.setViewportSize({ height: 900, width: 1023 });
  await expectWhole(page, SHORT);
});
