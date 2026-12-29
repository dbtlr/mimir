import { emptyWorkflowSettings } from '@mimir/contract';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import {
  atRest,
  boxOf,
  dropWrites,
  endOfScroll,
  layersGone,
  pastTheSides,
  setTextSize,
  shot,
  serveT3Models,
  sideways,
} from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * A project's workflow settings in a browser, over a real host: the whole
 * errand on a desktop and a phone, two clients on one project, a connection
 * that fails, and what only layout and real focus prove. The page's rules are
 * proved in the Vitest lane (workflow-page, workflow-save-page).
 *
 * `WORKFLOW_SHOTS=<directory>` keeps a capture of each state.
 */

const SHOTS = process.env.WORKFLOW_SHOTS;
const PHONE = { height: 844, width: 390 };
const NARROW = { height: 844, width: 320 };
const DESKTOP = { height: 800, width: 1280 };

test.use({ actionTimeout: 15_000 });

const project = (fixture: PwaFixture, key: string) =>
  fixture.create({ key, name: `Workflow ${key}`, type: 'project' });

const step = (page: Page, name: string) =>
  page
    .getByRole('heading', { level: 3 })
    .getByRole('button', { name: new RegExp(`^${name}`, 'u') });
const bar = (page: Page) => page.getByRole('region', { exact: true, name: 'Draft' });
const sheetOf = (page: Page) => page.getByRole('dialog', { name: 'Preview' });
const saveOf = (page: Page) => sheetOf(page).getByRole('button', { name: /^Save revision/u });
const model = (page: Page, name: string) =>
  page.getByRole('textbox', { name: new RegExp(`^${name}`, 'u') });

async function openPage(page: Page, fixture: PwaFixture, key: string): Promise<void> {
  await page.goto(`${fixture.origin}/p/${key}/workflow`);
  await expect(page.getByRole('heading', { level: 1, name: 'Workflow' })).toBeVisible();
}

async function openPreview(page: Page): Promise<Locator> {
  await bar(page).getByRole('button', { name: 'Preview' }).click();
  const sheet = sheetOf(page);
  await atRest(sheet);
  return sheet;
}

/** Counts the writes the page sends from here on. */
function writesOf(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/_serverFn/')) {
      count += 1;
    }
  });
  return () => count;
}

/** A draft that touches the plan, the build, and the five fields, typed as an operator does. */
async function fillDraft(page: Page): Promise<void> {
  await step(page, 'Groom').click();
  await page
    .getByRole('textbox', { name: /^Extra instructions/u })
    .fill('Ask about rollout and recovery when a change touches stored data.');
  await step(page, 'Groom').click();
  await expect(page.getByRole('textbox', { name: /^Extra instructions/u })).toHaveCount(0);
  await step(page, 'Review').click();
  await page.getByRole('radio', { name: 'Replacement' }).click();
  await page.getByRole('textbox', { name: 'Replacement skill' }).fill('console-review');
  await page
    .getByRole('textbox', { name: /^Extra instructions/u })
    .fill('Check console changes on a phone and at 200% text.');
  await model(page, 'Reviewer model').fill('claude-opus-5-6');
  await model(page, 'Judge model').fill('gpt-6.2-sol');
  await step(page, 'Review').click();
  await step(page, 'Deliver').click();
  for (const [field, option] of [
    ['Who merges', 'Agent, when green'],
    ['Merge method for one task', 'Rebase'],
    ['Merge method for a group', 'Merge commit'],
  ] as const) {
    await page.getByRole('combobox', { name: field }).click();
    await page.getByRole('option', { name: option }).click();
    await expect(page.getByRole('option')).toHaveCount(0);
  }
  await step(page, 'Deliver').click();
}

test('from Details, one draft over several steps and all five fields previews, cancels, comes back, and saves as one revision', async ({
  page,
  pwaFixture: fixture,
}) => {
  await project(fixture, 'WFA');
  await project(fixture, 'WFB');
  await page.setViewportSize(DESKTOP);
  await page.goto(`${fixture.origin}/p/WFA?tab=details`);
  await page.getByRole('link', { name: 'Open workflow' }).click();
  await expect(page.getByText('Every choice is a default')).toBeVisible();
  await expect(page.getByRole('link', { exact: true, name: 'Details' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await shot(page, SHOTS, 'desk-defaults');
  const writes = writesOf(page);
  await fillDraft(page);
  await expect(bar(page)).toContainText('8 changes not saved.');
  await page.getByTestId('record-scroll').evaluate((el) => el.scrollTo(0, 0));
  await shot(page, SHOTS, 'desk-top');
  await openPreview(page);
  await shot(page, SHOTS, 'desk-preview');
  await page.keyboard.press('Escape');
  await layersGone(page);
  await bar(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(bar(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(bar(page)).toContainText('8 changes not saved.');
  expect(writes()).toBe(0);
  expect((await fixture.workflow('WFA')).latest_revision).toBe(0);

  await openPreview(page);
  await saveOf(page).click();
  await layersGone(page);
  await expect(page.getByText(/^Revision 1, saved/u)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Workflow' })).toBeFocused();
  await expect(bar(page)).toHaveCount(0);
  await shot(page, SHOTS, 'desk-saved');
  expect(writes()).toBe(1);

  const saved = await fixture.workflow('WFA');
  expect(saved).toMatchObject({ enabled: false, latest_revision: 1 });
  const expected = emptyWorkflowSettings();
  expected.fields = {
    group_merge_method: 'merge',
    judge_model: 'gpt-6.2-sol',
    merge_owner: 'agent',
    reviewer_model: 'claude-opus-5-6',
    task_merge_method: 'rebase',
  };
  expected.steps.groom.instructions =
    'Ask about rollout and recovery when a change touches stored data.';
  expected.steps.review = {
    instructions: 'Check console changes on a phone and at 200% text.',
    skill: 'console-review',
  };
  expect(saved.settings).toEqual(expected);
  expect((await fixture.workflow('WFB')).latest_revision).toBe(0);

  // A paired device reads the settings and cannot change them.
  await expect(
    fixture.saveWorkflowAsDevice({
      generation: saved.generation,
      project: 'WFA',
      revision: 1,
      settings: emptyWorkflowSettings(),
      version: saved.version,
    }),
  ).rejects.toThrow(/only in the console/u);
  expect((await fixture.workflow('WFA')).version).toBe(saved.version);

  // Every default again, then the first revision back in the draft, over the newest.
  await page.getByRole('button', { name: 'Use all defaults' }).click();
  await openPreview(page);
  await saveOf(page).click();
  await layersGone(page);
  await page.getByRole('button', { name: 'Earlier revisions' }).click();
  const earlier = page.getByRole('dialog', { name: 'Earlier revisions' });
  await atRest(earlier);
  await expect(earlier.getByText('Revision 2 is the saved one.')).toBeVisible();
  await shot(page, SHOTS, 'desk-earlier');
  await earlier.getByRole('button', { name: 'Put revision 1 in the draft' }).click();
  await atRest(sheetOf(page));
  // Its Undo works over the open preview, and takes the revision out of the draft again.
  await page.getByRole('button', { name: 'Undo' }).click();
  await layersGone(page);
  await expect(bar(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Earlier revisions' }).click();
  await atRest(earlier);
  await earlier.getByRole('button', { name: 'Put revision 1 in the draft' }).click();
  await atRest(sheetOf(page));
  await expect(sheetOf(page).getByRole('heading', { level: 2, name: 'Preview' })).toBeVisible();
  expect(await sheetOf(page).evaluate((dialog) => dialog.contains(document.activeElement))).toBe(
    true,
  );
  await saveOf(page).click();
  await layersGone(page);
  const restored = await fixture.workflow('WFA');
  expect(restored.latest_revision).toBe(3);
  expect(restored.settings).toEqual(saved.settings);
});

test('the keyboard opens a step, edits it, previews, returns to Preview, and saves', async ({
  page,
  pwaFixture: fixture,
}) => {
  await project(fixture, 'WFK');
  await page.setViewportSize(DESKTOP);
  await openPage(page, fixture, 'WFK');
  await step(page, 'Review').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('radio', { name: 'Default' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await page.keyboard.type('console-review');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Check a phone.');
  await page.keyboard.press('Shift+Tab');
  await expect(
    page.getByRole('button', { name: 'Clear extra instructions for Review' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: /^Extra instructions/u })).toBeFocused();
  await page.keyboard.type('Check a tablet.');

  await bar(page).getByRole('button', { name: 'Preview' }).press('Enter');
  const sheet = sheetOf(page);
  await atRest(sheet);
  await expect(sheet.getByRole('radio', { name: 'Changes 2' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(sheet.getByRole('heading', { level: 3, name: 'Plan' })).toBeVisible();
  await page.keyboard.press('Escape');
  await layersGone(page);
  await expect(bar(page).getByRole('button', { name: 'Preview' })).toBeFocused();
  await page.keyboard.press('Enter');
  await atRest(sheet);
  await saveOf(page).press('Enter');
  await layersGone(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Workflow' })).toBeFocused();
  expect((await fixture.workflow('WFK')).settings.steps.review).toEqual({
    instructions: 'Check a tablet.',
    skill: 'console-review',
  });
});

test('a save from another window is compared and settled before this one can save, on a phone', async ({
  browser,
  page,
  pwaFixture: fixture,
}) => {
  await project(fixture, 'WFS');
  await page.setViewportSize(NARROW);
  await openPage(page, fixture, 'WFS');
  await step(page, 'Review').click();
  await model(page, 'Judge model').fill('gpt-6.2-sol');

  const other = await browser.newPage({ viewport: DESKTOP });
  await openPage(other, fixture, 'WFS');
  await step(other, 'Review').click();
  await model(other, 'Judge model').fill('claude-opus-5-6');
  await step(other, 'Implement').click();
  await other
    .getByRole('region', { name: 'Build' })
    .getByRole('textbox', { name: /^Extra instructions/u })
    .first()
    .fill('Run the whole check before you commit.');
  await openPreview(other);
  await saveOf(other).click();
  await layersGone(other);
  await other.close();

  const sheet = await openPreview(page);
  await saveOf(page).click();
  const banner = sheet.getByRole('region', { name: 'Revision 1 was saved while you were editing' });
  await expect(banner).toBeFocused();
  await expect(banner).toContainText('Run the whole check before you commit.');
  await expect(saveOf(page)).toHaveAttribute('aria-disabled', 'true');
  expect((await fixture.workflow('WFS')).latest_revision).toBe(1);
  await shot(page, SHOTS, 'narrow-stale');
  // The guidance keeps to one line at 320.
  expect((await boxOf(sheet.getByText('Choose which to keep above.'))).height).toBeLessThan(24);
  expect(await pastTheSides(sheet)).toBe(0);
  for (const row of await banner.locator('label').all()) {
    expect((await boxOf(row)).height).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize(DESKTOP);
  await atRest(sheet);
  await shot(page, SHOTS, 'desk-stale');
  await page.setViewportSize(NARROW);
  await atRest(sheet);

  await banner.getByRole('radio', { name: 'gpt-6.2-sol' }).click();
  await saveOf(page).click();
  await layersGone(page);
  const { latest_revision: latest, settings } = await fixture.workflow('WFS');
  expect(latest).toBe(2);
  expect(settings.fields.judge_model).toBe('gpt-6.2-sol');
  expect(settings.steps.implement.instructions).toBe('Run the whole check before you commit.');
});

/** Holds each write the page sends until its turn is let go, in the order they were pressed. */
async function holdSaves(page: Page): Promise<{ held: () => number; letGo: () => void }> {
  const waiting: (() => void)[] = [];
  let held = 0;
  await page.route('**/_serverFn/**', async (route) => {
    if (route.request().method() === 'POST') {
      held += 1;
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    await route.continue();
  });
  return { held: () => held, letGo: () => waiting.shift()?.() };
}

test('two saves out at once, across Back and Forward, never save over a clash the operator has not settled', async ({
  browser,
  page,
  pwaFixture: fixture,
}) => {
  await project(fixture, 'WFD');
  await page.setViewportSize(DESKTOP);
  await page.goto(`${fixture.origin}/p/WFD?tab=details`);
  await page.getByRole('link', { name: 'Open workflow' }).click();
  await step(page, 'Review').click();
  await model(page, 'Judge model').fill('gpt-6.2-sol');
  const { held, letGo } = await holdSaves(page);
  const sheet = await openPreview(page);
  await saveOf(page).click();
  await expect.poll(held).toBe(1);
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Open workflow' })).toBeVisible();
  await page.goForward();
  await openPreview(page);
  await saveOf(page).click();
  await expect.poll(held).toBe(2);

  const other = await browser.newPage({ viewport: DESKTOP });
  await openPage(other, fixture, 'WFD');
  await step(other, 'Review').click();
  await model(other, 'Judge model').fill('claude-opus-5-6');
  await openPreview(other);
  await saveOf(other).click();
  await layersGone(other);
  letGo();
  const choice = sheet.getByRole('radiogroup', { name: 'Which Review, Judge model to keep' });
  await expect(choice).toBeVisible();

  await step(other, 'Groom').click();
  await other
    .getByRole('region', { name: 'Plan' })
    .getByRole('textbox', { name: /^Extra instructions/u })
    .fill('Ask about rollout.');
  await openPreview(other);
  await saveOf(other).click();
  await layersGone(other);
  await other.close();
  letGo();
  const save = sheet.getByRole('button', { name: 'Save revision 3' });
  await expect(save).toBeVisible();
  await expect(choice).toBeVisible();
  await expect(choice.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await save.click({ force: true });
  expect(held()).toBe(2);
  expect((await fixture.workflow('WFD')).latest_revision).toBe(2);
  await shot(page, SHOTS, 'desk-two-stale-saves');

  await choice.getByRole('radio', { name: 'gpt-6.2-sol' }).click();
  await save.click();
  await expect.poll(held).toBe(3);
  letGo();
  await layersGone(page);
  const { latest_revision: latest, settings } = await fixture.workflow('WFD');
  expect(latest).toBe(3);
  expect(settings.fields.judge_model).toBe('gpt-6.2-sol');
  expect(settings.steps.groom.instructions).toBe('Ask about rollout.');
});

/** How far in from its text's left edge the line that starts with `words` is drawn, and whether that line wraps. */
const indentOf = (row: Locator, words: string) =>
  row.evaluate((el, start) => {
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const node = texts.currentNode as Text;
      const at = node.data.indexOf(start);
      if (at !== -1) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + start.length);
        const lines = [...range.getClientRects()];
        return {
          indent: Math.round((lines[0]?.left ?? 0) - el.getBoundingClientRect().left),
          wraps: new Set(lines.map(({ top }) => Math.round(top))).size > 1,
        };
      }
    }
    throw new Error(`no line starts with ${start}`);
  }, words);

test('the preview keeps the indentation of instructions whose words changed, in both views, on a desktop and a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  const command = 'bun run check --every-package --with-a-report-that-is-long-enough-to-wrap';
  await project(fixture, 'WFI');
  await page.setViewportSize(DESKTOP);
  await openPage(page, fixture, 'WFI');
  await step(page, 'Groom').click();
  const field = page.getByRole('textbox', { name: /^Extra instructions/u });
  await field.fill(`Before you agree:\n${command}`);
  await openPreview(page);
  await saveOf(page).click();
  await layersGone(page);
  await step(page, 'Groom').click();
  // The words change, so the marks show, and the command moves into a code block.
  await field.fill(`Before you ask:\n        ${command}`);
  const sheet = await openPreview(page);
  for (const [name, size] of [
    ['desk', DESKTOP],
    ['phone', PHONE],
  ] as const) {
    await page.setViewportSize(size);
    await atRest(sheet);
    for (const view of ['Changes 1', 'Whole workflow']) {
      await sheet.getByRole('radio', { name: view }).click();
      const value = sheet.locator('dd').filter({ hasText: 'Before you' });
      await expect(value.locator('del')).toContainText('agree:');
      const { indent, wraps } = await indentOf(value, command);
      // Eight spaces at 14 px; collapsed, the line starts at the edge.
      expect.soft(indent, `${name}, ${view}`).toBeGreaterThan(16);
      if (name === 'phone') {
        expect.soft(wraps, `${name}, ${view}`).toBe(true);
      }
      expect.soft(await pastTheSides(sheet), `${name}, ${view}`).toBe(0);
      await shot(page, SHOTS, `${name}-indented-${view.startsWith('Whole') ? 'whole' : 'changes'}`);
    }
  }
});

test('a lost connection keeps the draft, sends nothing by itself, and saves once on the next press', async ({
  page,
  pwaFixture: fixture,
}) => {
  await project(fixture, 'WFO');
  await page.setViewportSize(DESKTOP);
  await openPage(page, fixture, 'WFO');
  await step(page, 'Review').click();
  await model(page, 'Judge model').fill('gpt-6.2-sol');
  const sheet = await openPreview(page);

  await test.step('the write never arrives', async () => {
    const dropped = await dropWrites(page, 1);
    await saveOf(page).click();
    await expect(sheet.getByText(/^Not saved\. The host didn’t answer/u)).toBeVisible();
    await expect(saveOf(page)).toBeFocused();
    expect(dropped()).toBe(1);
    expect((await fixture.workflow('WFO')).latest_revision).toBe(0);
    await shot(page, SHOTS, 'desk-failed');
  });

  await test.step('the browser goes offline and comes back', async () => {
    await page.context().setOffline(true);
    await expect(sheet.getByText(/^You’re offline\./u)).toBeVisible();
    await saveOf(page).click({ force: true });
    await page.context().setOffline(false);
    await expect(saveOf(page)).not.toHaveAttribute('aria-disabled', 'true');
    expect((await fixture.workflow('WFO')).latest_revision).toBe(0);
  });

  await test.step('the write lands and its answer is lost', async () => {
    fixture.loseNextAnswer();
    await saveOf(page).click();
    await layersGone(page);
    await expect(page.getByText(/^Revision 1, saved/u)).toBeVisible();
    expect((await fixture.workflow('WFO')).latest_revision).toBe(1);
  });
});

test('the preview ends its scroll a field gap under the header, with its last line whole, at every size', async ({
  page,
  pwaFixture: fixture,
}) => {
  await project(fixture, 'WFR');
  await page.setViewportSize(DESKTOP);
  await openPage(page, fixture, 'WFR');
  await fillDraft(page);
  const sheet = await openPreview(page);
  for (const [name, size] of [
    ['desk', DESKTOP],
    ['phone', PHONE],
    ['narrow', NARROW],
    ['short', { height: 667, width: 375 }],
  ] as const) {
    await page.setViewportSize(size);
    await atRest(sheet);
    for (const view of ['Whole workflow', 'Changes 8']) {
      await sheet.getByRole('radio', { name: view }).click();
      const rest = await endOfScroll(sheet);
      await shot(page, SHOTS, `${name}-end-${view.startsWith('Whole') ? 'whole' : 'changes'}`);
      expect.soft(rest, `${name}, ${view}`).toMatchObject({ atEnd: true, cut: 0 });
      expect.soft(rest.gap, `${name}, ${view}: gap`).toBeGreaterThanOrEqual(24);
      expect.soft(rest.room, `${name}, ${view}: room`).toBeGreaterThanOrEqual(32);
      expect.soft(await pastTheSides(sheet)).toBe(0);
    }
  }
});

test('the page and the preview fit a phone, a narrow one, and 200% text, with 44 targets', async ({
  page,
  pwaFixture: fixture,
}) => {
  await project(fixture, 'WFT');
  for (const [name, size, text] of [
    ['phone', PHONE, 16],
    ['narrow', NARROW, 16],
    ['phone-200', PHONE, 32],
    ['desk-200', DESKTOP, 32],
  ] as const) {
    await test.step(name, async () => {
      await setTextSize(page, text);
      await page.emulateMedia({ colorScheme: text === 16 ? 'dark' : 'light' });
      await page.setViewportSize(size);
      await openPage(page, fixture, 'WFT');
      await shot(page, SHOTS, `${name}-top`);
      await step(page, 'Review').click();
      await page.getByRole('radio', { name: 'Replacement' }).click();
      await page.getByRole('textbox', { name: 'Replacement skill' }).fill('console-review');
      await page.getByRole('textbox', { name: /^Extra instructions/u }).fill('Check a phone.');
      await model(page, 'Judge model').fill('gpt-6.2-sol');
      expect.soft(await sideways(page)).toBe(0);
      await step(page, 'Review').evaluate((el) => el.scrollIntoView());
      await shot(page, SHOTS, `${name}-editor`);
      const clipped = await page
        .getByRole('radiogroup', { name: 'Method for Review' })
        .getByRole('radio')
        .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth).length);
      expect.soft(clipped).toBe(0);
      const least = size.width < 768 ? 44 : 36;
      for (const target of [
        step(page, 'Review'),
        page.getByRole('radio', { name: 'Default' }),
        model(page, 'Judge model'),
        bar(page).getByRole('button', { name: 'Cancel' }),
        bar(page).getByRole('button', { name: 'Preview' }),
      ]) {
        expect.soft((await boxOf(target)).height).toBeGreaterThanOrEqual(least);
      }
      const sheet = await openPreview(page);
      expect.soft(await pastTheSides(sheet)).toBe(0);
      await shot(page, SHOTS, `${name}-preview`);
      await expect(saveOf(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await layersGone(page);
      await bar(page).getByRole('button', { name: 'Cancel' }).click();
    });
  }
});

test('T3 suggests each model once with its providers, by tap and by keyboard, and leaves a typed ID alone', async ({
  page,
  pwaFixture: fixture,
}) => {
  await project(fixture, 'WFM');
  await page.setViewportSize(PHONE);
  await openPage(page, fixture, 'WFM');
  await serveT3Models(page, () => step(page, 'Review').click(), {
    'Claude Code': ['claude-opus-5-6', 'claude-sonnet-5-6'],
    'Claude Code Bare': ['claude-opus-5-6'],
    Codex: ['gpt-6.2-sol'],
  });
  const judge = page.getByRole('combobox', { name: /^Judge model/u });
  await expect(judge).toBeVisible({ timeout: 15_000 });
  const chevron = page.getByRole('button', { name: 'Show models T3 lists' }).last();
  expect((await boxOf(chevron)).height).toBeGreaterThanOrEqual(44);
  await chevron.click();
  const options = page.getByRole('option');
  await expect(options).toHaveText([
    /^claude-opus-5-6\s*Claude Code, Claude Code Bare$/u,
    /^claude-sonnet-5-6\s*Claude Code$/u,
    /^gpt-6\.2-sol\s*Codex$/u,
  ]);
  for (const option of await options.all()) {
    expect((await boxOf(option)).height).toBeGreaterThanOrEqual(44);
  }
  expect(await pastTheSides(page.getByRole('listbox'))).toBe(0);
  await shot(page, SHOTS, 'phone-models');
  await options.first().click();
  await expect(judge).toHaveValue('claude-opus-5-6');

  await page.setViewportSize(DESKTOP);
  await judge.fill('gpt');
  await expect(options).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(judge).toHaveValue('gpt-6.2-sol');
  await judge.fill('my-own-model');
  await page.keyboard.press('Tab');
  await expect(judge).toHaveValue('my-own-model');
  await expect(
    page.getByText('T3 doesn’t list this ID now. It saves as typed.').last(),
  ).toBeVisible();
});
