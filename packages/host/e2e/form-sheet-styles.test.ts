import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * What the Form sheet's primitives draw in Chromium, which jsdom cannot
 * compute (DESIGN.md, Controls and A form): the focus ring each control shows,
 * and the field gap a Select keeps below it on a phone.
 */

/** Longer than a control's color transition (150ms). */
const TRANSITION = 300;

/** Longer than a bottom sheet's slide in or out. */
const SHEET_MOTION = 600;

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

async function openForm(page: Page, form: string) {
  await page.goto(`${harness.origin}?form=${form}`);
  await page.locator('[data-slot=form-sheet-body]').waitFor();
  await page.waitForTimeout(400);
}

/** Tabs until the requested control has focus, then reads its outline and edge. */
async function ringOn(page: Page, control: Locator) {
  for (
    let step = 0;
    step < 12 && !(await control.evaluate((element) => element === document.activeElement));
    step += 1
  ) {
    await page.keyboard.press('Tab');
  }
  // The edge eases to accent (`transition-colors`); read it once it lands.
  await page.waitForTimeout(TRANSITION);
  await expect(control).toBeFocused();
  return control.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      border: style.borderTopColor,
      color: style.outlineColor,
      offset: style.outlineOffset,
      style: style.outlineStyle,
      width: style.outlineWidth,
    };
  });
}

/** Resolve the theme's accent through Chromium's computed color serialization. */
function accentColor(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--color-accent)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
}

test('a long T3 task title takes two lines beside its ID at 390 × 500', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { height: 500, width: 390 } });
  const page = await context.newPage();
  const taskTitle = 'Continue a linked workspace and preserve the current draft '.repeat(5).trim();
  await page.goto(`${harness.origin}?form=t3&taskTitle=${encodeURIComponent(taskTitle)}`);
  const header = page.locator('[data-slot=form-sheet-header]');
  const title = header.getByText(taskTitle, { exact: true });
  const id = header.getByText('MMR-743', { exact: true });
  await expect(id).toBeVisible();
  await expect(title).toHaveCSS('-webkit-line-clamp', '2');
  const dimensions = await title.evaluate((element) => ({
    height: element.clientHeight,
    line: Number.parseFloat(getComputedStyle(element).lineHeight),
    textHeight: element.scrollHeight,
  }));
  expect(dimensions.height).toBe(2 * dimensions.line);
  expect(dimensions.textHeight).toBeGreaterThan(dimensions.height);
  await expect(id).toHaveCSS('white-space', 'nowrap');
  await expect(page.getByRole('button', { name: 'Launch' })).toBeInViewport();
  await context.close();
});

test('a two-action Notice gives its message the full row at 1280px', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { height: 800, width: 1280 } });
  const page = await context.newPage();
  await page.goto(`${harness.origin}?form=notice`);
  await page.getByRole('button', { name: 'Show notice' }).click();
  const notice = page.locator('[data-slot=toast]');
  const rows = await notice.evaluate((element) => {
    const message = element.querySelector('[data-slot=toast-title]')?.parentElement;
    const [first, second] = element.querySelectorAll('button');
    if (message === null || message === undefined || first === undefined || second === undefined) {
      throw new Error('The Notice is missing its message or actions');
    }
    const style = getComputedStyle(element);
    return {
      available:
        element.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight),
      firstTop: first.getBoundingClientRect().top,
      messageBottom: message.getBoundingClientRect().bottom,
      messageWidth: message.clientWidth,
      secondTop: second.getBoundingClientRect().top,
    };
  });
  expect(rows.messageWidth).toBe(rows.available);
  expect(rows.firstTop).toBeGreaterThan(rows.messageBottom);
  expect(rows.secondTop).toBe(rows.firstTop);
  await context.close();
});

test('the footer note moves from above both commits to their left at 768px', async ({ page }) => {
  for (const width of [390, 768]) {
    await page.setViewportSize({ height: 844, width });
    await page.goto(`${harness.origin}?form=two-commit`);
    const sheet = page.getByRole('dialog', { name: 'Promote seed' });
    const note = sheet.getByText('The seed stays in the queue as promoted.');
    const boxes = await note.evaluate((element) => {
      const commitRow = element.closest('[data-slot="form-sheet-footer"]');
      const commits = [...(commitRow?.querySelectorAll('button') ?? [])].filter((button) =>
        button.textContent?.startsWith('Promote'),
      );
      const { bottom, right, top } = element.getBoundingClientRect();
      return {
        commits: commits.map((button) => {
          const rect = button.getBoundingClientRect();
          return { bottom: rect.bottom, left: rect.left, top: rect.top };
        }),
        note: { bottom, right, top },
      };
    });
    expect(boxes.commits).toHaveLength(2);
    for (const commit of boxes.commits) {
      if (width === 390) {
        expect(boxes.note.bottom).toBeLessThanOrEqual(commit.top);
      } else {
        expect(boxes.note.right).toBeLessThanOrEqual(commit.left);
        expect(boxes.note.top).toBeLessThan(commit.bottom);
        expect(boxes.note.bottom).toBeGreaterThan(commit.top);
      }
    }
  }
});

test('a field’s focus ring is its accent edge joined by a 1px solid outline', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { height: 800, width: 1280 } });
  const page = await context.newPage();
  await openForm(page, 'project');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const ring = await ringOn(page, page.getByRole('textbox', { name: 'Title' }));
  const accent = await accentColor(page);
  expect(ring).toMatchObject({
    border: accent,
    color: accent,
    offset: '0px',
    style: 'solid',
    width: '1px',
  });
  await context.close();
});

test('the body clips its top pixel row, so a focus outline at a rest stays under the header', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { height: 800, width: 1280 } });
  const page = await context.newPage();
  await openForm(page, 'project');
  const clip = await page
    .locator('[data-slot=form-sheet-body]')
    .evaluate((body) => getComputedStyle(body).clipPath);
  expect(clip).toBe('inset(1px 0px 0px)');
  await context.close();
});

test('a Select trigger and a collapsible heading draw their focus rings solid', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { height: 800, width: 1280 } });
  const page = await context.newPage();
  await openForm(page, 't3');
  const select = await ringOn(page, page.getByRole('combobox', { name: 'Model' }));
  const accent = await accentColor(page);
  expect(select).toMatchObject({
    border: accent,
    color: accent,
    offset: '0px',
    style: 'solid',
    width: '1px',
  });
  const heading = await ringOn(page, page.getByRole('button', { exact: true, name: 'Advanced' }));
  expect(heading).toMatchObject({ offset: '2px', style: 'solid', width: '2px' });
  await context.close();
});

test('a focused Select on a phone keeps the 24 field gap below it', async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { height: 844, width: 390 },
  });
  const page = await context.newPage();
  await openForm(page, 't3');
  // The form opens on System, whose sheet list then mounts beside its trigger.
  const gap = await page.evaluate(() => {
    const [system, model] = document.querySelectorAll('[data-form-block]');
    const trigger = system?.querySelector('button');
    const label = model?.querySelector('label');
    if (trigger === null || trigger === undefined || label === null || label === undefined) {
      return null;
    }
    return {
      focused: document.activeElement === trigger,
      gap: label.getBoundingClientRect().top - trigger.getBoundingClientRect().bottom,
    };
  });
  expect(gap).toEqual({ focused: true, gap: 24 });
  await context.close();
});

test('a phone’s model list blurs its scrim and opens with the tick alone on the chosen row', async ({
  browser,
}) => {
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 844, width: 390 },
  });
  const page = await context.newPage();
  await openForm(page, 't3');
  // Opened, closed, and opened again: the second opening once highlighted the chosen row.
  const model = page.getByRole('combobox', { name: 'Model' });
  await model.tap();
  await page.waitForTimeout(SHEET_MOTION);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(SHEET_MOTION);
  await model.click();
  await page.waitForTimeout(SHEET_MOTION);
  const chosen = page.getByRole('option', { name: 'Claude Opus' });
  await expect(chosen).toBeVisible();
  await page.waitForTimeout(TRANSITION);
  const sheet = await page.evaluate(() => {
    const open = [...document.querySelectorAll('[data-slot=select-viewport]')].find((viewport) =>
      viewport.matches(':popover-open'),
    );
    const row = open?.querySelector('[data-slot=select-item][data-selected]');
    return {
      blur: open === undefined ? null : getComputedStyle(open, '::backdrop').backdropFilter,
      row: row === null || row === undefined ? null : getComputedStyle(row).backgroundColor,
    };
  });
  expect(sheet).toEqual({ blur: 'blur(2px)', row: 'rgba(0, 0, 0, 0)' });
  await expect(chosen).toHaveAttribute('aria-selected', 'true');
  await context.close();
});

/** A control's border-box height. */
function heightOf(control: Locator) {
  return control.evaluate((element) => element.getBoundingClientRect().height);
}

test('a task’s Summary grows from one line to three, and its Description from three without a cap', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { height: 900, width: 1280 } });
  const page = await context.newPage();
  await openForm(page, 'task-edit');
  const summary = page.getByRole('textbox', { name: /Summary/ });
  const description = page.getByRole('textbox', { name: /Description/ });
  expect(await heightOf(summary)).toBe(44);
  expect(await heightOf(description)).toBe(88);
  await summary.fill('A summary long enough to wrap. '.repeat(12));
  await description.fill(Array.from({ length: 8 }, () => 'A line.').join('\n'));
  await expect.poll(() => heightOf(summary)).toBe(88);
  await expect.poll(() => heightOf(description)).toBe(22 + 8 * 22);
  const scrolls = await description.evaluate(
    (element) => element.scrollHeight > element.clientHeight,
  );
  expect(scrolls).toBe(false);
  await context.close();
});

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const width of [390, 1280]) {
  test(`a task’s Planning hairline sits 32 below its Description editor at ${width}px`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { height: 900, width } });
    const page = await context.newPage();
    await openForm(page, 'task-edit');
    const description = page.getByRole('textbox', { name: /Description/ });
    const planning = page.getByRole('region', { name: 'Planning' });
    const editorBottom = await description.evaluate(
      (element) => element.getBoundingClientRect().bottom,
    );
    const hairlineTop = await planning.evaluate((element) => element.getBoundingClientRect().top);
    expect(hairlineTop - editorBottom).toBe(32);
    await context.close();
  });
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const [width, trigger] of [
  [390, 44],
  [1280, 36],
] as const) {
  test(`the New task sheet’s Signals group keeps the form’s heading rhythm at ${width}px`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { height: 844, width } });
    const page = await context.newPage();
    await openForm(page, 'authoring');
    await page.waitForTimeout(SHEET_MOTION);
    const heading = page.getByRole('button', { name: /^Signals/ });
    await heading.click();
    await page.getByRole('radiogroup', { name: 'Priority' }).waitFor();
    await page.waitForTimeout(TRANSITION);
    const rhythm = await heading.evaluate((button) => {
      const [size, priority] = ['Size', 'Priority'].map((name) =>
        document
          .querySelector(`[role=radiogroup][aria-label=${name}]`)
          ?.closest('[data-form-block]'),
      );
      const label = size?.querySelector('label');
      if (size === null || size === undefined || priority === null || priority === undefined) {
        throw new Error('The Signals group is missing Size or Priority');
      }
      if (label === null || label === undefined) {
        throw new Error('The Size field has no label');
      }
      const box = button.getBoundingClientRect();
      // The heading's 24 line box sits centered in its taller hit area.
      const headingBottom =
        box.top + box.height / 2 + Number.parseFloat(getComputedStyle(button).lineHeight) / 2;
      return {
        fieldGap: priority.getBoundingClientRect().top - size.getBoundingClientRect().bottom,
        headingGap: label.getBoundingClientRect().top - headingBottom,
        trigger: box.height,
      };
    });
    expect(rhythm).toEqual({ fieldGap: 24, headingGap: 20, trigger });
    await context.close();
  });
}
