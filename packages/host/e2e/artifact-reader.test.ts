import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Desktop Artifacts (ADR 0019, MMR-979 refinement): from 1024 the list's
 * rows take the page's width with an On column and the tags, and an opened
 * artifact reads at most 600 wide beside a 240 margin, with nothing on the
 * page running past its column.
 */

test.use({ actionTimeout: 15_000 });

type Board = { artifact: string; tasks: string[] };

let board: Board | undefined;

const TABLE = [
  '| Gate | Record | State | Decide by | Owner | Fallback if it slips | Notes for the review board |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  '| Onboarding carousel | `ART-3` | In progress | 16 December | Mobile | Ship without the skip event | The analytics fix is a one-line change in the tracker wrapper |',
].join('\n');

const BODY = [
  '## Release readiness',
  '',
  'The build goes to App Store review on **19 December** if the gates below hold. '.repeat(4),
  '',
  TABLE,
  '',
  '```sh',
  'git switch release/2.4 && git reset --hard v2.3.4 && ./scripts/build-release.sh --channel=store --sign --notarize',
  '```',
].join('\n');

/** ART: an initiative of five tasks, and one plan attached to all of them with a wide table and a long code line. */
async function seed(fixture: PwaFixture): Promise<Board> {
  if (board !== undefined) {
    return board;
  }
  await fixture.create({ key: 'ART', name: 'Artifacts project', type: 'project' });
  const initiative = await fixture.create({ parent: 'ART', title: 'Release', type: 'initiative' });
  const tasks: string[] = [];
  for (const title of [
    'Wire up the welcome carousel',
    'Silent push delivery receipts round-trip through ingestion',
    'Land the reviewed export change',
    'Cache the home feed locally',
    'Fix crash on cold start',
  ]) {
    tasks.push((await fixture.create({ parent: initiative.id, title, type: 'task' })).id);
  }
  const plan = await fixture.attach({
    content: BODY,
    links: tasks,
    tags: ['plan', 'release-2.4', 'store-submission'],
    title:
      'Release readiness plan for the 2.4 store submission, with the receipt and onboarding gates',
  });
  board = { artifact: plan.id, tasks };
  return board;
}

/** An element's box. */
const box = async (locator: Locator) => {
  const rect = await locator.boundingBox();
  if (rect === null) {
    throw new Error('not laid out');
  }
  return rect;
};

/** The page scroller's horizontal overflow, which must be none. */
const sideways = (page: Page) =>
  page.getByTestId('record-scroll').evaluate((el) => el.scrollWidth - el.clientWidth);

const artifactPath = (id: string) => `/p/ART/a${id.split('-a')[1] ?? ''}`;

for (const [width, prose] of [
  [1024, 440],
  [1440, 572],
] as const) {
  test(`the opened artifact reads at ${String(prose)} beside a 240 margin at ${String(width)}`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const { artifact } = await seed(fixture);
    await page.setViewportSize({ height: 900, width });
    await page.goto(`${fixture.origin}${artifactPath(artifact)}`);

    const margin = page.getByRole('complementary', { name: 'About this artifact' });
    await expect(margin.getByRole('link')).toHaveCount(4);
    const article = page.getByRole('article');
    const text = await box(article);
    const side = await box(margin);
    expect(Math.round(text.width)).toBe(prose);
    expect(Math.round(side.width)).toBe(240);
    // The margin sits 48 right of the prose, behind its rule.
    expect(Math.round(side.x - (text.x + text.width))).toBe(48);
    await expect(article).toHaveCSS('font-size', '16px');
    await expect(article).toHaveCSS('line-height', '25px');

    // The wide table and the long code line scroll inside the measure; the page never does.
    const table = article.locator('[data-md="table"]');
    expect(await table.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(Math.round((await box(table)).width)).toBe(prose);
    const pre = article.locator('pre');
    expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(await sideways(page)).toBe(0);

    // A margin row's title is 14 / 20 and holds two lines at most.
    const title = margin.getByRole('link').nth(1).locator('[data-slot="relation-title"]');
    await expect(title).toHaveCSS('font-size', '14px');
    expect((await box(title)).height).toBeLessThanOrEqual(40);

    // The disclosure's words sit on the rows' titles and it keeps a 36 target.
    // By its expanded state, since its name turns to "Show less" once open.
    const more = margin.locator('button[aria-expanded]');
    await expect(more).toHaveAccessibleName('1 more record');
    const moreBox = await box(more);
    expect(moreBox.height).toBe(36);
    const titleX = (await box(title)).x;
    const words = await more.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el.firstChild as Node);
      return range.getBoundingClientRect().x;
    });
    expect(Math.round(words)).toBe(Math.round(titleX));

    await more.click();
    await expect(margin.getByRole('link')).toHaveCount(5);
    await expect(more).toHaveAccessibleName('Show less');
    await expect(more).toBeFocused();
    await expect(more).toBeInViewport();

    // Download .md is a 36 outline beside More.
    const download = page.getByRole('link', { name: 'Download .md' });
    expect((await box(download)).height).toBe(36);
  });
}

for (const [width, onWidth, tags] of [
  [1024, 212, false],
  [1440, 316, true],
] as const) {
  test(`the list's rows name their records in a ${String(onWidth)} On column at ${String(width)}`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    await seed(fixture);
    await page.setViewportSize({ height: 900, width });
    await page.goto(`${fixture.origin}/p/ART/artifacts`);

    const row = page.getByRole('link', { name: /^Release readiness plan/ });
    const on = row.locator('[data-slot="artifact-on"]');
    await expect(on).toContainText('and 3 more');
    expect(Math.round((await box(on)).width)).toBe(onWidth);
    await expect(row.getByText('release-2.4')).toBeVisible({ visible: tags });

    // The title sits on the day label's edge.
    const day = page.getByRole('button', { name: /^Today/ });
    const label = await day.evaluate((el) => {
      const range = document.createRange();
      const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE) as Node;
      range.selectNodeContents(text);
      return range.getBoundingClientRect().x;
    });
    const title = row.locator('[data-slot="artifact-title"]');
    expect(Math.round((await box(title)).x)).toBe(Math.round(label));

    // The list takes the page's width beside the sidebar: 20 gutters, past the 900 column.
    const list = page.getByRole('region', { name: 'Artifacts' });
    expect(Math.round((await box(list)).width)).toBe(width - 256 - 40);
    expect(await sideways(page)).toBe(0);
  });
}
