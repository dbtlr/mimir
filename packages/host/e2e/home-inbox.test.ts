import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { alertOf, boxOf, layersGone, numberOn } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Home's Inbox over a real host: one number on the alert, the sidebar and the
 * deck's head through a dismiss, where focus lands once a card or the whole
 * deck has gone, and the card held under its open preview. jsdom settles focus
 * differently after an unmount, and lays nothing out.
 */

test.use({ actionTimeout: 15_000 });

/** One inbox poll (POLL_MS) and the page's settle, with room for a loaded host. */
const AFTER_POLL = { timeout: 30_000 };

const deckCards = (page: Page) => page.locator('[data-deck-card]');
const target = (page: Page, title: string) =>
  page.getByRole('button', { exact: true, name: title });
const dismiss = (page: Page, title: string) =>
  page.getByRole('button', { exact: true, name: `Dismiss ${title}` });
const head = (page: Page) => page.getByRole('heading', { name: /^Inbox/u });
const sidebarInbox = (page: Page) =>
  page.getByRole('navigation', { name: 'All projects' }).getByRole('link', { name: /^Inbox/u });
const press = async (control: Locator) => {
  await control.focus();
  await control.press('Enter');
};
const titles = (page: Page) =>
  page.locator('[data-deck-card] [data-slot="feed-card-target"]').allInnerTexts();

const review = (page: Page, set: string) =>
  page.getByRole('button', { exact: true, name: `Review 1 decision ${set}` });

/**
 * A badge that holds a blocked task for each title, and nothing else, with Home
 * opened at `width`; the tasks leave the shared host's needs-you set at the end.
 * Entries that open in one check can come in either order (`titles`).
 */
async function withBadge(
  { page, fixture, key, width }: { page: Page; fixture: PwaFixture; key: string; width: number },
  names: readonly string[],
  run: (initiative: string) => Promise<void>,
): Promise<void> {
  const blocked: string[] = [];
  await fixture.create({ key, name: `Home ${key}`, type: 'project' });
  const { id: parent } = await fixture.create({ parent: key, title: 'Core', type: 'initiative' });
  await fixture.clearInbox();
  try {
    for (const title of names) {
      // oxlint-disable-next-line no-await-in-loop -- entries are filed in order
      const { id } = await fixture.create({ parent, title, type: 'task' });
      blocked.push(id);
      // oxlint-disable-next-line no-await-in-loop -- entries are filed in order
      await fixture.blockOnYou(id, 'Which one should it be?');
    }
    await page.setViewportSize({ height: 900, width });
    await page.goto(fixture.origin);
    await expect(deckCards(page)).toHaveCount(names.length);
    await run(parent);
  } finally {
    for (const id of blocked) {
      // oxlint-disable-next-line no-await-in-loop -- leave the shared host as it was found
      await fixture.unblock(id);
    }
  }
}

for (const width of [390, 1280]) {
  test(`at ${String(width)}, dismissing drops every number, hands focus on, and leaves the Needs you cards`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const phone = width === 390;
    await withBadge(
      { fixture, key: phone ? 'HIP' : 'HID', page, width },
      ['Pick a store', 'Pick a region'],
      async () => {
        const [first = '', last = ''] = await titles(page);
        const numbers = async () => [
          await numberOn(alertOf(page)),
          ...(phone ? [] : [await numberOn(sidebarInbox(page))]),
          Number(/\d+/u.exec((await head(page).textContent()) ?? '')?.[0]),
        ];
        const each = (count: number) => (phone ? [count, count] : [count, count, count]);
        await expect(head(page)).toHaveText('Inbox 2 on your badge');
        expect(await numbers()).toEqual(each(2));
        await expect(alertOf(page)).toHaveText(phone ? '2' : 'Inbox 2', { useInnerText: true });
        const alert = await boxOf(alertOf(page));
        expect(Math.round(alert.height)).toBe(phone ? 34 : 28);
        const main = page.locator('main');
        expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

        // The card that takes the place takes focus, on its title.
        await press(dismiss(page, first));
        await expect(deckCards(page)).toHaveCount(1);
        await expect(target(page, last)).toBeFocused();
        expect(await numbers()).toEqual(each(1));

        // The last card hands focus to the line, a Tab from the door to what still waits.
        await press(dismiss(page, last));
        const line = page.getByText(/^Nothing on your badge\. \d+ cards need you\.$/u);
        await expect(line).toBeFocused();
        await expect(alertOf(page)).toHaveCount(0);
        const door = page.getByRole('link', { name: 'Open Needs you' });
        expect(Math.round((await boxOf(door)).height)).toBe(phone ? 44 : 36);
        await page.keyboard.press('Tab');
        await expect(door).toBeFocused();
        await door.press('Enter');
        await expect(target(page, first)).toBeVisible();
        await expect(target(page, last)).toBeVisible();
      },
    );
  });
}

test('a card read under its open preview stays until the preview closes, then focus moves on', async ({
  page,
  pwaFixture: fixture,
}) => {
  await withBadge(
    { fixture, key: 'HIH', page, width: 1280 },
    ['Which store?', 'Which region?'],
    async () => {
      const [first = '', last = ''] = await titles(page);
      await target(page, first).focus();
      await page.keyboard.press('Space');
      const preview = page.getByRole('dialog', { name: first });
      await expect(preview).toBeVisible();
      // Opening it marked it read, so the alert has already let it go.
      await expect.poll(() => alertOf(page).getAttribute('aria-label')).toMatch(/^Inbox, 1 /u);
      await expect(deckCards(page)).toHaveCount(2);
      await expect(head(page)).toHaveText('Inbox 1 on your badge');
      await expect(page.getByText(/^1 entry in your inbox wants attention\./u)).toBeVisible();
      await expect(preview).toBeVisible();

      await page.keyboard.press('Escape');
      await layersGone(page);
      await expect(deckCards(page)).toHaveCount(1);
      await expect(target(page, last)).toBeFocused();
    },
  );
});

test('an entry that arrives over the empty deck takes the focus its line held', async ({
  page,
  pwaFixture: fixture,
}) => {
  await withBadge({ fixture, key: 'HIA', page, width: 390 }, ['Only one'], async (parent) => {
    await press(dismiss(page, 'Only one'));
    await expect(page.getByText(/^Nothing on your badge/u)).toBeFocused();
    const { id } = await fixture.create({ parent, title: 'Next one', type: 'task' });
    await fixture.blockOnYou(id, 'Which one should it be?');
    try {
      await expect(target(page, 'Next one')).toBeFocused(AFTER_POLL);
    } finally {
      await fixture.unblock(id);
    }
  });
});

/** The id a console of an earlier build marks a brief read by. */
const EARLIER_BRIEF_READ = 'f2bbb6122ed28d716b8cf341e2d9490987ca6257b691168c1d1f4b55e46f8adc';

/** The id a console of an earlier build asks for its badge count by. */
const EARLIER_COUNT = '4dddeec9385bb1a27f348be051b18d48b22bc88e59848411bd85f9602fec913c';

test('a console tab left open since an earlier version still gets its badge count, and can mark a brief', async ({
  page,
  pwaFixture: fixture,
}) => {
  await withBadge(
    { fixture, key: 'HIE', page, width: 1280 },
    ['Pick a store', 'Pick a region'],
    async () => {
      const count = async () =>
        page.evaluate(async (id) => {
          const answer = await fetch(`/_serverFn/${id}`, { headers: { 'x-tsr-serverFn': 'true' } });
          return { status: answer.status, text: await answer.text() };
        }, EARLIER_COUNT);
      // The Engine itself answers, so a brief that exists would be marked.
      const marked = await page.evaluate(async (id) => {
        // `{ data: { id: 'HIE-b9' } }`, as that build serializes it.
        const data = { i: 1, o: 0, p: { k: ['id'], v: [{ s: 'HIE-b9', t: 1 }] }, t: 10 };
        const answer = await fetch(`/_serverFn/${id}`, {
          body: JSON.stringify({
            f: 63,
            m: [],
            t: { i: 0, o: 0, p: { k: ['data'], v: [data] }, t: 10 },
          }),
          headers: { 'content-type': 'application/json', 'x-tsr-serverFn': 'true' },
          method: 'POST',
        });
        return answer.text();
      }, EARLIER_BRIEF_READ);
      expect(marked).toContain('HIE-b9 doesn');
      const before = await count();
      expect(before.status).toBe(200);
      const [first = ''] = await titles(page);
      await press(dismiss(page, first));
      await expect(deckCards(page)).toHaveCount(1);
      const after = await count();
      expect([before.text, after.text].map((text) => /"s":(\d+)/u.exec(text)?.[1])).toEqual([
        '2',
        '1',
      ]);
    },
  );
});

test('a walkthrough opened from a card returns focus to it, or to the page once reading cleared it', async ({
  page,
  pwaFixture: fixture,
}) => {
  await withBadge(
    { fixture, key: 'HIW', page, width: 1280 },
    ['Pick a store'],
    async (initiative) => {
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
      const decide = async (over: { delivery: string } | { project: string }) =>
        fixture.decide({
          class: 'product',
          options: ['Here', 'There'],
          question: 'Where does it live?',
          recommended: 1,
          ...over,
        });
      const { id: heavy } = await decide({ delivery });
      const { id: light } = await decide({ project: 'HIW' });
      await fixture.milestone(delivery);
      const thereAndBack = async (set: string) => {
        await press(review(page, set));
        await expect(page).toHaveURL(/mode=decisions$/u);
        await page.getByRole('button', { name: 'Close' }).first().click();
        await expect(page).toHaveURL(`${fixture.origin}/`);
      };
      try {
        await expect(deckCards(page)).toHaveCount(3, AFTER_POLL);
        // Decisions at a milestone stay until settled, so their card takes focus back.
        await thereAndBack(`on ${delivery}`);
        await expect(review(page, `on ${delivery}`)).toBeFocused();
        // The others clear once read, and the walkthrough read them.
        await thereAndBack('without a delivery in HIW');
        await expect(review(page, 'without a delivery in HIW')).toHaveCount(0);
        await expect(page.locator('main')).toBeFocused();
      } finally {
        await fixture.confirm(heavy);
        await fixture.confirm(light);
      }
    },
  );
});
