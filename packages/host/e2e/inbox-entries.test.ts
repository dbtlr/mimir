import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { layersGone, setTextSize, shot } from './helpers';
import { test } from './kit-worker';

/*
 * An inbox entry as a deck card and as a row (DESIGN.md, Feed blocks and Needs
 * you deck, MMR-1124), in real layout: its Dismiss is a target of its own that
 * never meets the title, a press on it opens nothing, and focus follows the
 * entry out. jsdom lays nothing out, and settles focus differently.
 */

test.use({ actionTimeout: 15_000 });

/** Where a run that asks for screenshots of focus and the selected entry saves them. */
const SHOTS = process.env.INBOX_ENTRIES_SHOTS;

/** The kit's demos, and what holds one entry in each. */
const VIEWS = {
  card: { demo: '[data-kit="inbox-deck"]', entry: '[data-slot="feed-card"]' },
  row: { demo: '[data-kit="inbox-rows"]', entry: '[data-slot="row-entry"]' },
} as const;

const ENTRIES = 8;

async function openKit(page: Page, url: string, width: number): Promise<void> {
  await page.setViewportSize({ height: 900, width });
  await page.goto(url);
  await expect(page.locator(VIEWS.row.entry)).toHaveCount(ENTRIES);
}

const entryOf = (page: Page, view: keyof typeof VIEWS, title: string) =>
  page
    .locator(`${VIEWS[view].demo} ${VIEWS[view].entry}`)
    .filter({ has: page.getByText(title, { exact: true }) });

const dismissIn = (entry: Locator) => entry.locator('[data-slot="feed-dismiss"]');

/** An entry's parts as laid out, in px from its own box. */
const layoutOf = (entries: Locator) =>
  entries.evaluateAll((all) =>
    all.map((entry) => {
      const box = entry.getBoundingClientRect();
      const part = (selector: string) => {
        const element = entry.querySelector(selector);
        if (element === null) {
          throw new Error(`no ${selector} in ${entry.textContent}`);
        }
        return element;
      };
      /** The lines the text draws, not the stretched target they sit in. */
      const lines = (selector: string) => {
        const range = document.createRange();
        range.selectNodeContents(part(selector));
        return [...range.getClientRects()].map(({ bottom, left, right, top }) => ({
          bottom: bottom - box.top,
          left: left - box.left,
          right: right - box.left,
          top: top - box.top,
        }));
      };
      const dismiss = part('[data-slot="feed-dismiss"]').getBoundingClientRect();
      const glyph = part('[data-slot="feed-dismiss"] svg').getBoundingClientRect();
      const target = '[data-slot="feed-card-target"], [data-slot="row-entry-target"]';
      const { clientHeight, scrollWidth, clientWidth } = part(`:is(${target})`);
      return {
        dismiss: {
          bottom: dismiss.bottom - box.top,
          left: dismiss.left - box.left,
          right: dismiss.right - box.left,
          top: dismiss.top - box.top,
        },
        glyph: Math.round(glyph.width),
        overflows: scrollWidth > clientWidth + 1,
        size: [Math.round(dismiss.width), Math.round(dismiss.height)],
        title: lines(target),
        titleHeight: clientHeight,
        width: box.width,
      };
    }),
  );

for (const width of [320, 390, 768, 1280]) {
  test(`at ${String(width)}, no title meets its Dismiss, on a card or a row`, async ({
    page,
    kitUrl,
  }) => {
    await openKit(page, kitUrl, width);
    const phone = width < 768;
    for (const [view, { demo, entry }] of Object.entries(VIEWS)) {
      // oxlint-disable-next-line no-await-in-loop -- one page, read a view at a time
      const entries = await layoutOf(page.locator(`${demo} ${entry}`));
      expect(entries).toHaveLength(ENTRIES);
      for (const { dismiss, glyph, overflows, size, title, width: across } of entries) {
        expect(size).toEqual(phone ? [44, 44] : [36, 36]);
        expect(glyph).toBe(phone ? 20 : 18);
        expect(overflows).toBe(false);
        expect(dismiss.right).toBeLessThanOrEqual(across);
        expect(dismiss.top).toBeGreaterThanOrEqual(0);
        for (const line of title) {
          // A card's title runs its full width under Dismiss; a row's can stop short of it.
          const clear =
            line.top >= dismiss.bottom - 0.5 || (view === 'row' && line.right <= dismiss.left);
          expect(clear, JSON.stringify({ dismiss, line })).toBe(true);
        }
      }
    }
  });
}

test('a row’s name and detail stop at two lines, and a phone’s detail runs the full width', async ({
  page,
  kitUrl,
}) => {
  await openKit(page, kitUrl, 390);
  const long = page.locator(VIEWS.row.entry).filter({ hasText: 'HARBOR' });
  const name = await long.locator('[data-slot="row-entry-target"]').boundingBox();
  const detail = await long.locator('[data-slot="row-detail"]').boundingBox();
  const dismiss = await dismissIn(long).boundingBox();
  const key = await long.locator('[data-slot="row-key"]').boundingBox();
  if (name === null || detail === null || dismiss === null || key === null) {
    throw new Error('the long entry is not laid out');
  }
  expect(name.height).toBe(44);
  // Two lines, which a mono ID can stretch by a pixel.
  expect(Math.floor(detail.height / 20)).toBe(2);
  // The meta line stands over the name, and the detail runs on under Dismiss, 12 short of its edge.
  expect(key.y + key.height).toBeLessThanOrEqual(name.y);
  expect(detail.x + detail.width).toBeCloseTo(dismiss.x + dismiss.width - 12, 0);
});

for (const view of ['card', 'row'] as const) {
  for (const width of [390, 1280]) {
    test(`at ${String(width)}, a press on a ${view}’s Dismiss dismisses it alone and opens nothing`, async ({
      page,
      kitUrl,
    }) => {
      await openKit(page, kitUrl, width);
      const first = entryOf(page, view, 'Integrate App Store receipts');
      const all = page.locator(`${VIEWS[view].demo} ${VIEWS[view].entry}`);
      const box = await dismissIn(first).boundingBox();
      if (box === null) {
        throw new Error('no Dismiss');
      }
      // Its whole target is its own: a press just inside the lower left corner, over the entry's own.
      await dismissIn(first).dblclick({ position: { x: 4, y: box.height - 4 } });
      await expect(dismissIn(first)).toHaveAttribute('aria-disabled', 'true');
      await expect(dismissIn(first)).toBeFocused();
      await expect(first).toHaveCount(0);
      await expect(all).toHaveCount(ENTRIES - 1);
      await layersGone(page);

      // The rest of the entry opens its preview.
      await entryOf(page, view, 'Handle wall-clock skew').click({ position: { x: 24, y: 60 } });
      await expect(page.getByRole('dialog')).toContainText('Handle wall-clock skew');
      await shot(page, SHOTS, `${view}-selected-${String(width)}`);
    });
  }

  test(`a refused dismiss keeps a ${view} and its focus, and a held one does nothing`, async ({
    page,
    kitUrl,
  }) => {
    await openKit(page, kitUrl, 1280);
    await page.locator(VIEWS[view].demo).getByRole('button', { name: 'Refuse dismisses' }).click();
    const first = entryOf(page, view, 'Integrate App Store receipts');
    await dismissIn(first).focus();
    await page.keyboard.press('Enter');
    await expect(dismissIn(first)).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByText('The fixture refused to dismiss AUR-15.')).toBeVisible();
    await expect(dismissIn(first)).not.toHaveAttribute('aria-disabled');
    await expect(dismissIn(first)).toBeFocused();

    const held = entryOf(page, view, 'Handle wall-clock skew');
    await dismissIn(held).focus();
    await page.keyboard.press('Enter');
    await expect(dismissIn(held)).toBeFocused();
    await expect(held).toHaveCount(1);
  });
}

test('focus follows a dismissed row to the next name, and from a group’s last row to its heading', async ({
  page,
  kitUrl,
}) => {
  await openKit(page, kitUrl, 390);
  await dismissIn(entryOf(page, 'row', 'Integrate App Store receipts')).focus();
  await page.keyboard.press('Enter');
  const next = entryOf(page, 'row', 'Handle wall-clock skew');
  await expect(next.locator('[data-slot="row-entry-target"]')).toBeFocused();
  await shot(page, SHOTS, 'row-focused-390');

  await dismissIn(entryOf(page, 'row', 'Aurora Mobile App')).focus();
  await page.keyboard.press('Enter');
  await expect(
    page.locator(VIEWS.row.demo).getByRole('heading', { name: /^Counts toward your badge/ }),
  ).toBeFocused();
  await shot(page, SHOTS, 'heading-focused-390');
});

test('focus follows a dismissed card to the title of the card in its place', async ({
  page,
  kitUrl,
}) => {
  for (const width of [390, 1280]) {
    // oxlint-disable-next-line no-await-in-loop -- one page at two widths
    await openKit(page, kitUrl, width);
    // oxlint-disable-next-line no-await-in-loop -- one page at two widths
    await dismissIn(entryOf(page, 'card', 'Integrate App Store receipts')).click();
    const next = entryOf(page, 'card', 'Handle wall-clock skew');
    // oxlint-disable-next-line no-await-in-loop -- one page at two widths
    await expect(next.locator('[data-slot="feed-card-target"]')).toBeFocused();
  }
});

/** Turn the deck to the card at `place`, counted from 0, and let the turn come to rest. */
async function turnTo(page: Page, place: number, title: string): Promise<Locator> {
  const deck = page.locator(VIEWS.card.demo);
  for (let turn = 0; turn < place; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one turn at a time
    await deck.getByRole('button', { name: 'Next card' }).click();
  }
  const shown = deck.locator('[data-current]');
  await expect(shown.locator('[data-slot="feed-card-target"]')).toHaveText(title);
  await expect(shown).toBeInViewport({ ratio: 0.99 });
  return shown;
}

for (const view of ['card', 'row'] as const) {
  test(`a second press where a ${view}’s Dismiss was, inside a double press, does nothing`, async ({
    page,
    kitUrl,
  }) => {
    // The page's clock stands still between presses, so the write lands between them every time.
    await page.clock.install();
    await openKit(page, kitUrl, 390);
    const all = page.locator(`${VIEWS[view].demo} ${VIEWS[view].entry}`);
    const first =
      view === 'card'
        ? await turnTo(page, 2, 'Offline export')
        : entryOf(page, view, 'Offline export');
    await dismissIn(first).scrollIntoViewIfNeeded();
    const box = await dismissIn(first).boundingBox();
    if (box === null) {
      throw new Error('no Dismiss');
    }
    await page.clock.pauseAt(Date.now() + 60_000);
    await page.mouse.click(box.x + 22, box.y + 22);
    await page.clock.runFor(420);
    await expect(all).toHaveCount(ENTRIES - 1);
    const next = entryOf(page, view, 'Event schema v2');
    // As far apart as two taps of a finger land.
    await page.mouse.click(box.x + 12, box.y + 30);
    await page.clock.runFor(60);
    await expect(
      next.locator(`[data-slot="${view === 'card' ? 'feed-card' : 'row-entry'}-target"]`),
    ).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(dismissIn(next)).not.toHaveAttribute('aria-disabled');

    // Past the double press, the same place is the next entry's Dismiss.
    await page.clock.runFor(1000);
    await dismissIn(next).click();
    await page.clock.runFor(420);
    await expect(all).toHaveCount(ENTRIES - 2);
  });

  test(`Enter held on a ${view}’s Dismiss never opens the entry that follows`, async ({
    page,
    kitUrl,
  }) => {
    const target = page.locator(
      `${VIEWS[view].demo} [data-slot="${view === 'card' ? 'feed-card' : 'row-entry'}-target"]`,
    );
    for (const [place, title, following] of [
      [2, 'Offline export', 'Event schema v2'],
      // The one after is a brief, whose name is a link to its page.
      [4, '2 open decisions', 'Aurora Mobile App'],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
      await openKit(page, kitUrl, 390);
      const entry =
        // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
        view === 'card' ? await turnTo(page, place, title) : entryOf(page, view, title);
      const next = target.filter({ hasText: new RegExp(`^${following}$`, 'u') });
      // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
      await dismissIn(entry).focus();
      // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
      await page.keyboard.down('Enter');
      // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
      await expect(next).toBeFocused();
      // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
      await page.keyboard.down('Enter');
      // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
      await page.keyboard.up('Enter');
      // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
      await expect(next).toBeFocused();
      // oxlint-disable-next-line no-await-in-loop -- one page, one key at a time
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(new URL(page.url()).pathname).toBe(new URL(kitUrl).pathname);
    }
  });
}

test('a mouse drag that starts on a brief’s card turns the phone deck', async ({
  page,
  kitUrl,
}) => {
  await openKit(page, kitUrl, 390);
  const brief = await turnTo(page, 5, 'Aurora Mobile App');
  await brief.scrollIntoViewIfNeeded();
  const box = await brief.boundingBox();
  if (box === null) {
    throw new Error('no card');
  }
  await page.mouse.move(box.x + box.width - 60, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 62, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator(VIEWS.card.demo).locator('[data-current]')).toContainText(
    'Set the backfill window',
  );
});

test('from 1024 a row takes a card’s gestures: a double press opens the record, Ctrl a new tab', async ({
  page,
  kitUrl,
  context,
}) => {
  await openKit(page, kitUrl, 1280);
  const target = entryOf(page, 'row', 'Integrate App Store receipts').locator(
    '[data-slot="row-entry-target"]',
  );
  const opened = context.waitForEvent('page');
  await target.click({ modifiers: ['ControlOrMeta'] });
  expect(new URL((await opened).url()).pathname).toBe('/p/AUR/15');
  await layersGone(page);

  await target.dblclick();
  await expect(page).toHaveURL(/\/p\/AUR\/15$/);
});

/*
 * A question's card opens with what its task still waits on (DESIGN.md, Needs
 * you deck, What an answer does). Two IDs are the longest it gets: each stays
 * whole, none runs past the detail, and none makes its two lines taller. On
 * the narrowest phone the question
 * still starts within the detail's two lines; with the browser's text doubled
 * the lead can fill them, and the detail ends in its ellipsis.
 */
for (const { text, width } of [
  { text: 16, width: 320 },
  { text: 32, width: 390 },
]) {
  test(`a question’s longest wait fits its card at ${String(width)} wide with ${String(text)}px text`, async ({
    kitUrl,
    page,
  }) => {
    await setTextSize(page, text);
    await openKit(page, kitUrl, width);
    const detail = page
      .locator('[data-kit="needs-you-list"] [data-slot="feed-card"]')
      .filter({ hasText: 'Keep run logs and make them readable' })
      .locator('p');
    await expect(detail).toHaveText(
      /^Still waits on HUGI-1203 and HUGI-1204\. Where are logs read/u,
    );
    const laid = await detail.evaluate((element) => {
      const { bottom, height, right } = element.getBoundingClientRect();
      const question = element.lastChild;
      if (question === null) {
        throw new Error('no question after the lead');
      }
      const range = document.createRange();
      range.setStart(question, 0);
      range.setEnd(question, 'Where'.length);
      return {
        ids: [...element.querySelectorAll('.font-mono')].map((id) => ({
          fits: id.getBoundingClientRect().right <= right + 0.5,
          lines: id.getClientRects().length,
        })),
        lines: height / Number.parseFloat(getComputedStyle(element).lineHeight),
        questionShows: range.getBoundingClientRect().bottom <= bottom + 0.5,
      };
    });
    const whole = { fits: true, lines: 1 };
    expect(laid.ids).toEqual([whole, whole]);
    expect(laid.lines).toBeCloseTo(2, 2);
    expect(laid.questionShows).toBe(text === 16);
  });
}
