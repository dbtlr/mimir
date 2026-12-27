import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import type { GuidanceBoard } from './guidance-board';
import { atRest, boxOf, layersGone, recordPath, setTextSize, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * A guidance change's page and its walkthrough in Chromium: layout at each
 * width and text size, a thumb's targets, and where focus goes. What each
 * state says is src/test/guidance-change-page.test.tsx's, and the errand with
 * a real agent is guidance-ruling's.
 */

test.use({ actionTimeout: 15_000 });

const PHONE = { height: 844, width: 390 };
const NARROW = { height: 800, width: 1024 };
const DESKTOP = { height: 860, width: 1280 };

let board: GuidanceBoard | undefined;

const seed = async (fixture: PwaFixture): Promise<GuidanceBoard> => {
  board ??= await fixture.guidance('GDC', 'Guidance changes');
  return board;
};

test.afterAll(async ({ pwaFixture: fixture }) => {
  if (board !== undefined) {
    await fixture.settleGuidance('GDC');
  }
});

async function open(page: Page, fixture: PwaFixture, id: string, search = '') {
  await page.goto(`${fixture.origin}${recordPath(id)}${search}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** The targets a thumb presses on the page: its own controls, by the box that takes the press. */
const shortTargets = (page: Page) =>
  page
    .getByRole('main')
    .locator('button, a[href], [role="tab"]')
    .evaluateAll((controls) =>
      controls.flatMap((control) => {
        const { height, width } = control.getBoundingClientRect();
        // A text control's hit area is its `after` box, which runs past the text.
        const after = getComputedStyle(control, '::after');
        const reach = (side: 'height' | 'width') =>
          after.content === 'none' ? 0 : Number.parseFloat(after[side]) || 0;
        const tall = Math.max(height, reach('height'));
        const wide = Math.max(width, reach('width'));
        return tall < 43.5 || wide < 43.5
          ? [`${control.textContent.trim()} ${String(wide)} × ${String(tall)}`]
          : [];
      }),
    );

/** Text whose lines sit closer than its letters are tall, as a line height fixed in pixels leaves enlarged text. */
const crowded = (page: Page) =>
  page
    .getByRole('main')
    .locator('p, h1, h2, h3, li, article, textarea')
    .evaluateAll((blocks) =>
      blocks.flatMap((block) => {
        const { fontSize, lineHeight } = getComputedStyle(block);
        return Number.parseFloat(lineHeight) < Number.parseFloat(fontSize) * 1.1
          ? [`${block.textContent.slice(0, 40)} ${fontSize} / ${lineHeight}`]
          : [];
      }),
    );

test('every state fits its width, in both text sizes, and takes a thumb on a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  const states = await seed(fixture);
  const pages = [
    ...[
      states.needsCheck,
      states.sentBack,
      states.beingChecked,
      states.awaitingAddAndRetire,
      states.changedSinceCheck,
      states.approved,
      states.declined,
    ].map((id) => [id, ''] as const),
    [states.gapsToAnswer, '?tab=check'],
    [states.awaitingTwoRewords, '?tab=check'],
    [states.awaitingTwoRewords, '?tab=follows'],
  ] as const;
  await page.setViewportSize(PHONE);
  for (const [id, search] of pages) {
    await open(page, fixture, id, search);
    expect(await sideways(page), `${id}${search} on a phone`).toBe(0);
    expect(await shortTargets(page), `${id}${search}`).toStrictEqual([]);
  }
  await setTextSize(page, 32);
  for (const [id, search] of pages) {
    await open(page, fixture, id, search);
    expect(await crowded(page), `${id}${search}, 200% text`).toStrictEqual([]);
    for (const size of [PHONE, NARROW, DESKTOP]) {
      await page.setViewportSize(size);
      // The header moves its actions once it sees its new width, so the first read can be early.
      await expect
        .poll(() => sideways(page), `${id}${search} at ${String(size.width)}, 200% text`)
        .toBe(0);
    }
  }
});

test('a pair sits side by side from 768 and stacks below it, the wording in force first', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { awaitingTwoRewords } = await seed(fixture);
  await page.setViewportSize(NARROW);
  await open(page, fixture, awaitingTwoRewords);
  const rule = page.getByRole('region', { name: 'One board across clients' });
  const side = (name: string) => boxOf(rule.getByRole('heading', { name }).locator('..'));
  await expect(rule.getByRole('heading', { level: 3 })).toHaveText([
    'In force, v1',
    'Proposed, v2',
  ]);
  const [before, after] = await Promise.all([side('In force, v1'), side('Proposed, v2')]);
  expect(after.x).toBeGreaterThan(before.x + before.width);
  expect(after.y).toBe(before.y);
  expect(after.height).toBe(before.height);

  await page.setViewportSize(PHONE);
  const [above, below] = await Promise.all([side('In force, v1'), side('Proposed, v2')]);
  expect(below.x).toBe(above.x);
  expect(below.y).toBe(above.y + above.height + 12);
});

test('a long title and a long session wrap clear of More at every width', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { gapsToAnswer } = await seed(fixture);
  await fixture.damageStore(
    'UPDATE guidance_change SET title = ? WHERE id = ?',
    `What an agent run may reach ${'when it follows a link '.repeat(5)}${'x'.repeat(60)}`,
    gapsToAnswer,
  );
  await fixture.damageStore(
    'UPDATE guidance_check SET session = ? WHERE change_id = ?',
    'guidance-check-'.repeat(12),
    gapsToAnswer,
  );
  for (const size of [PHONE, NARROW, DESKTOP]) {
    await page.setViewportSize(size);
    await open(page, fixture, gapsToAnswer, '?tab=check');
    expect(await sideways(page)).toBe(0);
    const title = await boxOf(page.getByRole('heading', { level: 1 }));
    const more = await boxOf(
      page.getByRole('button', { name: `More actions for ${gapsToAnswer}` }),
    );
    expect(more.x >= title.x + title.width || more.y >= title.y + title.height).toBe(true);
  }
});

test('the keyboard reaches the check, the ruling, and back, and Escape returns to the button that opened it', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { awaitingTwoRewords } = await seed(fixture);
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, awaitingTwoRewords);
  await page.getByRole('button', { name: 'Read the check' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { exact: true, name: 'Check' })).toBeFocused();
  const earlier = page.getByRole('button', { name: /^Earlier checks/u });
  await earlier.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('The wording now names both.')).toBeVisible();

  const review = page.getByRole('link', { name: 'Review both rules' });
  await review.focus();
  await page.keyboard.press('Enter');
  const walk = page.getByRole('dialog');
  await expect(walk.getByRole('heading', { name: 'One board across clients' })).toBeFocused();
  await walk.getByRole('button', { name: 'Next rule' }).click();
  await walk.getByRole('button', { name: 'Go to the check' }).click();
  await walk.getByRole('button', { name: 'Go to your call' }).click();
  // The rail opens a rule already read, and the call stays within reach.
  const steps = walk.getByRole('navigation', { name: 'Steps' });
  await steps.getByRole('button', { name: /^One board across clients/u }).click();
  await expect(walk.getByRole('heading', { name: 'One board across clients' })).toBeFocused();
  await steps.getByRole('button', { name: 'Your call' }).click();
  await expect(walk.getByRole('heading', { name: 'Approve both rules?' })).toBeFocused();

  // Send back's dialog gives the button that opened it its focus back.
  const back = walk.getByRole('button', { name: 'Send back…' });
  await back.click();
  const reason = page.getByRole('dialog', { name: 'Send this change back?' });
  await expect(reason.getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(back).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(`${fixture.origin}${recordPath(awaitingTwoRewords)}?tab=check`);
  await expect(review).toBeFocused();
});

/** The reply bar and the dialogs over it, in a thumb's reach and inside the screen. */
async function inside(page: Page, layer: Locator) {
  const { height, width } = page.viewportSize() ?? DESKTOP;
  for (const control of await layer.getByRole('button').all()) {
    const box = await boxOf(control);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(box.height).toBeGreaterThanOrEqual(width < 768 ? 44 : 36);
  }
}

test('Send back and Decline fit a phone, their buttons take a thumb, and a send back leads to its message', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { awaitingAddAndRetire } = await seed(fixture);
  await page.setViewportSize(PHONE);
  await open(page, fixture, awaitingAddAndRetire);
  await page.getByRole('link', { name: 'Review both rules' }).click();
  const walk = page.getByRole('dialog');
  await walk.getByRole('button', { name: 'Next rule' }).click();
  await walk.getByRole('button', { name: 'Go to the check' }).click();
  await walk.getByRole('button', { name: 'Go to your call' }).click();
  await walk.getByRole('button', { name: 'Decline this change…' }).click();
  const decline = page.getByRole('dialog', { name: 'Decline this change?' });
  await expect(decline.getByRole('textbox')).toBeFocused();
  await atRest(decline);
  await inside(page, decline);
  await decline.getByRole('button', { name: 'Cancel' }).click();

  await walk.getByRole('button', { name: 'Send back…' }).click();
  const back = page.getByRole('dialog', { name: 'Send this change back?' });
  await back.getByRole('textbox').fill('Say what happens to an archived task’s entry.');
  await back.getByRole('button', { name: 'Send back' }).click();
  await layersGone(page);
  const message = page.getByRole('textbox', { name: 'Message to the agent' });
  await expect(message).toBeFocused();
  await expect(message).toHaveValue(/Say what happens to an archived task’s entry\./u);
  await expect(page.getByRole('region', { name: 'You sent it back' })).toBeVisible();
});

test('a send back gives its message focus when the page draws the answer after the walkthrough has gone', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { awaitingAddAndRetire } = await fixture.guidance('GDS', 'Slow send back');
  try {
    await page.clock.install();
    await page.setViewportSize(PHONE);
    await open(page, fixture, awaitingAddAndRetire);
    await page.getByRole('link', { name: 'Review both rules' }).click();
    const walk = page.getByRole('dialog');
    await walk.getByRole('button', { name: 'Next rule' }).click();
    await walk.getByRole('button', { name: 'Go to the check' }).click();
    await walk.getByRole('button', { name: 'Go to your call' }).click();
    await walk.getByRole('button', { name: 'Send back…' }).click();
    const back = page.getByRole('dialog', { name: 'Send this change back?' });
    await back.getByRole('textbox').fill('Say what happens to an archived task’s entry.');
    // What a refetch brings is drawn on a timer, so with the page's clock still the
    // walkthrough leaves first, as it can on a slow phone.
    await page.clock.pauseAt(Date.now() + 60_000);
    await back.getByRole('button', { name: 'Send back' }).click();
    await layersGone(page);
    await expect(page.getByRole('link', { name: 'Review both rules' })).toBeVisible();
    await page.clock.resume();
    await expect(page.getByRole('textbox', { name: 'Message to the agent' })).toBeFocused();
  } finally {
    await fixture.settleGuidance('GDS');
  }
});

test('answering gaps leaves focus on their card, then on the tab, and brings the change to the operator', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { gapsToAnswer } = await seed(fixture);
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, gapsToAnswer, '?tab=check');
  const leave = async (gap: RegExp) => {
    await page.getByRole('button', { name: gap }).click();
    const dialog = page.getByRole('dialog', { name: 'Leave this gap as it is?' });
    await expect(dialog.getByRole('textbox')).toBeFocused();
    await page.keyboard.type('It is meant.');
    await dialog.getByRole('button', { name: 'Leave it as is' }).click();
    await layersGone(page);
  };
  await leave(/^Leave it as is… “Only the project/u);
  await expect(page.getByRole('region', { name: 'One gap to answer' })).toBeFocused();
  await leave(/^Leave it as is… Neither rule/u);
  await expect(page.getByRole('heading', { exact: true, name: 'Check' })).toBeFocused();
  await expect(page.getByRole('link', { name: 'Review both rules' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Three gaps, all left as they are' }),
  ).toBeVisible();
});

test('work is linked by search and unlinked from its row, with the count and a way back', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { needsCheck } = await seed(fixture);
  await fixture.seed({ kind: 'idea', project: 'GDC', title: 'Name the quetzal in the brief' });
  await page.setViewportSize(PHONE);
  await open(page, fixture, needsCheck, '?tab=follows');
  await page.getByRole('button', { name: 'Link a task or seed' }).click();
  const sheet = page.getByRole('dialog', { name: 'Link a task or seed' });
  await atRest(sheet);
  await sheet.getByRole('combobox', { name: 'Tasks and seeds' }).fill('quetzal');
  await page.getByRole('option', { name: /quetzal/u }).click();
  await sheet.getByRole('button', { name: 'Link' }).click();
  await layersGone(page);
  await expect(page.getByRole('tab', { name: 'Work that follows 1' })).toBeVisible();
  const row = page.getByRole('link', { name: /Name the quetzal/u });
  await expect(row).toContainText('Untriaged');

  const more = page.getByRole('button', { name: /^More actions for GDC-s/u });
  await more.click();
  await page.getByRole('button', { name: 'Unlink' }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('heading', { exact: true, name: 'Work that follows' })).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeVisible();
});

test('offline, a ruling is held with its reason and its note, and reconnecting sends nothing', async ({
  context,
  page,
  pwaFixture: fixture,
}) => {
  const { awaitingTwoRewords } = await seed(fixture);
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, awaitingTwoRewords, '?mode=review');
  const walk = page.getByRole('dialog');
  await walk.getByRole('button', { name: 'Next rule' }).click();
  await walk.getByRole('button', { name: 'Go to the check' }).click();
  await walk.getByRole('button', { name: 'Go to your call' }).click();
  await walk.getByRole('textbox').fill('Mine.');
  const approve = walk.getByRole('button', { name: 'Approve both' });
  await approve.focus();
  await context.setOffline(true);
  await expect(approve).toHaveAttribute('aria-disabled', 'true');
  await expect(approve).toBeFocused();
  await expect(approve).toHaveAccessibleDescription(/You’re offline/u);
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') {
      writes.push(request.url());
    }
  });
  await page.keyboard.press('Enter');
  await context.setOffline(false);
  await expect(approve).not.toHaveAttribute('aria-disabled');
  await expect(walk.getByRole('textbox')).toHaveValue('Mine.');
  expect(writes).toStrictEqual([]);
});
