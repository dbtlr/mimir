import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * A record's trail (ADR 0019, MMR-726, MMR-934, MMR-1010): below 1024 it is
 * one line of ancestors. On desktop the whole trail shows whenever it fits,
 * whatever width the page loaded or resized at; a middle step folds into "…"
 * only once the line runs out of room. On a phone the middle steps always fold.
 */

test.use({ actionTimeout: 15_000 });

const PROJECT = 'Operations platform migration and observability overhaul';

type Board = { fits: string; overflows: string };

let board: Board | undefined;

/**
 * TRL: a task whose three-step trail fits a 780 page, and one whose long
 * middle and parent names cannot share the line.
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
  board = { fits: fits.id, overflows: overflows.id };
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
