import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The Artifact row's records (DESIGN.md, Day fold; MMR-910, MMR-1011): the
 * second line holds the kind as a word, then the records the artifact is on.
 * It names as many of the first three IDs as fit beside the whole kind and
 * counts only the hidden ones ("+2"). With no room for one ID it gives the
 * total instead ("On 5 records", "On 1 record"), so a count never stands
 * alone where it reads as the number of records. The kind and the time keep
 * their places, and from 1024 the wide row's On column is unchanged.
 */

test.use({ actionTimeout: 15_000 });

const LONG_KIND = 'cross-platform-receipt-validation-and-release-readiness-review';

type Board = { five: string[]; one: string[] };

let board: Board | undefined;

/** ARW: an initiative of five tasks, and five artifacts frozen today, one per row the day shows. */
async function seed(fixture: PwaFixture): Promise<Board> {
  if (board !== undefined) {
    return board;
  }
  await fixture.create({ key: 'ARW', name: 'Artifact rows', type: 'project' });
  const initiative = await fixture.create({ parent: 'ARW', title: 'Billing', type: 'initiative' });
  const tasks: string[] = [];
  for (const title of ['Receipts', 'Refunds', 'Renewals', 'Restores', 'Revocations']) {
    tasks.push((await fixture.create({ parent: initiative.id, title, type: 'task' })).id);
  }
  const one = tasks.slice(0, 1);
  // Oldest first, so the list shows them newest first in the order ROWS names.
  await fixture.attach({
    content: 'x',
    project: 'ARW',
    tags: ['spec'],
    title: 'Unattached spec',
  });
  await fixture.attach({ content: 'x', links: one, tags: ['spec'], title: 'Single record spec' });
  await fixture.attach({ content: 'x', links: tasks, tags: [], title: 'Loose notes on receipts' });
  await fixture.attach({
    content: 'x',
    links: tasks,
    tags: ['spec'],
    title: 'Receipts service spec',
  });
  await fixture.attach({
    content: 'x',
    links: tasks,
    tags: [`kind:${LONG_KIND}`],
    title: 'Sandbox receipt replay findings',
  });
  board = { five: tasks, one };
  return board;
}

const rowOf = (page: Page, title: string) =>
  page.getByRole('link', { name: new RegExp(`^${title}`) });

/** What a row's second line shows and where its parts sit, in CSS pixels. */
type Line = {
  /** The records' visible words. */
  records: string;
  recordsClipped: boolean;
  /** How far the records reach past the line's end; at most 0 when they keep inside it. */
  recordsPast: number;
  kindClipped: boolean;
  /** Whether the kind is on the line, however narrow, rather than only in the row's name. */
  kindShown: boolean;
  /** The kind's left edge less the title's; 0 when it starts the line. */
  kindOffset: number;
  /** The records' left edge less the title's, when there is no kind. */
  recordsOffset: number;
  /** The time's right edge less the row's content edge. */
  timeOffset: number;
  /** Whether the next richer wording (one more ID) would have fit, as the test measures it. */
  richerFits: boolean;
};

/**
 * Reads a row's line. `next` is the wording with one more ID than shown,
 * measured in a probe beside the records with their own classes; undefined
 * when every ID the line may name already shows.
 */
async function lineOf(row: Locator, next: string | undefined): Promise<Line> {
  return row.evaluate((link, richer) => {
    const records = link.querySelector<HTMLElement>('[data-slot="artifact-records"]');
    const kind = link.querySelector<HTMLElement>('[data-slot="artifact-kind"]');
    const title = link.querySelector<HTMLElement>('[data-slot="finished-title"]');
    const time = link.querySelector<HTMLElement>('[data-slot="finished-time"]');
    if (records === null || title === null || time === null) {
      throw new Error('row parts missing');
    }
    const line = records.parentElement as HTMLElement;
    const titleLeft = title.getBoundingClientRect().left;
    const linkBox = link.getBoundingClientRect();
    const padRight = Number.parseFloat(getComputedStyle(link).paddingRight);
    let richerFits = false;
    if (richer !== undefined) {
      const probe = records.cloneNode() as HTMLElement;
      probe.removeAttribute('data-slot');
      probe.style.cssText = 'position:absolute;visibility:hidden;max-width:none;width:max-content';
      probe.textContent = richer;
      line.append(probe);
      const gap = kind === null ? 0 : Number.parseFloat(getComputedStyle(line).columnGap);
      const kindWidth = kind === null ? 0 : kind.scrollWidth;
      richerFits =
        kindWidth + gap + probe.getBoundingClientRect().width <= line.getBoundingClientRect().width;
      probe.remove();
    }
    return {
      kindClipped: kind !== null && kind.scrollWidth > kind.clientWidth + 1,
      kindOffset: kind === null ? 0 : kind.getBoundingClientRect().left - titleLeft,
      kindShown: kind !== null && getComputedStyle(kind).position !== 'absolute',
      records: records.textContent ?? '',
      recordsClipped: records.scrollWidth > records.clientWidth + 1,
      recordsOffset: records.getBoundingClientRect().left - titleLeft,
      recordsPast: records.getBoundingClientRect().right - line.getBoundingClientRect().right,
      richerFits,
      timeOffset: time.getBoundingClientRect().right - (linkBox.right - padRight),
    };
  }, next);
}

/** How many IDs a line's records name; 0 when they give the total. */
function idsShown(text: string): number {
  if (/^On \d+ records?$/.test(text)) {
    return 0;
  }
  const match = /^On ([^+]+?)(?: \+(\d+))?$/.exec(text);
  if (match === null) {
    throw new Error(`unexpected records: ${text}`);
  }
  return (match[1] ?? '').split(', ').length;
}

/** The words a line shows naming `shown` of `ids`. */
function wording(ids: readonly string[], shown: number): string {
  if (shown === 0) {
    return ids.length === 1 ? 'On 1 record' : `On ${String(ids.length)} records`;
  }
  const more = ids.length - shown;
  return `On ${ids.slice(0, shown).join(', ')}${more > 0 ? ` +${String(more)}` : ''}`;
}

/**
 * Checks one row's line: its words are one of the allowed forms; it names as
 * many IDs as fit beside the whole kind; it counts only the hidden ones; and
 * the kind and time keep their places. Returns how many IDs it names.
 */
async function expectLine(row: Locator, ids: readonly string[], kind: boolean): Promise<number> {
  const first = await lineOf(row, undefined);
  const shown = idsShown(first.records);
  expect(first.records).toBe(wording(ids, shown));
  const richest = Math.min(3, ids.length);
  const line = await lineOf(row, shown < richest ? wording(ids, shown + 1) : undefined);
  expect(line.richerFits, `${line.records}: one more ID would fit`).toBe(false);
  expect(line.recordsPast, `${line.records} runs past the line`).toBeLessThan(0.5);
  if (shown > 0) {
    // The records give way before the kind does.
    expect(line.kindClipped).toBe(false);
    expect(line.recordsClipped).toBe(false);
  }
  // The line starts on the title's edge: with the kind, or with the records
  // when there is none, or when only the total has room.
  if (line.kindShown) {
    expect(Math.abs(line.kindOffset)).toBeLessThan(0.5);
  } else {
    // The kind leaves only for a total that has no room beside it.
    expect(!kind || shown === 0, 'the kind left the line').toBe(true);
    expect(Math.abs(line.recordsOffset)).toBeLessThan(0.5);
  }
  expect(Math.abs(line.timeOffset)).toBeLessThan(0.5);
  return shown;
}

async function openList(page: Page, fixture: PwaFixture, width: number) {
  await page.setViewportSize({ height: 900, width });
  await page.goto(`${fixture.origin}/p/ARW/artifacts`);
  await expect(rowOf(page, 'Unattached spec')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/** Resizes the page and waits for the frame it paints, as a reader would see it. */
async function resizeTo(page: Page, width: number) {
  await page.setViewportSize({ height: 900, width });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );
}

async function largerText(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32 } });
}

for (const width of [320, 390]) {
  test(`a long kind leaves no room for IDs at ${String(width)}, so the row gives the total`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const { five } = await seed(fixture);
    await openList(page, fixture, width);
    const row = rowOf(page, 'Sandbox receipt replay findings');
    await expect(row).toHaveAccessibleName(/On 5 records/);
    await expect(row).not.toHaveAccessibleName(/\+\d/);
    expect(await expectLine(row, five, true)).toBe(0);
    expect(await sideways(page)).toBe(0);
  });
}

test('at a tablet width the long kind keeps its room and the row counts only hidden IDs', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { five } = await seed(fixture);
  // A cold load: the rows lay out in the fallback face and the web font swaps
  // in later, so the first measurement sees other widths than the line ends with.
  await page.route('**/*.woff2', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await openList(page, fixture, 800);
  const shown = await expectLine(rowOf(page, 'Sandbox receipt replay findings'), five, true);
  expect(shown).toBeGreaterThan(0);
  expect(await expectLine(rowOf(page, 'Receipts service spec'), five, true)).toBe(3);
  expect(await expectLine(rowOf(page, 'Loose notes on receipts'), five, false)).toBe(3);
  expect(await sideways(page)).toBe(0);
});

test('zero and one record, and a row with no kind', async ({ page, pwaFixture: fixture }) => {
  const { five, one } = await seed(fixture);
  await openList(page, fixture, 390);
  const none = rowOf(page, 'Unattached spec');
  await expect(none).not.toHaveAccessibleName(/\bOn\b/);
  await expect(none.locator('[data-slot="artifact-records"]')).toHaveCount(0);
  await expect(rowOf(page, 'Single record spec')).toHaveAccessibleName(
    new RegExp(`Spec On ${one[0] ?? ''}`),
  );
  expect(await expectLine(rowOf(page, 'Single record spec'), one, true)).toBe(1);
  expect(await expectLine(rowOf(page, 'Loose notes on receipts'), five, false)).toBeGreaterThan(0);
});

test('the total starts at the title when the kind cannot show a letter and an ellipsis', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  await largerText(page);
  await openList(page, fixture, 352);
  for (const [width, title] of [
    [352, 'Single record spec'],
    [370, 'Receipts service spec'],
    [390, 'Sandbox receipt replay findings'],
  ] as const) {
    await resizeTo(page, width);
    const row = rowOf(page, title);
    const line = await lineOf(row, undefined);
    expect(line.kindShown, title).toBe(false);
    expect(Math.abs(line.recordsOffset)).toBeLessThan(0.5);
    await expect(row).toHaveAccessibleName(/(?:Spec|Cross-platform).*On [15] records?/iu);
  }
  await resizeTo(page, 424);
  expect((await lineOf(rowOf(page, 'Receipts service spec'), undefined)).kindShown).toBe(true);
});

test('at 200% text the rows step through the total and one, two and three IDs as the page widens and narrows', async ({
  page,
  pwaFixture: fixture,
}) => {
  test.setTimeout(120_000);
  const { five, one } = await seed(fixture);
  await largerText(page);
  await openList(page, fixture, 320);
  const spec = rowOf(page, 'Receipts service spec');
  const widths: number[] = [];
  for (let width = 320; width <= 1016; width += 8) {
    widths.push(width);
  }
  const seen = new Map<number, number>();
  let last = 0;
  for (const width of widths) {
    await resizeTo(page, width);
    const shown = await expectLine(spec, five, true);
    expect(shown, `at ${String(width)}`).toBeGreaterThanOrEqual(last);
    last = shown;
    seen.set(width, shown);
  }
  expect(new Set(seen.values())).toStrictEqual(new Set([0, 1, 2, 3]));
  // Narrowing again lands on the same wording at every width.
  for (let at = widths.length - 1; at >= 0; at -= 1) {
    const width = widths[at] ?? 0;
    await resizeTo(page, width);
    expect(await expectLine(spec, five, true), `back at ${String(width)}`).toBe(seen.get(width));
  }
  await resizeTo(page, 320);
  expect(await expectLine(rowOf(page, 'Sandbox receipt replay findings'), five, true)).toBe(0);
  expect(await expectLine(rowOf(page, 'Single record spec'), one, true)).toBe(0);
  await expect(rowOf(page, 'Single record spec')).toHaveAccessibleName(/On 1 record\b/);
  expect(
    await expectLine(rowOf(page, 'Loose notes on receipts'), five, false),
  ).toBeGreaterThanOrEqual(0);
  expect(await sideways(page)).toBe(0);
});

test('from 1024 the wide row keeps its On column', async ({ page, pwaFixture: fixture }) => {
  const { five } = await seed(fixture);
  await openList(page, fixture, 1280);
  const row = rowOf(page, 'Sandbox receipt replay findings');
  const on = row.locator('[data-slot="artifact-on"]');
  await expect(on).toHaveText(new RegExp(`^On\\s*${five[0] ?? ''}.*${five[1] ?? ''}.*and 3 more$`));
  await expect(row).not.toHaveAccessibleName(/records/);
  await expect(row.locator('[data-slot="artifact-records"]')).toHaveCount(0);
});
