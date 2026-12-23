import { expect } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

import { shot, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Work keeps a task it knows needs you on its Needs you card while the review
 * read, which carries the card's details, is on its way or has failed
 * (MMR-992): a line Skeleton 12 tall in the detail's 20 line, Open with the
 * task's ID, and after a failure one line over the cards whose Try again hits
 * 44 tall on a phone and 36 from 768, 16 and 12 above the cards. The fixture
 * host always answers, so the suite holds or fails the page's review read.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.WORKFLOW_SHOTS;

type ReviewMode = 'hold' | 'fail' | 'pass';

/** The review read's argument as a URL carries it: the time zone alone, which no other read on Work sends. */
const REVIEW_PAYLOAD = '"k":["timeZone"]';

/**
 * Take charge of the page's review read: held until the mode changes, aborted
 * as a dropped connection, or sent on to the host. Every other read goes on.
 */
async function controlReview(page: Page): Promise<(mode: ReviewMode) => Promise<void>> {
  let mode: ReviewMode = 'hold';
  let held: Route[] = [];
  const settle = async (route: Route) => {
    await (mode === 'fail' ? route.abort('connectionreset') : route.continue());
  };
  await page.route('**/_serverFn/**', async (route) => {
    const payload = new URL(route.request().url()).searchParams.get('payload') ?? '';
    if (route.request().method() !== 'GET' || !payload.includes(REVIEW_PAYLOAD)) {
      await route.continue();
      return;
    }
    if (mode === 'hold') {
      held.push(route);
      return;
    }
    await settle(route);
  });
  return async (next) => {
    mode = next;
    if (next === 'hold') {
      return;
    }
    const waiting = held;
    held = [];
    for (const route of waiting) {
      await settle(route);
    }
  };
}

/** The 20 line and 12 bar of a card's loading detail, and its Open's height. */
async function loadingGeometry(card: ReturnType<Page['locator']>) {
  const line = await card.locator('[data-slot="feed-card-detail-loading"]').boundingBox();
  const bar = await card.locator('[data-slot="skeleton"]').boundingBox();
  const open = await card.locator('[data-slot="feed-card-action"] a').boundingBox();
  return { bar: bar?.height, line: line?.height, open: open?.height };
}

/** How tall Try again's press area is: the rows above and below its centre that still hit it. */
async function retryHitHeight(page: Page): Promise<number> {
  return page.getByRole('button', { name: 'Try again' }).evaluate((button) => {
    const box = button.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const centre = box.top + box.height / 2;
    const hits = (y: number) => button.contains(document.elementFromPoint(x, y));
    let up = 0;
    while (hits(centre - up - 1)) {
      up += 1;
    }
    let down = 0;
    while (hits(centre + down + 1)) {
      down += 1;
    }
    return up + down + 1;
  });
}

for (const view of [
  { gap: 12, hit: 36, name: '1024-light', scheme: 'light', size: { height: 768, width: 1024 } },
  { gap: 16, hit: 44, name: '390-dark', scheme: 'dark', size: { height: 844, width: 390 } },
] as const) {
  test(`Work keeps known blocked tasks on their cards while their details load and fail, at ${view.name}`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const key = view.name === '1024-light' ? 'WKD' : 'WKP';
    await fixture.create({ key, name: 'Known tasks', type: 'project' });
    const initiative = await fixture.create({ parent: key, title: 'Receipts', type: 'initiative' });
    const ids: string[] = [];
    for (const title of ['Integrate App Store receipts', 'Rotate the signing key']) {
      const { id } = await fixture.create({
        groomed: true,
        parent: initiative.id,
        title,
        type: 'task',
      });
      ids.push(id);
      await fixture.blockOnYou(id, 'Approve the account.');
    }
    try {
      await page.emulateMedia({ colorScheme: view.scheme });
      await page.setViewportSize(view.size);
      const review = await controlReview(page);
      await page.goto(`${fixture.origin}/p/${key}`);

      const needs = page.getByRole('main').getByRole('region', { name: /^Needs you/ });
      // The current card: on a phone the next one peeks, out of the accessibility tree.
      const card = needs.locator('[data-current] [data-slot="feed-card"]');

      // Loading: the card, its 12 bar in a 20 line, and Open, 36 from 768 and 44 on a phone.
      await expect(card.locator('[data-slot="feed-card-detail-loading"]')).toBeVisible();
      await expect(
        card
          .locator('[data-slot="feed-card-action"]')
          .getByRole('link', { name: /^Open [A-Z]+-\d+$/u }),
      ).toBeVisible();
      expect(await loadingGeometry(card)).toStrictEqual({
        bar: 12,
        line: 20,
        open: view.hit,
      });
      expect(await sideways(page)).toBe(0);
      await shot(page, SHOTS, `known-loading-${view.name}`);

      // Failed: one line over both cards, Try again's press area, and the gap to the cards.
      await review('fail');
      const notice = needs.locator('[data-slot="deck-notice"]');
      await expect(notice).toHaveText(/Couldn’t load task details\.\s*Try again/u, {
        timeout: 20_000,
      });
      await expect(needs.getByRole('button', { name: 'Try again' })).toHaveCount(1);
      await expect(card).toContainText('Open the task to see why it’s blocked.');
      expect(await retryHitHeight(page)).toBeGreaterThanOrEqual(view.hit);
      const below = await notice.boundingBox();
      const top = await card.boundingBox();
      expect(Math.round((top?.y ?? 0) - ((below?.y ?? 0) + (below?.height ?? 0)))).toBe(view.gap);
      expect(await sideways(page)).toBe(0);
      await shot(page, SHOTS, `known-failed-${view.name}`);

      // Try again by keyboard: the details land and focus rests on the current card.
      await review('pass');
      await needs.getByRole('button', { name: 'Try again' }).focus();
      await page.keyboard.press('Enter');
      await expect(card).toContainText('Approve the account.');
      await expect(notice).toHaveCount(0);
      await expect(card.getByRole('button', { name: /^Reply to / })).toBeVisible();
      await expect(page.locator(':focus')).toHaveAttribute('data-slot', 'feed-card-target');
    } finally {
      // A task left needing you would rename Home's switcher for the suites that follow.
      for (const id of ids) {
        await fixture.unblock(id);
      }
    }
  });
}

/** File a project whose one task is blocked on you, and answer the task's ID. */
async function blockedProject(fixture: PwaFixture, key: string): Promise<string> {
  await fixture.create({ key, name: 'Known tasks', type: 'project' });
  const initiative = await fixture.create({ parent: key, title: 'Receipts', type: 'initiative' });
  const { id } = await fixture.create({
    groomed: true,
    parent: initiative.id,
    title: 'Integrate App Store receipts',
    type: 'task',
  });
  await fixture.blockOnYou(id, 'Approve the account.');
  return id;
}

test('Work says a known card’s details are unavailable once the connection drops mid-read', async ({
  page,
  pwaFixture: fixture,
}) => {
  const id = await blockedProject(fixture, 'WKO');
  try {
    await page.setViewportSize({ height: 768, width: 1024 });
    const review = await controlReview(page);
    await page.goto(`${fixture.origin}/p/WKO`);
    const needs = page.getByRole('main').getByRole('region', { name: /^Needs you/ });
    const card = needs.locator('[data-current] [data-slot="feed-card"]');
    await expect(card.locator('[data-slot="feed-card-detail-loading"]')).toBeVisible();

    // The connection drops and the held read fails; its retry waits for the network.
    await page.context().setOffline(true);
    await review('fail');
    const notice = needs.locator('[data-slot="deck-notice"]');
    await expect(notice).toHaveText(/Couldn’t load task details\.\s*Try again/u, {
      timeout: 20_000,
    });
    await expect(needs.getByRole('button', { name: 'Try again' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(card).toContainText('Open the task to see why it’s blocked.');
    await expect(card.locator('[data-slot="feed-card-detail-loading"]')).toHaveCount(0);
    await expect(
      card.locator('[data-slot="feed-card-action"]').getByRole('link', { name: `Open ${id}` }),
    ).toBeVisible();

    // Back online, the waiting read goes on and the details land.
    await review('pass');
    await page.context().setOffline(false);
    await expect(card).toContainText('Approve the account.', { timeout: 20_000 });
    await expect(notice).toHaveCount(0);
  } finally {
    await page.context().setOffline(false);
    await fixture.unblock(id);
  }
});

test('Work says a known card’s details are unavailable once the task left and the work read failed to refresh', async ({
  page,
  pwaFixture: fixture,
}) => {
  const id = await blockedProject(fixture, 'WKF');
  let unblocked = false;
  try {
    await page.setViewportSize({ height: 768, width: 1024 });
    const review = await controlReview(page);
    await review('pass');
    await page.goto(`${fixture.origin}/p/WKF`);
    const needs = page.getByRole('main').getByRole('region', { name: /^Needs you/ });
    const card = needs.locator('[data-current] [data-slot="feed-card"]');
    await expect(card).toContainText('Approve the account.');

    // The task leaves Needs you; the review read's next poll brings that, the work read's fails.
    let failWork = true;
    await page.route('**/_serverFn/**', async (route) => {
      const payload = new URL(route.request().url()).searchParams.get('payload') ?? '';
      await (failWork && payload.includes('"project"') && payload.includes('"timeZone"')
        ? route.abort('connectionreset')
        : route.fallback());
    });
    await fixture.unblock(id);
    unblocked = true;

    const notice = needs.locator('[data-slot="deck-notice"]');
    await expect(notice).toHaveText(/Couldn’t load task details\.\s*Try again/u, {
      timeout: 30_000,
    });
    await expect(card).toContainText('Open the task to see why it’s blocked.');
    await expect(card.locator('[data-slot="feed-card-detail-loading"]')).toHaveCount(0);

    // Try again reads the work read too: the task has left, so Needs you goes.
    failWork = false;
    await needs.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('main').getByRole('region', { name: /^Needs you/ })).toHaveCount(
      0,
      { timeout: 20_000 },
    );
  } finally {
    if (!unblocked) {
      await fixture.unblock(id);
    }
  }
});
