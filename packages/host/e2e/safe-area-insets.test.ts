import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * A notched phone held sideways reports a left and a right safe-area inset,
 * and the console is laid out under both (`viewport-fit=cover`). The frame
 * takes them (DESIGN.md, Sheets, panels, dialogs; MMR-947): the shell, the
 * Form sheet, the preview panel, and the Walkthrough keep every control and
 * every line of text clear of the notch side, while their grounds and
 * hairlines still run to the screen's edge. Held upright the side insets are
 * zero, and nothing moves.
 *
 * Chromium sets `env(safe-area-inset-*)` from the DevTools protocol's
 * `Emulation.setSafeAreaInsetsOverride`, so the stylesheet's own `env()`
 * reads are what these checks exercise. The two sides differ on purpose
 * (a phone reports the same on both), so a side taken from the wrong inset
 * shows.
 */

type Insets = { top: number; right: number; bottom: number; left: number };

const LANDSCAPE = { height: 390, width: 844 };
const PORTRAIT = { height: 844, width: 390 };
const LANDSCAPE_INSETS: Insets = { bottom: 21, left: 59, right: 47, top: 0 };
const PORTRAIT_INSETS: Insets = { bottom: 34, left: 0, right: 0, top: 59 };

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

/** Opens a harness form at `viewport` with the device reporting `insets`. */
async function openAt(
  page: Page,
  form: string,
  viewport: { width: number; height: number },
  insets: Insets,
) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  await page.setViewportSize(viewport);
  await page.goto(`${harness.origin}?form=${form}`);
}

/** Waits for a sheet or drawer to finish moving, so it is measured at rest. */
async function atRest(page: Page, selector: string) {
  const surface = page.locator(selector).first();
  await expect(surface).toBeVisible();
  await expect.poll(() => surface.evaluate((element) => element.getAnimations().length)).toBe(0);
}

/**
 * Every line of text and every control under `rootSelector` that reaches into
 * the left `left` or the right `right` pixels of the viewport, named by its
 * text or its tag. Hidden parts, and the screen-reader-only text a 1px box
 * clips, are not on screen and are skipped. A focusable scroll region is a
 * ground that runs to the edge, as a header's is, so only what it holds counts.
 */
function strays(page: Page, rootSelector: string, insets: Insets): Promise<string[]> {
  return page.evaluate(
    ({ selector, left, right }) => {
      const root = document.querySelector(selector);
      if (root === null) {
        return [`no ${selector}`];
      }
      const width = document.documentElement.clientWidth;
      const outside = (rect: DOMRect) =>
        rect.width > 0 &&
        rect.height > 0 &&
        (rect.left < left - 0.5 || rect.right > width - right + 0.5);
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- it runs in the page, inside this callback
      const offScreen = (element: Element) => {
        if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
          return true;
        }
        for (let at: Element | null = element; at !== null; at = at.parentElement) {
          const box = at.getBoundingClientRect();
          if (box.width <= 1 && box.height <= 1) {
            return true;
          }
        }
        return false;
      };
      const found: string[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.textContent?.trim() ?? '';
        const parent = node.parentElement;
        if (text === '' || parent === null || offScreen(parent)) {
          continue;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        if ([...range.getClientRects()].some(outside)) {
          found.push(`text "${text.slice(0, 40)}"`);
        }
      }
      const controls = root.querySelectorAll(
        'a[href], button, input, select, textarea, [role="button"], [role="radio"], [tabindex]',
      );
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- it runs in the page, inside this callback
      const scrolls = (element: Element) =>
        ['auto', 'scroll'].includes(getComputedStyle(element).overflowY);
      for (const control of controls) {
        if (!offScreen(control) && !scrolls(control) && outside(control.getBoundingClientRect())) {
          const name =
            control.getAttribute('aria-label') ?? control.textContent?.trim().slice(0, 40) ?? '';
          found.push(`${control.tagName.toLowerCase()} "${name}"`);
        }
      }
      return found;
    },
    { left: insets.left, right: insets.right, selector: rootSelector },
  );
}

/**
 * Every line of text and every control under `rootSelector` that shows in the
 * bottom `bottom` pixels of the viewport, the home indicator's band, named by
 * its text or its tag. Each box is first cut to its clipping ancestors, since
 * what a scroller clips (a page's rows below the fold) is not on screen.
 */
function inBottomBand(page: Page, rootSelector: string, insets: Insets): Promise<string[]> {
  return page.evaluate(
    ({ selector, bottom }) => {
      const root = document.querySelector(selector);
      if (root === null) {
        return [`no ${selector}`];
      }
      const limit = document.documentElement.clientHeight - bottom + 0.5;
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- it runs in the page, inside this callback
      const reaches = (element: Element, rect: DOMRect) => {
        if (
          rect.width <= 1 ||
          rect.height <= 1 ||
          !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        ) {
          return false;
        }
        let { top, bottom: end } = rect;
        for (let at = element.parentElement; at !== null; at = at.parentElement) {
          const style = getComputedStyle(at);
          if (style.overflowY !== 'visible') {
            const box = at.getBoundingClientRect();
            // A scroller's rows pass through its bottom padding on the way to its end, where
            // they rest above it, so a scroller clears the band by its padding.
            const scrolls = ['auto', 'scroll'].includes(style.overflowY);
            const room = scrolls
              ? Number.parseFloat(style.paddingBottom) + Number.parseFloat(style.borderBottomWidth)
              : 0;
            top = Math.max(top, box.top);
            end = Math.min(end, box.bottom - room);
          }
        }
        return end > top && end > limit;
      };
      const found: string[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.textContent?.trim() ?? '';
        const parent = node.parentElement;
        if (text === '' || parent === null) {
          continue;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        if ([...range.getClientRects()].some((rect) => reaches(parent, rect))) {
          found.push(`text "${text.slice(0, 40)}"`);
        }
      }
      for (const control of root.querySelectorAll('a[href], button, input, select, textarea')) {
        if (reaches(control, control.getBoundingClientRect())) {
          const name =
            control.getAttribute('aria-label') ?? control.textContent?.trim().slice(0, 40) ?? '';
          found.push(`${control.tagName.toLowerCase()} "${name}"`);
        }
      }
      return found;
    },
    { bottom: insets.bottom, selector: rootSelector },
  );
}

/** For each named selector, its side padding and where its box starts and ends, rounded. */
function sides(page: Page, parts: Record<string, string>) {
  return page.evaluate((named) => {
    const measured: Record<string, string> = {};
    for (const [name, selector] of Object.entries(named)) {
      const element = document.querySelector(selector);
      if (element === null) {
        measured[name] = 'missing';
        continue;
      }
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      measured[name] =
        `pad ${String(Math.round(Number.parseFloat(style.paddingLeft)))}/` +
        `${String(Math.round(Number.parseFloat(style.paddingRight)))}, ` +
        `box ${String(Math.round(box.left))}..${String(Math.round(box.right))}`;
    }
    return measured;
  }, parts);
}

const SHELL = {
  footer: '[data-slot="shell"] footer',
  page: '[data-slot="shell-page"]',
  topBar: '[data-slot="shell"] > header',
};

const IN_PAGE = {
  band: '[data-slot="list-group-head"]',
  banner: '[data-slot="shell-page"] [role="status"]',
  scroller: '[data-testid="record-scroll"]',
};

const NEEDS_YOU = {
  bar: '[data-slot="work-through-bar"]',
  button: '[data-slot="work-through-bar"] a',
};

const FORM_SHEET = {
  body: '[data-slot="drawer-content"] [data-slot="form-sheet-body"]',
  footer: '[data-slot="form-sheet-footer"]',
  header: '[data-slot="form-sheet-header"]',
  sheet: '[data-slot="drawer-content"]',
};

const PREVIEW = {
  body: '[data-slot="preview-body"]',
  close: '[data-slot="preview-close"]',
  footer: '[data-slot="preview-footer"]',
  header: '[data-slot="drawer-content"] header',
  panel: '[data-slot="drawer-content"]',
};

const WALKTHROUGH = {
  bar: '[data-slot="walkthrough-bar"]',
  body: '[data-slot="walkthrough-body"]',
  header: '[data-slot="walkthrough-top"] header',
  top: '[data-slot="walkthrough-top"]',
};

test.describe('held sideways under a notch', () => {
  test('the shell keeps its top bar and its page clear of both sides', async ({ page }) => {
    await openAt(page, 'shell-frame', LANDSCAPE, LANDSCAPE_INSETS);
    await expect(page.getByRole('heading', { name: 'Mimir' })).toBeVisible();
    expect(await strays(page, '[data-slot="shell"]', LANDSCAPE_INSETS)).toEqual([]);
    expect(await inBottomBand(page, '[data-slot="shell"]', LANDSCAPE_INSETS)).toEqual([]);
    // The top bar's and the version footer's grounds and hairlines run to both
    // edges, their sides starting past each inset. The routed page takes the
    // insets as its own padding, so every page's gutter starts past them.
    expect(await sides(page, SHELL)).toEqual({
      footer: 'pad 71/59, box 0..844',
      page: 'pad 59/47, box 0..844',
      topBar: 'pad 67/55, box 0..844',
    });
  });

  test('an in-page banner and a list band run to both edges, their text inset once', async ({
    page,
  }) => {
    await openAt(page, 'shell-frame&page=list', LANDSCAPE, LANDSCAPE_INSETS);
    await expect(page.getByRole('heading', { name: 'In progress' })).toBeVisible();
    expect(await strays(page, '[data-slot="shell"]', LANDSCAPE_INSETS)).toEqual([]);
    expect(await inBottomBand(page, '[data-slot="shell"]', LANDSCAPE_INSETS)).toEqual([]);
    // The Offline banner's ground and hairline, the record column's scroller,
    // and a group's heading band (whose hairline shows while it pins) meet both
    // edges; the banner's 12 and the band's 20 gutter start past each inset.
    expect(await sides(page, IN_PAGE)).toEqual({
      band: 'pad 79/67, box 0..844',
      banner: 'pad 71/59, box 0..844',
      scroller: 'pad 59/47, box 0..844',
    });
  });

  test("the Needs you page's Work through bar runs to both edges, its button inset once", async ({
    page,
  }) => {
    await openAt(page, 'shell-frame&page=needs-you', LANDSCAPE, LANDSCAPE_INSETS);
    await expect(page.getByRole('link', { name: 'Work through 1 item' })).toBeVisible();
    expect(await strays(page, '[data-slot="shell"]', LANDSCAPE_INSETS)).toEqual([]);
    expect(await inBottomBand(page, '[data-slot="shell"]', LANDSCAPE_INSETS)).toEqual([]);
    // The bar's ground and hairline meet both edges; its content column, with
    // its own 20 gutter, starts past each inset, so the button ends 47 + 20 short.
    expect(await sides(page, NEEDS_YOU)).toEqual({
      bar: 'pad 59/47, box 0..844',
      button: 'pad 20/20, box 603..777',
    });
  });

  test('a Walkthrough opened from the page takes none of the page bleed', async ({ page }) => {
    // The layer renders in place inside the routed page (the top layer), so its
    // own Offline banner must not cancel the page's insets a second time.
    await openAt(page, 'shell-frame&page=list&walkthrough', LANDSCAPE, LANDSCAPE_INSETS);
    await atRest(page, '[role="dialog"]');
    expect(await strays(page, '[role="dialog"]', LANDSCAPE_INSETS)).toEqual([]);
    expect(await inBottomBand(page, '[role="dialog"]', LANDSCAPE_INSETS)).toEqual([]);
    expect(await sides(page, { banner: '[data-slot="walkthrough-top"] [role="status"]' })).toEqual({
      banner: 'pad 71/59, box 0..844',
    });
  });

  test('the project drawer keeps its rows clear of the notch it opens beside', async ({ page }) => {
    await openAt(page, 'shell-frame', LANDSCAPE, LANDSCAPE_INSETS);
    await page.getByRole('button', { name: 'Open project menu' }).click();
    await atRest(page, '[data-slot="drawer-content"]');
    expect(await strays(page, '[data-slot="drawer-content"]', LANDSCAPE_INSETS)).toEqual([]);
    expect(await inBottomBand(page, '[data-slot="drawer-content"]', LANDSCAPE_INSETS)).toEqual([]);
    // A drawer from the left takes the left inset alone: its right edge is far from the notch.
    expect(await sides(page, { drawer: '[data-slot="drawer-content"]' })).toEqual({
      drawer: 'pad 71/12, box 0..300',
    });
  });

  test('a Form sheet keeps its header, fields, and footer clear of the notch', async ({ page }) => {
    await openAt(page, 't3', LANDSCAPE, LANDSCAPE_INSETS);
    await atRest(page, FORM_SHEET.sheet);
    expect(await strays(page, FORM_SHEET.sheet, LANDSCAPE_INSETS)).toEqual([]);
    expect(await inBottomBand(page, FORM_SHEET.sheet, LANDSCAPE_INSETS)).toEqual([]);
    // From 768 the sheet is a 640 drawer at the right edge, inside a 1px left
    // border: it takes the right inset alone, since its left edge is nowhere
    // near the notch.
    expect(await sides(page, FORM_SHEET)).toEqual({
      body: 'pad 32/79, box 205..844',
      footer: 'pad 32/79, box 205..844',
      header: 'pad 32/71, box 205..844',
      sheet: 'pad 0/0, box 204..844',
    });
  });

  test('the preview panel keeps its close, text, and footer clear of the notch', async ({
    page,
  }) => {
    await openAt(page, 'preview-panel', LANDSCAPE, LANDSCAPE_INSETS);
    await atRest(page, PREVIEW.panel);
    expect(await strays(page, PREVIEW.panel, LANDSCAPE_INSETS)).toEqual([]);
    expect(await inBottomBand(page, PREVIEW.panel, LANDSCAPE_INSETS)).toEqual([]);
    expect(await sides(page, PREVIEW)).toEqual({
      body: 'pad 32/79, box 325..844',
      close: 'pad 0/0, box 739..775',
      footer: 'pad 32/79, box 325..844',
      header: 'pad 32/111, box 325..844',
      panel: 'pad 0/0, box 324..844',
    });
  });

  test('the Walkthrough keeps its header, body, and reply bar clear of the notch', async ({
    page,
  }) => {
    await openAt(page, 'walkthrough', LANDSCAPE, LANDSCAPE_INSETS);
    await atRest(page, '[role="dialog"]');
    expect(await strays(page, '[role="dialog"]', LANDSCAPE_INSETS)).toEqual([]);
    expect(await inBottomBand(page, '[role="dialog"]', LANDSCAPE_INSETS)).toEqual([]);
    // The rail beside the body (300 here) meets the left edge, so the body
    // beside it takes the right inset alone.
    expect(await sides(page, WALKTHROUGH)).toEqual({
      bar: 'pad 48/95, box 300..844',
      body: 'pad 48/95, box 300..844',
      header: 'pad 83/71, box 0..844',
      top: 'pad 0/0, box 0..844',
    });
  });
});

test.describe('held upright, the side insets are zero and nothing moves', () => {
  test('the shell', async ({ page }) => {
    await openAt(page, 'shell-frame', PORTRAIT, PORTRAIT_INSETS);
    await expect(page.getByRole('heading', { name: 'Mimir' })).toBeVisible();
    // The version footer's text sits above the home indicator held either way.
    expect(await inBottomBand(page, '[data-slot="shell"]', PORTRAIT_INSETS)).toEqual([]);
    expect(await sides(page, SHELL)).toEqual({
      footer: 'pad 12/12, box 0..390',
      page: 'pad 0/0, box 0..390',
      topBar: 'pad 8/8, box 0..390',
    });
  });

  test('an in-page banner and a list band', async ({ page }) => {
    await openAt(page, 'shell-frame&page=list', PORTRAIT, PORTRAIT_INSETS);
    await expect(page.getByRole('heading', { name: 'In progress' })).toBeVisible();
    expect(await sides(page, IN_PAGE)).toEqual({
      band: 'pad 14/14, box 0..390',
      banner: 'pad 12/12, box 0..390',
      scroller: 'pad 0/0, box 0..390',
    });
  });

  test("the Needs you page's Work through bar", async ({ page }) => {
    await openAt(page, 'shell-frame&page=needs-you', PORTRAIT, PORTRAIT_INSETS);
    await expect(page.getByRole('link', { name: 'Work through 1 item' })).toBeVisible();
    expect(await sides(page, NEEDS_YOU)).toEqual({
      bar: 'pad 0/0, box 0..390',
      button: 'pad 20/20, box 14..376',
    });
  });

  test('a Form sheet', async ({ page }) => {
    await openAt(page, 't3', PORTRAIT, PORTRAIT_INSETS);
    await atRest(page, FORM_SHEET.sheet);
    expect(await sides(page, FORM_SHEET)).toEqual({
      body: 'pad 20/20, box 0..390',
      footer: 'pad 20/20, box 0..390',
      header: 'pad 20/8, box 0..390',
      sheet: 'pad 0/0, box 0..390',
    });
  });

  test('the preview panel', async ({ page }) => {
    await openAt(page, 'preview-panel', PORTRAIT, PORTRAIT_INSETS);
    await atRest(page, PREVIEW.panel);
    expect(await sides(page, PREVIEW)).toEqual({
      body: 'pad 20/20, box 0..390',
      close: 'pad 0/0, box 338..382',
      footer: 'pad 20/20, box 0..390',
      header: 'pad 20/56, box 0..390',
      panel: 'pad 0/0, box 0..390',
    });
  });

  test('the Walkthrough', async ({ page }) => {
    await openAt(page, 'walkthrough', PORTRAIT, PORTRAIT_INSETS);
    await atRest(page, '[role="dialog"]');
    expect(await sides(page, WALKTHROUGH)).toEqual({
      bar: 'pad 20/20, box 0..390',
      body: 'pad 20/20, box 0..390',
      header: 'pad 20/20, box 0..390',
      top: 'pad 0/0, box 0..390',
    });
  });
});
