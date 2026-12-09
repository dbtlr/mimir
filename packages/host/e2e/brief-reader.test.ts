import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * A project's Brief tab in Chromium (ADR 0019, MMR-868 refinement): on a phone
 * the paged reader turns one piece to a screen under its neutral segmented
 * bar, with a bar pinned to the scroller's bottom that the last piece's
 * records clear; from 768 a cited ID opens its record in the preview drawer,
 * and the strip's counts have their hit areas. Layout, sticky pinning, hit
 * areas, and focus are Chromium's.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PHONE = { height: 640, width: 390 };
const DESKTOP = { height: 900, width: 1280 };

async function openBrief(page: Page, viewport: { width: number; height: number }, brief = 'four') {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=brief&brief=${brief}`);
  await expect(page.getByRole('heading', { level: 3 }).first()).toBeVisible();
}

const scroller = (page: Page) => page.locator('main[data-testid="record-scroll"]');
const bar = (page: Page) => page.locator('[data-slot="paged-reader-bar"]');
const segments = (page: Page) => page.locator('[data-slot="step-bar"] > span');

/** An element's box, rounded to the pixel. */
async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) {
    throw new Error('the element has no box');
  }
  return {
    bottom: Math.round(found.y + found.height),
    height: Math.round(found.height),
    left: Math.round(found.x),
    top: Math.round(found.y),
    width: Math.round(found.width),
  };
}

/** Scrolls the record column to its end with the wheel, as a reader would. */
async function scrollToEnd(page: Page) {
  const main = scroller(page);
  await main.hover();
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 400);
      return main.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1);
    })
    .toBe(true);
}

test.describe('the paged reader on a phone', () => {
  test('turns one piece to a screen, with its position and the segmented bar', async ({ page }) => {
    await openBrief(page, PHONE);

    await expect(page.getByRole('heading', { level: 3 })).toHaveCount(1);
    await expect(page.getByText(/^1 of 4$/)).toBeVisible();
    await expect(segments(page)).toHaveCount(4);
    await expect(segments(page).nth(0)).toHaveAttribute('data-state', 'current');
    const previous = page.getByRole('button', { name: 'Previous piece' });
    const next = page.getByRole('button', { name: 'Next piece' });
    await expect(previous).toHaveAttribute('aria-disabled', 'true');

    await next.click();

    await expect(page.getByText(/^2 of 4$/)).toBeVisible();
    await expect(page.getByRole('heading', { level: 3 })).toHaveText(/^Piece 2/);
    await expect(segments(page).nth(0)).toHaveAttribute('data-state', 'done');
    await expect(segments(page).nth(1)).toHaveAttribute('data-state', 'current');
    await expect(next).toBeFocused();

    await next.click();
    await next.click();

    await expect(page.getByText(/^4 of 4$/)).toBeVisible();
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    // A press at the end keeps focus where it is. Playwright waits on an
    // aria-disabled button, so the press is forced.
    await next.click({ force: true });
    await expect(next).toBeFocused();
    await expect(page.getByText(/^4 of 4$/)).toBeVisible();

    await previous.click();
    await expect(page.getByText(/^3 of 4$/)).toBeVisible();
  });

  test('pins its bar to the scroller’s bottom, 44 arrows edge to edge', async ({ page }) => {
    await openBrief(page, PHONE);

    const main = await box(scroller(page));
    const pinned = await box(bar(page));
    expect(pinned.bottom).toBe(main.bottom);
    expect(pinned.left).toBe(main.left);
    expect(pinned.width).toBe(main.width);
    for (const name of ['Previous piece', 'Next piece']) {
      const arrow = await box(page.getByRole('button', { name }));
      expect([arrow.width, arrow.height]).toStrictEqual([44, 44]);
    }

    await scrollToEnd(page);

    expect((await box(bar(page))).bottom).toBe(main.bottom);
  });

  test('the last piece’s records and the strip clear the bar at the end', async ({ page }) => {
    await openBrief(page, PHONE);
    const next = page.getByRole('button', { name: 'Next piece' });
    for (let turn = 0; turn < 3; turn += 1) {
      await next.click();
    }
    await expect(page.getByText(/^4 of 4$/)).toBeVisible();

    await scrollToEnd(page);

    const barTop = (await box(bar(page))).top;
    const strip = page.locator('[data-slot="brief-strip"]');
    await expect(strip).toBeVisible();
    expect((await box(strip)).bottom).toBeLessThanOrEqual(barTop);
    const lastRecord = page.locator('[data-slot="citation"]').last();
    expect((await box(lastRecord)).bottom).toBeLessThanOrEqual(barTop);
    // Each strip count is a 44 tall target on a phone.
    const count = page.getByRole('link', { name: '7 tasks finished' });
    const link = await box(count);
    const centre = { x: link.left + link.width / 2, y: link.top + link.height / 2 };
    for (const dy of [-21, 21]) {
      const hit = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? null,
        { x: centre.x, y: centre.y + dy },
      );
      expect(hit).toBe('7 tasks finished');
    }
  });

  test('turning after a scroll brings the piece back to the top', async ({ page }) => {
    await openBrief(page, PHONE);
    await scrollToEnd(page);

    await page.getByRole('button', { name: 'Next piece' }).click();

    await expect(page.getByText(/^2 of 4$/)).toBeInViewport();
    const meta = await box(page.getByText(/^2 of 4$/));
    expect(meta.top).toBeGreaterThanOrEqual((await box(scroller(page))).top);
  });

  test('rests its bar on the scroller’s bottom under a piece shorter than the view', async ({
    page,
  }) => {
    await openBrief(page, { height: 1400, width: 390 });
    const main = scroller(page);
    expect(await main.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);

    expect((await box(bar(page))).bottom).toBe((await box(main)).bottom);
    await page.getByRole('button', { name: 'Next piece' }).click();
    expect((await box(bar(page))).bottom).toBe((await box(main)).bottom);
  });

  test('a citation focused from the keyboard, and its ring, clear the bar', async ({ page }) => {
    await openBrief(page, { height: 560, width: 390 });
    const cites = page.locator('[data-slot="citation"] button');
    const count = await cites.count();
    // The last row starts under the bar, so reaching it scrolls the column.
    expect((await box(cites.last())).bottom).toBeGreaterThan((await box(bar(page))).top);
    await cites.first().focus();
    for (let at = 1; at < count; at += 1) {
      await page.keyboard.press('Tab');
      await expect(cites.nth(at)).toBeFocused();
      const focused = await box(cites.nth(at));
      // The ring is 2 wide, 2 outside the row.
      expect(focused.bottom + 4).toBeLessThanOrEqual((await box(bar(page))).top);
    }
  });

  test('opening a piece’s records from the keyboard keeps Show less and its ring clear of the bar', async ({
    page,
  }) => {
    await openBrief(page, { height: 560, width: 390 });
    const more = page.getByRole('button', { name: '3 more records' });
    await more.focus();

    await page.keyboard.press('Enter');

    const less = page.getByRole('button', { name: 'Show less' });
    await expect(less).toBeFocused();
    await expect(page.locator('[data-slot="citation"]')).toHaveCount(6);
    // The ring is 2 wide, 2 outside the button.
    await expect
      .poll(async () => (await box(less)).bottom + 4)
      .toBeLessThanOrEqual((await box(bar(page))).top);
  });

  test('a citation focused under a bar a wrapped action has grown, and its ring, clear the bar', async ({
    page,
  }) => {
    await page.setViewportSize({ height: 420, width: 320 });
    await page.goto(`${harness.origin}?form=brief&brief=action`);
    // The rows, then their disclosure.
    const cites = page.locator('[data-slot="citation-list"] button');
    await expect(cites.first()).toBeVisible();
    // The action's label wraps, so the bar is taller than its one-line 69.
    expect((await box(bar(page))).height).toBeGreaterThan(69);
    const count = await cites.count();
    expect((await box(cites.last())).bottom).toBeGreaterThan((await box(bar(page))).top);
    await cites.first().focus();
    for (let at = 1; at < count; at += 1) {
      await page.keyboard.press('Tab');
      await expect(cites.nth(at)).toBeFocused();
      expect((await box(cites.nth(at))).bottom + 4).toBeLessThanOrEqual((await box(bar(page))).top);
    }
  });

  test('a cited seed’s preview keeps its reason and text, and an artifact’s is head and Open alone', async ({
    page,
  }) => {
    await openBrief(page, PHONE);
    await page.getByRole('button', { name: /^MMR-s2 / }).click();
    const seed = page.getByRole('dialog', { name: 'Export runs out of memory' });
    await expect(seed.getByText(/Filed 3d ago\./)).toBeVisible();
    await expect(seed.getByText(/holds the whole board in memory/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(seed).toBeHidden();

    await page.getByRole('button', { name: /^MMR-a3 / }).click();

    const artifact = page.getByRole('dialog', { name: /^The record’s title runs long/ });
    await expect(artifact).toBeVisible();
    await expect(artifact.locator('[data-slot="preview-body"]')).toHaveCount(0);
    // No empty band: the footer meets the header, read in one frame once the sheet has slid in.
    await expect
      .poll(() =>
        artifact.evaluate((sheet) => {
          const header = sheet.querySelector('header')?.getBoundingClientRect().bottom;
          const footer = sheet
            .querySelector('[data-slot="preview-footer"]')
            ?.getBoundingClientRect().top;
          return header !== undefined && footer !== undefined && Math.abs(footer - header) < 1;
        }),
      )
      .toBe(true);
  });

  test('a one-piece brief shows no bar, arrows, or position', async ({ page }) => {
    await openBrief(page, PHONE, 'one');

    await expect(bar(page)).toHaveCount(0);
    await expect(segments(page)).toHaveCount(0);
    await expect(page.getByText(/of 1$/)).toHaveCount(0);
  });
});

test.describe('cited records from 768', () => {
  test('an ID opens its record in the preview drawer, and closing returns focus to it', async ({
    page,
  }) => {
    await openBrief(page, DESKTOP);
    const cite = page.getByRole('button', { name: 'MMR-s2 Export runs out of memory' }).first();

    await cite.click();

    const drawer = page.getByRole('dialog', { name: 'Export runs out of memory' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('link', { name: 'Open MMR-s2' })).toBeVisible();
    await expect(cite).toHaveAttribute('data-selected', '');
    const panel = await box(page.locator('[data-slot="drawer-content"]'));
    expect(panel.width).toBe(520);

    await page.keyboard.press('Escape');

    await expect(drawer).toBeHidden();
    await expect(cite).toBeFocused();
  });

  test('the margin is 240 beside the piece, titles clamp to two lines, and the rest opens in place', async ({
    page,
  }) => {
    await openBrief(page, DESKTOP);
    const margin = page.locator('[data-slot="citation-list"]').first();
    expect((await box(margin)).width).toBe(240);
    await expect(margin.locator('[data-slot="citation"]')).toHaveCount(4);
    const long = margin.getByRole('button', { name: /^MMR-a3/ });
    // The title stops at two of its 20 lines.
    const lines = await long
      .locator('span')
      .last()
      .evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          height: el.getBoundingClientRect().height,
          line: Number.parseFloat(style.lineHeight),
        };
      });
    expect(lines.height / lines.line).toBeCloseTo(2, 1);

    await margin.getByRole('button', { name: '2 more records' }).click();

    await expect(margin.locator('[data-slot="citation"]')).toHaveCount(6);
  });

  test('a margin row is 52 tall on the 20 meta line, and a two-line title 40', async ({ page }) => {
    await openBrief(page, DESKTOP);
    const margin = page.locator('[data-slot="citation-list"]').first();

    expect((await box(margin.getByRole('button', { name: /^MMR-1 / }))).height).toBe(52);
    expect(
      (
        await box(
          margin
            .getByRole('button', { name: /^MMR-a3/ })
            .locator('span')
            .last(),
        )
      ).height,
    ).toBe(40);
  });

  test('a record that no longer resolves is listed with no link', async ({ page }) => {
    await openBrief(page, DESKTOP);
    const second = page.locator('[data-slot="citation-list"]').nth(1);

    await expect(second.getByText('No longer on the board')).toBeVisible();
    await expect(second.getByRole('button', { name: /EMB-1/ })).toHaveCount(0);
  });

  test('each strip count is a 36 tall target', async ({ page }) => {
    await openBrief(page, DESKTOP);
    const count = page.getByRole('link', { name: '2 sessions' });
    await count.scrollIntoViewIfNeeded();
    const link = await box(count);
    const centre = { x: link.left + link.width / 2, y: link.top + link.height / 2 };
    for (const dy of [-17, 17]) {
      const hit = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? null,
        { x: centre.x, y: centre.y + dy },
      );
      expect(hit).toBe('2 sessions');
    }
  });
});

test.describe('a brief saved after the tab showed one', () => {
  for (const viewport of [PHONE, DESKTOP]) {
    test(`keeps the brief it shows and cues the newer one at ${String(viewport.width)}`, async ({
      page,
    }) => {
      await openBrief(page, viewport, 'newer');

      const cue = page.getByRole('link', { name: 'Read the new brief' });
      await expect(cue).toBeVisible();
      await expect(cue).toHaveAttribute('href', '/p/MMR/b3');
      await expect(page.getByRole('heading', { level: 3 }).first()).toHaveText(/^Piece 1/);
    });
  }

  test('the cue’s link is a 44 tall target on a phone', async ({ page }) => {
    await openBrief(page, PHONE, 'newer');
    const cue = page.getByRole('link', { name: 'Read the new brief' });
    await expect(cue).toBeVisible();
    const link = await box(cue);
    const centre = { x: link.left + link.width / 2, y: link.top + link.height / 2 };
    for (const dy of [-21, 21]) {
      const hit = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? null,
        { x: centre.x, y: centre.y + dy },
      );
      expect(hit).toBe('Read the new brief');
    }
  });
});

test.describe('Refresh in the tab’s header (MMR-871)', () => {
  test('sits 12 after the switch from 768, 36 tall, on the switch row', async ({ page }) => {
    await openBrief(page, DESKTOP);
    const refresh = await box(page.getByRole('button', { name: 'Refresh' }));
    const toggle = await box(page.getByRole('switch', { name: 'Daily brief' }));
    expect(refresh.height).toBe(36);
    expect(refresh.left - (toggle.left + toggle.width)).toBe(12);
    expect(
      Math.abs(refresh.top + refresh.height / 2 - (toggle.top + toggle.height / 2)),
    ).toBeLessThanOrEqual(1);
  });

  test('takes a 44 tall tap on a phone at the switch row’s right edge', async ({ page }) => {
    await openBrief(page, PHONE);
    const refresh = await box(page.getByRole('button', { name: 'Refresh' }));
    const piece = await box(page.locator('[data-slot="brief-piece"]'));
    expect(refresh.height).toBe(44);
    expect(refresh.width).toBeGreaterThanOrEqual(44);
    expect(refresh.left + refresh.width).toBe(piece.left + piece.width);
  });

  test('a run writing holds Refresh, which keeps focus, and says so under the header', async ({
    page,
  }) => {
    await openBrief(page, DESKTOP, 'running');
    const refresh = page.getByRole('button', { name: 'Refresh' });
    await expect(refresh).toHaveAttribute('aria-disabled', 'true');
    await refresh.focus();
    await expect(refresh).toBeFocused();
    await expect(page.getByText('Writing a new brief, started 2m ago.')).toBeVisible();
  });

  for (const viewport of [DESKTOP, PHONE]) {
    test(`held at ${String(viewport.width)}, Refresh is the quiet disabled button: full strength, its ring 2px accent, no hover fill`, async ({
      page,
    }) => {
      await openBrief(page, viewport, 'running');
      const refresh = page.getByRole('button', { name: 'Refresh' });
      await page.keyboard.press('Tab');
      await refresh.focus();
      await expect(refresh).toBeFocused();
      const look = () =>
        refresh.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            background: style.backgroundColor,
            cursor: style.cursor,
            opacity: style.opacity,
            outline: `${style.outlineWidth} ${style.outlineStyle}`,
          };
        });
      // Read once the button's colour transition has settled.
      await page.waitForTimeout(250);
      const held = await look();
      expect(held.opacity).toBe('1');
      expect(held.outline).toBe('2px solid');
      expect(held.cursor).toBe('default');
      await refresh.hover();
      await page.waitForTimeout(250);
      expect((await look()).background).toBe(held.background);
      // The glyph is 16 at every width, and the status line under the header is 13 / 20.
      const glyph = await box(refresh.locator('svg'));
      expect([glyph.width, glyph.height]).toStrictEqual([16, 16]);
      const line = page.getByText('Writing a new brief, started 2m ago.');
      expect(await line.evaluate((element) => getComputedStyle(element).lineHeight)).toBe('20px');
    });
  }
});

/** The ids of the read marks the tab sent (the harness's `briefMarks`). */
const marks = (page: Page) =>
  page.evaluate(() => (globalThis as { briefMarks?: string[] }).briefMarks ?? []);
const claim = (page: Page) => page.getByRole('heading', { level: 3 }).first();

/** Opens the four-piece brief unread, so the tab marks it once a claim is in view. */
async function openUnread(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=brief&brief=four&unread`);
  await expect(claim(page)).toBeAttached();
}

test.describe('the read mark waits for a claim to be in view (MMR-906)', () => {
  // The harness has no host, so each mark fails and the tab sends it once more.
  const MARKED = [['MMR-b2'], ['MMR-b2', 'MMR-b2']];

  test('a phone too short to show the first claim leaves the brief unread until a scroll shows it', async ({
    page,
  }) => {
    await openUnread(page, { height: 300, width: 390 });
    await expect(claim(page)).not.toBeInViewport({ ratio: 1 });
    // A beat for an effect that would mark on render.
    await page.waitForTimeout(400);
    expect(await marks(page)).toStrictEqual([]);

    await scroller(page).hover();
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 60);
        return (await marks(page)).length > 0;
      })
      .toBe(true);
    expect(MARKED).toContainEqual(await marks(page));
  });

  test('a first claim in view on load marks the brief once, on a phone and from 768', async ({
    page,
  }) => {
    for (const viewport of [PHONE, DESKTOP]) {
      await openUnread(page, viewport);
      await expect(claim(page)).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => (await marks(page)).length).toBeGreaterThan(0);
      expect(MARKED).toContainEqual(await marks(page));
    }
  });
});

/** A wheel step on every poll, without the poll's backoff. */
const STEPPED = { intervals: [50], timeout: 10_000 };

/** Opens the brief under a stand-in for the project page's header, as on the real page. */
const openUnderHeader = (page: Page, viewport: { width: number; height: number }) =>
  openBrief(page, viewport, 'four&header');

test.describe('the paged reader’s bar under the project header (MMR-906)', () => {
  for (const viewport of [
    { height: 375, width: 667 },
    { height: 320, width: 568 },
  ]) {
    test(`at ${String(viewport.width)}x${String(viewport.height)} stays below the fold with the reader, then pins once the reader is in view`, async ({
      page,
    }) => {
      await openUnderHeader(page, viewport);
      const main = scroller(page);
      // On load the header fills the view: the reader and its bar are both below it.
      expect((await box(bar(page))).top).toBeGreaterThanOrEqual((await box(main)).bottom);
      await expect(page.getByText(/^1 of 4$/)).not.toBeInViewport();

      // Scrolled until the reader's meta row reaches the top, the bar rests on the bottom.
      await main.hover();
      await expect
        .poll(async () => {
          await page.mouse.wheel(0, 40);
          return (await box(page.getByText(/^1 of 4$/))).top <= (await box(main)).top + 16;
        }, STEPPED)
        .toBe(true);
      expect((await box(bar(page))).bottom).toBe((await box(main)).bottom);
      await expect(page.getByRole('button', { name: 'Next piece' })).toBeInViewport({ ratio: 1 });

      await scrollToEnd(page);
      expect((await box(bar(page))).bottom).toBe((await box(main)).bottom);
    });
  }

  test('at 390x844 the reader is in view on load, and its bar rests on the bottom', async ({
    page,
  }) => {
    await openUnderHeader(page, { height: 844, width: 390 });
    expect((await box(bar(page))).bottom).toBe((await box(scroller(page))).bottom);
  });

  test('Next pressed as soon as it scrolls into view shows the turned piece', async ({ page }) => {
    await openUnderHeader(page, { height: 375, width: 667 });
    const next = page.getByRole('button', { name: 'Next piece' });
    await scroller(page).hover();
    // The first rest at which Next is whole: the bar is still held at the reader's top.
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 20);
        const shown = await next.boundingBox();
        const main = await box(scroller(page));
        return shown !== null && shown.y >= main.top && shown.y + shown.height <= main.bottom;
      }, STEPPED)
      .toBe(true);

    await next.click();

    await expect(page.getByText(/^2 of 4$/)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('heading', { level: 3, name: /^Piece 2/ })).toBeInViewport({
      ratio: 1,
    });
  });
});
