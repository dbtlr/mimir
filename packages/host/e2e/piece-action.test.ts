import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * A daily brief piece's action in Chromium (ADR 0019, MMR-870 refinement):
 * the outline button under a piece from 768 and between Previous and Next on
 * a phone; the action drawer, a Form sheet full screen on a phone, opening on
 * the prompt with the caret after its last character, the prompt shown whole,
 * and the prompt and the settings reviewable above the pinned commit at 390 x
 * 844; System's value in mono; and the reason under a button T3 cannot use.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 800, width: 1280 };

async function openBrief(
  page: Page,
  viewport: { width: number; height: number },
  options: { t3?: 'connected' | 'none'; brief?: string; statement?: string } = {},
) {
  await page.setViewportSize(viewport);
  const search = new URLSearchParams({
    brief: options.brief ?? 'four',
    form: 'brief',
    t3: options.t3 ?? 'connected',
  });
  if (options.statement !== undefined) {
    search.set('statement', options.statement);
  }
  await page.goto(`${harness.origin}?${search.toString()}`);
  await expect(page.getByRole('heading', { level: 3 }).first()).toBeVisible();
}

const action = (page: Page, name = 'Fix the board export') =>
  page.getByRole('button', { exact: true, name });
const drawer = (page: Page, name = 'Fix the board export') => page.getByRole('dialog', { name });
const sheetBody = (page: Page) => page.locator('[data-slot=form-sheet-body]');
const footer = (page: Page) => page.locator('[data-slot=form-sheet-footer]');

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

/** Opens the drawer and waits for the sheet to rest. */
async function openDrawer(page: Page, name?: string) {
  await action(page, name).click();
  await expect(drawer(page, name)).toBeVisible();
  const content = page.locator('[data-slot="drawer-content"]');
  await expect
    .poll(async () => {
      const first = await content.boundingBox();
      await page.waitForTimeout(50);
      const second = await content.boundingBox();
      return first !== null && second !== null && first.x === second.x && first.y === second.y;
    })
    .toBe(true);
}

/** The prompt's caret and selection, and whether it scrolls inside itself. */
async function promptState(page: Page, name?: string) {
  return drawer(page, name)
    .getByRole('textbox', { name: 'Prompt' })
    .evaluate((element) => {
      const field = element as HTMLTextAreaElement;
      return {
        end: field.selectionEnd,
        focused: document.activeElement === field,
        length: field.value.length,
        scrollsInside: field.scrollHeight > field.clientHeight + 1,
        start: field.selectionStart,
      };
    });
}

/** An element's computed text alignment. */
async function align(locator: Locator) {
  return locator.evaluate((element) => getComputedStyle(element).textAlign);
}

/** The font family System's value is drawn in. */
async function systemFont(page: Page) {
  return drawer(page)
    .getByText('asgard', { exact: true })
    .first()
    .evaluate((element) => getComputedStyle(element).fontFamily);
}

test.describe('the action drawer on a phone, 390 x 844', () => {
  test('opens full screen from the bar, on the prompt with the caret after its last character', async ({
    page,
  }) => {
    await openBrief(page, PHONE);
    const bar = page.locator('[data-slot="paged-reader-bar"]');
    await expect(
      bar.getByRole('button', { exact: true, name: 'Fix the board export' }),
    ).toBeVisible();
    expect((await box(action(page))).height).toBeGreaterThanOrEqual(44);

    await openDrawer(page);

    const panel = await box(page.locator('[data-slot="drawer-content"]'));
    expect([panel.left, panel.top, panel.width, panel.height]).toStrictEqual([0, 0, 390, 844]);
    const caret = await promptState(page);
    expect(caret.focused).toBe(true);
    expect(caret.length).toBe(1189);
    expect([caret.start, caret.end]).toStrictEqual([caret.length, caret.length]);
    // Shown whole: the field grows with its text and never scrolls inside itself.
    expect(caret.scrollsInside).toBe(false);
    expect(await systemFont(page)).toContain('JetBrains Mono');
  });

  test('the whole prompt and every setting can be reviewed above the pinned commit', async ({
    page,
  }) => {
    await openBrief(page, PHONE);
    await openDrawer(page);
    const commit = drawer(page).getByRole('button', { name: 'Start thread' });
    const footerTop = (await box(footer(page))).top;
    expect((await box(commit)).top).toBeGreaterThan(footerTop);
    await expect(footer(page)).toContainText(
      'Starts a new T3 thread. Nothing is filed on the board.',
    );
    const body = await box(sheetBody(page));
    expect(body.bottom).toBeLessThanOrEqual(footerTop);

    // The prompt's first line shows at the top of the body before it scrolls.
    const prompt = await box(drawer(page).getByRole('textbox', { name: 'Prompt' }));
    expect(prompt.top).toBeGreaterThanOrEqual(body.top);

    // Scrolling to the end with the wheel brings each setting above the footer.
    await sheetBody(page).hover();
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 300);
        return sheetBody(page).evaluate(
          (el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
        );
      })
      .toBe(true);
    for (const label of ['System', 'Model', 'Runtime']) {
      const field = await box(drawer(page).getByText(label, { exact: true }));
      expect(field.top, label).toBeGreaterThanOrEqual(body.top);
      expect(field.bottom, label).toBeLessThanOrEqual(footerTop);
    }
    const advanced = await box(drawer(page).getByRole('button', { name: /Advanced/ }));
    expect(advanced.bottom).toBeLessThanOrEqual(footerTop);
    // The prompt's last line sits above the commit at some rest: here, just past the prompt.
    const end = await box(drawer(page).getByRole('textbox', { name: 'Prompt' }));
    expect(end.bottom).toBeLessThanOrEqual(footerTop);
  });

  test('the drawer starts at the gutter, not centred by the bar it opens from', async ({
    page,
  }) => {
    await openBrief(page, PHONE);
    await openDrawer(page);

    expect(await align(drawer(page).getByRole('heading', { level: 2 }))).toBe('start');
    expect(await align(footer(page).locator('p'))).toBe('start');
    expect(await align(action(page))).toBe('center');
  });

  test('a long identifier in the action breaks inside the button, between the arrows', async ({
    page,
  }) => {
    const statement = 'Run packages/host/src/components/brief-piece-action.tsx again';
    await openBrief(page, PHONE, { statement });
    const button = action(page, statement);

    const label = await button.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { left, right } = range.getBoundingClientRect();
      return { left: Math.round(left), right: Math.round(right) };
    });
    const edges = await box(button);
    expect(label.left).toBeGreaterThanOrEqual(edges.left);
    expect(label.right).toBeLessThanOrEqual(edges.left + edges.width);
    const previous = await box(page.getByRole('button', { name: 'Previous piece' }));
    const next = await box(page.getByRole('button', { name: 'Next piece' }));
    expect(edges.left).toBeGreaterThan(previous.left + previous.width);
    expect(edges.left + edges.width).toBeLessThan(next.left);
  });

  test('a two-line title over a long prompt opens with the Prompt label in view, clear of the header', async ({
    page,
  }) => {
    const statement = 'Fix the board export so a backup of the live store can be taken';
    await openBrief(page, PHONE, { statement });
    await openDrawer(page, statement);

    const title = await box(drawer(page, statement).getByRole('heading', { level: 2 }));
    expect(title.height).toBeGreaterThanOrEqual(56);
    const caret = await promptState(page, statement);
    expect([caret.start, caret.end]).toStrictEqual([caret.length, caret.length]);
    const body = await box(sheetBody(page));
    const label = await box(drawer(page, statement).getByText('Prompt', { exact: true }));
    expect(label.top - body.top).toBeGreaterThanOrEqual(24);
    const field = await box(drawer(page, statement).getByRole('textbox', { name: 'Prompt' }));
    expect(field.top).toBeLessThan(body.bottom);
  });

  test('a one-piece brief shows the action under the piece, as from 768', async ({ page }) => {
    await openBrief(page, PHONE, { brief: 'one' });

    await expect(page.locator('[data-slot="paged-reader-bar"]')).toHaveCount(0);
    await expect(action(page)).toBeVisible();
  });

  test('without T3, the button is disabled and the bar says what is missing', async ({ page }) => {
    await openBrief(page, PHONE, { t3: 'none' });
    const bar = page.locator('[data-slot="paged-reader-bar"]');

    await expect(action(page)).toBeDisabled();
    // Held, not faded: the statement stays readable at full strength (DESIGN.md, Color roles).
    expect(await action(page).evaluate((element) => getComputedStyle(element).opacity)).toBe('1');
    await expect(bar).toContainText(
      'Starting a thread needs T3, which is not set up on this host.',
    );
    for (const name of ['Previous piece', 'Next piece']) {
      const arrow = await box(page.getByRole('button', { name }));
      expect([arrow.width, arrow.height]).toStrictEqual([44, 44]);
    }
  });

  test('a long identifier in the drawer title wraps inside the title column', async ({ page }) => {
    const statement = 'Review 786f63df9df42d68b39f2e1bf0486c4e50eca478 for the brief';
    await openBrief(page, PHONE, { statement });
    await openDrawer(page, statement);
    const title = drawer(page, statement).getByRole('heading', { level: 2 });

    const right = await title.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return Math.round(range.getBoundingClientRect().right);
    });
    expect(right).toBeLessThanOrEqual(PHONE.width);
  });

  test('a piece with no action keeps Previous and Next in place', async ({ page }) => {
    await openBrief(page, PHONE);
    const before = await box(page.getByRole('button', { name: 'Next piece' }));

    await page.getByRole('button', { name: 'Next piece' }).click();

    await expect(page.getByText(/^2 of 4$/)).toBeVisible();
    await expect(page.locator('[data-slot="piece-action"]')).toHaveCount(0);
    const after = await box(page.getByRole('button', { name: 'Next piece' }));
    expect([after.left, after.width]).toStrictEqual([before.left, before.width]);
  });
});

test.describe('the action drawer from 768, 1280 x 800', () => {
  test('the button sits under the piece; the drawer is the 640 Form sheet, opening on the prompt', async ({
    page,
  }) => {
    await openBrief(page, DESKTOP);
    const button = await box(action(page));
    expect(button.height).toBe(36);
    const support = await box(page.getByText(/^Sentence 1 of piece 1/));
    expect(button.top - support.bottom).toBe(20);

    await openDrawer(page);

    const panel = await box(page.locator('[data-slot="drawer-content"]'));
    expect(panel.width).toBe(640);
    await expect(drawer(page)).toHaveAccessibleDescription(/^From the brief MMR-b2, \w+$/);
    const caret = await promptState(page);
    expect(caret.focused).toBe(true);
    expect([caret.start, caret.end]).toStrictEqual([caret.length, caret.length]);
    expect(caret.scrollsInside).toBe(false);
    expect(await systemFont(page)).toContain('JetBrains Mono');
    const cancel = await box(drawer(page).getByRole('button', { name: 'Cancel' }));
    const commit = await box(drawer(page).getByRole('button', { name: 'Start thread' }));
    expect(commit.left).toBeGreaterThan(cancel.left);

    await page.keyboard.press('Escape');

    await expect(drawer(page)).toBeHidden();
    await expect(action(page)).toBeFocused();
  });
});
