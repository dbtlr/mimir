import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { paintedAt } from './color';
import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The preview drawer over the console's real shell (ADR 0019, MMR-873
 * refinement): from 768 up a modal 520 drawer from the top bar's bottom, over
 * a scrim of its own, that moves nothing on the page. A press outside it only
 * closes it, a press on a toast does not, and focus is the modal Drawer's.
 * Layout, the inert page, where a press lands, and focus are Chromium's.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const DESKTOP = { height: 900, width: 1280 };

async function openFeed(page: Page, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=preview-drawer`);
  await expect(card(page, 'A short preview')).toBeVisible();
}

/** A card's stretched target, by its title. */
function card(page: Page, title: string): Locator {
  return page.getByRole('button', { exact: true, name: title });
}

const drawer = (page: Page) => page.locator('[data-slot="drawer-content"]');
const topBar = (page: Page) => page.locator('header').first();

/**
 * Waits until nothing on the page is moving: the drawer's slide, and any
 * transition it set off. A live status dot pulses for ever, so endless
 * animations do not count.
 */
async function expectAtRest(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((animation) => animation.effect?.getTiming().iterations !== Infinity).length,
      ),
    )
    .toBe(0);
}

async function openPreview(page: Page, title: string): Promise<Locator> {
  await card(page, title).click();
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
  await expectAtRest(page);
  return drawer(page);
}

/** The boxes of the sidebar, the main column, and every card, rounded to the pixel. */
function pageBoxes(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('aside, main, [data-slot="feed-card"]')].map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [element.tagName, x, y, width, height].map((part) =>
        typeof part === 'number' ? Math.round(part) : part,
      );
    }),
  );
}

/** A colour Chromium computes for `className` in the page's theme, read from a probe. */
function colorOf(page: Page, className: string, property: 'backgroundColor' | 'borderTopColor') {
  return page.evaluate(
    ({ name, key }) => {
      const probe = document.createElement('div');
      probe.className = `border-t ${name}`;
      document.body.append(probe);
      const color = getComputedStyle(probe)[key];
      probe.remove();
      return color;
    },
    { key: property, name: className },
  );
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error('No box to measure');
  }
  return box;
}

test.describe('opening the drawer moves nothing on the page', () => {
  for (const width of [768, 1024, 1280, 1600]) {
    test(`at ${String(width)}: the sidebar, the column, and every card keep their boxes`, async ({
      page,
    }) => {
      await openFeed(page, { height: 900, width });
      await expectAtRest(page);
      const before = await pageBoxes(page);
      expect(before.some(([tag]) => tag === 'ASIDE')).toBe(width >= 1024);
      await openPreview(page, 'A short preview');
      expect(await pageBoxes(page)).toEqual(before);
    });
  }
});

test.describe('the drawer and its scrim', () => {
  test('is 520 wide at the right edge, from the top bar’s bottom to the viewport’s', async ({
    page,
  }) => {
    await openFeed(page);
    const bar = await boxOf(topBar(page));
    const box = await boxOf(await openPreview(page, 'A short preview'));
    expect(box.width).toBe(520);
    expect(box.x + box.width).toBe(DESKTOP.width);
    expect(box.y).toBeCloseTo(bar.y + bar.height, 0);
    expect(box.y + box.height).toBeCloseTo(DESKTOP.height, 0);
  });

  test('at rest, its last pixel column draws what the column beside it does: the slide leaves no stale marks', async ({
    page,
  }) => {
    // With UI SDK's will-change held at rest, the stale marks show on most runs, not every one.
    await openFeed(page);
    const box = await boxOf(await openPreview(page, 'A task whose details fail'));
    const shot = await page.screenshot({
      clip: { height: box.height, width: 2, x: DESKTOP.width - 2, y: box.y },
    });
    const [inner, last] = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context?.drawImage(image, 0, 0);
      const column = (x: number) =>
        [...(context?.getImageData(x, 0, 1, image.height).data ?? [])].join(',');
      return [column(0), column(1)];
    }, shot.toString('base64'));
    expect(last).toBe(inner);
  });

  test('on a phone, at rest, draws the footer’s hairline and Open’s top edge each one device pixel tall', async ({
    page,
  }) => {
    // UI SDK's will-change held at rest kept the sheet's layer as rastered mid-slide: each edge spread over 2 to 3 rows.
    await page.emulateMedia({ colorScheme: 'dark' });
    await openFeed(page, { height: 860, width: 390 });
    const sheet = await openPreview(page, 'A short preview');
    const footer = await boxOf(sheet.locator('[data-slot="preview-footer"]'));
    const open = await boxOf(sheet.getByRole('link', { name: 'Open MMR-1' }));
    for (const [edge, x, y] of [
      ['the footer’s hairline', footer.x + 40, footer.y],
      ['Open’s top edge', open.x + open.width / 2, open.y],
    ] as const) {
      const rows = [];
      for (let row = Math.round(y) - 3; row <= Math.round(y) + 3; row += 1) {
        rows.push(await paintedAt(page, x, row));
      }
      const [ground] = rows;
      const marked = rows.filter(
        (color) => color.r !== ground?.r || color.g !== ground.g || color.b !== ground.b,
      );
      expect(marked, edge).toHaveLength(1);
    }
  });

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`lies over a scrim of its own in ${colorScheme}: well-950 at 45%, unblurred, leaving the top bar undimmed`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await openFeed(page);
      const bar = await boxOf(topBar(page));
      const overlay = await colorOf(page, 'bg-well-950/70', 'backgroundColor');
      await openPreview(page, 'A short preview');
      const scrim = page.locator('[data-slot="drawer-backdrop"]');
      const box = await boxOf(scrim);
      expect(box.y).toBeCloseTo(bar.y + bar.height, 0);
      expect(box.y + box.height).toBeCloseTo(DESKTOP.height, 0);
      const style = await scrim.evaluate((element) => {
        const computed = getComputedStyle(element);
        return { backdrop: computed.backdropFilter, color: computed.backgroundColor };
      });
      expect(style.backdrop).toBe('none');
      // The overlay scrim's colour, the theme's own well-950, at 45% in place of its 70%.
      expect(overlay).toMatch(/ \/ 0\.7\)$/u);
      expect(style.color).toBe(overlay.replace(/ \/ 0\.7\)$/u, ' / 0.45)'));
    });
  }
});

test.describe('a press outside the drawer only closes it', () => {
  test('on a card’s own button: the button does not run', async ({ page }) => {
    await openFeed(page);
    const start = await boxOf(page.getByRole('button', { name: 'Start MMR-2' }));
    await openPreview(page, 'A short preview');
    await page.mouse.click(start.x + start.width / 2, start.y + start.height / 2);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('main')).toHaveAttribute('data-presses', '0');
  });

  test('on another card: no preview opens', async ({ page }) => {
    await openFeed(page);
    const other = await boxOf(card(page, 'A preview whose action is refused'));
    await openPreview(page, 'A short preview');
    await page.mouse.click(other.x + other.width / 2, other.y + other.height / 2);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expectAtRest(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card(page, 'A preview whose action is refused')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  test('on the top bar’s link home: the page stays', async ({ page }) => {
    await openFeed(page);
    const home = await boxOf(topBar(page).getByRole('link', { name: 'Mimir' }));
    await openPreview(page, 'A short preview');
    // A raw press: the link is inert under the open drawer, which Playwright's own click waits out.
    await page.mouse.click(home.x + home.width / 2, home.y + home.height / 2);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card(page, 'A short preview')).toBeVisible();
    await expect(page.locator('main')).not.toHaveText('Home');
  });
});

test.describe('a toast raised while the drawer is open', () => {
  test('takes a press on its button, and the drawer stays open', async ({ page }) => {
    await openFeed(page);
    const sheet = await openPreview(page, 'A preview whose action is refused');
    await page.getByRole('button', { name: 'Refuse MMR-3' }).click();
    const retry = page.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(page.locator('body')).toHaveAttribute('data-retried', '1');
    await expect(sheet).toBeVisible();
    await expect(
      page.getByRole('dialog', { name: 'A preview whose action is refused' }),
    ).toBeVisible();
  });

  test('ends 20 short of the drawer', async ({ page }) => {
    await openFeed(page);
    await openPreview(page, 'A preview whose action is refused');
    await page.getByRole('button', { name: 'Refuse MMR-3' }).click();
    const notice = page.locator('[data-slot="toast"]');
    await expect(notice).toBeVisible();
    await expectAtRest(page);
    const box = await boxOf(notice);
    expect(box.x + box.width).toBeLessThanOrEqual(DESKTOP.width - 520 - 20 + 0.5);
  });

  test('ends 20 short of the drawer on a notched phone held sideways', async ({ page }) => {
    // The toast starts 20 past the left inset (DESIGN.md, The frame's side insets), so its cap
    // gives that inset back as well as the drawer's 520 and its own 20s.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { bottom: 21, left: 59, right: 47, top: 0 },
    });
    const landscape = { height: 390, width: 844 };
    await openFeed(page, landscape);
    const sheet = await openPreview(page, 'A preview whose action is refused');
    await page.getByRole('button', { name: 'Refuse MMR-3' }).click();
    const notice = page.locator('[data-slot="toast"]');
    await expect(notice).toBeVisible();
    await expectAtRest(page);
    const box = await boxOf(notice);
    expect(Math.round(box.x)).toBe(59 + 20);
    expect(box.x + box.width).toBeLessThanOrEqual((await boxOf(sheet)).x - 20 + 0.5);
  });
});

test.describe('focus is the modal Drawer’s', () => {
  test('the title takes focus; Tab runs Close, Open, the action, and wraps to Close', async ({
    page,
  }) => {
    await openFeed(page);
    await openPreview(page, 'A preview whose action is refused');
    await expect(
      page.getByRole('dialog').getByRole('heading', { name: 'A preview whose action is refused' }),
    ).toBeFocused();
    const close = page.getByRole('button', { name: 'Close preview' });
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    // The dialog's Open: the card's ID link under the scrim shares its name (MMR-873).
    await expect(page.getByRole('dialog').getByRole('link', { name: 'Open MMR-3' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Refuse MMR-3' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
  });

  test('Shift+Tab from the title, or from Close, reaches the drawer’s last control', async ({
    page,
  }) => {
    await openFeed(page);
    await openPreview(page, 'A preview whose action is refused');
    const last = page.getByRole('button', { name: 'Refuse MMR-3' });
    await page.keyboard.press('Shift+Tab');
    await expect(last).toBeFocused();
    await page.getByRole('button', { name: 'Close preview' }).focus();
    await page.keyboard.press('Shift+Tab');
    await expect(last).toBeFocused();
  });

  test('Escape closes it, and focus returns to the card that opened it', async ({ page }) => {
    await openFeed(page);
    await openPreview(page, 'A short preview');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card(page, 'A short preview')).toBeFocused();
  });
});

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const [colorScheme, cue] of [
  ['dark', 'border-ink-ghost'],
  ['light', 'border-line-bright'],
] as const) {
  test.describe(`the desktop footer’s overflow cue in ${colorScheme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme });
    });

    test('shows while the body runs on under the footer, and goes at its end', async ({ page }) => {
      await openFeed(page);
      const sheet = await openPreview(page, 'A long preview');
      const footer = sheet.locator('[data-slot="preview-footer"]');
      await expect(footer).toHaveAttribute('data-continues', '');
      await expect(footer).toHaveCSS(
        'border-top-color',
        await colorOf(page, cue, 'borderTopColor'),
      );
      await sheet.locator('[data-slot="preview-body"]').evaluate((body) => {
        body.scrollTop = body.scrollHeight;
      });
      await expect(footer).not.toHaveAttribute('data-continues');
      await expect(footer).toHaveCSS(
        'border-top-color',
        await colorOf(page, 'border-line', 'borderTopColor'),
      );
    });

    test('does not show when the body fits', async ({ page }) => {
      await openFeed(page);
      const sheet = await openPreview(page, 'A short preview');
      const footer = sheet.locator('[data-slot="preview-footer"]');
      await expect(footer).not.toHaveAttribute('data-continues');
      await expect(footer).toHaveCSS(
        'border-top-color',
        await colorOf(page, 'border-line', 'borderTopColor'),
      );
    });
  });
}
