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
  const [first, second] = boxes;
  if (first !== undefined && second !== undefined) {
    expect(first.right <= second.left || first.bottom <= second.top).toBe(true);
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
