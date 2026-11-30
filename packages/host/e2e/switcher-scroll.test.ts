import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The project switcher's long list in Chromium (MMR-800; DESIGN.md, Sidebar's
 * switcher popup): the overflow cue of a body that scrolls under a fixed head
 * and foot, and that the highlighted row stays whole in view, whether the keys
 * or the pointer moved it. jsdom lays nothing out, so only a browser measures
 * these.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const VIEWS = [
  { name: 'a desktop', viewport: { height: 900, width: 1280 } },
  { name: 'a phone', viewport: { height: 844, width: 390 } },
  // A short screen: a phone on its side, or a browser split in two.
  { name: 'a short phone', viewport: { height: 280, width: 390 } },
];

const search = (page: Page) => page.getByRole('combobox', { name: 'Find a project' });
const projectList = (page: Page) => page.getByRole('listbox', { name: 'Projects' });
/** The foot under the list: the hairline above + New project. */
const foot = (page: Page) =>
  page.getByRole('button', { name: '+ New project' }).locator('xpath=..');

/**
 * Open the switcher on the long list, from the sidebar or, on a phone, the
 * drawer, on Mimir's page or `project`'s.
 */
async function openSwitcher(page: Page, phone: boolean, project = 'MMR', theme = 'dark') {
  await page.goto(
    `${harness.origin}?form=touch-targets&projects=many&project=${project}&theme=${theme}`,
  );
  const scope = phone ? page.getByRole('dialog', { name: 'Project' }) : page;
  if (phone) {
    await page.getByRole('button', { name: 'Open project menu' }).click();
  }
  await scope.getByRole('button', { name: new RegExp(`^${project} `) }).click();
  await expect(search(page)).toBeFocused();
}

/** Scroll the list's scroller to `top` (clamped to its end by the browser). */
function scrollListTo(page: Page, top: number) {
  return projectList(page).evaluate((list, to) => {
    (list.parentElement as HTMLElement).scrollTop = to;
  }, top);
}

/** A theme color through Chromium's computed serialization. */
function colorOf(page: Page, token: string) {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(--color-${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, token);
}

const shadowOf = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).boxShadow);

/** Longer than the cue's shadow and edge transition. */
const SETTLE = 400;

// The foot's hairline carries the cue: `ink-ghost` in dark, `line-bright` in light.
// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const [theme, cue] of [
  ['dark', 'ink-ghost'],
  ['light', 'line-bright'],
]) {
  test(`the foot cues a list that runs on, the search box one that has scrolled, and both go at the ends, ${theme}`, async ({
    page,
  }) => {
    await page.setViewportSize(VIEWS[0].viewport);
    await openSwitcher(page, false, 'MMR', theme);
    const [line, ghost] = [await colorOf(page, 'line'), await colorOf(page, cue)];
    expect(ghost).not.toBe(line);

    // At open the list runs on below the foot.
    await page.waitForTimeout(SETTLE);
    await expect(foot(page)).toHaveAttribute('data-continues');
    await expect(foot(page)).toHaveCSS('border-top-color', ghost);
    expect(await shadowOf(foot(page))).not.toBe('none');
    await expect(search(page)).not.toHaveAttribute('data-scrolled');
    expect(await shadowOf(search(page))).toBe('none');

    // Scrolled from its top, the search box takes the pinned header's shadow.
    await scrollListTo(page, 64);
    await page.waitForTimeout(SETTLE);
    await expect(search(page)).toHaveAttribute('data-scrolled');
    expect(await shadowOf(search(page))).not.toBe('none');
    await expect(foot(page)).toHaveAttribute('data-continues');

    // At its end the foot's cue goes.
    await scrollListTo(page, 10_000);
    await page.waitForTimeout(SETTLE);
    await expect(foot(page)).not.toHaveAttribute('data-continues');
    await expect(foot(page)).toHaveCSS('border-top-color', line);
    expect(await shadowOf(foot(page))).toBe('none');

    // Showing the archive lengthens the list, so the cue comes back.
    await projectList(page)
      .getByRole('option', { name: /^Show archived/ })
      .click();
    await expect(foot(page)).toHaveAttribute('data-continues');

    // Back at its top the search box's shadow goes.
    await scrollListTo(page, 0);
    await expect(search(page)).not.toHaveAttribute('data-scrolled');
  });
}

/**
 * Where the highlighted row sits in the scroller: the room above and below it
 * (negative where it overruns the scroller's edge), and how far it may overrun:
 * half a pixel (a fractional height rounds in clientHeight), or what the row
 * is taller than a scroller too short to hold it.
 */
function highlightInView(page: Page) {
  return projectList(page).evaluate((list) => {
    const scroller = list.parentElement as HTMLElement;
    const row = list.querySelector('[data-highlighted]') as HTMLElement;
    const box = scroller.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    return {
      above: at.top - box.top,
      atTop: scroller.scrollTop === 0,
      below: box.bottom - at.bottom,
      name: row.textContent,
      slack: -Math.max(0.5, at.height - box.height),
    };
  });
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { name, viewport } of VIEWS) {
  test(`arrowing through the long list keeps the highlight whole, on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openSwitcher(page, name !== 'a desktop');
    await projectList(page)
      .getByRole('option', { name: /^Show archived/ })
      .click();
    await search(page).press('Home');
    const count = await projectList(page).getByRole('option').count();
    for (const key of ['ArrowDown', 'ArrowUp']) {
      for (let step = 1; step < count; step += 1) {
        await page.keyboard.press(key);
        const seen = await highlightInView(page);
        const where = `${seen.name} after ${key}`;
        expect(seen.above, where).toBeGreaterThanOrEqual(seen.slack);
        expect(seen.below, where).toBeGreaterThanOrEqual(seen.slack);
      }
    }
  });
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { name, viewport } of VIEWS) {
  test(`the list opens on a current project far down it, whole in view, on ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    // The last of the active projects but one, below the list's first screen.
    await openSwitcher(page, name !== 'a desktop', 'K21');
    const seen = await highlightInView(page);
    expect(seen.name).toMatch(/^K21/);
    expect(seen.atTop).toBe(false);
    expect(seen.above).toBeGreaterThanOrEqual(seen.slack);
    expect(seen.below).toBeGreaterThanOrEqual(seen.slack);
  });
}

test('the pointer moving down into the last visible row scrolls the list at most once', async ({
  page,
}) => {
  await page.setViewportSize(VIEWS[0].viewport);
  await openSwitcher(page, false);
  const box = await projectList(page).evaluate((list) => {
    const rect = (list.parentElement as HTMLElement).getBoundingClientRect();
    return { bottom: rect.bottom, left: rect.left };
  });
  const scrollTop = () =>
    projectList(page).evaluate((list) => (list.parentElement as HTMLElement).scrollTop);
  // From a row above the last, down to the scroller's bottom edge, a few pixels a move.
  const x = box.left + 120;
  await page.mouse.move(x, box.bottom - 60);
  const tops = [await scrollTop()];
  for (let y = box.bottom - 56; y < box.bottom - 1; y += 4) {
    await page.mouse.move(x, y);
    tops.push(await scrollTop());
  }
  // Hover may reveal the row under the pointer once; it must not walk the list away.
  expect(new Set(tops).size, `scrollTop over the sweep: ${tops.join(', ')}`).toBeLessThanOrEqual(2);
});
