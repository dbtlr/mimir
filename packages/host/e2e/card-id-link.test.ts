import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * A feed card's ID as the link to its record (ADR 0019, MMR-873 refinement;
 * DESIGN.md, Feed blocks, Card, ID link), over the preview drawer's harness:
 * from 768 up the ID is a link whose 36 tall target sits above the card's
 * stretched target and clear of its neighbours; it takes the link look while
 * the card is hovered or holds keyboard focus, and moves nothing; below 768 it
 * is plain text; and under the open drawer a press on it only closes the
 * drawer. Hit areas, colours, focus, and the accessibility tree are Chromium's.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const DESKTOP = { height: 900, width: 1280 };
const PHONE = { height: 844, width: 390 };

/** The card with a project's name and an age: "● In progress MMR-1 Mimir … 9m". */
const SHORT = 'A short preview';

async function openFeed(page: Page, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=preview-drawer`);
  await expect(page.getByRole('button', { exact: true, name: SHORT })).toBeVisible();
}

/** A card, by its title. */
function cardOf(page: Page, title: string): Locator {
  return page
    .locator('[data-slot="feed-card"]')
    .filter({ has: page.getByRole('button', { exact: true, name: title }) });
}

/** A card's ID link, by the card's title. */
function idLink(page: Page, title: string): Locator {
  return cardOf(page, title).locator('[data-slot="feed-card-id"]');
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('No box to measure');
  }
  return box;
}

/** Whether a press `by` past the link's drawn box, at the edge or middle given, lands on the link. */
function hitsAt(
  link: Locator,
  point: { x: 'left' | 'centre' | 'right'; y: 'top' | 'middle' | 'bottom' },
  by: number,
) {
  return link.evaluate(
    (element, [x, y, reach]) => {
      const box = element.getBoundingClientRect();
      const across = {
        centre: box.left + box.width / 2,
        left: box.left - reach,
        right: box.right + reach,
      };
      const down = {
        bottom: box.bottom + reach,
        middle: box.top + box.height / 2,
        top: box.top - reach,
      };
      const hit = document.elementFromPoint(across[x], down[y]);
      return hit !== null && element.contains(hit);
    },
    [point.x, point.y, by] as const,
  );
}

/** A colour Chromium computes for a text-colour class in the page's theme, read from a probe. */
function textColor(page: Page, className: string) {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.className = name;
    document.body.append(probe);
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  }, className);
}

/** The link's ink, underline, and underline offset as Chromium computes them. */
function linkLook(link: Locator) {
  return link.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      color: style.color,
      line: style.textDecorationLine,
      offset: style.textUnderlineOffset,
    };
  });
}

/** Every card's box, rounded to the pixel. */
function cardBoxes(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-slot="feed-card"]')].map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }),
  );
}

test.describe('the ID link’s target', () => {
  for (const width of [768, 1280]) {
    test(`at ${String(width)}: is 36 tall and 8 wider than the ID, above the stretched target, and clear of its neighbours`, async ({
      page,
    }) => {
      await openFeed(page, { height: 900, width });
      const link = idLink(page, SHORT);
      await expect(link).toHaveText('MMR-1');
      const box = await boxOf(link);
      expect(box.height).toBe(20);
      // 8 above and below the 20 line, and 4 past each end, probed a pixel inside and outside each
      // edge: Chromium rounds a hit test's half-pixel point onto the edge.
      for (const y of ['top', 'bottom'] as const) {
        expect(await hitsAt(link, { x: 'centre', y }, 7)).toBe(true);
        expect(await hitsAt(link, { x: 'centre', y }, 9)).toBe(false);
      }
      for (const x of ['left', 'right'] as const) {
        expect(await hitsAt(link, { x, y: 'middle' }, 3)).toBe(true);
        expect(await hitsAt(link, { x, y: 'middle' }, 5)).toBe(false);
      }
      // Inside the card's padding, and clear of the title under it and the lead and project beside it.
      const card = await boxOf(cardOf(page, SHORT));
      const title = await boxOf(cardOf(page, SHORT).getByRole('heading', { level: 3 }));
      const lead = await boxOf(cardOf(page, SHORT).getByText('In progress', { exact: true }));
      const project = await boxOf(cardOf(page, SHORT).getByText('Mimir', { exact: true }));
      expect(box.y - 8).toBeGreaterThanOrEqual(card.y);
      expect(box.y + box.height + 8).toBeLessThanOrEqual(title.y + 0.5);
      expect(lead.x + lead.width).toBeLessThanOrEqual(box.x - 4 + 0.5);
      expect(box.x + box.width + 4).toBeLessThanOrEqual(project.x + 0.5);
    });
  }
});

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const colorScheme of ['dark', 'light'] as const) {
  test(`in ${colorScheme}: hovering the card moves nothing and gives the ID the link look`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await openFeed(page);
    const link = idLink(page, SHORT);
    const dim = await textColor(page, 'text-ink-dim');
    const accent = await textColor(page, 'text-accent-foreground');
    expect(dim).not.toBe(accent);
    expect(await linkLook(link)).toStrictEqual({ color: dim, line: 'none', offset: '3px' });
    const before = await cardBoxes(page);
    await page.getByRole('button', { exact: true, name: SHORT }).hover();
    await expect
      .poll(() => linkLook(link))
      .toStrictEqual({
        color: accent,
        line: 'underline',
        offset: '3px',
      });
    expect(await cardBoxes(page)).toStrictEqual(before); // The neighbouring card's ID keeps its plain look.
    expect((await linkLook(idLink(page, 'A long preview'))).line).toBe('none');
  });
}

test.describe('keyboard focus', () => {
  test('reaches the link first in its card and rings it; the card keeps the link look while it holds focus', async ({
    page,
  }) => {
    await openFeed(page);
    // The card before it ends in its own button, so Tab from there enters this card.
    await page.getByRole('button', { name: 'Start MMR-2' }).focus();
    await page.keyboard.press('Tab');
    const link = idLink(page, SHORT);
    await expect(link).toBeFocused();
    const ring = await link.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        offset: style.outlineOffset,
        radius: style.borderTopLeftRadius,
        style: style.outlineStyle,
        width: style.outlineWidth,
      };
    });
    expect(ring).toStrictEqual({ offset: '2px', radius: '4px', style: 'solid', width: '2px' });
    const accent = await textColor(page, 'text-accent-foreground');
    expect((await linkLook(link)).line).toBe('underline');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { exact: true, name: SHORT })).toBeFocused();
    expect(await linkLook(link)).toStrictEqual({ color: accent, line: 'underline', offset: '3px' });
  });
});

test.describe('a press on the ID', () => {
  test('opens the record’s page, and no preview', async ({ page }) => {
    await openFeed(page);
    await idLink(page, 'A preview whose action is refused').click();
    await expect(page.locator('main')).toHaveText('Record MMR-3');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('with the drawer open, on another card’s ID: closes the drawer and stays on the page', async ({
    page,
  }) => {
    await openFeed(page);
    const other = await boxOf(idLink(page, 'A long preview'));
    await page.getByRole('button', { exact: true, name: SHORT }).click();
    await expect(page.getByRole('dialog', { name: SHORT })).toBeVisible();
    // A raw press: the link is inert under the open drawer, which Playwright's own click waits out.
    await page.mouse.click(other.x + other.width / 2, other.y + other.height / 2);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { exact: true, name: SHORT })).toBeVisible();
    await expect(page.locator('main')).not.toHaveText(/^Record/u);
  });
});

test('at 390 the ID is plain text', async ({ page }) => {
  await openFeed(page, PHONE);
  await expect(cardOf(page, SHORT).getByRole('link')).toHaveCount(0);
  await expect(cardOf(page, SHORT).getByText('MMR-1', { exact: true })).toBeVisible();
});

test('the link is named as Open is, and the card is still described by its plain status line', async ({
  page,
}) => {
  await openFeed(page);
  // Chromium's own accessibility tree, not Playwright's name computation.
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const named = (role: string, name: string) =>
    nodes.find((node) => node.role?.value === role && node.name?.value === name);
  expect(named('link', 'Open MMR-1')).toBeDefined();
  expect(named('button', SHORT)?.description?.value).toBe('In progress MMR-1 Mimir 9m');
});
