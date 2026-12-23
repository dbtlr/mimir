import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import type { GuidanceBoard } from './guidance-board';
import { atRest, boxOf, layersGone, pastTheSides, setTextSize, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Finding, reading, and editing a project's rules in a browser: what only
 * layout and real focus prove. The rules of each sheet and page are proved in
 * the Vitest lane (guidance-list, guidance-rule-page, guidance-edit-sheet).
 */

const KEY = 'GDL';
const LONG =
  'Someone who missed the conversation can join the work without asking anybody what was decided, why it was decided, or where the evidence for it went';
const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 900, width: 1280 };

test.use({ actionTimeout: 15_000 });

let board: GuidanceBoard | undefined;

const seed = async (fixture: PwaFixture): Promise<GuidanceBoard> => {
  board ??= await fixture.guidance(KEY, 'Guidance rules');
  return board;
};

test.afterAll(async ({ pwaFixture: fixture }) => {
  if (board !== undefined) {
    await fixture.settleGuidance(KEY);
  }
});

const pathOf = (id: string) => `/p/${KEY}/${id.slice(KEY.length + 1)}`;
const listOf = (page: Page) => page.getByRole('region', { exact: true, name: 'Guidance' });
/** The rule `Only a host owns a board’s store` rewords, which the board files fifth. */
const HELD = `${KEY}-g5`;
/** The branding rule, which no change holds. */
const FREE = `${KEY}-g9`;

async function openSheet(page: Page, opener: Locator, name: string): Promise<Locator> {
  await opener.click();
  const sheet = page.getByRole('dialog', { name });
  await atRest(sheet);
  return sheet;
}

test('a rule opens from the keyboard, and Back returns to its row with the Retired fold as it was', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { retiredRule } = await seed(fixture);
  await page.setViewportSize({ height: 600, width: 1280 });
  await page.goto(`${fixture.origin}/p/${KEY}/guidance`);
  const list = listOf(page);
  await list.getByRole('button', { name: /^Retired/u }).press('Enter');
  const row = list.getByRole('link', { name: 'Number every architecture decision' });
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${fixture.origin}${pathOf(retiredRule)}`);

  await page.goBack();
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport();
});

/** Whether every line of a title shows inside its row or card. */
const showsWhole = (title: Locator) =>
  title.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const frame = el.closest('li, article')?.getBoundingClientRect();
    return (
      frame !== undefined &&
      [...range.getClientRects()].every(
        (line) => line.right <= frame.right && line.bottom <= frame.bottom,
      ) &&
      getComputedStyle(el).textOverflow !== 'ellipsis'
    );
  });

test('the list and a rule fit a phone, a small desktop, and 200% text, and a long title shows whole', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { ruleWithHistory } = await seed(fixture);
  await fixture.settleRule(KEY, LONG);
  for (const [width, height, text] of [
    [390, 844, 16],
    [1024, 768, 16],
    [1280, 900, 16],
    [390, 844, 32],
    [1024, 768, 32],
  ] as const) {
    await test.step(`${String(width)} wide at ${String(text)}px text`, async () => {
      await setTextSize(page, text);
      await page.setViewportSize({ height, width });
      await page.goto(`${fixture.origin}/p/${KEY}/guidance`);
      const list = listOf(page);
      await expect(list.getByText('2 gaps to answer')).toBeVisible();
      expect(await sideways(page)).toBe(0);
      expect(await showsWhole(list.getByRole('link', { name: LONG }))).toBe(true);
      const open = list.getByRole('link', { name: /^Open the change/u }).first();
      expect((await boxOf(open)).height).toBeGreaterThanOrEqual(width < 768 ? 44 : 36);
      for (const tab of ['', '?tab=history', '?tab=details']) {
        await page.goto(`${fixture.origin}${pathOf(ruleWithHistory)}${tab}`);
        await expect(page.getByRole('tab', { name: 'History 2' })).toBeVisible();
        expect(await sideways(page)).toBe(0);
      }
    });
  }
});

test('the edit sheet opens on the wording, keeps it through Escape, and gives focus back', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await page.goto(`${fixture.origin}${pathOf(HELD)}`);
    const edit = page.getByRole('button', { name: 'Edit the draft' });
    let sheet = await openSheet(page, edit, 'Edit the draft');
    const wording = sheet.getByRole('textbox', { name: 'Wording' });
    await expect(wording).toBeFocused();
    expect(await pastTheSides(sheet)).toBe(0);
    await page.keyboard.type(' Typed here.');
    await expect(wording).toHaveValue(/reloads\. Typed here\.$/u);
    await page.keyboard.press('Escape');
    await layersGone(page);
    await expect(edit).toBeFocused();

    sheet = await openSheet(page, edit, 'Edit the draft');
    await expect(wording).toHaveValue(/Typed here\.$/u);
    await expect(wording).toBeFocused();
    await sheet.getByRole('button', { name: 'Start over' }).click();
    await expect(wording).not.toHaveValue(/Typed here/u);
    await page.keyboard.press('Escape');
    await layersGone(page);
  }
});

test('Propose opens on its title and Retire on its reason, and each gives focus back', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  await page.setViewportSize(DESKTOP);
  await page.goto(`${fixture.origin}/p/${KEY}/guidance`);
  const propose = page.getByRole('button', { name: 'Propose a rule' });
  const proposing = await openSheet(page, propose, 'Propose a rule');
  await expect(proposing.getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.press('Escape');
  await layersGone(page);
  await expect(propose).toBeFocused();

  await page.goto(`${fixture.origin}${pathOf(FREE)}`);
  const more = page.getByRole('button', { name: /^More actions/u });
  await more.click();
  const retiring = await openSheet(
    page,
    page.getByRole('menuitem', { name: 'Retire this rule…' }),
    'Retire this rule',
  );
  await expect(retiring.getByRole('textbox', { name: 'Why it’s changing' })).toBeFocused();
  await retiring.getByRole('button', { name: 'Cancel' }).click();
  await layersGone(page);
  await expect(more).toBeFocused();
});

/** Whether each picker on a sheet ends inside a 320 wide phone. */
const pickersFit = (sheet: Locator) =>
  sheet
    .locator('[data-slot="select-trigger"]')
    .evaluateAll((all) => all.map((picker) => picker.getBoundingClientRect().right <= 320));

test('the pickers of each sheet keep inside a narrow phone at 200% text', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  await setTextSize(page, 32);
  await page.setViewportSize({ height: 844, width: 320 });
  await page.goto(`${fixture.origin}/p/${KEY}/guidance`);
  const propose = page.getByRole('button', { name: 'Propose a rule' });
  expect(await pickersFit(await openSheet(page, propose, 'Propose a rule'))).toEqual([true, true]);
  // Edit and Retire share the one Change picker.
  await page.goto(`${fixture.origin}${pathOf(FREE)}`);
  const edit = page.getByRole('button', { name: 'Edit wording' });
  expect(await pickersFit(await openSheet(page, edit, 'Edit wording'))).toEqual([true]);
});

/** Every line of a link's title takes a thumb: 44 tall, and pressed at its top and bottom edge. */
const takesThumb = async (link: Locator) => {
  await expect(link).toBeVisible();
  await link.scrollIntoViewIfNeeded();
  // Each line of the title, with the presses at its top and bottom edge that miss it.
  const lines = await link.evaluate((el) =>
    [...el.getClientRects()].map(({ bottom, height, left, top, width }) => ({
      height,
      missed: [top + 1, bottom - 1].filter(
        (y) => document.elementFromPoint(left + width / 2, y) !== el,
      ).length,
    })),
  );
  for (const { height, missed } of lines) {
    expect(height).toBeGreaterThanOrEqual(44);
    expect(missed).toBe(0);
  }
  return lines.length;
};

test('a link in a version or a banner takes a thumb over every line of its title', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { retiredRule, ruleWithHistory } = await seed(fixture);
  await page.setViewportSize(PHONE);
  await page.goto(`${fixture.origin}${pathOf(ruleWithHistory)}?tab=history`);
  const settled = page.getByRole('link', { name: 'Explain current behavior where it lives' });
  expect(await takesThumb(settled)).toBeGreaterThan(1);
  await page.goto(`${fixture.origin}${pathOf(retiredRule)}`);
  await takesThumb(
    page.getByRole('paragraph').filter({ hasText: 'took over from it' }).getByRole('link'),
  );
});

test('a save that meets a newer draft shows it in view, and goes over it only on a second press', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  const NEWER = 'Each store has one owner. An agent wrote this.';
  await page.setViewportSize({ height: 640, width: 390 });
  await page.goto(`${fixture.origin}${pathOf(HELD)}`);
  const sheet = await openSheet(
    page,
    page.getByRole('button', { name: 'Edit the draft' }),
    'Edit the draft',
  );
  const wording = sheet.getByRole('textbox', { name: 'Wording' });
  await wording.fill('Each store has one owner. I wrote this.');
  await fixture.redraft(HELD, NEWER);
  await sheet.getByRole('button', { name: 'Save draft' }).click();

  const card = sheet.getByRole('region', { name: 'This draft changed while you were writing' });
  await expect(card).toBeFocused();
  await expect(card).toBeInViewport();
  await expect(card).toContainText('An agent wrote this.');
  await expect(wording).toHaveValue('Each store has one owner. I wrote this.');
  expect(await pastTheSides(sheet)).toBe(0);
  expect(await fixture.drafted(HELD)).toBe(NEWER);

  await sheet.getByRole('button', { name: 'Save over it' }).click();
  await layersGone(page);
  expect(await fixture.drafted(HELD)).toBe('Each store has one owner. I wrote this.');
});

test('offline holds Save where focus is, says why, and sends nothing once back', async ({
  context,
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  await page.setViewportSize(DESKTOP);
  await page.goto(`${fixture.origin}${pathOf(HELD)}`);
  const sheet = await openSheet(
    page,
    page.getByRole('button', { name: 'Edit the draft' }),
    'Edit the draft',
  );
  const before = await fixture.drafted(HELD);
  const wording = sheet.getByRole('textbox', { name: 'Wording' });
  await wording.fill('Typed on a train.');
  const save = sheet.getByRole('button', { name: 'Save draft' });
  await save.focus();
  await context.setOffline(true);
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(save).toBeFocused();
  await expect(save).toHaveAccessibleDescription(/You’re offline/u);
  await page.keyboard.press('Enter');

  await context.setOffline(false);
  await expect(save).not.toHaveAttribute('aria-disabled');
  await expect(wording).toHaveValue('Typed on a train.');
  expect(await fixture.drafted(HELD)).toBe(before);
});
