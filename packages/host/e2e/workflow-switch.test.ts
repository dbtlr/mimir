import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import {
  atRest,
  boxOf,
  dropWrites,
  endOfScroll,
  holdReadsUntilWrite,
  layersGone,
  pastTheSides,
  setTextSize,
  settle,
  shot,
  sideways,
} from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Turning a project's workflow on and off in a browser, over a real host: the
 * errand with a draft beside it, stale presses both ways, a connection that
 * fails, and what only layout and real focus prove. The rules are proved in the
 * Vitest lane (workflow-switch-page) and the Bun lane (workflow-switch).
 *
 * `WORKFLOW_SHOTS=<directory>` keeps a capture of each state.
 */

const SHOTS = process.env.WORKFLOW_SHOTS;
const PHONE = { height: 844, width: 390 };
const NARROW = { height: 568, width: 320 };
const DESKTOP = { height: 800, width: 1280 };

test.use({ actionTimeout: 15_000 });

const step = (page: Page, name: string) =>
  page
    .getByRole('heading', { level: 3 })
    .getByRole('button', { name: new RegExp(`^${name}`, 'u') });
const bar = (page: Page) => page.getByRole('region', { exact: true, name: 'Draft' });
const switchOf = (page: Page) => page.getByRole('button', { name: /^Turn (?:on|off)…$/u });
const reviewOf = (page: Page) =>
  page.getByRole('dialog', { name: /^Turn (?:on|off) the workflow$/u });
const commitOf = (page: Page) => reviewOf(page).locator('button[type="submit"]');
const model = (page: Page, name: string) =>
  page.getByRole('textbox', { name: new RegExp(`^${name}`, 'u') });

async function openPage(page: Page, fixture: PwaFixture, key: string): Promise<void> {
  await page.goto(`${fixture.origin}/p/${key}/workflow`);
  await expect(page.getByRole('heading', { level: 1, name: 'Workflow' })).toBeVisible();
}

async function openReview(page: Page): Promise<Locator> {
  await switchOf(page).click();
  const sheet = reviewOf(page);
  await atRest(sheet);
  return sheet;
}

/** Types a Judge model into the draft, with Review closed again after it. */
async function draftJudge(page: Page, id: string): Promise<void> {
  await step(page, 'Review').click();
  await model(page, 'Judge model').fill(id);
  await step(page, 'Review').click();
}

async function saveDraft(page: Page): Promise<void> {
  await bar(page).getByRole('button', { name: 'Preview' }).click();
  await atRest(page.getByRole('dialog', { name: 'Preview' }));
  await page.getByRole('button', { name: /^Save revision/u }).click();
  await layersGone(page);
}

/** Saves a Judge model as another window does. */
async function saveElsewhere(page: Page, fixture: PwaFixture, key: string, id: string) {
  const other = await page.context().newPage();
  await openPage(other, fixture, key);
  await draftJudge(other, id);
  await saveDraft(other);
  await other.close();
}

test('from Details, an operator turns the workflow on, saves while it is on, and turns it off, with a draft beside it', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WSA', name: 'Switch A', type: 'project' });
  await fixture.create({ key: 'WSB', name: 'Switch B', type: 'project' });
  await page.setViewportSize(DESKTOP);
  await openPage(page, fixture, 'WSA');
  await draftJudge(page, 'gpt-6.2-sol');
  await saveDraft(page);
  await draftJudge(page, 'claude-opus-5-6');
  const saved = await fixture.workflow('WSA');

  const sheet = await openReview(page);
  await expect(sheet.getByRole('heading', { level: 2 })).toBeFocused();
  await expect(sheet).toContainText('Judge model: gpt-6.2-sol');
  await expect(sheet).toContainText('Your unsaved change stays in the draft.');
  await shot(page, SHOTS, 'switch-desk-on');
  await page.keyboard.press('Escape');
  await layersGone(page);
  await expect(switchOf(page)).toBeFocused();
  expect(await fixture.workflow('WSA')).toEqual(saved);

  await page.keyboard.press('Enter');
  await atRest(sheet);
  await commitOf(page).press('Enter');
  await layersGone(page);
  await expect(switchOf(page)).toBeFocused();
  await expect(switchOf(page)).toHaveText('Turn off…');
  await expect(page.getByText('The workflow is on with revision 1.').first()).toBeVisible();
  await expect(bar(page)).toContainText('1 change not saved. Agents still use revision 1.');
  await shot(page, SHOTS, 'switch-desk-now-on');
  expect(await fixture.workflow('WSA')).toEqual({ ...saved, enabled: true, generation: 1 });
  expect((await fixture.workflow('WSB')).enabled).toBe(false);

  await saveDraft(page);
  await expect(
    page.getByText('Agents use it for steps they start from now on.').first(),
  ).toBeVisible();
  expect(await fixture.workflow('WSA')).toMatchObject({
    enabled: true,
    generation: 1,
    latest_revision: 2,
  });
  await page.getByRole('link', { name: '← Details' }).click();
  await expect(page.getByRole('region', { name: 'Workflow' })).toContainText(
    'On. This project sets 1 choice.',
  );
  await page.getByRole('link', { name: 'Open workflow' }).click();

  await openReview(page);
  await shot(page, SHOTS, 'switch-desk-off');
  await commitOf(page).click();
  await layersGone(page);
  await expect(switchOf(page)).toHaveText('Turn on…');
  await page.reload();
  await expect(switchOf(page)).toHaveText('Turn on…');
  expect(await fixture.workflow('WSA')).toMatchObject({
    enabled: false,
    generation: 2,
    latest_revision: 2,
  });
});

/** The console's stored snapshot, as the persister writes it. */
const snapshotOf = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string | undefined>((resolve, reject) => {
        const opened = indexedDB.open('keyval-store');
        opened.addEventListener('error', () => reject(new Error('IndexedDB did not open')));
        opened.addEventListener('success', () => {
          const read = opened.result
            .transaction('keyval')
            .objectStore('keyval')
            .get('mimir-query-cache');
          opened.result.close();
          read.addEventListener('error', () => reject(new Error('Snapshot read failed')));
          read.addEventListener('success', () =>
            resolve(typeof read.result === 'string' ? read.result : undefined),
          );
        });
      }),
  );

/**
 * Every load of the page from here on restores `snapshot`, its workflow reads
 * stamped as just answered: what a reload finds when it beats the persister's
 * next write. The script opens the database before the console can.
 */
const restoreOnLoad = (page: Page, snapshot: string) =>
  page.addInitScript((text) => {
    const client = JSON.parse(text) as {
      json: {
        clientState: { queries: { queryKey: unknown[]; state: { dataUpdatedAt: number } }[] };
        timestamp: number;
      };
    };
    client.json.timestamp = Date.now();
    for (const { queryKey, state } of client.json.clientState.queries) {
      if (queryKey[0] === 'workflow') {
        state.dataUpdatedAt = Date.now();
      }
    }
    const opened = indexedDB.open('keyval-store');
    opened.addEventListener('success', () => {
      const write = opened.result.transaction('keyval', 'readwrite');
      write.objectStore('keyval').put(JSON.stringify(client), 'mimir-query-cache');
      write.addEventListener('complete', () => opened.result.close());
    });
  }, snapshot);

test('a reload onto a snapshot from before the last switch reads the host at once, and still shows it when there is no host', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WSR', name: 'Switch R', type: 'project' });
  await page.setViewportSize(DESKTOP);
  await openPage(page, fixture, 'WSR');
  await openReview(page);
  await commitOf(page).click();
  await layersGone(page);
  await expect(switchOf(page)).toHaveText('Turn off…');
  // Capture the verified read itself, independent of the order of serialized fields.
  let on = '';
  await expect
    .poll(async () => {
      on = (await snapshotOf(page)) ?? '';
      return on === '' ? undefined : JSON.parse(on);
    })
    .toMatchObject({
      json: {
        clientState: {
          queries: expect.arrayContaining([
            expect.objectContaining({
              queryKey: ['workflow', 'WSR'],
              state: expect.objectContaining({
                data: expect.objectContaining({ enabled: true, generation: 1 }),
              }),
            }),
          ]),
        },
      },
    });
  await openReview(page);
  await commitOf(page).click();
  await layersGone(page);
  await expect(switchOf(page)).toHaveText('Turn on…');
  expect(await fixture.workflow('WSR')).toMatchObject({ enabled: false, generation: 2 });

  await restoreOnLoad(page, on);
  await page.reload();
  await expect(switchOf(page)).toHaveText('Turn on…');
  await page.goto(`${fixture.origin}/p/WSR?tab=details`);
  await expect(page.getByRole('region', { name: 'Workflow' })).toContainText('Off.');

  await page.goto(`${fixture.origin}/p/WSR/workflow`);
  await expect(switchOf(page)).toHaveText('Turn on…');
  fixture.setHostOnline(false);
  try {
    await page.reload();
    await expect(page.getByText('The workflow was on at the last sync.')).toBeVisible();
    await expect(switchOf(page)).toHaveAttribute('aria-disabled', 'true');
  } finally {
    fixture.setHostOnline(true);
  }
});

test('a press over older settings switches nothing, on or off, and the next one does, on a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WSS', name: 'Switch S', type: 'project' });
  await page.setViewportSize(PHONE);
  await openPage(page, fixture, 'WSS');
  for (const [word, next, id] of [
    ['off', 1, 'gpt-6.2-sol'],
    ['on', 2, 'claude-opus-5-6'],
  ] as const) {
    await test.step(`while it is ${word}`, async () => {
      const sheet = await openReview(page);
      await saveElsewhere(page, fixture, 'WSS', id);
      const before = await fixture.workflow('WSS');
      await commitOf(page).click();
      const banner = sheet.getByRole('region', {
        name: `Revision ${String(next)} was saved while you were reading`,
      });
      await expect(banner).toBeFocused();
      await expect(banner).toContainText(
        `Nothing was switched. The workflow is still ${word}. Revision ${String(next)} changes one choice.`,
      );
      await expect(banner).toContainText(`Judge model: ${id}`);
      await settle(page);
      await shot(page, SHOTS, `switch-phone-stale-${word}`);
      expect(await fixture.workflow('WSS')).toEqual(before);
      // A second press meant for the older settings does nothing, so this waits for a deliberate one.
      await expect(async () => {
        await commitOf(page).click({ timeout: 1000 });
        await expect(sheet).toHaveCount(0, { timeout: 1000 });
      }).toPass();
      await layersGone(page);
      expect((await fixture.workflow('WSS')).enabled).toBe(word === 'off');
    });
  }
});

/** Switches the workflow as another window does. */
async function switchElsewhere(page: Page, fixture: PwaFixture, key: string) {
  const other = await page.context().newPage();
  await openPage(other, fixture, key);
  await openReview(other);
  await commitOf(other).click();
  await layersGone(other);
  await other.close();
}

test('a preview read before the workflow was switched saves nothing until the operator continues, on a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WSP', name: 'Switch P', type: 'project' });
  await page.setViewportSize(PHONE);
  await openPage(page, fixture, 'WSP');
  await draftJudge(page, 'gpt-6.2-sol');
  await bar(page).getByRole('button', { name: 'Preview' }).click();
  const sheet = page.getByRole('dialog', { name: 'Preview' });
  await atRest(sheet);
  await expect(sheet).toContainText('The workflow stays off.');
  const save = sheet.getByRole('button', { name: /^Save revision/u });
  const banner = (word: string) =>
    sheet.getByRole('region', { name: `The workflow was turned ${word} while you were reading` });

  await test.step('the host refuses a save read while it was off', async () => {
    await holdReadsUntilWrite(page);
    await switchElsewhere(page, fixture, 'WSP');
    await expect(sheet).toContainText('The workflow stays off.');
    await save.click();
    await expect(banner('on')).toBeFocused();
    await expect(sheet).toContainText('Agents use it for steps they start after you save.');
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(await fixture.workflow('WSP')).toMatchObject({ enabled: true, latest_revision: 0 });
    await settle(page);
    await shot(page, SHOTS, 'switch-phone-preview-on');
    const go = banner('on').getByRole('button', { name: 'Continue with the workflow on' });
    expect((await boxOf(go)).height).toBeGreaterThanOrEqual(44);
    expect(await pastTheSides(sheet)).toBe(0);
    // A press meant for what stood there before does nothing, so this waits for a deliberate one.
    await expect(async () => {
      await go.click({ timeout: 1000 });
      await expect(go).toHaveCount(0, { timeout: 1000 });
    }).toPass();
    await expect(banner('on')).toBeFocused();
  });

  await test.step('a poll brings in that it is off again', async () => {
    await switchElsewhere(page, fixture, 'WSP');
    await expect(banner('off')).toBeVisible({ timeout: 15_000 });
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    expect((await fixture.workflow('WSP')).latest_revision).toBe(0);
    await shot(page, SHOTS, 'switch-phone-preview-off');
  });

  await test.step('a preview opened again is read as it stands, and saves', async () => {
    await page.keyboard.press('Escape');
    await layersGone(page);
    await expect(bar(page)).toContainText('1 change not saved.');
    await saveDraft(page);
    const saved = await fixture.workflow('WSP');
    expect(saved).toMatchObject({ enabled: false, generation: 2, latest_revision: 1 });
    expect(saved.settings.fields.judge_model).toBe('gpt-6.2-sol');
  });
});

test('a lost connection switches nothing by itself, and a lost answer is read back', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WSO', name: 'Switch O', type: 'project' });
  await page.setViewportSize(DESKTOP);
  await openPage(page, fixture, 'WSO');
  const sheet = await openReview(page);
  await expect(sheet).toContainText('Nothing saved yet. Every choice is a default.');

  await test.step('the press never arrives', async () => {
    const dropped = await dropWrites(page, 1);
    await commitOf(page).click();
    await expect(sheet.getByRole('status')).toHaveText(
      'The host didn’t answer. A new read shows the workflow is still off. You can try again.',
    );
    await expect(commitOf(page)).toBeFocused();
    expect(dropped()).toBe(1);
    expect((await fixture.workflow('WSO')).generation).toBe(0);
    await shot(page, SHOTS, 'switch-desk-no-answer');
  });

  await test.step('the browser goes offline and comes back', async () => {
    await page.context().setOffline(true);
    await expect(sheet.getByRole('status')).toContainText('You’re offline.');
    await shot(page, SHOTS, 'switch-desk-offline');
    await commitOf(page).click({ force: true });
    await page.keyboard.press('Escape');
    await layersGone(page);
    await expect(switchOf(page)).toHaveAttribute('aria-disabled', 'true');
    await switchOf(page).click({ force: true });
    await expect(reviewOf(page)).toHaveCount(0);
    await shot(page, SHOTS, 'switch-desk-offline-page');
    await page.context().setOffline(false);
    await expect(switchOf(page)).not.toHaveAttribute('aria-disabled', 'true');
    expect((await fixture.workflow('WSO')).generation).toBe(0);
  });

  await test.step('the press lands and its answer is lost', async () => {
    await openReview(page);
    fixture.loseNextAnswer();
    await commitOf(page).click();
    await layersGone(page);
    await expect(switchOf(page)).toHaveText('Turn off…');
    expect(await fixture.workflow('WSO')).toMatchObject({ enabled: true, generation: 1 });
  });
});

/** Words that read as one and are drawn on two lines though a line would hold them. */
const splitWords = (sheet: Locator) =>
  sheet.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>('span.inline-block')]
      .filter((each) =>
        /reconnect|one choice|started|go-ahead|saved|now\.$/u.test(each.textContent),
      )
      .filter((each) => {
        const line = Number.parseFloat(getComputedStyle(each).lineHeight);
        const free = each.cloneNode(true) as HTMLElement;
        free.style.cssText =
          'position:absolute;visibility:hidden;white-space:nowrap;max-width:none';
        each.parentElement?.append(free);
        const fits = free.offsetWidth <= (each.closest('li, p')?.clientWidth ?? 0);
        free.remove();
        return fits && each.offsetHeight > line * 1.5;
      })
      .map((each) => each.textContent),
  );

/** The title's words that a line break splits. */
const brokenTitle = (sheet: Locator) =>
  sheet.getByRole('heading', { level: 2 }).evaluate((el) => {
    const text = el.firstChild;
    return [...(text?.textContent ?? '').matchAll(/\S+/gu)]
      .filter(({ 0: word, index }) => {
        const range = document.createRange();
        range.setStart(text!, index);
        range.setEnd(text!, index + word.length);
        return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size > 1;
      })
      .map(([word]) => word);
  });

/** The desktop footer's two buttons: as wide as their labels on one row, or each as wide as its own. */
async function expectFooterButtons(page: Page): Promise<void> {
  const cancel = await boxOf(reviewOf(page).getByRole('button', { name: 'Cancel' }));
  const commit = await boxOf(commitOf(page));
  const room = await reviewOf(page)
    .locator('[data-slot="form-sheet-footer"]')
    .evaluate((el) => {
      const { paddingLeft, paddingRight } = getComputedStyle(el);
      return el.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
    });
  if (Math.abs(cancel.top - commit.top) < 1) {
    expect.soft(cancel.width + commit.width).toBeLessThan(room - 12);
    expect.soft(cancel.width).toBeLessThan(commit.width);
  } else {
    expect.soft(cancel.width).toBeCloseTo(room, 0);
    expect.soft(commit.width).toBeCloseTo(room, 0);
  }
}

test('the review fits a desktop, a phone and a narrow one with long names, at both text sizes', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WSL', name: 'Switch L', type: 'project' });
  await page.setViewportSize(DESKTOP);
  await openPage(page, fixture, 'WSL');
  await step(page, 'Implement').click();
  await page.getByRole('radio', { name: 'Replacement' }).click();
  await page
    .getByRole('textbox', { name: 'Replacement skill' })
    .fill('harbor-build-and-check-every-published-timetable');
  await page
    .getByRole('textbox', { name: /^Extra instructions/u })
    .fill('Run the timetable check before you commit.');
  await step(page, 'Implement').click();
  await step(page, 'Review').click();
  await model(page, 'Reviewer model').fill('sample-provider-reviewer-large-preview-2026-12-01');
  await model(page, 'Judge model').fill('sample-provider-judge-large-preview-2026-12-01');
  await step(page, 'Review').click();
  await step(page, 'Deliver').click();
  await page.getByRole('combobox', { name: 'Who merges' }).click();
  await page.getByRole('option', { name: 'Agent, when green' }).click();
  await expect(page.getByRole('option')).toHaveCount(0);
  await saveDraft(page);

  for (const [name, size, text] of [
    ['desk', DESKTOP, 16],
    ['phone', PHONE, 16],
    ['narrow', NARROW, 16],
    ['desk-200', DESKTOP, 32],
    ['phone-200', PHONE, 32],
    ['narrow-200', NARROW, 32],
  ] as const) {
    await test.step(name, async () => {
      await setTextSize(page, text);
      await page.emulateMedia({ colorScheme: text === 16 ? 'dark' : 'light' });
      await page.setViewportSize(size);
      await openPage(page, fixture, 'WSL');
      expect.soft(await sideways(page)).toBe(0);
      await shot(page, SHOTS, `switch-${name}-page`);
      const least = size.width < 768 || text === 32 ? 44 : 36;
      expect.soft((await boxOf(switchOf(page))).height).toBeGreaterThanOrEqual(least);
      const sheet = await openReview(page);
      await settle(page);
      await shot(page, SHOTS, `switch-${name}-review`);
      expect.soft(await pastTheSides(sheet)).toBe(0);
      expect.soft(await splitWords(sheet)).toEqual([]);
      expect.soft(await brokenTitle(sheet), `${name}: title`).toEqual([]);
      const close = await boxOf(sheet.getByRole('button', { name: 'Close' }));
      expect.soft(close.width).toBeCloseTo(least, 0);
      expect.soft(close.height).toBeCloseTo(least, 0);
      if (size.width >= 768) {
        await expectFooterButtons(page);
      }
      const pinned = await sheet
        .locator('[data-slot="sheet-scroller"]')
        .evaluate((el) => 'pinned' in el.dataset);
      if (pinned) {
        // Text runs on under the footer, and the footer says so until the end.
        const foot = sheet.locator('[data-slot="form-sheet-footer"]');
        await expect.soft(foot).toHaveAttribute('data-continues', '');
        const rest = await endOfScroll(sheet);
        expect.soft(rest, name).toMatchObject({ atEnd: true, cut: 0 });
        expect.soft(rest.gap, `${name}: gap`).toBeGreaterThanOrEqual(24);
        await expect.soft(foot).not.toHaveAttribute('data-continues');
      } else {
        await commitOf(page).scrollIntoViewIfNeeded();
      }
      await shot(page, SHOTS, `switch-${name}-review-end`);
      await expect(commitOf(page)).toBeInViewport({ ratio: 1 });

      // Offline, the page says why and the sheet still fits its longest note.
      await page.context().setOffline(true);
      await expect(sheet.getByRole('status')).toContainText('You’re offline.');
      await settle(page);
      expect.soft(await splitWords(sheet)).toEqual([]);
      expect.soft(await pastTheSides(sheet)).toBe(0);
      await shot(page, SHOTS, `switch-${name}-offline`);
      await page.context().setOffline(false);
      await page.keyboard.press('Escape');
      await layersGone(page);
    });
  }
});

test('beside the sidebar the Notice keeps to the page at both text sizes, and goes as the review opens', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WSN', name: 'Switch N', type: 'project' });
  await page.setViewportSize(DESKTOP);
  for (const [text, target] of [
    [16, 36],
    [32, 44],
  ] as const) {
    await setTextSize(page, text);
    await openPage(page, fixture, 'WSN');
    await openReview(page);
    await commitOf(page).click();
    await layersGone(page);
    const dismiss = page.getByRole('button', { name: 'Dismiss' });
    await expect(dismiss).toBeVisible();
    await settle(page);
    await shot(page, SHOTS, `switch-desk-${String(text)}-notice`);
    const main = await boxOf(page.getByTestId('record-scroll'));
    const notice = await boxOf(page.locator('[data-slot="toast"]').first());
    expect(notice.left, String(text)).toBeGreaterThanOrEqual(main.left);
    const box = await boxOf(dismiss);
    expect(box.width, String(text)).toBeCloseTo(target, 0);
    expect(box.height, String(text)).toBeCloseTo(target, 0);
    // It speaks of the state before this review, and on a phone it would cover its top.
    await openReview(page);
    await expect(dismiss).toHaveCount(0);
  }
});
