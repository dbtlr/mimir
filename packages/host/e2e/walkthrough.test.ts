import type { EngineInput } from '@mimir/contract';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * The Walkthrough's reply bar changes arrangement with the window: from `md`
 * up the note sits between Back and the commit while it fits there, and
 * otherwise takes a row of its own above them (DESIGN.md, The Walkthrough).
 * Back and the commit keep keyboard focus through every change (MMR-784), and
 * so does the note (MMR-770).
 */

/** Two frames: the media query's change has rendered and any focus it moved has landed. */
const settled = (page: Page) =>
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

/** Gives `target` focus as Tab does, so it shows its keyboard ring. */
async function focusByKeyboard(page: Page, target: Locator): Promise<void> {
  await target.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(target).toBeFocused();
}

/** What holds focus now, for a failure's message. */
const focusedElement = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    return active === null
      ? 'nothing'
      : `${active.tagName.toLowerCase()} "${(active.getAttribute('aria-label') ?? active.textContent ?? '').slice(0, 60)}"`;
  });

/** Resizes to each width in turn, and finds `target` still focused after each. */
async function keepsFocusAcross(
  page: Page,
  target: Locator,
  what: string,
  widths: readonly number[],
  arranged?: (width: number) => Promise<void>,
): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ height: 800, width });
    await arranged?.(width);
    await settled(page);
    const focused = await target.evaluate((element) => element === document.activeElement);
    expect(focused, `${what} at ${width}; focus is on ${await focusedElement(page)}`).toBe(true);
  }
}

test('Back, the note, and the commit keep focus as the decisions bar moves its note beside and above them', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WTD', name: 'Walkthrough decisions', type: 'project' });
  const base = {
    class: 'product',
    options: ['Here', 'There'],
    project: 'WTD',
    recommended: 1,
  } satisfies Omit<EngineInput<'decide'>, 'question'>;
  const first = await fixture.decide({ ...base, question: 'Where does the pin live?' });
  const second = await fixture.decide({ ...base, question: 'Who owns sync?' });
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 800, width: 1280 });
    await page.goto(`${fixture.origin}/p/WTD?mode=decisions`);
    const walk = page.getByRole('dialog');
    await walk.getByRole('button', { name: new RegExp(`\\(${first.id}\\)$`) }).click();
    // The second step, where Back is enabled.
    const back = walk.getByRole('button', { exact: true, name: 'Back' });
    await expect(back).toBeEnabled();
    const note = walk.getByRole('textbox', { name: 'Add a note for the agent (optional)' });
    const commit = walk.getByRole('button', { name: new RegExp(`\\(${second.id}\\)$`) });

    // Beside at 1280; above beside the rail at 768, where its column is too narrow; above on a phone.
    const arranged = async (width: number) => {
      await expect
        .poll(
          async () => {
            const [noteBox, backBox] = await Promise.all([note.boundingBox(), back.boundingBox()]);
            return noteBox !== null && backBox !== null && noteBox.y + noteBox.height > backBox.y;
          },
          { message: `the note beside Back at ${width}` },
        )
        .toBe(width === 1280);
    };
    const widths = [768, 767, 768, 1280, 767, 1280];
    for (const [what, target] of [
      ['Back', back],
      ['the note', note],
      ['the commit', commit],
    ] as const) {
      await page.setViewportSize({ height: 800, width: 1280 });
      await arranged(1280);
      await focusByKeyboard(page, target);
      await keepsFocusAcross(page, target, what, widths, arranged);
    }
  } finally {
    // A decision left provisional would stay on the Needs you list the other suites read.
    await fixture.confirm(first.id);
    await fixture.confirm(second.id);
  }
});

test('Back and the commit keep focus as the question bar, which has no note, crosses md', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'WTQ', name: 'Walkthrough questions', type: 'project' });
  const part = await fixture.create({ parent: 'WTQ', title: 'Questions', type: 'initiative' });
  const task = (await fixture.create({ parent: part.id, title: 'Settle the pin', type: 'task' }))
    .id;
  await fixture.groom(task, 'needs_answers', '- Where does the pin live?\n- Who owns sync?');
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 800, width: 768 });
    await page.goto(`${fixture.origin}/p/WTQ`);
    await page
      .getByRole('main')
      .getByRole('button', { name: `Answer ${task}` })
      .click();
    const walk = page.getByRole('dialog', { name: /Settle the pin/ });
    await walk.getByRole('radio', { name: 'Leave it open' }).click();
    await walk
      .getByRole('button', { name: new RegExp(`^Leave open and .*\\(${task}\\)$`) })
      .click();
    // The second question, where Back is enabled; an answer enables its commit.
    const back = walk.getByRole('button', { exact: true, name: 'Back' });
    await expect(back).toBeEnabled();
    await walk.getByRole('radio', { name: 'Leave it open' }).click();
    const commit = walk.getByRole('button', { name: new RegExp(`\\(${task}\\)$`) });
    await expect(commit).toBeEnabled();

    for (const [what, target] of [
      ['Back', back],
      ['the commit', commit],
    ] as const) {
      await page.setViewportSize({ height: 800, width: 768 });
      await focusByKeyboard(page, target);
      await keepsFocusAcross(page, target, what, [767, 768, 767, 768]);
    }
    await page.keyboard.press('Escape');
  } finally {
    // A task left asking would stay on the Needs you list the other suites read.
    await fixture.groom(task, 'groomed');
  }
});
