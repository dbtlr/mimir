import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The Form sheet's body in real layout (DESIGN.md, Sheets): a focused control
 * is never hidden under the header or the footer (WCAG 2.4.11), at any height a
 * phone or a short window gives the body, and the end of a scroll still rests
 * a field gap below the header. jsdom has no layout, so this runs the real
 * forms in Chromium, served from `e2e/form-sheet`.
 */

/**
 * The least a resting scroll keeps between the header and the first block it
 * shows: the field gap (24), or 20 when that block follows a group heading
 * set 20 above it, since no sliver of the heading may show.
 */
const TIGHTEST_GAP = 20;

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

type Placement = {
  /** What has focus, for the failure message. */
  name: string;
  inBody: boolean;
  /** The focused control's outline against the body's edges, in px. */
  above: number;
  below: number;
  firstBlock: number;
};

/** Where the focused control sits in the scrolling body. */
function placement(page: Page): Promise<Placement> {
  return page.evaluate(() => {
    const body = document.querySelector('[data-slot=form-sheet-body]');
    const focused = document.activeElement;
    const first = body?.querySelector('[data-form-block]');
    if (body === null || first == null || !(focused instanceof HTMLElement)) {
      throw new Error('no focused control or form body');
    }
    const style = getComputedStyle(focused);
    const ring =
      style.outlineStyle === 'none'
        ? 0
        : Math.max(
            0,
            Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset),
          );
    const frame = body.getBoundingClientRect();
    const rect = focused.getBoundingClientRect();
    return {
      above: frame.top - (rect.top - ring),
      below: rect.bottom + ring - frame.bottom,
      firstBlock: first.getBoundingClientRect().top - frame.top,
      inBody: body.contains(focused),
      name: (
        focused.getAttribute('aria-label') ??
        (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
          ? focused.labels?.[0]?.textContent
          : focused.textContent) ??
        focused.tagName
      )
        .trim()
        .slice(0, 24),
    };
  });
}

/** Opens a form at a viewport, with Advanced unfolded when it has one. */
async function openForm(page: Page, form: string) {
  await page.goto(`${harness.origin}?form=${form}`);
  await page.locator('[data-slot=form-sheet-body]').waitFor();
  // Let the drawer's entry finish, so the body has its resting size.
  await page.waitForTimeout(400);
  const advanced = page.getByRole('button', { name: 'Advanced' });
  if ((await advanced.count()) > 0) {
    await advanced.click();
    await page.getByRole('radio', { name: 'New worktree' }).click();
    await expect(page.getByLabel('Branch')).toBeVisible();
    // Let Advanced's height animation finish: tabbing while it runs lets the shrinking content
    // clamp the body's scroll off a rest after the resting rules have placed it. An animation
    // the panel cancels and restarts rejects its `finished`, so wait out whichever runs next.
    await page.locator('[data-slot=collapsible-panel]').evaluate(async (el) => {
      for (let round = 0; round < 5; round += 1) {
        const running = el
          .getAnimations()
          .filter((animation) => animation.playState !== 'finished');
        if (running.length === 0) {
          return;
        }
        await Promise.allSettled(running.map((animation) => animation.finished));
      }
    });
    // Focus starts again on the first field, as on opening.
    await page.getByRole('combobox', { name: 'System' }).focus();
  }
}

/** The tab stop in each body field, in order. A Choice contributes its selected radio. */
function bodyControls(page: Page, form: string): Locator[] {
  if (form === 'project') {
    return [
      page.getByRole('textbox', { name: 'Title' }),
      page.getByRole('tab', { name: 'Write' }),
      page.getByRole('textbox', { name: /Description/ }),
      page.getByRole('textbox', { name: /Tags/ }),
      page.getByRole('textbox', { name: /Remote/ }),
    ];
  }
  return [
    page.getByRole('combobox', { name: 'System' }),
    page.getByRole('combobox', { name: 'Model' }),
    page.getByRole('radio', { name: 'high' }),
    page.getByRole('radio', { name: 'Unset' }),
    page.getByRole('combobox', { name: 'Runtime' }),
    page.getByRole('button', { name: 'Advanced' }),
    page.getByRole('radio', { name: 'New worktree' }),
    page.getByRole('textbox', { name: /Branch/ }),
    page.getByRole('checkbox', { name: 'Plan first' }),
  ];
}

/**
 * Tabs through every control in the body, forward then back, and returns any it
 * hid, and any move that scrolled the body off a rest: a block other than the
 * focused field cut under the header. The focused field itself may be cut when
 * the body is too short for a rest to hold it, which then shows its control whole.
 */
async function hiddenWhileTabbing(page: Page, form: string): Promise<string[]> {
  const hidden: string[] = [];
  const controls = bodyControls(page, form);
  const check = async (control: Locator, step: string, before: number) => {
    await expect(control).toBeFocused();
    // The scroll that keeps focus in view runs in the same task as the move.
    const at = await placement(page);
    expect(at.inBody).toBe(true);
    if (at.above > 0.5 || at.below > 0.5) {
      hidden.push(
        `${step} ${at.name}: ${String(Math.round(at.above))} above, ${String(Math.round(at.below))} below`,
      );
    }
    if (Math.abs((await bodyScroll(page)) - before) >= 0.5) {
      for (const cut of await cutBlocks(page, { exceptFocused: true })) {
        hidden.push(`${step} ${at.name} cuts ${cut}`);
      }
    }
  };
  for (const [index, control] of controls.entries()) {
    const before = await bodyScroll(page);
    if (index > 0) {
      await page.keyboard.press('Tab');
    }
    await check(control, index === 0 ? 'start' : 'Tab', before);
  }
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-slot=form-sheet-footer] :focus')).toBeVisible();
  for (let index = controls.length - 1; index >= 0; index -= 1) {
    const before = await bodyScroll(page);
    await page.keyboard.press('Shift+Tab');
    await check(controls[index], 'Shift+Tab', before);
  }
  return hidden;
}

/** A body block's visible extent against the body's top edge, in px. */
type ShownBlock = { name: string; top: number; bottom: number; focused: boolean };

/**
 * The body's height and its blocks' visible extents against its top edge. A
 * block's visible extent is its box less the height a negative margin pulls
 * back (a check row's or a collapsible heading's tap row).
 */
function shownBlocks(page: Page): Promise<{ height: number; blocks: ShownBlock[] }> {
  return page.locator('[data-slot=form-sheet-body]').evaluate((element) => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- it runs in the page, inside this callback
    const pull = (node: Element | null, side: 'marginTop' | 'marginBottom') =>
      node === null ? 0 : Math.max(0, -Number.parseFloat(getComputedStyle(node)[side]));
    const frame = element.getBoundingClientRect();
    const focused = document.activeElement;
    const blocks = [...element.querySelectorAll('[data-form-block]')].map((block) => {
      const rect = block.getBoundingClientRect();
      const first = block.firstElementChild;
      return {
        bottom:
          rect.bottom -
          frame.top -
          Math.max(pull(block, 'marginBottom'), pull(first, 'marginBottom')),
        focused: focused !== null && block.contains(focused),
        name: (block.textContent ?? '').slice(0, 16),
        top: rect.top - frame.top + Math.max(pull(block, 'marginTop'), pull(first, 'marginTop')),
      };
    });
    return { blocks, height: element.clientHeight };
  });
}

/**
 * The blocks the body's scroll leaves too close to the header or cut by it, so
 * it is not at a rest: any whose visible extent starts above the tightest gap
 * and ends below the header, which shows a control without its label or a
 * sliver of a field. `exceptFocused` leaves out the block that holds the focused control.
 */
async function cutBlocks(page: Page, { exceptFocused = false } = {}): Promise<string[]> {
  const { blocks } = await shownBlocks(page);
  return blocks
    .filter((block) => !(exceptFocused && block.focused))
    .filter((block) => block.bottom > 0.5 && block.top < TIGHTEST_GAP - 0.5)
    .map((block) => `${block.name} from ${String(Math.round(block.top))}`);
}

/**
 * The blocks the body's scroll leaves cut by the footer or closer to it than
 * the body's end padding (`endPadding`): any that starts in view and ends past
 * that clearance, so the last visible block does not clear the footer.
 */
async function cutAtFooter(page: Page, endPadding: number): Promise<string[]> {
  const { blocks, height } = await shownBlocks(page);
  return blocks
    .filter((block) => block.top < height - 0.5 && block.bottom > height - endPadding + 0.5)
    .map(
      (block) =>
        `${block.name} from ${String(Math.round(block.top))} to ${String(Math.round(block.bottom))} of ${String(height)}`,
    );
}

/** The blocks the end of a scroll leaves too close to the header or cut by it. */
async function cutAtEnd(page: Page): Promise<string[]> {
  await page.locator('[data-slot=form-sheet-body]').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.waitForTimeout(100);
  return cutBlocks(page);
}

const SWEEP = [
  { form: 't3', heights: [280, 320, 360, 400, 440, 480, 520, 560, 640, 844], width: 390 },
  { form: 't3', heights: [400, 440, 480, 520, 560, 640, 800], width: 1280 },
  // Below 360 a phone's body is shorter than Remote with its two-line help and the
  // field gap above it, so no end of scroll can rest the project sheet's last field whole.
  { form: 'project', heights: [360, 400, 440, 480, 560, 844], width: 390 },
  { form: 'project', heights: [400, 440, 480, 520, 560, 640, 800], width: 1280 },
];

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { form, width, heights } of SWEEP) {
  test(`the ${form} form keeps every focused control in view at ${String(width)} wide`, async ({
    browser,
  }) => {
    const failures: string[] = [];
    for (const height of heights) {
      const context = await browser.newContext({
        hasTouch: width < 768,
        viewport: { height, width },
      });
      const page = await context.newPage();
      await openForm(page, form);
      for (const hidden of await hiddenWhileTabbing(page, form)) {
        failures.push(`${String(width)}x${String(height)} ${hidden}`);
      }
      for (const cut of await cutAtEnd(page)) {
        failures.push(`${String(width)}x${String(height)} end of scroll cuts ${cut}`);
      }
      await context.close();
    }
    expect(failures).toEqual([]);
  });
}

/** Opens a form at a viewport as it first shows: Advanced folded, focus on the first field. */
async function openAsShown(
  browser: Browser,
  form: string,
  viewport: { width: number; height: number },
) {
  const phone = viewport.width < 768;
  const context = await browser.newContext({ hasTouch: phone, isMobile: phone, viewport });
  const page = await context.newPage();
  await page.goto(`${harness.origin}?form=${form}`);
  await page.locator('[data-slot=form-sheet-body]').waitFor();
  await page.waitForTimeout(400);
  return { context, page };
}

/** The body's scroll. */
function bodyScroll(page: Page): Promise<number> {
  return page.locator('[data-slot=form-sheet-body]').evaluate((element) => element.scrollTop);
}

/** Where the focused control's outline sits against the body's edges. */
async function clearance(page: Page) {
  const at = await placement(page);
  expect(at.inBody).toBe(true);
  return {
    bottom: Math.round(-at.below),
    firstBlock: Math.round(at.firstBlock),
    top: Math.round(-at.above),
  };
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const width of [390, 1280]) {
  test(`a press on Advanced just in view at the bottom opens it where it lies, at ${String(width)} wide`, async ({
    browser,
  }) => {
    const { context, page } = await openAsShown(browser, 't3', { height: 680, width });
    const trigger = page.getByRole('button', { name: 'Advanced' });
    // Scroll so the heading's tap row ends 2 above the footer: whole, but short of the end padding.
    await page.locator('[data-slot=form-sheet-body]').evaluate((element) => {
      const heading = [...element.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Advanced',
      );
      if (heading === undefined) {
        throw new Error('no Advanced');
      }
      const bottom = heading.getBoundingClientRect().bottom - element.getBoundingClientRect().top;
      element.scrollTop += bottom - element.clientHeight + 2;
    });
    const before = await bodyScroll(page);
    expect(before).toBeGreaterThan(0);
    const box = await trigger.boundingBox();
    if (box === null) {
      throw new Error('Advanced has no box');
    }
    // A mouse press, not a tap: the press focuses the heading before the release lands.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(400);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(await bodyScroll(page)).toBe(before);
    await context.close();
  });
}

test('a phone’s model list leaves the form behind it where it was, opened and closed', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 't3', { height: 420, width: 390 });
  const model = page.getByRole('combobox', { name: 'Model' });
  await model.tap();
  await page.waitForTimeout(600);
  await expect(page.getByRole('option', { name: 'Claude Opus' })).toBeVisible();
  expect(await bodyScroll(page)).toBe(0);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await expect(model).toBeFocused();
  expect(await bodyScroll(page)).toBe(0);
  await context.close();
});

test('arrowing through a phone’s model list leaves the form behind it where it was', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 't3', { height: 340, width: 390 });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('combobox', { name: 'Model' })).toBeFocused();
  const resting = await bodyScroll(page);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  const list = page.getByRole('listbox', { name: 'Model' });
  await expect(list).toBeVisible();
  const active = list.locator('[role=option][data-highlighted]');
  const before = await active.getAttribute('id');
  expect(before).toBeTruthy();
  await page.keyboard.press('ArrowDown');
  await expect(active).toBeVisible();
  await expect(active).not.toHaveAttribute('id', before ?? '');
  const scrolls = [await bodyScroll(page)];
  for (let step = 0; step < 2; step += 1) {
    await page.keyboard.press('ArrowDown');
    scrolls.push(await bodyScroll(page));
  }
  expect(scrolls).toEqual([resting, resting, resting]);
  await context.close();
});

test('focus back from a desktop model list lands on its trigger whole, clear of the header', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 't3', { height: 360, width: 1280 });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('combobox', { name: 'Model' })).toBeFocused();
  const resting = await bodyScroll(page);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(100);
  expect(await bodyScroll(page)).toBe(resting);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await expect(page.getByRole('combobox', { name: 'Model' })).toBeFocused();
  const at = await clearance(page);
  expect(at.top).toBeGreaterThanOrEqual(0);
  expect(at.bottom).toBeGreaterThanOrEqual(0);
  await context.close();
});

// Chromium scrolls a control that Tab focuses below the view to its centre before the
// body hears of the move, which leaves the field above cut under the header. The rest
// the body moves to instead clears both bars: no block cut under the header, and the
// last visible block clear of the footer by the body's end padding.
// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { form, width, endPadding } of [
  { endPadding: 40, form: 'project', width: 1280 },
  { endPadding: 32, form: 'container-edit', width: 390 },
  { endPadding: 40, form: 'task-edit', width: 1280 },
]) {
  test(`a forward Tab onto a field below the view rests the ${form} sheet's body, at ${String(width)}x600`, async ({
    browser,
  }) => {
    const { context, page } = await openAsShown(browser, form, { height: 600, width });
    expect(await bodyScroll(page)).toBe(0);
    const failures: string[] = [];
    const scrolls: number[] = [0];
    // Every tab stop in the body, from the first field down to the footer.
    while (scrolls.length < 20) {
      await page.keyboard.press('Tab');
      const at = await placement(page);
      if (!at.inBody) {
        break;
      }
      const scroll = await bodyScroll(page);
      const moved = scroll !== scrolls.at(-1);
      scrolls.push(scroll);
      if (at.above > 0.5 || at.below > 0.5) {
        failures.push(`${at.name} hidden: ${String(Math.round(at.above))} above`);
      }
      for (const cut of await cutBlocks(page)) {
        failures.push(`Tab to ${at.name} at ${String(scroll)} cuts ${cut}`);
      }
      // A Tab that moves the body lands it on a rest at the footer's edge too.
      for (const cut of moved ? await cutAtFooter(page, endPadding) : []) {
        failures.push(`Tab to ${at.name} at ${String(scroll)} leaves at the footer ${cut}`);
      }
    }
    // The Tabs reach a field below the first view, so the body scrolls.
    expect(scrolls.some((scroll) => scroll > 0)).toBe(true);
    expect(failures).toEqual([]);
    await context.close();
  });
}

test('a focus move judges the body from its scroll as focus leaves, set in the same task', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 'project', { height: 600, width: 1280 });
  const tags = page.getByRole('textbox', { name: /Tags/ });
  // A scroll and a focus move in one task: no scroll event reports 240 before focus moves.
  const moved = await tags.evaluate((element) => {
    const body = element.closest('[data-slot=form-sheet-body]');
    if (!(body instanceof HTMLElement) || !(element instanceof HTMLElement)) {
      throw new Error('no form body');
    }
    body.scrollTop = 240;
    element.focus({ preventScroll: true });
    return body.scrollTop;
  });
  // Tags shows whole at 240, so the move leaves the body there.
  expect(moved).toBe(240);
  // A Tab whose own keydown handler scrolls the body, after the body reads the key.
  await page.getByRole('textbox', { name: 'Title' }).focus();
  await page.locator('[data-slot=form-sheet-body]').evaluate((body) => {
    body.scrollTop = 0;
  });
  await page.waitForTimeout(100);
  await page.getByRole('textbox', { name: /Description/ }).evaluate((element) => {
    const body = element.closest('[data-slot=form-sheet-body]');
    if (!(body instanceof HTMLElement)) {
      throw new Error('no form body');
    }
    element.addEventListener(
      'keydown',
      (event) => {
        if (event instanceof KeyboardEvent && event.key === 'Tab') {
          body.scrollTop = 240;
        }
      },
      { once: true },
    );
  });
  await page.getByRole('textbox', { name: /Description/ }).focus();
  await page.keyboard.press('Tab');
  await expect(tags).toBeFocused();
  expect(await bodyScroll(page)).toBe(240);
  await context.close();
});

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { width, height, padding } of [
  { height: 360, padding: 24, width: 390 },
  { height: 400, padding: 32, width: 1280 },
]) {
  test(`Shift+Tab back to the first field rests it at the body's top padding, at ${String(width)} wide`, async ({
    browser,
  }) => {
    const { context, page } = await openAsShown(browser, 'project', { height, width });
    await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
    for (let step = 0; step < 3; step += 1) {
      await page.keyboard.press('Tab');
    }
    for (let step = 0; step < 3; step += 1) {
      await page.keyboard.press('Shift+Tab');
    }
    await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
    const at = await clearance(page);
    expect(at.top).toBeGreaterThan(0);
    expect(at.firstBlock).toBe(padding);
    await context.close();
  });
}

test('a focused field stays whole when the viewport shortens under it, as a phone’s keyboard opens', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 't3', { height: 640, width: 390 });
  // Runtime, the last field before Advanced, sits low in the body at this height.
  const runtime = page.getByRole('combobox', { name: 'Runtime' });
  for (
    let step = 0;
    step < 8 && !(await runtime.evaluate((e) => e === document.activeElement));
    step += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(runtime).toBeFocused();
  expect((await clearance(page)).bottom).toBeGreaterThanOrEqual(0);
  await page.setViewportSize({ height: 400, width: 390 });
  await page.waitForTimeout(300);
  const at = await clearance(page);
  expect(at.top).toBeGreaterThanOrEqual(0);
  expect(at.bottom).toBeGreaterThanOrEqual(0);
  await context.close();
});

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const height of [365, 375]) {
  test(`focus back on a phone’s Model, already whole in view, moves nothing, at 390x${String(height)}`, async ({
    browser,
  }) => {
    const { context, page } = await openAsShown(browser, 't3', { height, width: 390 });
    const model = page.getByRole('combobox', { name: 'Model' });
    await model.tap();
    await page.waitForTimeout(600);
    await expect(page.getByRole('option', { name: 'Claude Opus' })).toBeVisible();
    const scrolls = [await bodyScroll(page)];
    for (let step = 0; step < 3; step += 1) {
      await page.keyboard.press('ArrowDown');
      scrolls.push(await bodyScroll(page));
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await expect(model).toBeFocused();
    scrolls.push(await bodyScroll(page));
    expect(scrolls).toEqual([0, 0, 0, 0, 0]);
    await context.close();
  });
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { width, height, padding } of [
  { height: 480, padding: 24, width: 390 },
  { height: 520, padding: 32, width: 1280 },
]) {
  test(`Shift+Tab onto Title with its label scrolled under the header rests the whole field, at ${String(width)} wide`, async ({
    browser,
  }) => {
    const { context, page } = await openAsShown(browser, 'project', { height, width });
    await page.keyboard.press('Tab');
    await expect(page.getByRole('tab', { name: 'Write' })).toBeFocused();
    // Description's Write tab shows whole at this height, so the Tab moves nothing.
    expect(await bodyScroll(page)).toBe(0);
    const body = page.locator('[data-slot=form-sheet-body]');
    const box = await body.boundingBox();
    if (box === null) {
      throw new Error('the body has no box');
    }
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 40);
    // Title's control still shows whole at 40; only its label sits under the header.
    await expect.poll(() => bodyScroll(page)).toBe(40);
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
    const at = await clearance(page);
    expect(at.firstBlock).toBe(padding);
    await context.close();
  });
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { width, height, lines } of [
  { height: 460, lines: 11, width: 390 },
  { height: 440, lines: 10, width: 1280 },
]) {
  test(`Shift+Tab back onto a Description taller than the body keeps its outline below the clipped top row, at ${String(width)} wide`, async ({
    browser,
  }) => {
    const { context, page } = await openAsShown(browser, 'project', { height, width });
    const description = page.getByRole('textbox', { name: /Description/ });
    await description.fill(
      Array.from({ length: lines }, (_, line) => `A line of content ${String(line)}`).join('\n'),
    );
    await page.keyboard.press('Tab');
    await expect(page.getByRole('textbox', { name: /Tags/ })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(description).toBeFocused();
    // The body clips its top pixel row, so the outline must start at least that far down.
    expect((await clearance(page)).top).toBeGreaterThanOrEqual(1);
    await context.close();
  });
}

test('a phone’s model list opened, arrowed, and closed by keyboard leaves the form where it was', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 't3', { height: 365, width: 390 });
  const model = page.getByRole('combobox', { name: 'Model' });
  await page.keyboard.press('Tab');
  await expect(model).toBeFocused();
  const resting = await bodyScroll(page);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  await expect(page.getByRole('option', { name: 'Claude Opus' })).toBeVisible();
  const scrolls = [await bodyScroll(page)];
  for (let step = 0; step < 3; step += 1) {
    await page.keyboard.press('ArrowDown');
    scrolls.push(await bodyScroll(page));
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await expect(model).toBeFocused();
  scrolls.push(await bodyScroll(page));
  expect(scrolls).toEqual([resting, resting, resting, resting, resting]);
  await context.close();
});

test('a keyboard-focused field low in the form keeps the end padding above the footer when the viewport shortens', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 't3', { height: 640, width: 390 });
  // Runtime, the last field before Advanced, sits low in the body at this height.
  const runtime = page.getByRole('combobox', { name: 'Runtime' });
  for (
    let step = 0;
    step < 8 && !(await runtime.evaluate((e) => e === document.activeElement));
    step += 1
  ) {
    await page.keyboard.press('Tab');
  }
  await expect(runtime).toBeFocused();
  // Shorten the viewport until Runtime ends 16 above the footer: whole, but inside the end padding.
  const before = await clearance(page);
  expect(before.bottom).toBeGreaterThan(16);
  await page.setViewportSize({ height: 640 - (before.bottom - 16), width: 390 });
  await page.waitForTimeout(300);
  // The body's end padding on a phone (DESIGN.md, Sheets): a keyboard focus rests this far up.
  const at = await clearance(page);
  expect(at.top).toBeGreaterThanOrEqual(0);
  expect(at.bottom).toBeGreaterThanOrEqual(32);
  await context.close();
});

test('the task edit sheet opens on Title with the caret after the saved title, nothing selected', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { height: 900, width: 1280 } });
  const page = await context.newPage();
  await page.goto(`${harness.origin}?form=task-edit`);
  const title = page.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  await page.waitForTimeout(600);
  const caret = await title.evaluate((element) => {
    if (!(element instanceof HTMLInputElement)) {
      throw new TypeError('Title is not an input');
    }
    return {
      end: element.selectionEnd,
      length: element.value.length,
      start: element.selectionStart,
    };
  });
  expect(caret).toStrictEqual({ end: caret.length, length: caret.length, start: caret.length });
  await context.close();
});

// A PageDown's smooth scroll runs on after the next Tab: Chromium focuses Description
// early in that scroll, where it shows whole, and then carries the body on past it. A
// script's write does not cancel a keyboard smooth scroll, so the body re-rests the
// focused field once the scroll settles.
test('a Tab during a PageDown’s smooth scroll leaves the newly focused field whole on a rest, at 1280x600', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 'project', { height: 600, width: 1280 });
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: /Description/ })).toBeFocused();
  await page.waitForTimeout(450);
  const at = await placement(page);
  expect(at.inBody).toBe(true);
  expect(at.above).toBeLessThanOrEqual(0.5);
  expect(at.below).toBeLessThanOrEqual(0.5);
  expect(await cutBlocks(page)).toEqual([]);
  await context.close();
});

// Typing into the newly focused field keeps the check: the scroll still settles past it.
test('typing after a Tab during a PageDown’s smooth scroll still leaves the field whole on a rest, at 1280x600', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 'project', { height: 600, width: 1280 });
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Tab');
  // A space and a letter: Description takes both, so neither cancels the check.
  await page.keyboard.type(' a');
  await expect(page.getByRole('textbox', { name: /Description/ })).toBeFocused();
  await page.waitForTimeout(450);
  const at = await placement(page);
  expect(at.inBody).toBe(true);
  expect(at.above).toBeLessThanOrEqual(0.5);
  expect(at.below).toBeLessThanOrEqual(0.5);
  await context.close();
});

// A scroll key that scrolls nothing (Home in a text field) arms nothing: a later
// script's scroll is left where it ends.
test('a scroll key that moves nothing leaves a later scroll alone, at 1280x600', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 'project', { height: 600, width: 1280 });
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
  // Title takes Home for its caret, so it arms nothing, however soon the next scroll comes.
  await page.keyboard.press('Home');
  await page.keyboard.press('Tab');
  const body = page.locator('[data-slot=form-sheet-body]');
  const end = await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollHeight - element.clientHeight;
  });
  await page.waitForTimeout(450);
  expect(await bodyScroll(page)).toBeGreaterThanOrEqual(end - 1);
  await context.close();
});
// Folding Advanced with the body at its end shrinks the content under the scroll, and
// Chromium clamps the scroll to the new end, which is no rest: a block shows cut under
// the header. The body puts a scroll that was at its end back on its end rest (MMR-843).
// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const viewport of [
  { height: 360, width: 390 },
  { height: 400, width: 390 },
  { height: 440, width: 1280 },
]) {
  test(`folding Advanced at the end of the body leaves it on a rest, at ${String(viewport.width)}x${String(viewport.height)}`, async ({
    browser,
  }) => {
    const phone = viewport.width < 768;
    const context = await browser.newContext({ hasTouch: phone, isMobile: phone, viewport });
    const page = await context.newPage();
    await openForm(page, 't3');
    const body = page.locator('[data-slot=form-sheet-body]');
    // The operator scrolls to the end by wheel, which rests there.
    await body.hover();
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(500);
    const advanced = page.getByRole('button', { name: 'Advanced' });
    // Focus Advanced where it is, as the keyboard leaves it, without the browser's reveal.
    await advanced.evaluate((element) => {
      element.focus({ preventScroll: true });
    });
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Branch')).toBeHidden();
    await page.waitForTimeout(600);
    expect(await cutBlocks(page)).toEqual([]);
    await expect(advanced).toBeFocused();
    await context.close();
  });
}

// The pin is the fold's own: a fold that closes with the body mid-way leaves it there,
// and a later scroll or resize is left alone (MMR-843).
test('folding Advanced mid-way leaves the body where it was, at 390x400', async ({ browser }) => {
  const viewport = { height: 400, width: 390 };
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport });
  const page = await context.newPage();
  await openForm(page, 't3');
  const body = page.locator('[data-slot=form-sheet-body]');
  const before = await body.evaluate((element) => {
    element.scrollTop = 380;
    return element.scrollTop;
  });
  await page.waitForTimeout(300);
  const advanced = page.getByRole('button', { name: 'Advanced' });
  await advanced.evaluate((element) => {
    element.focus({ preventScroll: true });
  });
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Branch')).toBeHidden();
  await page.waitForTimeout(600);
  expect(Math.abs((await bodyScroll(page)) - before)).toBeLessThan(1);
  await context.close();
});

test('a scroll after a fold at the end is left alone by a later resize, at 390x400', async ({
  browser,
}) => {
  const viewport = { height: 400, width: 390 };
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport });
  const page = await context.newPage();
  await openForm(page, 't3');
  const body = page.locator('[data-slot=form-sheet-body]');
  await body.hover();
  await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(500);
  const advanced = page.getByRole('button', { name: 'Advanced' });
  await advanced.evaluate((element) => {
    element.focus({ preventScroll: true });
  });
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Branch')).toBeHidden();
  await page.waitForTimeout(600);
  await page
    .getByRole('button', { name: /^Close/ })
    .first()
    .evaluate((element) => {
      (element as HTMLElement).focus({ preventScroll: true });
    });
  await body.evaluate((element) => {
    element.scrollTop = 23;
  });
  await page.waitForTimeout(300);
  await page.setViewportSize({ height: 420, width: 390 });
  await page.waitForTimeout(600);
  expect(Math.abs((await bodyScroll(page)) - 23)).toBeLessThan(1);
  await context.close();
});

// A scroll key pressed outside the body (the header's Close) scrolls nothing there, so
// it arms nothing: a later script's scroll is left where it ends.
test('a scroll key pressed on the header arms nothing for the body, at 1280x600', async ({
  browser,
}) => {
  const { context, page } = await openAsShown(browser, 'project', { height: 600, width: 1280 });
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(450);
  await page.keyboard.press('Tab');
  const end = await page.locator('[data-slot=form-sheet-body]').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return element.scrollHeight - element.clientHeight;
  });
  await page.waitForTimeout(450);
  expect(await bodyScroll(page)).toBeGreaterThanOrEqual(end - 1);
  await context.close();
});
