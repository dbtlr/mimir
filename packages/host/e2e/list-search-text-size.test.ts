import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { setTextSize, shot } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The shared list search (`BrowserSearch`, MMR-1014) sets its text at the
 * Control text role, 15 / 22 in rem, so the typed query, its prompt and the
 * unseen copy of the prompt that sizes the compact field all follow the
 * browser's text size, as the Filter chip beside it does. At a 16px default
 * that is 15 / 22, as before.
 */

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.LIST_SEARCH_SHOTS;

type List = 'tasks' | 'seeds';

/** A project with a task or a seed to find and one to filter out. */
async function board(fixture: PwaFixture, key: string, list: List) {
  await fixture.create({ key, name: 'Search sizing', type: 'project' });
  if (list === 'tasks') {
    const home = await fixture.create({ parent: key, title: 'Harbour works', type: 'initiative' });
    await fixture.create({ parent: home.id, title: 'Paint the harbour gate', type: 'task' });
    await fixture.create({ parent: home.id, title: 'Mend the north wall', type: 'task' });
  } else {
    await fixture.seed({ kind: 'idea', project: key, title: 'Paint the harbour gate' });
    await fixture.seed({ kind: 'idea', project: key, title: 'Mend the north wall' });
  }
}

/** The search field's text, its unseen prompt copy, and how much room the prompt has. */
async function measure(page: Page, label: string) {
  return page.getByRole('searchbox', { name: label }).evaluate((input) => {
    const field = input as HTMLInputElement;
    const style = getComputedStyle(field);
    const context = document.createElement('canvas').getContext('2d');
    if (context === null) {
      throw new Error('no canvas');
    }
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const sizer =
      field.parentElement?.querySelector<HTMLElement>(':scope > span[aria-hidden="true"]') ?? null;
    return {
      fontSize: Number.parseFloat(style.fontSize),
      lineHeight: Number.parseFloat(style.lineHeight),
      promptWidth: context.measureText(field.placeholder).width,
      room: field.clientWidth,
      sizerFontSize: sizer === null ? null : Number.parseFloat(getComputedStyle(sizer).fontSize),
      sizerWidth: sizer === null ? null : sizer.getBoundingClientRect().width,
    };
  });
}

const CASES: {
  list: List;
  key: string;
  standard: number;
  width: number;
  compact: boolean;
}[] = [
  { compact: true, key: 'LSTA', list: 'tasks', standard: 16, width: 1280 },
  { compact: true, key: 'LSTB', list: 'tasks', standard: 24, width: 1024 },
  { compact: true, key: 'LSTC', list: 'tasks', standard: 32, width: 1024 },
  { compact: false, key: 'LSTD', list: 'tasks', standard: 24, width: 390 },
  { compact: false, key: 'LSTF', list: 'tasks', standard: 32, width: 390 },
  { compact: false, key: 'LSTG', list: 'tasks', standard: 32, width: 320 },
  // Wide enough at 24px for the search, Filter and the row's end buttons to share one row.
  { compact: true, key: 'LSTE', list: 'tasks', standard: 24, width: 1600 },
  { compact: true, key: 'LSSA', list: 'seeds', standard: 16, width: 1280 },
  { compact: true, key: 'LSSB', list: 'seeds', standard: 24, width: 1024 },
  { compact: false, key: 'LSSD', list: 'seeds', standard: 32, width: 360 },
  { compact: false, key: 'LSSC', list: 'seeds', standard: 24, width: 800 },
];

for (const { compact, key, list, standard, width } of CASES) {
  test(`${list} search text follows a ${String(standard)}px browser text size at ${String(width)} wide`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    await board(fixture, key, list);
    await setTextSize(page, standard);
    await page.setViewportSize({ height: 900, width });
    await page.goto(`${fixture.origin}/p/${key}/${list}`);

    const label = list === 'tasks' ? 'Search tasks' : 'Search seeds';
    const search = page.getByRole('searchbox', { name: label });
    await expect(page.getByText('Mend the north wall')).toBeVisible();

    const read = await measure(page, label);
    // Control text: 15 / 22 at a 16px root, in rem.
    expect(read.fontSize).toBeCloseTo((15 / 16) * standard, 1);
    expect(read.lineHeight).toBeCloseTo((22 / 16) * standard, 1);
    if (compact) {
      // The unseen prompt that sets the compact field's least width is set as the input is.
      expect(read.sizerFontSize).toBeCloseTo(read.fontSize, 1);
      expect(read.sizerWidth).toBeGreaterThanOrEqual(read.promptWidth - 0.5);
    } else {
      expect(read.sizerFontSize).toBeNull();
    }
    // The whole prompt shows.
    expect(read.room).toBeGreaterThanOrEqual(read.promptWidth - 0.5);
    await expect(search).toHaveAttribute('placeholder', /title.*ID/iu);
    await shot(page, SHOTS, `${list}-${String(standard)}px-${String(width)}`);

    // Beside it, the toolbar's Filter stays whole and clear of the field.
    if (compact) {
      const field = await search.locator('xpath=ancestor::label').boundingBox();
      const filter = await page.getByRole('button', { exact: true, name: 'Filter' }).boundingBox();
      expect(field).not.toBeNull();
      expect(filter).not.toBeNull();
      if (field !== null && filter !== null && Math.abs(field.y - filter.y) < field.height) {
        expect(field.x + field.width).toBeLessThanOrEqual(filter.x);
      }
    }

    // Searching narrows the list and clearing the field brings every row back.
    await search.fill('harbour');
    await expect(page.getByText('Mend the north wall')).toHaveCount(0);
    await expect(page.getByText('Paint the harbour gate')).toBeVisible();
    await shot(page, SHOTS, `${list}-${String(standard)}px-${String(width)}-query`);
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(page.getByText('Mend the north wall')).toBeVisible();
    await expect
      .poll(async () => (await measure(page, label)).fontSize)
      .toBeCloseTo(read.fontSize, 1);
  });
}
