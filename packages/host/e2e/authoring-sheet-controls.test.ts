import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * New task's Parent, Depends on, and Tags in Chromium (MMR-846,
 * DESIGN.md, Color roles and Sizes): each is the Form sheet's own control, so
 * its edge meets 3:1 on the panel as Description's does, it stands 44 tall,
 * and its text is the control's 15 / 22. Removing a dependency's chip or
 * closing a picker never drops focus to the page body.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

/** Longer than a sheet's slide and a control's color transition. */
const SETTLE = 600;

/** Longer than Depends on's search debounce (250). */
const DEBOUNCE = 400;

const VIEWS = [
  { hasTouch: true, isMobile: true, name: 'a phone', viewport: { height: 844, width: 390 } },
  { hasTouch: false, isMobile: false, name: 'a desktop', viewport: { height: 800, width: 1280 } },
];

async function openSheet(
  browser: Browser,
  view: Omit<(typeof VIEWS)[number], 'name'>,
  theme = 'dark',
) {
  const context = await browser.newContext(view);
  const page = await context.newPage();
  await page.goto(`${harness.origin}?form=authoring&theme=${theme}`);
  const sheet = page.getByRole('dialog', { name: 'New task' });
  await sheet.waitFor();
  await page.waitForTimeout(SETTLE);
  return { context, page, sheet };
}

type Rgba = { r: number; g: number; b: number; a: number };

function rgba(color: string): Rgba {
  const [r = 0, g = 0, b = 0, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return { a, b, g, r };
}

function luminance({ r, g, b }: Rgba): number {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((value) => {
    const c = value / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** The WCAG contrast of `control`'s top edge, composited, against the sheet panel behind it. */
async function edgeContrast(control: Locator): Promise<number> {
  const colors = await control.evaluate((element) => ({
    edge: getComputedStyle(element).borderTopColor,
    ground: getComputedStyle(element.closest('[role=dialog]') ?? document.body).backgroundColor,
  }));
  const ground = rgba(colors.ground);
  const edge = rgba(colors.edge);
  const over = (channel: 'r' | 'g' | 'b') =>
    edge[channel] * edge.a + ground[channel] * (1 - edge.a);
  const lines = [luminance({ a: 1, b: over('b'), g: over('g'), r: over('r') }), luminance(ground)];
  return (Math.max(...lines) + 0.05) / (Math.min(...lines) + 0.05);
}

/** The sheet's controls under check, the Signals group opened so Tags shows. */
async function controls(page: Page, sheet: Locator) {
  await sheet.getByRole('button', { name: /^Signals/ }).click();
  const tags = sheet.getByRole('textbox', { name: /^Tags/ });
  await tags.waitFor();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(SETTLE);
  return {
    deps: sheet.locator('[data-slot=combobox-chips]'),
    depsBox: sheet.getByRole('combobox', { name: /^Depends on/ }),
    description: sheet.getByRole('textbox', { name: /^Description/ }),
    home: sheet.getByRole('button', { name: /^Parent/ }),
    tags,
  };
}

/** What has focus: the page body, or the control's accessible role and label. */
function focused(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) {
      return 'body';
    }
    return `${active.tagName.toLowerCase()} ${active.getAttribute('aria-label') ?? active.textContent ?? ''}`.trim();
  });
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const theme of ['dark', 'light']) {
  // oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
  for (const { name, ...view } of VIEWS) {
    test(`Parent, Depends on, and Tags take the form's edge on ${name}, ${theme}`, async ({
      browser,
    }) => {
      const { context, page, sheet } = await openSheet(browser, view, theme);
      const { description, home, tags, deps } = await controls(page, sheet);
      const floor = await edgeContrast(description);
      expect(floor).toBeGreaterThanOrEqual(3);
      for (const control of [home, deps, tags]) {
        expect(await edgeContrast(control)).toBeCloseTo(floor, 2);
      }
      await context.close();
    });
  }
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { name, ...view } of VIEWS) {
  test(`Parent and Depends on stand 44 tall in the control's 15 / 22 on ${name}`, async ({
    browser,
  }) => {
    const { context, page, sheet } = await openSheet(browser, view);
    const { home, deps, depsBox } = await controls(page, sheet);
    for (const control of [home, deps]) {
      expect((await control.boundingBox())?.height).toBe(44);
    }
    for (const control of [home, depsBox]) {
      await expect(control).toHaveCSS('font-size', '15px');
      await expect(control).toHaveCSS('line-height', '22px');
    }

    // A chosen dependency is the tag field's 32 chip, and the box keeps a form row's height.
    await depsBox.fill('sql');
    await page.waitForTimeout(DEBOUNCE);
    await page.getByRole('option', { name: /MMR-40/ }).click();
    const chip = sheet.locator('[data-slot=combobox-chip]');
    await expect(chip).toHaveCount(1);
    expect((await chip.boundingBox())?.height).toBe(32);
    expect((await deps.boundingBox())?.height).toBe(view.isMobile ? 46 : 44);
    await context.close();
  });

  test(`removing a dependency's chip keeps focus in the field on ${name}`, async ({ browser }) => {
    const { context, page, sheet } = await openSheet(browser, view);
    const depsBox = sheet.getByRole('combobox', { name: /^Depends on/ });
    await depsBox.fill('sql');
    await page.waitForTimeout(DEBOUNCE);
    await page.getByRole('option', { name: /MMR-40/ }).click();
    await depsBox.fill('sql');
    await page.waitForTimeout(DEBOUNCE);
    await page.getByRole('option', { name: /MMR-41/ }).click();
    await page.keyboard.press('Escape');

    // By pointer, then by keyboard from the remove itself.
    await sheet.getByRole('button', { name: 'Remove MMR-40' }).click();
    await expect(sheet.getByRole('button', { name: 'Remove MMR-40' })).toHaveCount(0);
    expect(await focused(page)).not.toBe('body');
    const last = sheet.getByRole('button', { name: 'Remove MMR-41' });
    await last.focus();
    await page.keyboard.press('Enter');
    await expect(last).toHaveCount(0);
    await expect(depsBox).toBeFocused();
    await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible();
    await context.close();
  });

  test(`closing a picker never drops focus to the page on ${name}`, async ({ browser }) => {
    const { context, page, sheet } = await openSheet(browser, view);
    const home = sheet.getByRole('button', { name: /^Parent/ });

    // A pick and an Escape each hand focus back to the Parent button.
    await home.click();
    await page.getByRole('option', { name: /Console/ }).click();
    await expect(home).toHaveAccessibleName(/Console/);
    await expect(home).toBeFocused();
    await home.click();
    await page.getByRole('listbox').waitFor();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(home).toBeFocused();

    // Depends on's list closes on Escape with focus still in its box, and the sheet stays.
    const depsBox = sheet.getByRole('combobox', { name: /^Depends on/ });
    await depsBox.fill('sql');
    await page.waitForTimeout(DEBOUNCE);
    await page.getByRole('option', { name: /MMR-40/ }).waitFor();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('option', { name: /MMR-40/ })).toHaveCount(0);
    await expect(depsBox).toBeFocused();
    await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible();
    await context.close();
  });
}

// Promote seed folds Depends on behind a collapsible heading's tap row: 44 on a phone,
// 36 on a desktop, as the Signals fold below it (DESIGN.md, Form sheet).
// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const view of VIEWS) {
  test(`Promote seed's Depends on fold is a collapsible heading's height on ${view.name}`, async ({
    browser,
  }) => {
    const { name: _name, ...options } = view;
    const context = await browser.newContext(options);
    const page = await context.newPage();
    await page.goto(`${harness.origin}?form=authoring&promote=1`);
    const sheet = page.getByRole('dialog', { name: 'Promote seed' });
    await sheet.waitFor();
    await page.waitForTimeout(SETTLE);
    const fold = await sheet.getByRole('button', { name: /^Depends on/ }).boundingBox();
    const signals = await sheet.getByRole('button', { name: /^Signals/ }).boundingBox();
    expect(fold?.height).toBe(view.viewport.width < 768 ? 44 : 36);
    expect(fold?.height).toBe(signals?.height);
    await context.close();
  });
}

// Opening Promote's Depends on while Promote commits would hand focus to a held box,
// leaving it on the page body; the fold holds instead and keeps the focus.
test('Promote seed keeps focus in the sheet when its Depends on fold is pressed mid-commit', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { height: 800, width: 1280 } });
  const page = await context.newPage();
  await page.goto(`${harness.origin}?form=authoring&promote=1&hold=1`);
  const sheet = page.getByRole('dialog', { name: 'Promote seed' });
  await sheet.waitFor();
  await page.waitForTimeout(SETTLE);
  await sheet.getByRole('textbox', { name: 'Title' }).fill('Promoted');
  await sheet.getByRole('button', { exact: true, name: 'Promote' }).click();
  await sheet.getByRole('button', { name: /^Depends on/ }).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const inSheet = await page.evaluate(
    () =>
      document.activeElement?.closest('[role="dialog"]') !== null &&
      document.activeElement !== document.body,
  );
  expect(inSheet).toBe(true);
  await context.close();
});

// A Depends on box low in the form opens its list above itself rather than into the
// one row of room under it, at both sizes (MMR-846).
// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const view of VIEWS) {
  test(`Depends on's list has room for its rows when opened by a press on ${view.name}`, async ({
    browser,
  }) => {
    const { context, page, sheet } = await openSheet(browser, view);
    const box = sheet.getByRole('combobox', { name: /^Depends on/ });
    await box.click();
    await page.keyboard.type('sql');
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    await page.waitForTimeout(SETTLE);
    // Every option shows whole inside the popup's visible box and the viewport.
    const popup = await list.evaluate((element) => {
      const content = element.closest('[data-side]') ?? element.parentElement ?? element;
      return content.getBoundingClientRect().toJSON() as DOMRect;
    });
    const viewport = page.viewportSize();
    const options = await list.getByRole('option').all();
    expect(options).toHaveLength(3);
    for (const option of options) {
      const optionBox = await option.boundingBox();
      const top = optionBox?.y ?? -1;
      const bottom = top + (optionBox?.height ?? 0);
      expect(top).toBeGreaterThanOrEqual(Math.max(0, popup.top) - 0.5);
      expect(bottom).toBeLessThanOrEqual(Math.min(viewport?.height ?? 0, popup.bottom) + 0.5);
    }
    await context.close();
  });
}

// A press on Depends on low in the form reveals its whole box and ring above the
// footer, never leaving the focused control under the bar (DESIGN.md, Form sheet).
test('a press on Depends on at 1280x800 leaves its box and ring clear of the footer', async ({
  browser,
}) => {
  const { context, page, sheet } = await openSheet(browser, {
    hasTouch: false,
    isMobile: false,
    viewport: { height: 800, width: 1280 },
  });
  await sheet.getByRole('combobox', { name: /^Depends on/ }).click();
  await page.waitForTimeout(SETTLE);
  const { boxBottom, footerTop } = await page.evaluate(() => {
    const input = document.activeElement;
    const box = input?.closest('[data-slot="combobox-chips"]') ?? input?.parentElement;
    const footer = document.querySelector('[data-slot="form-sheet-footer"]');
    return {
      boxBottom: (box?.getBoundingClientRect().bottom ?? 0) + 4,
      footerTop: footer?.getBoundingClientRect().top ?? 0,
    };
  });
  expect(boxBottom).toBeLessThanOrEqual(footerTop + 0.5);
  await context.close();
});

// Under Promote's fold on a phone the box sits where 128 px of room is less than
// three 44-tall rows: the list still opens with every row whole (MMR-846).
test("Promote seed's Tasks list shows every row whole on a phone", async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 844, width: 390 },
  });
  const page = await context.newPage();
  await page.goto(`${harness.origin}?form=authoring&promote=1`);
  const sheet = page.getByRole('dialog', { name: 'Promote seed' });
  await sheet.waitFor();
  await page.waitForTimeout(SETTLE);
  await sheet.getByRole('button', { name: /^Depends on/ }).click();
  await sheet.getByRole('combobox', { name: /^Tasks/ }).click();
  await page.keyboard.type('sql');
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  await page.waitForTimeout(SETTLE);
  const popup = await list.evaluate((element) => {
    const content = element.closest('[data-side]') ?? element.parentElement ?? element;
    return content.getBoundingClientRect().toJSON() as DOMRect;
  });
  for (const option of await list.getByRole('option').all()) {
    const optionBox = await option.boundingBox();
    const top = optionBox?.y ?? -1;
    expect(top).toBeGreaterThanOrEqual(Math.max(0, popup.top) - 0.5);
    expect(top + (optionBox?.height ?? 0)).toBeLessThanOrEqual(Math.min(844, popup.bottom) + 0.5);
  }
  await context.close();
});

// A Depends on search with no match keeps its popup to its one line (MMR-846).
test('Depends on with no match opens a popup the height of its line', async ({ browser }) => {
  const { context, page, sheet } = await openSheet(browser, {
    hasTouch: false,
    isMobile: false,
    viewport: { height: 800, width: 1280 },
  });
  await sheet.getByRole('combobox', { name: /^Depends on/ }).click();
  await page.keyboard.type('zz');
  await expect(page.getByText('No open tasks match.')).toBeVisible();
  const height = await page
    .getByText('No open tasks match.')
    .evaluate(
      (element) => (element.closest('[data-side]') ?? element).getBoundingClientRect().height,
    );
  expect(height).toBeLessThan(80);
  await context.close();
});

// While the next search runs, the popup holds only its "Searching…" line: the last
// search's rows are hidden, and so is the room they took (MMR-846).
test('Depends on keeps its popup to the Searching line while the next search runs', async ({
  browser,
}) => {
  const { context, page, sheet } = await openSheet(browser, {
    hasTouch: false,
    isMobile: false,
    viewport: { height: 800, width: 1280 },
  });
  await sheet.getByRole('combobox', { name: /^Depends on/ }).click();
  await page.keyboard.type('sql');
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.keyboard.type('x');
  const searching = page.getByText('Searching…');
  await expect(searching).toBeVisible();
  const height = await searching.evaluate(
    (element) => (element.closest('[data-side]') ?? element).getBoundingClientRect().height,
  );
  expect(height).toBeLessThan(80);
  await context.close();
});

// Opened in a project, New task names it in its context line rather than a field, so
// its common form (through Depends on and its help) fits above Create at both sizes.
// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { name, ...view } of VIEWS) {
  test(`New task's common form fits above Create on ${name}`, async ({ browser }) => {
    const { context, page, sheet } = await openSheet(browser, view);
    await expect(sheet).toContainText('MMR Mimir');
    await expect(sheet.getByRole('button', { name: /^Project/ })).toHaveCount(0);
    const { helpBottom, footerTop } = await page.evaluate(() => {
      const box = document.querySelector('[data-slot="combobox-chips"]');
      const help = box?.parentElement?.querySelector('p');
      const footer = document.querySelector('[data-slot="form-sheet-footer"]');
      return {
        footerTop: footer?.getBoundingClientRect().top ?? 0,
        helpBottom: (help ?? box)?.getBoundingClientRect().bottom ?? Infinity,
      };
    });
    expect(helpBottom).toBeLessThanOrEqual(footerTop);
    await context.close();
  });
}
