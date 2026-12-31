import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import {
  alertOf,
  atRest,
  boxOf,
  dropWrites,
  layersGone,
  pastTheSides,
  recordPath,
  setTextSize,
  shot,
} from './helpers';
import { test } from './pwa-worker';

/*
 * The console at a large browser text size where there is little room: a
 * sheet's end of scroll, its footer in a narrow or a short window, the wide
 * Artifact row, a Notice beside the sidebar, and a phone's top bar (DESIGN.md:
 * Sheets; Toast; Feed blocks; Pages).
 * `LARGE_TEXT_SHOTS` names a directory to save each state in.
 */

test.use({ actionTimeout: 15_000 });

const DEFAULT = 16;
const DOUBLE = 32;
const SHOTS = process.env.LARGE_TEXT_SHOTS;

async function show(page: Page, text: number, width: number, height: number, url: string) {
  await setTextSize(page, text);
  await page.setViewportSize({ height, width });
  await page.goto(url);
  await expect(page.locator('html')).toHaveCSS('font-size', `${String(text)}px`);
}

test.afterEach(async ({ page }) => {
  await setTextSize(page, DEFAULT);
});

async function openFilter(page: Page, list: 'artifacts' | 'seeds') {
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Filter/ })
    .click();
  const sheet = page.getByRole('dialog', { name: `Filter ${list}` });
  await atRest(sheet);
  return sheet;
}

/** Scrolls to the end and reads each block against the scroller's edges, once the end holds still. */
async function atEnd(scroller: Locator) {
  const read = () =>
    scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      const { bottom, top } = el.getBoundingClientRect();
      const blocks = [...el.querySelectorAll('[data-form-block]')].map((block) => {
        const box = block.getBoundingClientRect();
        return { above: box.top - top, below: bottom - box.bottom };
      });
      return { blocks, first: blocks[0], last: blocks.at(-1) };
    });
  // Two readings alike in a row: a sheet can still be settling when the first is taken.
  let sample = await read();
  await expect
    .poll(async () => {
      const before = JSON.stringify(sample);
      sample = await read();
      return JSON.stringify(sample) === before;
    })
    .toBe(true);
  return sample;
}

/** Waits for a frame, whose scroll events come before its callbacks: a sheet has then read where it stands. */
const scrollReported = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

const TAGS =
  'session_summary spec design prototype research review decision-history mock plan report evidence notes'.split(
    ' ',
  );

test('the end of a Filter sheet’s scroll shows its last field whole, over no empty room', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTF', name: 'Large text filter', type: 'project' });
  for (const tag of TAGS) {
    await fixture.attach({ content: 'x', project: 'LTF', tags: [tag], title: `On ${tag}` });
  }
  // The one field fits the body with 7 to spare, less than the 24 over it and the 32 under it.
  await show(page, 28, 1280, 800, `${fixture.origin}/p/LTF/artifacts`);
  const artifacts = await openFilter(page, 'artifacts');
  const tight = await atEnd(artifacts.locator('[data-slot="filter-sheet-body"]'));
  await shot(page, SHOTS, 'filter-artifacts-end-28');
  expect(tight.last?.above).toBeGreaterThanOrEqual(0);
  expect(tight.last?.below).toBeGreaterThanOrEqual(0);
  // The keyboard rests the field there too, its label still in view.
  await artifacts.locator('[data-slot="filter-sheet-body"]').evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(artifacts.getByText('Kind', { exact: true })).toBeInViewport({ ratio: 1 });
  // The first label is still 24 clear at the natural end, so nothing is added under Kind.
  await show(page, DOUBLE, 1600, 1000, `${fixture.origin}/p/LTF/seeds`);
  const seeds = await openFilter(page, 'seeds');
  const short = await atEnd(seeds.locator('[data-slot="filter-sheet-body"]'));
  await shot(page, SHOTS, 'filter-seeds-end-32');
  expect(short.first?.above).toBeGreaterThanOrEqual(24 - 0.5);
  expect(short.last?.below).toBeLessThanOrEqual(40.5);
});

test('a long commit wraps inside a 320 screen, and a short window scrolls the whole Filter sheet', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTN', name: 'Large text narrow', type: 'project' });
  for (const tag of TAGS) {
    await fixture.attach({ content: 'x', project: 'LTN', tags: [tag], title: `On ${tag}` });
  }
  await show(page, DOUBLE, 320, 844, `${fixture.origin}/p/LTN/artifacts`);
  const sheet = await openFilter(page, 'artifacts');
  const commit = sheet.getByRole('button', { name: 'Show 12 artifacts' });
  await shot(page, SHOTS, 'filter-footer-320');
  expect((await boxOf(commit)).right).toBeLessThanOrEqual(280.5);
  expect(await commit.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // Too short for its bars, the sheet scrolls whole, with 12 (at 16px) of its own ground under the grip.
  await page.setViewportSize({ height: 700, width: 320 });
  await atRest(sheet);
  await atEnd(sheet.locator('[data-slot="sheet-scroller"]'));
  const grip = await boxOf(sheet.locator('[data-slot="drawer-grip"]'));
  const ground = sheet.locator('[data-slot="sheet-grip-ground"]');
  expect((await boxOf(ground)).bottom - grip.bottom).toBeCloseTo(24, 0);
  await expect(ground).toHaveCSS(
    'background-color',
    await sheet.evaluate((el) => getComputedStyle(el).backgroundColor),
  );
  // Tab from the commit wraps to Close, which comes back into view clear of that ground.
  await commit.focus();
  await page.keyboard.press('Tab');
  const close = sheet.getByRole('button', { name: 'Close' });
  await expect(close).toBeFocused();
  const coveredTo = () =>
    ground.evaluate((el) =>
      getComputedStyle(el).borderBottomWidth === '0px' ? 0 : el.getBoundingClientRect().bottom,
    );
  await expect
    .poll(async () => (await boxOf(close)).top - 4 - (await coveredTo()))
    .toBeGreaterThanOrEqual(-0.5);
  // A desktop panel's row is no wider for its text, so a longer count wraps there too.
  await page.setViewportSize({ height: 1000, width: 1600 });
  await atRest(sheet);
  await commit.evaluate((el) => {
    el.firstChild!.textContent = 'Show 1,280 artifacts';
  });
  const footer = await boxOf(sheet.locator('[data-slot="filter-sheet-footer"]'));
  expect(
    (await boxOf(sheet.getByRole('button', { name: 'Show 1,280' }))).left,
  ).toBeGreaterThanOrEqual(footer.left + 64 - 0.5);
  await commit.or(sheet.getByRole('button', { name: 'Show 1,280' })).evaluate((el) => {
    el.firstChild!.textContent = 'Show 12 artifacts';
  });
  await page.setViewportSize({ height: 390, width: 844 });
  await atRest(sheet);
  await atEnd(sheet.locator('[data-slot="sheet-scroller"]'));
  await shot(page, SHOTS, 'filter-short-end');
  await expect(commit).toBeInViewport({ ratio: 1 });
});

test('a form in a short window scrolls whole, so the keyboard reaches each field and the commit', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTS', name: 'Large text short', type: 'project' });
  const { id } = await fixture.create({ parent: 'LTS', title: 'Core', type: 'initiative' });
  // Opened from its parent's page, the form needs only a title.
  await show(page, DOUBLE, 1600, 450, `${fixture.origin}${recordPath(id)}`);
  await page.getByRole('main').getByRole('button', { exact: true, name: 'New task' }).click();
  const sheet = page.getByRole('dialog', { name: 'New task' });
  await atRest(sheet);
  await shot(page, SHOTS, 'form-short-open');
  const title = sheet.getByRole('textbox', { name: 'Title' });
  await expect(title).toBeFocused();
  await expect(title).toBeInViewport({ ratio: 1 });
  await title.fill('Reach the commit');
  const create = sheet.getByRole('button', { exact: true, name: 'Create' });
  for (let presses = 0; presses < 40; presses += 1) {
    if (await create.evaluate((el) => el === document.activeElement)) {
      break;
    }
    await page.keyboard.press('Tab');
    const hidden = await page.evaluate(() => {
      const box = document.activeElement?.getBoundingClientRect();
      return box === undefined
        ? 0
        : Math.max(-box.top, Math.min(box.bottom, box.top + 88) - innerHeight);
    });
    expect(hidden).toBeLessThanOrEqual(0.5);
  }
  await expect(create).toBeFocused();
  await expect(create).toBeInViewport({ ratio: 1 });
  await shot(page, SHOTS, 'form-short-commit');
  // The last row's tap area keeps the end padding over the footer, as it does under pinned bars.
  const last = await atEnd(sheet.locator('[data-slot="sheet-scroller"]'));
  const { bottom } = await boxOf(sheet.locator('[data-slot="sheet-scroller"]'));
  const footerTop = (await boxOf(sheet.locator('[data-slot="form-sheet-footer"]'))).top;
  expect((last.last?.below ?? 0) - (bottom - footerTop)).toBeGreaterThanOrEqual(40 - 0.5);
  // Near the end too the sheet keeps its place, which needs the room the pinned body adds there.
  const scroller = sheet.locator('[data-slot="sheet-scroller"]');
  await create.evaluate((el) => {
    (el as HTMLElement).blur();
  });
  const signals = sheet.locator('[data-form-block]', { hasText: 'Signals' });
  const signalsAt = () =>
    signals.evaluate((el) => {
      const whole = el.closest('[data-slot="sheet-scroller"]:not([data-pinned])');
      const view = whole ?? el.closest('[data-slot="form-sheet-body"]')!;
      return el.getBoundingClientRect().top - view.getBoundingClientRect().top;
    });
  await scroller.evaluate((el) => {
    el.scrollTop = 1500;
  });
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(1500);
  await scrollReported(page);
  const kept = await signalsAt();
  await page.setViewportSize({ height: 900, width: 1600 });
  await expect(scroller).toHaveAttribute('data-pinned');
  await expect.poll(async () => Math.abs((await signalsAt()) - kept)).toBeLessThanOrEqual(5);
  // With room again the bars go back to their places, and the draft is kept.
  await page.setViewportSize({ height: 1000, width: 1600 });
  await expect(sheet.locator('[data-slot="sheet-scroller"]')).toHaveAttribute('data-pinned');
  await expect(title).toHaveValue('Reach the commit');
});

test('a sheet keeps its place as it starts and stops scrolling whole, and shows a focused pill whole', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTP', name: 'Large text place', type: 'project' });
  await show(page, DOUBLE, 390, 844, `${fixture.origin}/p/LTP/tasks`);
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Filter/ })
    .click();
  const tasks = page.getByRole('dialog', { name: 'Filter tasks' });
  await atRest(tasks);
  const body = tasks.locator('[data-slot="filter-sheet-body"]');
  await body.hover();
  await page.mouse.wheel(0, 900);
  await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(900);
  await scrollReported(page);
  // The fields' own offset, whichever part scrolls: how far their top has gone past the view's.
  const place = () =>
    body.evaluate((el) => {
      const view = el.closest('[data-slot="sheet-scroller"]:not([data-pinned])') ?? el;
      const { top } = el.firstElementChild!.getBoundingClientRect();
      return Math.round(view.getBoundingClientRect().top - top);
    });
  const before = await place();
  await page.setViewportSize({ height: 500, width: 390 });
  await expect(tasks.locator('[data-slot="sheet-scroller"]')).not.toHaveAttribute('data-pinned');
  await expect.poll(async () => Math.abs((await place()) - before)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ height: 844, width: 390 });
  await expect(tasks.locator('[data-slot="sheet-scroller"]')).toHaveAttribute('data-pinned');
  await expect.poll(async () => Math.abs((await place()) - before)).toBeLessThanOrEqual(1);
  // Turning a phone wraps the fields anew too: the field at the top of the view stays there.
  const status = tasks.getByRole('group', { name: 'Status' });
  const statusAt = () =>
    status.evaluate((el) => {
      const view = el.closest('[data-slot="sheet-scroller"]:not([data-pinned])');
      const over = view ?? el.closest('[data-slot="filter-sheet-body"]')!;
      return el.getBoundingClientRect().top - over.getBoundingClientRect().top;
    });
  const upright = await statusAt();
  await page.setViewportSize({ height: 390, width: 844 });
  await expect(tasks.locator('[data-slot="sheet-scroller"]')).not.toHaveAttribute('data-pinned');
  await expect.poll(async () => Math.abs((await statusAt()) - upright)).toBeLessThanOrEqual(1);
  // A pill's input is 1px and hidden: the keyboard must bring the pill it draws into view.
  await show(page, DOUBLE, 390, 600, `${fixture.origin}/p/LTP/seeds`);
  const seeds = await openFilter(page, 'seeds');
  const idea = seeds.getByRole('checkbox', { name: 'Idea' });
  for (let presses = 0; presses < 12; presses += 1) {
    await page.keyboard.press('Tab');
    if (await idea.evaluate((el) => el === document.activeElement)) {
      break;
    }
  }
  await expect(idea).toBeFocused();
  const pill = await boxOf(seeds.locator('label > span', { hasText: 'Idea' }));
  expect(pill.top).toBeGreaterThanOrEqual(0);
  expect(pill.bottom + 4).toBeLessThanOrEqual(600);
});

test('Close keeps its whole focus ring in a phone’s Filter sheet, pinned or not', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTC', name: 'Large text close', type: 'project' });
  for (const [text, height] of [
    [DEFAULT, 844],
    [DOUBLE, 500],
  ] as const) {
    await show(page, text, 390, height, `${fixture.origin}/p/LTC/seeds`);
    const sheet = await openFilter(page, 'seeds');
    await page.keyboard.press('Shift+Tab');
    const close = sheet.getByRole('button', { name: 'Close' });
    await close.focus();
    // How far the ring runs past the nearest part that clips it: nothing.
    const cut = await close.evaluate((el) => {
      let clip = el.parentElement!;
      while (getComputedStyle(clip).overflowY === 'visible') {
        clip = clip.parentElement!;
      }
      return clip.getBoundingClientRect().top - (el.getBoundingClientRect().top - 4);
    });
    expect(cut, String(text)).toBeLessThanOrEqual(0.5);
  }
});

test('at the default text size a short window keeps a form’s header and footer in place', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTD', name: 'Default text', type: 'project' });
  await show(page, DEFAULT, 1280, 450, `${fixture.origin}/p/LTD/tasks`);
  await page.getByRole('main').getByRole('button', { exact: true, name: 'New task' }).click();
  const sheet = page.getByRole('dialog', { name: 'New task' });
  await atRest(sheet);
  await atEnd(sheet.locator('[data-slot="form-sheet-body"]'));
  await expect(sheet.getByRole('heading', { name: 'New task' })).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByRole('button', { exact: true, name: 'Create' })).toBeInViewport({
    ratio: 1,
  });
});

test('beside the sidebar a Notice keeps to the page, and its Dismiss and a sheet’s Close stay at most 44', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTX', name: 'Large text notice', type: 'project' });
  const { id: parent } = await fixture.create({ parent: 'LTX', title: 'Work', type: 'initiative' });
  const task = await fixture.create({ parent, title: 'Start me', type: 'task' });
  for (const [text, target] of [
    [DEFAULT, 36],
    [DOUBLE, 44],
  ] as const) {
    await show(page, text, 1280, 800, `${fixture.origin}/p/LTX/tasks`);
    await page.getByRole('main').getByRole('button', { exact: true, name: 'New task' }).click();
    const sheet = page.getByRole('dialog', { name: 'New task' });
    await atRest(sheet);
    const close = await boxOf(sheet.getByRole('button', { exact: true, name: 'Close' }));
    expect(close.width, String(text)).toBeCloseTo(target, 0);
    expect(close.height, String(text)).toBeCloseTo(target, 0);
    await page.keyboard.press('Escape');
    await layersGone(page);

    // A write that never reaches the host leaves the task ready, and says so in a Notice.
    await page.goto(`${fixture.origin}${recordPath(task.id)}`);
    const start = page.getByRole('main').getByRole('button', { exact: true, name: 'Start' });
    await expect(start).toBeVisible();
    await dropWrites(page, 1);
    await start.click();
    const notice = page.locator('[data-slot="toast"]');
    await expect(notice).toBeVisible();
    await atRest(notice);
    await shot(page, SHOTS, `notice-${String(text)}`);
    const main = await boxOf(page.getByTestId('record-scroll'));
    expect((await boxOf(notice)).left, String(text)).toBeGreaterThanOrEqual(main.left);
    const dismiss = await boxOf(notice.getByRole('button', { name: 'Dismiss' }));
    expect(dismiss.width, String(text)).toBeCloseTo(target, 0);
    expect(dismiss.height, String(text)).toBeCloseTo(target, 0);
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('a new grant’s Expires fits a phone at twice the text size', async ({
  page,
  pwaFixture: fixture,
}) => {
  await show(page, DOUBLE, 320, 844, `${fixture.origin}/settings/access-grants`);
  await page.getByRole('button', { name: /New grant/ }).click();
  const sheet = page.getByRole('dialog', { name: 'New grant' });
  await atRest(sheet);
  await atEnd(sheet.locator('[data-slot="form-sheet-body"]'));
  await shot(page, SHOTS, 'grant-320');
  expect(await pastTheSides(sheet)).toBe(0);
});

test('a wide Artifact row holds its time, at both of its track sizes', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTR', name: 'Large text rows', type: 'project' });
  await fixture.attach({ content: 'x', project: 'LTR', tags: ['spec'], title: 'Pin spec' });
  await show(page, DEFAULT, 1024, 900, `${fixture.origin}/p/LTR/artifacts`);
  await expect(page.locator('[data-slot="artifact-title"]')).toBeVisible();
  // Under 48rem the fixed columns would leave the title nothing, so the list keeps its narrow row.
  await show(page, DOUBLE, 1024, 900, `${fixture.origin}/p/LTR/artifacts`);
  const narrow = page.locator('[data-slot="finished-title"]').first();
  await expect(narrow).toBeVisible();
  await shot(page, SHOTS, 'artifact-row-1024');
  expect((await boxOf(narrow)).width).toBeGreaterThan(200);
  // A row that changes its layout keeps its link, and so the focus on it.
  await show(page, DOUBLE, 1600, 900, `${fixture.origin}/p/LTR/artifacts`);
  const link = page.locator('[data-slot="fold-row"] a').first();
  await expect(link.locator('[data-slot="artifact-title"]')).toBeVisible();
  await link.focus();
  await page.setViewportSize({ height: 900, width: 1500 });
  await expect(link.locator('[data-slot="finished-title"]')).toBeVisible();
  await expect(link).toBeFocused();
  for (const width of [1536, 1600, 2200]) {
    await show(page, DOUBLE, width, 900, `${fixture.origin}/p/LTR/artifacts`);
    const row = page.locator('[data-slot="fold-row"] a').first();
    await expect(row).toBeVisible();
    await shot(page, SHOTS, `artifact-row-${String(width)}`);
    const past = await row.evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      return words.getBoundingClientRect().right - el.getBoundingClientRect().right;
    });
    expect(past, String(width)).toBeLessThanOrEqual(0);
    expect((await boxOf(row.locator('[data-slot="artifact-title"]'))).width).toBeGreaterThan(200);
  }
});

test('a phone’s top bar keeps every control on screen as the text grows', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'LTB', name: 'Large text bar', type: 'project' });
  const blocked: string[] = [];
  try {
    for (let n = 1; n <= 12; n += 1) {
      const { id } = await fixture.create({
        parent: 'LTB',
        title: `Ask ${String(n)}`,
        type: 'initiative',
      });
      const task = await fixture.create({ parent: id, title: `Ask ${String(n)}`, type: 'task' });
      await fixture.blockOnYou(task.id, 'Which one?');
      blocked.push(task.id);
    }
    const bar = page.locator('[data-slot="shell"] > header');
    for (const [text, width, rows] of [
      [DEFAULT, 320, 1],
      [DEFAULT, 390, 1],
      [24, 390, 1],
      [24, 320, 1],
      [DOUBLE, 390, 1],
      [DOUBLE, 320, 1],
      // Narrower than a phone, where even the mark alone leaves too little room.
      [DOUBLE, 280, 2],
    ] as const) {
      const at = `${String(text)}px at ${String(width)}`;
      await show(page, text, width, 844, `${fixture.origin}/p/LTB/artifacts`);
      await expect(alertOf(page)).toBeVisible();
      await shot(page, SHOTS, `top-bar-${String(text)}-${String(width)}`);
      const boxes = await bar.locator('a, button').evaluateAll((controls) =>
        controls.map((control) => {
          const { bottom, left, right, top } = control.getBoundingClientRect();
          return { bottom, left, middle: Math.round((top + bottom) / 2), right };
        }),
      );
      expect(boxes, at).toHaveLength(5);
      expect(Math.min(...boxes.map(({ left, right }) => right - left)), at).toBeGreaterThanOrEqual(
        44,
      );
      for (const [index, box] of boxes.entries()) {
        expect(box.left, at).toBeGreaterThanOrEqual(0);
        expect(box.right, at).toBeLessThanOrEqual(width);
        const next = boxes[index + 1];
        expect(next === undefined || next.left >= box.right || next.middle > box.bottom, at).toBe(
          true,
        );
      }
      expect(new Set(boxes.map(({ middle }) => middle)).size, at).toBe(rows);
    }
    await bar.getByRole('button', { exact: true, name: 'More' }).click();
    await expect(page.getByText('Settings', { exact: true })).toBeVisible();
  } finally {
    // A task left waiting would stay on the Needs you list the other suites read.
    for (const id of blocked) {
      await fixture.unblock(id);
    }
  }
});
