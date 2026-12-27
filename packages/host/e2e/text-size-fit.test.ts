import type { EngineInput } from '@mimir/contract';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, boxOf, recordPath, setTextSize } from './helpers';
import { test } from './pwa-worker';

/*
 * The console at twice the default text size (DESIGN.md, Type): lines keep
 * their leading, and a sheet's or a preview's buttons stay inside it. The
 * breakpoints are in rem, so at a 32px default the desktop arrangement starts
 * at 1536 wide; 1600 shows it.
 */

test.use({ actionTimeout: 15_000 });

const DEFAULT = 16;
const DOUBLE = 32;
const DESKTOP = { height: 1000, width: 1600 };

async function textSize(page: Page, standard: number): Promise<void> {
  await setTextSize(page, standard);
  await expect(page.locator('html')).toHaveCSS('font-size', `${String(standard)}px`);
}

test.afterEach(async ({ page }) => {
  await setTextSize(page, DEFAULT);
});

/** The left and right of the room inside `bar`'s side padding. */
const roomInside = (bar: Locator) =>
  bar.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      left: box.left + Number.parseFloat(style.paddingLeft),
      right: box.right - Number.parseFloat(style.paddingRight),
    };
  });

/** Expects every button and link of a footer to sit inside its side padding, none over another. */
async function expectWhole(bar: Locator, names: readonly RegExp[]) {
  const room = await roomInside(bar);
  const boxes = [];
  for (const name of names) {
    const control = bar.getByRole('button', { name }).or(bar.getByRole('link', { name }));
    const box = await boxOf(control);
    expect(box.left, String(name)).toBeGreaterThanOrEqual(room.left - 0.5);
    expect(box.right, String(name)).toBeLessThanOrEqual(room.right + 0.5);
    boxes.push(box);
  }
  for (const [index, box] of boxes.entries()) {
    for (const other of boxes.slice(index + 1)) {
      expect(box.right <= other.left || box.bottom <= other.top).toBe(true);
    }
  }
}

test('a preview’s Open stays inside the drawer beside a long action', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TFP', name: 'Text size preview', type: 'project' });
  const base = {
    class: 'product',
    options: ['Here', 'There'],
    project: 'TFP',
    recommended: 1,
  } satisfies Omit<EngineInput<'decide'>, 'question'>;
  const first = await fixture.decide({ ...base, question: 'Where does the pin live?' });
  const second = await fixture.decide({ ...base, question: 'Who owns sync?' });
  try {
    await textSize(page, DOUBLE);
    await page.setViewportSize(DESKTOP);
    await page.goto(`${fixture.origin}/needs-you?project=TFP`);
    await page.getByRole('button', { exact: true, name: '2 open decisions' }).click();
    const preview = page.getByRole('dialog');
    await atRest(preview);
    await expectWhole(preview.locator('[data-slot="preview-footer"]'), [/^Open /, /^Review 2/]);
  } finally {
    // A decision left provisional would stay on the Needs you list the other suites read.
    await fixture.confirm(first.id);
    await fixture.confirm(second.id);
  }
});

/** A text's type size and line height. */
const lineOf = (text: Locator) =>
  text.evaluate((element) => {
    const style = getComputedStyle(element);
    return { line: Number.parseFloat(style.lineHeight), size: Number.parseFloat(style.fontSize) };
  });

test('prose and a row’s time keep their leading as the text doubles', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TFL', name: 'Text size lines', type: 'project' });
  const parent = await fixture.create({ parent: 'TFL', title: 'Core', type: 'initiative' });
  const { id } = await fixture.create({ parent: parent.id, title: 'Bare task', type: 'task' });
  await fixture.attach({ content: 'x', links: [id], tags: ['spec'], title: 'Pin spec' });
  const rule = await fixture.settleRule('TFL', 'Name the host');
  const prose = { line: 23, size: 14 };
  const meta = { line: 22, size: 13 };
  for (const [path, width, find, at16] of [
    [recordPath(id), 1600, () => page.getByText('No description.'), prose],
    [`/p/TFL/${rule.slice(4)}`, 1600, () => page.getByText('A suite needs it.'), prose],
    ['/p/TFL/artifacts', 390, () => page.locator('[data-slot="finished-time"]'), meta],
    // The wide row, which starts at 1024 at the default size and at 2048 at twice it.
    ['/p/TFL/artifacts', 2200, () => page.locator('[data-slot="artifact-on"]'), meta],
  ] as const) {
    const at = `${path} at ${String(width)}`;
    await textSize(page, DEFAULT);
    await page.setViewportSize({ height: 1000, width });
    await page.goto(`${fixture.origin}${path}`);
    const text = find().first();
    await expect(text).toBeVisible();
    expect(await lineOf(text), at).toEqual(at16);
    await textSize(page, DOUBLE);
    await expect(text).toBeVisible();
    expect(await lineOf(text), at).toEqual({ line: at16.line * 2, size: at16.size * 2 });
  }
});

/** A project's list page with its Filter sheet open and at rest. */
async function openFilter(page: Page, origin: string, key: string, list: 'artifacts' | 'seeds') {
  await page.goto(`${origin}/p/${key}/${list}`);
  await page
    .getByRole('main')
    .getByRole('button', { name: /^Filter/ })
    .click();
  const sheet = page.getByRole('dialog', { name: `Filter ${list}` });
  await atRest(sheet);
  return sheet;
}

test('the desktop Filter sheet shows Clear and a long commit whole', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TFF', name: 'Text size filter', type: 'project' });
  for (let n = 1; n <= 12; n += 1) {
    await fixture.attach({ content: 'x', project: 'TFF', title: `Report ${String(n)}` });
  }
  await textSize(page, DOUBLE);
  await page.setViewportSize(DESKTOP);
  const sheet = await openFilter(page, fixture.origin, 'TFF', 'artifacts');
  await expect(sheet.getByRole('button', { name: 'Show 12 artifacts' })).toBeVisible();
  await expectWhole(sheet.locator('[data-slot="filter-sheet-footer"]'), [/^Clear$/, /^Show 12/]);
});

test('the Seeds Filter’s Show wraps in the same frame as the text grows', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TFS', name: 'Text size show', type: 'project' });
  await page.setViewportSize({ height: 844, width: 390 });
  const sheet = await openFilter(page, fixture.origin, 'TFS', 'seeds');
  const show = sheet.getByRole('radiogroup', { name: 'Show' });
  // How far the row runs past its track after each painted frame, by text size. A task queued
  // from a frame's callback runs once that frame has been laid out and drawn. The text can also
  // grow between the two, and the task then measures a layout no frame has drawn, so a frame
  // counts only when its text size was the same before it was drawn.
  await show.evaluate((track) => {
    const drawn: { past: number; size: string }[] = [];
    Object.assign(globalThis, { drawn });
    const root = track.ownerDocument.documentElement;
    const textSizeNow = () => getComputedStyle(root).fontSize;
    const sample = () => {
      requestAnimationFrame(() => {
        const size = textSizeNow();
        setTimeout(() => {
          const past = track.scrollWidth - track.clientWidth;
          if (textSizeNow() === size) {
            drawn.push({ past, size });
          }
        }, 0);
        sample();
      });
    };
    sample();
  });
  const drawnAt = (size: string) =>
    page.evaluate(
      (wanted) =>
        (globalThis as unknown as { drawn: { past: number; size: string }[] }).drawn
          .filter((frame) => frame.size === wanted)
          .map((frame) => frame.past),
      size,
    );
  await expect.poll(async () => (await drawnAt('16px')).length).toBeGreaterThan(2);
  await textSize(page, DOUBLE);
  await expect.poll(async () => (await drawnAt('32px')).length).toBeGreaterThan(5);
  expect(Math.max(...(await drawnAt('32px')))).toBeLessThanOrEqual(0);
  // It did have to wrap.
  const tops = await show
    .getByRole('radio')
    .evaluateAll(
      (radios) => new Set(radios.map((radio) => radio.getBoundingClientRect().top)).size,
    );
  expect(tops).toBeGreaterThan(1);
});

test('the Seeds Filter’s end of scroll cuts no label under the header', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TFE', name: 'Text size end', type: 'project' });
  await textSize(page, DOUBLE);
  await page.setViewportSize({ height: 844, width: 390 });
  const sheet = await openFilter(page, fixture.origin, 'TFE', 'seeds');
  const body = sheet.locator('[data-slot="filter-sheet-body"]');
  await body.hover();
  await page.mouse.wheel(0, 4000);
  const left = () => body.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect.poll(left).toBeLessThan(1);
  const kind = await boxOf(sheet.getByText('Kind', { exact: true }));
  const top = (await boxOf(body)).top;
  // A field gap below the header (DESIGN.md, Sheets), and the last pill clear of the footer.
  expect(kind.top - top).toBeGreaterThanOrEqual(24 - 0.5);
  const lastPill = await boxOf(sheet.locator('label > span').last());
  expect((await boxOf(body)).bottom - lastPill.bottom).toBeGreaterThanOrEqual(32 - 0.5);
});

test('a desktop form’s footer shows its three buttons whole, the two that create together', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'TFN', name: 'Text size form', type: 'project' });
  await textSize(page, DOUBLE);
  await page.setViewportSize(DESKTOP);
  await page.goto(`${fixture.origin}/p/TFN/tasks`);
  await page.getByRole('main').getByRole('button', { exact: true, name: 'New task' }).click();
  const sheet = page.getByRole('dialog');
  await atRest(sheet);
  const footer = sheet.locator('[data-slot="form-sheet-footer"]');
  await expectWhole(footer, [/^Cancel$/, /^Create & open$/, /^Create$/]);
  // The two that create share a row, with Cancel on the one above.
  const boxNamed = (name: string) => boxOf(footer.getByRole('button', { exact: true, name }));
  const [cancel, open, create] = [
    await boxNamed('Cancel'),
    await boxNamed('Create & open'),
    await boxNamed('Create'),
  ];
  expect(open.top).toBe(create.top);
  expect(cancel.bottom).toBeLessThanOrEqual(create.top);
});
