import { expect } from '@playwright/test';

import { boxOf, recordPath } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The state marks (DESIGN.md, State marks; MMR-940): every mark is 10px, the
 * ring with a centre keeps its centre dot, a delivery's member bar is 10
 * tall, and each family draws the contract's hex in both themes. jsdom has no
 * layout or cascade, so these are read in Chromium.
 */

/** The contract's family hexes, as Chromium computes them, per theme. */
const FAMILIES = {
  dark: {
    amber: 'rgb(252, 191, 77)',
    blue: 'rgb(127, 190, 243)',
    green: 'rgb(74, 156, 66)',
    grey: 'rgb(128, 124, 145)',
    red: 'rgb(246, 108, 109)',
    violet: 'rgb(175, 141, 230)',
  },
  light: {
    amber: 'rgb(181, 117, 0)',
    blue: 'rgb(29, 111, 182)',
    green: 'rgb(38, 87, 33)',
    grey: 'rgb(130, 127, 143)',
    red: 'rgb(176, 29, 40)',
    violet: 'rgb(109, 75, 184)',
  },
} as const;

/** Each family's token, as the map names it. */
const TOKENS = {
  amber: '--color-state-amber',
  blue: '--color-state-blue',
  green: '--color-state-green',
  grey: '--color-state-grey',
  red: '--color-state-red',
  violet: '--color-attention',
} as const;

let board: { review: string; delivery: string } | undefined;

/** A task under review, and a delivery whose members stand under review and in progress (a member finishes only when its delivery lands). */
async function seed(fixture: PwaFixture): Promise<{ review: string; delivery: string }> {
  if (board !== undefined) {
    return board;
  }
  await fixture.create({ key: 'SMK', name: 'State marks', type: 'project' });
  const work = await fixture.create({ parent: 'SMK', title: 'Marks', type: 'initiative' });
  const phase = await fixture.create({ parent: work.id, title: 'Draw them', type: 'phase' });
  const review = await fixture.create({ parent: phase.id, title: 'Review me', type: 'task' });
  await fixture.move('start', review.id);
  await fixture.move('submit', review.id);
  const reviewed = await fixture.create({ parent: phase.id, title: 'Reviewed', type: 'task' });
  const moving = await fixture.create({ parent: phase.id, title: 'Moving', type: 'task' });
  // The run takes its members before they move, as an agreed delivery does.
  const delivery = await fixture.delivery({
    phase: phase.id,
    tasks: [reviewed.id, moving.id],
    title: 'One run',
  });
  for (const verb of ['start', 'submit'] as const) {
    await fixture.move(verb, reviewed.id);
  }
  await fixture.move('start', moving.id);
  board = { delivery: delivery.id, review: review.id };
  return board;
}

test('a status word’s mark is 10 square, and Under review’s ring keeps its centre', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { review } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}${recordPath(review)}`);

  const word = page.locator('main header').getByText('Under review', { exact: true }).first();
  await expect(word).toBeVisible();
  const mark = page.locator('main header [data-slot="state-mark"]').first();
  await expect(mark).toHaveAttribute('data-shape', 'centre');
  const box = await boxOf(mark);
  expect(box.width).toBe(10);
  expect(box.height).toBe(10);
  // The 2.5 centre dot sits in the middle, at least 2 clear of the ring's 1.5 stroke.
  const centre = await boxOf(mark.locator('[data-part="centre"]'));
  expect(centre.width).toBeCloseTo(2.5, 1);
  expect(centre.x + centre.width / 2).toBeCloseTo(box.x + 5, 1);
  expect(centre.y + centre.height / 2).toBeCloseTo(box.y + 5, 1);
  expect(centre.x - (box.x + 1.5)).toBeGreaterThanOrEqual(2);
});

test('a delivery’s member bar is 10 tall, each segment its state’s pattern', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { delivery } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}${recordPath(delivery)}`);

  const bar = page.locator('[data-slot="run-strip"] [data-slot="segment-bar"]');
  await expect(bar).toBeVisible();
  expect((await boxOf(bar)).height).toBe(10);
  const segments = bar.locator('[data-slot="state-segment"]');
  await expect(segments).toHaveCount(2);
  await expect(segments.nth(0)).toHaveAttribute('data-shape', 'centre');
  await expect(segments.nth(1)).toHaveAttribute('data-shape', 'half');
  // The half's diagonal hatch draws as a gradient inside a 1.5 edge.
  const half = await segments.nth(1).evaluate((el) => {
    const style = getComputedStyle(el);
    return { edge: style.boxShadow, image: style.backgroundImage };
  });
  expect(half.image).toContain('repeating-linear-gradient');
  expect(half.edge).toContain('1.5px');
});

test('a delivery stopped on others draws amber bars and an amber time bar, and its card fits a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'SMO', name: 'Stopped on others', type: 'project' });
  const work = await fixture.create({ parent: 'SMO', title: 'Runs', type: 'initiative' });
  const phase = await fixture.create({ parent: work.id, title: 'Import', type: 'phase' });
  const member = await fixture.create({ parent: phase.id, title: 'Load it', type: 'task' });
  const delivery = await fixture.delivery({
    phase: phase.id,
    tasks: [member.id],
    time_cap_minutes: 240,
    title: 'Import pipeline',
  });
  // Only a stop on you joins the Needs you list, so this one leaves nothing for the other suites.
  await fixture.stopDelivery({ id: delivery.id, on: 'others', reason: 'The vendor is down' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ height: 844, width: 390 });
  const { amber } = FAMILIES.dark;

  await page.goto(`${fixture.origin}${recordPath(delivery.id)}`);
  const banner = page.getByRole('region', { name: 'Waiting on others' });
  await expect(banner).toBeVisible();
  for (const mark of [
    page.locator('main header [data-slot="state-mark"]').first(),
    banner.locator('[data-slot="state-mark"]'),
  ]) {
    await expect(mark).toHaveAttribute('data-shape', 'bars');
    await expect(mark).toHaveCSS('color', amber);
  }
  await expect(page.locator('[data-slot="time-bar"] > div')).toHaveCSS('background-color', amber);

  // The phase's card leads with the same mark and word, the ID beside it on one line.
  await page.goto(`${fixture.origin}${recordPath(phase.id)}?tab=deliveries`);
  const card = page.getByRole('link', { name: /Import pipeline/ });
  await expect(card.locator('[data-slot="state-mark"]').first()).toHaveCSS('color', amber);
  const word = await boxOf(card.getByText('Waiting on others', { exact: true }));
  const id = await boxOf(card.getByText(delivery.id, { exact: true }));
  expect(id.x).toBeGreaterThan(word.x + word.width);
  expect(Math.abs(id.y + id.height / 2 - (word.y + word.height / 2))).toBeLessThanOrEqual(1);
});

for (const scheme of ['dark', 'light'] as const) {
  test(`every state family draws the contract’s hex, ${scheme}`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const { review } = await seed(fixture);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`${fixture.origin}${recordPath(review)}`);

    // The Under review mark on the page draws in green.
    const mark = page.locator('main header [data-slot="state-mark"]').first();
    await expect(mark).toHaveAttribute('data-family', 'green');
    await expect(mark).toHaveCSS('color', FAMILIES[scheme].green);

    // Every family's token, as a mark's colour resolves it under this theme.
    const drawn = await page.evaluate((tokens) => {
      const probe = document.createElement('span');
      document.body.append(probe);
      const colors = Object.fromEntries(
        Object.entries(tokens).map(([family, token]) => {
          probe.style.color = `var(${token})`;
          return [family, getComputedStyle(probe).color];
        }),
      );
      probe.remove();
      return colors;
    }, TOKENS);
    expect(drawn).toStrictEqual(FAMILIES[scheme]);
  });
}

test('a history row’s amber half stands still', async ({ page, pwaFixture: fixture }) => {
  const { review } = await seed(fixture);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}${recordPath(review)}`);
  await page.getByRole('tab', { name: /^Timeline/ }).click();

  // The task was started, then submitted: its Started row is history.
  const started = page
    .getByRole('tabpanel')
    .locator('[data-slot="state-mark"][data-shape="half"][data-family="amber"]')
    .first();
  await expect(started).toBeVisible();
  await expect(started).toHaveCSS('animation-name', 'none');
});

test('a live amber half keeps its full colour through the pulse, so it holds 3:1 in light', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}/p/SMK/tasks`);

  // The live In progress mark pulses; freeze it at the pulse's midpoint and read its opacity.
  const live = page
    .locator('[data-slot="state-mark"][data-shape="half"][data-family="amber"]')
    .first();
  await expect(live).toHaveCSS('animation-name', 'pulse-dot');
  const opacity = await live.evaluate((el) => {
    const [pulse] = el.getAnimations();
    const duration = Number(pulse?.effect?.getComputedTiming().duration ?? 0);
    pulse?.pause();
    if (pulse !== undefined) {
      pulse.currentTime = duration / 2;
    }
    return Number.parseFloat(getComputedStyle(el).opacity);
  });
  // Light amber holds 3.21:1 at full opacity on its faintest surface; any fade takes it under 3:1.
  expect(opacity).toBe(1);
});
