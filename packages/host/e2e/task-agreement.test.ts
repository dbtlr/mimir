import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import {
  STAND_IN_THREAD,
  atRest,
  boxOf,
  layersGone,
  pastTheSides,
  recordPath,
  serveT3Launches,
  setTextSize,
  shot,
  sideways,
} from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * A task's agreement over the real host, on projects whose workflow is on: an
 * approval for later, a go-ahead, both at once, what a stale or offline answer
 * leaves, a group, and an old note; then what only layout and real focus
 * prove, and a launch in T3 whose reply is lost. The host has no T3, so the
 * page's T3 calls are stood in. The words and answers of each state are
 * src/test/agreement-page and agreement-launch's.
 *
 * `PICKUP_SHOTS=<directory>` keeps a capture of each state, in both themes.
 */

const SHOTS = process.env.PICKUP_SHOTS;
const PHONE = { height: 844, width: 390 };
const NARROW = { height: 844, width: 320 };
const DESKTOP = { height: 800, width: 1240 };
const SIZES = { desk: DESKTOP, narrow: NARROW, phone: PHONE } as const;

test.use({ actionTimeout: 15_000 });
test.afterEach(async ({ page }) => {
  await setTextSize(page, 16);
});

const TITLE = 'Let a passenger move a booking to a later sailing';
const words = (minutes: string, last = true) =>
  [
    'A passenger who misses a sailing has to phone the office to move the booking. Let them do it from the ticket.',
    '## Outcome',
    [
      `- A passenger can move a paid booking to a later sailing on the same route, up to ${minutes} before it leaves.`,
      '- Offer only sailings with enough seats, and enough deck space for the vehicle.',
      '- Keep the booking reference and email a new ticket.',
      '- The first move is free. Charge £4 for each one after it.',
    ].join('\n'),
    '## Leave out',
    '- Moving to another route, and refunds.',
    '## Proving checks',
    [
      '- Move a foot passenger and a car booking in the test harbour, then confirm that the old ticket no longer scans.',
      ...(last
        ? [
            '- Fill a sailing while a move is open, and confirm that the passenger is offered the next one.',
          ]
        : []),
    ].join('\n'),
  ].join('\n\n');

/** File a project with its workflow on, and a way to file tasks in it. */
async function board(fixture: PwaFixture, key: string) {
  await fixture.create({ key, name: 'Skerry', type: 'project' });
  const initiative = await fixture.create({ parent: key, title: 'Bookings', type: 'initiative' });
  const phase = await fixture.create({
    parent: initiative.id,
    title: 'Self-service',
    type: 'phase',
  });
  await fixture.enableWorkflow(key);
  const task = async (title = TITLE, description = words('30 minutes')) =>
    (await fixture.create({ description, parent: phase.id, title, type: 'task' })).id;
  return { phase: phase.id, task };
}

async function open(page: Page, fixture: PwaFixture, id: string) {
  await page.goto(`${fixture.origin}${recordPath(id)}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** A page just loaded may draw the console's saved copy first; the next poll brings the board's. */
const soon = expect.configure({ timeout: 15_000 });
const banner = (page: Page, name: string) => page.getByRole('region', { name });
const button = (within: Locator | Page, name: string) =>
  within.getByRole('button', { exact: true, name });
const sheetOf = (page: Page, name = 'Review and approve') => page.getByRole('dialog', { name });

async function review(page: Page): Promise<Locator> {
  await button(page, 'Review and approve').click();
  const sheet = sheetOf(page);
  await atRest(sheet);
  // The answers take no press until the version on screen has been there half a second.
  await page.waitForTimeout(500);
  return sheet;
}

const bodyOf = (sheet: Locator) => sheet.locator('[data-slot="form-sheet-body"]');
const toEnd = (sheet: Locator) =>
  bodyOf(sheet).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });

test('approved for later, then let begin, and both at once, each as one record that starts nothing', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await board(fixture, 'AGA');
  const later = await task();
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, later);
  await expect(banner(page, 'Not approved yet')).toContainText('Start is held');

  await test.step('cancel writes nothing', async () => {
    const sheet = await review(page);
    await sheet.getByRole('radio', { name: 'Agent' }).click();
    await button(sheet, 'Cancel').click();
    await layersGone(page);
    await expect(button(page, 'Review and approve')).toBeFocused();
    expect((await fixture.agreement(later)).agreement).toBeNull();
  });

  await test.step('approve for later, delegating by a press', async () => {
    const sheet = await review(page);
    await expect(sheet.getByRole('radio', { exact: true, name: 'Me' })).toBeChecked();
    await sheet.getByRole('radio', { name: 'Agent' }).click();
    await expect(sheet).toContainText('An agent merges when green, without asking again');
    await button(sheet, 'Approve for later').click();
    await layersGone(page);
    await expect(banner(page, 'Approved, waiting for your go-ahead')).toContainText(
      'An agent, once checks are green, squash into main',
    );
    const { agreement, status } = await fixture.agreement(later);
    expect(agreement).toMatchObject({
      action: 'approve',
      caller: 'console',
      merge_by: 'agent',
      method: 'squash',
      target: 'main',
    });
    expect(status).toMatchObject({ authorized: false, state: 'current' });
  });

  await test.step('a reload asks for no second yes, and the go-ahead is its own answer', async () => {
    await page.reload();
    await expect(button(page, 'Review and approve')).toHaveCount(0);
    await button(page, 'Let it begin').click();
    await expect(banner(page, 'Approved and free to begin')).toBeVisible();
    await expect(button(page, 'Start')).toBeVisible();
    // The key that gave it never lands on the Start that took its place.
    await expect(page.getByRole('button', { name: `More actions for ${later}` })).toBeFocused();
    const { agreement, history, status } = await fixture.agreement(later);
    expect(agreement).toMatchObject({ action: 'authorize', merge_by: 'agent' });
    expect(history).toHaveLength(2);
    expect(status.authorized).toBe(true);
    expect(await fixture.status(later)).toBe('ready');
  });

  await test.step('approve and let it begin, with a second task untouched', async () => {
    const [both, other] = [await task('Cancel a booking online'), await task('Resend a ticket')];
    await open(page, fixture, both);
    const sheet = await review(page);
    await button(sheet, 'Approve and let it begin').click();
    await layersGone(page);
    await expect(banner(page, 'Approved and free to begin')).toBeVisible();
    const { history, status } = await fixture.agreement(both);
    expect(history).toHaveLength(1);
    expect(status).toMatchObject({ authorized: true, merge_by: 'operator', state: 'current' });
    expect(await fixture.status(both)).toBe('ready');
    expect((await fixture.agreement(other)).agreement).toBeNull();
    // A paired device reads where the task stands, and cannot answer for the operator.
    const { version } = (await fixture.pickup(other))!;
    await expect(
      fixture.answerPickupAsDevice({
        action: 'approve',
        id: other,
        merge_by: 'operator',
        method: 'squash',
        target: 'main',
        version,
      }),
    ).rejects.toThrow(/only the console/u);
  });
});

test('an edit elsewhere stops the answer and shows what changed, a lost reply is checked, and offline sends nothing', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await board(fixture, 'AGB');
  const id = await task('Let a passenger move a booking', words('2 hours', false));
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, id);
  await button(await review(page), 'Approve and let it begin').click();
  await layersGone(page);
  await fixture.edit(id, { description: words('30 minutes'), title: TITLE });
  await open(page, fixture, id);
  await soon(banner(page, 'Changed since you approved it')).toContainText('For an earlier');
  await soon(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  const sheet = await review(page);
  await expect(sheet.locator('del').filter({ hasText: '2 hours' })).toBeVisible();
  await sheet.getByRole('radio', { name: 'Rebase' }).click();

  await test.step('stale', async () => {
    await fixture.edit(id, { description: words('45 minutes') });
    await button(sheet, 'Approve and let it begin').click();
    const moved = sheet.getByRole('region', { name: 'The task changed while you were reading' });
    await expect(moved).toBeFocused();
    await expect(sheet.locator('ins').filter({ hasText: '45' })).toBeVisible();
    await expect(sheet.getByRole('radio', { name: 'Rebase' })).toBeChecked();
    expect((await fixture.agreement(id)).history).toHaveLength(1);
  });

  await test.step('offline', async () => {
    await page.context().setOffline(true);
    await expect(sheet).toContainText('nothing will be sent later');
    await button(sheet, 'Approve for later').click({ force: true });
    await page.context().setOffline(false);
    await expect(button(sheet, 'Approve for later')).not.toHaveAttribute('aria-disabled', 'true');
    expect((await fixture.agreement(id)).history).toHaveLength(1);
  });

  await test.step('a reply lost after the host recorded it is not recorded twice', async () => {
    await page.waitForTimeout(500);
    fixture.loseNextAnswer();
    await button(sheet, 'Approve for later').click();
    await layersGone(page);
    await expect(banner(page, 'Approved, waiting for your go-ahead')).toContainText('rebase');
    expect((await fixture.agreement(id)).history).toHaveLength(2);
  });
});

test('one task of a group is approved alone, and an old note is evidence that a second pickup needs no more', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { phase, task } = await board(fixture, 'AGC');
  const ids = [await task(TITLE), await task('Cancel a booking online'), await task('Resend it')];
  const [id = '', other = ''] = ids;
  const agreement = 'Test each on its own, then together.';
  const { id: group } = await fixture.delivery({
    agreement,
    phase,
    tasks: ids,
    title: 'Self-service bookings',
  });
  await fixture.agree(ids, {
    authorize: ids,
    delivery: group,
    merge_by: 'agent',
    method: 'rebase',
    reply: 'Yes, all three.',
    target: 'main',
    terms: agreement,
  });
  await fixture.edit(id, { description: words('45 minutes') });
  await page.setViewportSize(PHONE);
  await open(page, fixture, id);
  await soon(banner(page, 'Changed since you approved it')).toContainText(
    `${group} Self-service bookings, with 2 other tasks`,
  );
  const sheet = await review(page);
  await expect(sheet).toContainText(`This covers ${id} alone.`);
  await expect(sheet.getByRole('radio')).toHaveCount(0);
  await expect(sheet).toContainText('You merge the group, rebase into main.');
  await button(sheet, 'Approve and let it begin').click();
  await layersGone(page);
  await expect(banner(page, 'Approved and free to begin')).toBeVisible();
  const after = await fixture.agreement(id);
  expect(after).toMatchObject({ group_current: false, status: { merge_by: 'operator' } });
  expect((await fixture.agreement(other)).status).toMatchObject({
    authorized: true,
    state: 'current',
  });

  const noted = await task('Show live deck space');
  await fixture.annotate(
    noted,
    '**Agreement, 2026-11-03.** “Agree. Agent squash-merges to main when green.”\n\n- Text: `9c41e07ab2d8`',
  );
  await open(page, fixture, noted);
  await expect(banner(page, 'Agreed in an earlier note')).toContainText('evidence, not approval');
  const again = await review(page);
  await expect(again.getByRole('region', { name: 'What you agreed before' })).toContainText(
    'only a fingerprint',
  );
  await expect(again.getByRole('radio', { exact: true, name: 'Me' })).toBeChecked();
  await button(again, 'Approve for later').click();
  await layersGone(page);
  await page.reload();
  await expect(banner(page, 'Approved, waiting for your go-ahead')).toBeVisible();
  await expect(button(page, 'Review and approve')).toHaveCount(0);
});

const topOf = async (target: Locator) => Math.round((await boxOf(target)).top);

/** Where the sheet's choices and its footer stand. */
async function places(sheet: Locator) {
  return {
    branch: await topOf(sheet.getByRole('textbox', { name: 'Target branch' })),
    foot: await topOf(sheet.locator('[data-slot="form-sheet-footer"]')),
    method: await topOf(sheet.getByRole('radio', { name: 'Squash' })),
    who: await topOf(sheet.getByRole('radio', { exact: true, name: 'Me' })),
  };
}

test('choosing who merges moves nothing, and every end of the scroll rests clean, at each width and at 200% text', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await board(fixture, 'AGD');
  const id = await task();
  for (const [text, size] of [
    [16, 'desk'],
    [16, 'phone'],
    [16, 'narrow'],
    [32, 'desk'],
    [32, 'narrow'],
  ] as const) {
    await test.step(`${size} at ${String(text)}`, async () => {
      await setTextSize(page, text);
      await page.setViewportSize(SIZES[size]);
      await open(page, fixture, id);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      const sheet = await review(page);
      await expect(sheet.getByRole('heading', { level: 2 })).toBeFocused();
      expect(await pastTheSides(sheet)).toBe(0);
      if (text === 16) {
        await toEnd(sheet);
        const [head, terms] = [
          await boxOf(sheet.locator('[data-slot="form-sheet-header"]')),
          await boxOf(sheet.getByRole('heading', { name: 'Merge terms' })),
        ];
        const clear = Math.round(terms.top - head.bottom);
        expect([20, 24]).toContain(clear);
      } else {
        await sheet.getByRole('radio', { exact: true, name: 'Me' }).scrollIntoViewIfNeeded();
      }
      const before = await places(sheet);
      await sheet.getByRole('radio', { name: 'Agent' }).click();
      await expect(sheet.getByRole('radio', { name: 'Agent' })).toBeChecked();
      expect(await places(sheet)).toEqual(before);
      await sheet.getByRole('radio', { exact: true, name: 'Me' }).click();
      expect(await places(sheet)).toEqual(before);
      for (const answer of ['Approve for later', 'Approve and let it begin']) {
        await button(sheet, answer).scrollIntoViewIfNeeded();
        expect((await boxOf(button(sheet, answer))).height).toBeGreaterThanOrEqual(44);
      }
      await button(sheet, 'Close').click();
      await layersGone(page);
    });
  }
});

test('a second answer that comes with a changed term moves no choice on a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await board(fixture, 'AGH');
  const id = await task();
  for (const size of ['phone', 'narrow'] as const) {
    await page.setViewportSize(SIZES[size]);
    await open(page, fixture, id);
    if (size === 'phone') {
      await button(await review(page), 'Approve for later').click();
      await layersGone(page);
    }
    await soon(button(page, 'Let it begin')).toBeVisible();
    await button(page, 'Open agreement').click();
    const sheet = sheetOf(page, 'Agreement');
    await atRest(sheet);
    await toEnd(sheet);
    const { branch, method, who } = await places(sheet);
    await sheet.getByRole('radio', { name: 'Agent' }).click();
    await expect(button(sheet, 'Approve for later')).toBeVisible();
    expect(await places(sheet)).toMatchObject({ branch, method, who });
    await sheet.getByRole('radio', { exact: true, name: 'Me' }).click();
    await expect(button(sheet, 'Approve for later')).toHaveCount(0);
    expect(await places(sheet)).toMatchObject({ branch, method, who });
    await button(sheet, 'Close').click();
    await layersGone(page);
  }
});

test('the keyboard reads the text, chooses the terms, and answers', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await board(fixture, 'AGE');
  const id = await task();
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, id);
  await button(page, 'Review and approve').focus();
  await page.keyboard.press('Enter');
  const sheet = sheetOf(page);
  await atRest(sheet);
  await expect(sheet.getByRole('heading', { level: 2 })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(sheet, 'Close')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(sheet.getByRole('region', { name: 'Task text' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(sheet.getByRole('radio', { exact: true, name: 'Me' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(sheet.getByRole('radio', { name: 'Agent' })).toBeChecked();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('End');
  await page.keyboard.type('-next');
  await page.keyboard.press('Enter');
  await expect(sheet).toBeVisible();
  expect((await fixture.agreement(id)).agreement).toBeNull();
  for (const next of ['Cancel', 'Approve for later']) {
    await page.keyboard.press('Tab');
    await expect(button(sheet, next)).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await layersGone(page);
  await expect(button(page, 'Let it begin')).toBeVisible();
  expect((await fixture.agreement(id)).agreement).toMatchObject({
    merge_by: 'agent',
    target: 'main-next',
  });
  const landed = await page.evaluate(() => document.activeElement?.tagName);
  expect(landed).not.toBe('BODY');
});

test('a launch whose reply is lost leaves one Retry, which sends the same attempt over the same version', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await board(fixture, 'AGF');
  const id = await task();
  const answers = ['unreachable', 'launched'];
  const sent = await serveT3Launches(page, async () => {
    const state = answers.shift() ?? 'refused';
    if (state !== 'launched') {
      return { state };
    }
    await fixture.queueFor(id, STAND_IN_THREAD.threadId, STAND_IN_THREAD.environmentId);
    return { state, ...STAND_IN_THREAD };
  });
  await page.setViewportSize(PHONE);
  await open(page, fixture, id);
  const more = page.getByRole('button', { name: `More actions for ${id}` });
  await more.click();
  const menu = page.getByRole('dialog', { name: TITLE });
  await atRest(menu);
  const start = menu.getByRole('button', { name: /^Start on asgard/u });
  await expect(start).toContainText('Approves nothing. Opens a thread to groom the task.');
  expect(await pastTheSides(menu)).toBe(0);
  await start.click();
  const lost = banner(page, 'T3 didn’t answer');
  await expect(lost).toBeFocused();
  await expect(lost).toBeInViewport();
  await button(lost, 'Retry').click();
  await expect(banner(page, 'The grooming thread is open')).toContainText('on asgard');
  await expect(lost).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open in T3/u }).first()).toHaveAttribute(
    'href',
    't3code://threads/fixture/thread-1',
  );
  expect(sent).toHaveLength(2);
  expect(sent[1]).toBe(sent[0]);
  expect((await fixture.agreement(id)).agreement).toBeNull();
  expect(await fixture.status(id)).toBe('queued');
});

type Sent = { a?: Sent[]; p?: { k: string[]; v: Sent[] }; s?: unknown; t: number | Sent };

/** What a launch sent, as plain values: a reload can put the same ones in another order. */
function launchOf(body: string | undefined) {
  const plain = ({ a, p, s: value, t }: Sent): unknown => {
    // Seroval encodes true and false as constants 2 and 3, respectively.
    if (t === 2 && (value === 2 || value === 3)) {
      return value === 2;
    }
    return p === undefined
      ? (a?.map(plain) ?? value)
      : Object.fromEntries(p.k.map((key, index) => [key, plain(p.v[index])]));
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the console's own serialized call
  const call = plain((JSON.parse(body ?? '') as { t: Sent }).t);
  if (
    !call ||
    typeof call !== 'object' ||
    !('data' in call) ||
    !call.data ||
    typeof call.data !== 'object'
  ) {
    throw new Error('Expected the launch input in data');
  }
  return call.data;
}

test('a tab reloaded during a launch finishes that launch, and never sends another by itself', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await board(fixture, 'AGI');
  const id = await task();
  let calls = 0;
  const sent = await serveT3Launches(page, async () => {
    calls += 1;
    if (calls > 1) {
      return { state: 'launched', ...STAND_IN_THREAD };
    }
    // The host carries on without the page: it reserves the task, and its answer reaches nobody.
    await fixture.queueFor(id, STAND_IN_THREAD.threadId, STAND_IN_THREAD.environmentId);
    return Promise.withResolvers<never>().promise;
  });
  await page.setViewportSize(PHONE);
  await open(page, fixture, id);
  await page.getByRole('button', { name: `More actions for ${id}` }).click();
  const menu = page.getByRole('dialog', { name: TITLE });
  await atRest(menu);
  await menu.getByRole('button', { name: /^Start on asgard/u }).click();
  await expect.poll(async () => fixture.status(id)).toBe('queued');
  await page.reload();
  const left = banner(page, 'The host didn’t answer');
  await soon(left).toBeVisible();
  // The board's own word for it arrives beside the launch, and does not clear it.
  await soon(banner(page, 'The grooming thread is open')).toBeVisible();
  await expect(left).toBeVisible();
  await expect(left).not.toBeFocused();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  expect(sent).toHaveLength(1);
  const kept = await page.evaluate(() => Object.entries(sessionStorage).flat().join(' '));
  expect(kept).toContain(id);
  expect(kept).not.toContain('passenger');

  await button(left, 'Retry').click();
  await expect(left).toHaveCount(0);
  expect(sent).toHaveLength(2);
  // The reservation is now visible. Retry may notify its owner but cannot reserve it again.
  const original = launchOf(sent[0]);
  expect(original).toMatchObject({ attempt: expect.any(String), task: id });
  expect(original).not.toHaveProperty('notifyOnly');
  expect(launchOf(sent[1])).toEqual({ ...original, notifyOnly: true });
  await page.reload();
  await soon(banner(page, 'The grooming thread is open')).toBeVisible();
  await expect(left).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect((await fixture.agreement(id)).agreement).toBeNull();
});

test('captures of each state, for a run that asks for them', async ({
  page,
  pwaFixture: fixture,
}) => {
  test.skip(SHOTS === undefined, 'PICKUP_SHOTS names no directory');
  test.setTimeout(300_000);
  const { task } = await board(fixture, 'AGS');
  const stale = await task('Let a passenger move a booking', words('2 hours', false));
  await page.setViewportSize(DESKTOP);
  await open(page, fixture, stale);
  await button(await review(page), 'Approve and let it begin').click();
  await layersGone(page);
  await fixture.edit(stale, { description: words('30 minutes'), title: TITLE });
  const noted = await task();
  await fixture.annotate(
    noted,
    '**Agreement, 2026-11-03.** “Agree. Agent squash-merges to main when green.”\n\n- Text: `9c41e07ab2d8`',
  );
  await serveT3Launches(page, async () => ({ state: 'unreachable' }));
  for (const theme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [size, viewport] of Object.entries(SIZES)) {
      const keep = (name: string) => shot(page, SHOTS, `${theme}-${size}-${name}`);
      await page.setViewportSize(viewport);
      await open(page, fixture, stale);
      await soon(banner(page, 'Changed since you approved it')).toBeVisible();
      await soon(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
      await keep('task');
      let sheet = await review(page);
      await keep('review');
      await toEnd(sheet);
      await keep('terms');
      await sheet.getByRole('radio', { name: 'Agent' }).click();
      await page.waitForTimeout(300);
      await keep('delegate');
      await button(sheet, 'Close').click();
      await layersGone(page);
      await open(page, fixture, noted);
      sheet = await review(page);
      await keep('note');
      await button(sheet, 'Close').click();
      await layersGone(page);
      // Each capture leaves its launch unfinished, even after navigating away.
      const missing = await task();
      await open(page, fixture, missing);
      await page.getByRole('button', { name: `More actions for ${missing}` }).click();
      const start = page.getByText('Start on', { exact: false }).first();
      await expect(start).toBeVisible();
      await page.waitForTimeout(400);
      await keep('menu');
      await start.click();
      await expect(banner(page, 'T3 didn’t answer')).toBeVisible();
      await layersGone(page);
      await keep('lost');
    }
  }
});
