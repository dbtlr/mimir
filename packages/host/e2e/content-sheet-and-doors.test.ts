import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, boxOf, pastTheSides, setTextSize } from './helpers';
import { test } from './kit-worker';

/*
 * The Content sheet's `reading` option and the Row group's pressable doors
 * (MMR-1108), measured on `/kit`: where the sheet opens and what holds focus,
 * the scroll cue at both bars, the bars' sizes, and how a door's title and its
 * detail's parts wrap. DESIGN.md, Sheets and Feed blocks, holds the numbers.
 */

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1280 };
const DOUBLE = 32;

const FIRST = 'One board across clients';
const THIRD = 'Tell the truth about what can happen next';
const LAST =
  'A refusal names the setting that caused it, the command that changes it, and what stays the same meanwhile';

test.use({ actionTimeout: 15_000 });

test.afterEach(async ({ page }) => {
  await setTextSize(page, 16);
});

const doorsOf = (page: Page) => page.getByRole('list', { exact: true, name: 'Changed rules' });
const doorTo = (page: Page, name: string) => doorsOf(page).getByRole('button', { name });

/** Presses a rule's door and waits for its sheet to come to rest. */
async function openAt(page: Page, name: string) {
  await doorTo(page, name).click();
  return settled(page);
}

async function settled(page: Page) {
  const sheet = page.getByRole('dialog', { name: 'What changed' });
  await atRest(sheet);
  return {
    body: sheet.locator('[data-slot="content-sheet-body"]'),
    footer: sheet.locator('[data-slot="content-sheet-footer"]'),
    header: sheet.locator('[data-slot="content-sheet-header"]'),
    item: (rule: string) => sheet.getByRole('article', { name: rule }),
    sheet,
  };
}

const scrollOf = (body: Locator) =>
  body.evaluate((el) => ({
    end: el.scrollHeight - el.clientHeight,
    top: el.scrollTop,
  }));

const shadow = (bar: Locator) => bar.evaluate((el) => getComputedStyle(el).boxShadow);

/** What a hover and a focus change on a door. */
const look = (door: Locator) =>
  door.evaluate((el) => {
    const { backgroundColor, cursor, outline, outlineOffset } = getComputedStyle(el);
    return [backgroundColor, outline, outlineOffset, cursor];
  });

/** The line each part of a detail starts on, its left edge, and whether its "·" shows inside the line's own box. */
const partsOf = (detail: Locator) =>
  detail.evaluate((line) => {
    const clip = line.getBoundingClientRect();
    return [...line.querySelectorAll('[data-part]')].map((part) => {
      const words = part.querySelector('[data-part-text]')?.getBoundingClientRect();
      const dot = part.querySelector('[data-part-dot]')?.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(part);
      if (words === undefined || dot === undefined) {
        throw new Error('a part has no text or no dot');
      }
      return {
        dotShows: dot.left >= clip.left,
        // Its lines' widths together: what it would take on one.
        fits: [...text.getClientRects()].reduce((sum, { width }) => sum + width, 0) <= clip.width,
        left: Math.round(words.left - clip.left),
        lines: Math.round(words.height / Number.parseFloat(getComputedStyle(line).lineHeight)),
        top: Math.round(words.top - clip.top),
      };
    });
  });

for (const [device, viewport] of [
  ['phone', PHONE],
  ['desktop', DESKTOP],
] as const) {
  test(`on a ${device}, the sheet opens at the rule that was pressed, and its close returns to that door`, async ({
    kitUrl,
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto(kitUrl);

    // A rule already whole in view leaves the sheet at its top, with the key.
    let open = await openAt(page, FIRST);
    expect((await scrollOf(open.body)).top).toBe(0);
    await expect(open.item(FIRST).getByRole('heading')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(open.sheet).toHaveCount(0);
    await expect(doorTo(page, FIRST)).toBeFocused();

    // The last one cannot reach the header: the scroll ends with it whole.
    open = await openAt(page, LAST);
    await expect(open.item(LAST).getByRole('heading')).toBeFocused();
    const { end, top } = await scrollOf(open.body);
    expect(end).toBeGreaterThan(0);
    expect(Math.abs(top - end)).toBeLessThan(1);
    const [view, item] = [await boxOf(open.body), await boxOf(open.item(LAST))];
    expect(item.top).toBeGreaterThanOrEqual(view.top + 24);
    expect(item.bottom).toBeLessThanOrEqual(view.bottom - 24);
    await open.sheet.getByRole('button', { name: 'Done' }).click();
    await expect(open.sheet).toHaveCount(0);
    await expect(doorTo(page, LAST)).toBeFocused();
  });
}

test('a rule out of view opens 24 under the header, with nothing of the one above it', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize({ height: 600, width: 390 });
  await page.goto(kitUrl);
  const { body, item } = await openAt(page, THIRD);
  const view = await boxOf(body);
  expect((await boxOf(item(THIRD))).top - view.top).toBeCloseTo(24, 0);
  expect((await boxOf(item('Number every architecture decision'))).bottom).toBeLessThan(view.top);
});

test('the sheet holds its rule in place as text above it loads, until the first wheel', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize({ height: 600, width: 390 });
  await page.goto(kitUrl);
  const { body, item } = await openAt(page, THIRD);
  const under = async () => (await boxOf(item(THIRD))).top - (await boxOf(body)).top;
  const grow = () =>
    item(FIRST).evaluate((el) => {
      const more = document.createElement('p');
      more.style.height = '120px';
      el.append(more);
    });
  await grow();
  await expect.poll(under).toBeCloseTo(24, 0);
  await body.hover();
  await page.mouse.wheel(0, 40);
  await expect.poll(under).toBeLessThan(0);
  const left = await under();
  await grow();
  await expect.poll(under).toBeCloseTo(left + 120, 0);
});

test.describe('by touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test('a tap opens the sheet at its rule, and Done returns to the door', async ({
    kitUrl,
    page,
  }) => {
    await page.goto(kitUrl);
    await doorTo(page, LAST).tap();
    const { body, item, sheet } = await settled(page);
    await expect(item(LAST).getByRole('heading')).toBeFocused();
    const { end, top } = await scrollOf(body);
    expect(end).toBeGreaterThan(0);
    expect(Math.abs(top - end)).toBeLessThan(1);
    await sheet.getByRole('button', { name: 'Done' }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(doorTo(page, LAST)).toBeFocused();
  });
});

test('a key opens a door, and the keyboard reads the sheet from the rule on', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(kitUrl);
  await expect(doorTo(page, FIRST)).toHaveAccessibleName(
    `${FIRST} Reworded MMR-g5 This task relies on it`,
  );
  await doorTo(page, FIRST).focus();
  await page.keyboard.press('Enter');
  const { body, item, sheet } = await settled(page);
  await expect(item(FIRST).getByRole('heading')).toBeFocused();
  await expect(item(FIRST).getByRole('heading')).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('End');
  await expect.poll(async () => (await scrollOf(body)).top).toBeGreaterThan(100);
  await page.keyboard.press('Tab');
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeFocused();
  // Round the sheet's stops: Close, the text, which overflows, and Done again.
  await page.keyboard.press('Tab');
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(body).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeFocused();
});

for (const scheme of ['dark', 'light'] as const) {
  test(`in ${scheme}, each bar shows the cue while text runs on past it`, async ({
    kitUrl,
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(PHONE);
    await page.goto(kitUrl);
    const { body, footer, header } = await openAt(page, FIRST);
    const edges = async () => ({
      foot: await footer.evaluate((el) => getComputedStyle(el).borderTopColor),
      head: await header.evaluate((el) => getComputedStyle(el).borderBottomColor),
    });

    await expect(header).not.toHaveAttribute('data-scrolled');
    await expect(footer).toHaveAttribute('data-continues', '');
    await expect.poll(() => shadow(footer)).not.toBe('none');
    const atTop = await edges();
    expect(atTop.foot).not.toBe(atTop.head);

    await body.hover();
    await page.mouse.wheel(0, 5000);
    await expect(header).toHaveAttribute('data-scrolled', '');
    await expect(footer).not.toHaveAttribute('data-continues');
    await expect.poll(edges).toStrictEqual({ foot: atTop.head, head: atTop.foot });
    expect(await shadow(header)).not.toBe('none');
    expect(await shadow(footer)).toBe('none');
  });
}

test('the bars hold their sizes, and Done fills a phone’s row and only its own width from 768', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(kitUrl);
  let open = await openAt(page, LAST);
  const title = () => open.sheet.getByRole('heading', { level: 2 });
  await expect(title()).toHaveCSS('font-size', '21px');
  await expect(title()).toHaveCSS('line-height', '28px');
  await expect(title()).toHaveCSS('font-weight', '600');
  const phoneDone = await boxOf(open.sheet.getByRole('button', { name: 'Done' }));
  expect([phoneDone.height, phoneDone.width]).toStrictEqual([44, PHONE.width - 40]);
  const close = await boxOf(open.sheet.getByRole('button', { name: 'Close' }));
  expect([close.height, close.width]).toStrictEqual([44, 44]);
  const line = await boxOf(title());
  expect(close.top + close.height / 2).toBeCloseTo(line.top + line.height / 2, 0);

  await page.setViewportSize(DESKTOP);
  await page.goto(kitUrl);
  open = await openAt(page, LAST);
  const done = open.sheet.getByRole('button', { name: 'Done' });
  await expect(done).toHaveCSS('padding-left', '20px');
  const wideDone = await boxOf(done);
  expect(wideDone.height).toBe(44);
  expect(wideDone.width).toBeLessThan(100);
  expect((await boxOf(open.sheet)).right - wideDone.right).toBe(32);
});

test('a sheet with one rule fits its text, keeps no cue, and wraps a long title clear of Close', async ({
  kitUrl,
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto(kitUrl);
  await page
    .getByRole('list', { exact: true, name: 'One changed rule' })
    .getByRole('button')
    .click();
  const sheet = page.getByRole('dialog', { name: /^What changed in the rules/u });
  await atRest(sheet);
  const body = sheet.locator('[data-slot="content-sheet-body"]');
  expect((await scrollOf(body)).end).toBe(0);
  await expect(body).not.toHaveAttribute('tabindex');
  await expect(sheet.locator('[data-slot="content-sheet-footer"]')).not.toHaveAttribute(
    'data-continues',
  );
  const title = await boxOf(sheet.getByRole('heading', { level: 2 }));
  expect(title.height).toBeGreaterThan(28);
  expect(title.right).toBeLessThanOrEqual(
    (await boxOf(sheet.getByRole('button', { name: 'Close' }))).left,
  );
  expect((await boxOf(sheet)).height).toBeLessThan(PHONE.height * 0.7);
});

for (const [name, viewport, text] of [
  ['a phone', PHONE, 16],
  ['the least phone', { height: 700, width: 320 }, 16],
  ['a phone at 200% text', PHONE, DOUBLE],
  ['a desktop', DESKTOP, 16],
  ['a desktop at 200% text', DESKTOP, DOUBLE],
] as const) {
  test(`on ${name}, a door’s title shows whole and its detail’s parts wrap whole, a dot only between two on one line`, async ({
    kitUrl,
    page,
  }) => {
    await setTextSize(page, text);
    await page.setViewportSize(viewport);
    await page.goto(kitUrl);
    const doors = doorsOf(page).getByRole('button');
    // The development host compiles the page as it is asked for: wait for it before measuring.
    await doors.first().waitFor();
    await expect(doors).toHaveCount(5);
    const column = await boxOf(doorsOf(page));
    for (const door of await doors.all()) {
      const box = await boxOf(door);
      // The fill reaches 4 past the text at each side (rem, so 8 at 200%).
      expect(box.left).toBeCloseTo(column.left - text / 4, 0);
      expect(box.right).toBeCloseTo(column.right + text / 4, 0);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(
        await door
          .locator('[data-slot="row-name"]')
          .evaluate((el) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(1);
      const parts = await partsOf(door.locator('[data-slot="row-detail"]'));
      expect(parts).toHaveLength(3);
      for (const [index, part] of parts.entries()) {
        const startsLine = index === 0 || part.top > (parts[index - 1]?.top ?? 0);
        expect(part.dotShows).toBe(!startsLine);
        // A part that starts a line starts at the title's edge; none leaves its line part-way.
        expect(startsLine ? part.left : 1).toBe(startsLine ? 0 : 1);
        // Only a part no line can hold breaks inside itself.
        expect(part.lines === 1 || !part.fits).toBe(true);
      }
    }
    // The longest title is never cut: it runs past two lines on a phone.
    if (viewport.width < 400) {
      const longest = doorTo(page, LAST).locator('[data-slot="row-name"]');
      expect((await boxOf(longest)).height).toBeGreaterThan(2 * 22);
    }
    expect(await pastTheSides(doorsOf(page))).toBeLessThanOrEqual(0);
  });
}

test('a door takes the group’s hover fill and focus ring', async ({ kitUrl, page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(kitUrl);
  const link = page.locator('[data-kit="link-doors"]').getByRole('link').first();
  const door = doorTo(page, FIRST);
  const looks: string[][][] = [];
  for (const target of [link, door]) {
    await target.hover();
    await page.waitForTimeout(250);
    const hovered = await look(target);
    await page.mouse.move(0, 0);
    await page.keyboard.press('Shift');
    await target.focus();
    await page.waitForTimeout(250);
    looks.push([hovered, await look(target)]);
  }
  expect(looks[1]).toStrictEqual(looks[0]);
});

for (const [name, viewport] of [
  ['a phone', PHONE],
  ['a desktop', DESKTOP],
  ['a phone held sideways', { height: 390, width: 844 }],
] as const) {
  test(`at 200% text on ${name}, nothing leaves the sheet’s sides and Done can be reached`, async ({
    kitUrl,
    page,
  }) => {
    await setTextSize(page, DOUBLE);
    await page.setViewportSize(viewport);
    await page.goto(kitUrl);
    const { body, item, sheet } = await openAt(page, LAST);
    expect(await pastTheSides(sheet)).toBeLessThanOrEqual(0);
    // Two lines of the text show at least, whatever the bars take.
    expect((await boxOf(body)).height).toBeGreaterThanOrEqual(2 * 46);
    const heading = item(LAST).getByRole('heading');
    await expect(heading).toBeFocused();
    // Its first line shows: neither the header nor the drawer's own focus reveal hides it.
    const start = (await boxOf(heading)).top - (await boxOf(body)).top;
    expect(start).toBeGreaterThanOrEqual(23.5);
    expect(start).toBeLessThanOrEqual((await boxOf(body)).height - 48);
    const done = sheet.getByRole('button', { name: 'Done' });
    await done.scrollIntoViewIfNeeded();
    await expect(done).toBeInViewport({ ratio: 1 });
    await done.click();
    await expect(sheet).toHaveCount(0);
  });
}
