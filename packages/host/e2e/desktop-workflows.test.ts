import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import {
  agentActivityUrl,
  dropWrites,
  followerOf,
  layersGone,
  recordPath,
  rowKeys,
  rowTitle,
  serveRunningAgent,
  setTextSize,
  shot,
  sideways,
} from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Whole desktop workflows: each walk crosses the surfaces that their own suites prove one at
 * a time, and holds only what the crossing adds. The list's own rules are
 * task-workspace's, and the sidebar's are project-navigation's.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.WORKFLOW_SHOTS;

type Board = { phase: string; carousel: string; permission: string };

let board: Board | undefined;

/** DWF: one initiative of two phases, each with work in flight; DWG: a second project with its own. */
async function seedBoard(fixture: PwaFixture): Promise<Board> {
  if (board !== undefined) {
    return board;
  }
  await fixture.create({ key: 'DWF', name: 'Desktop workflows', type: 'project' });
  const initiative = await fixture.create({
    parent: 'DWF',
    title: 'Core Experience',
    type: 'initiative',
  });
  const phase = await fixture.create({
    parent: initiative.id,
    title: 'Onboarding Flow',
    type: 'phase',
  });
  const other = await fixture.create({ parent: initiative.id, title: 'Sign in', type: 'phase' });
  const running = async (parent: string, title: string) => {
    const { id } = await fixture.create({ parent, title, type: 'task' });
    await fixture.move('start', id);
    return id;
  };
  const carousel = await running(phase.id, 'Wire up the welcome carousel');
  const permission = await running(phase.id, 'Ask for notification permission');
  await running(other.id, 'Remember the last email');
  await fixture.create({ key: 'DWG', name: 'Second workflows', type: 'project' });
  const bash = await fixture.create({ parent: 'DWG', title: 'Bug Bash', type: 'initiative' });
  await running(bash.id, 'Triage the crash reports');
  board = { carousel, permission, phase: phase.id };
  return board;
}

const sidebarOf = (page: Page) => page.getByRole('complementary', { name: 'Project' });

/** The notices showing now, newest last. */
const notices = (page: Page) =>
  page.getByRole('region', { name: 'Notifications' }).getByRole('listitem');

/** One notice shows, and it reports a failure. Its words are the browser's, so they are not read. */
const failureNoticed = async (page: Page) => {
  await expect(notices(page)).toHaveCount(1);
  await expect(notices(page)).toHaveAttribute('data-type', 'error');
};

test('a phase’s See all carries the phase into its list and into New task, where the task lands', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { phase, carousel, permission } = await seedBoard(fixture);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`${fixture.origin}/p/DWF`);
  const sidebar = sidebarOf(page);
  const list = page.getByRole('region', { name: 'Tasks' });

  // Work → the outline → the phase's own Work → See all.
  await sidebar.getByRole('button', { name: 'Phases of Core Experience' }).click();
  await sidebar.getByRole('link', { name: /^Onboarding Flow/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Onboarding Flow' })).toBeVisible();
  await page.getByRole('link', { name: 'See all in Now' }).click();
  await expect(page).toHaveURL(`${fixture.origin}/p/DWF/tasks?in=${phase}&show=in-flight`);
  // The list holds the phase's work alone; Sign in's task is in flight too, and stays out.
  await expect
    .poll(async () => new Set(await rowKeys(list)))
    .toStrictEqual(new Set([carousel, permission]));

  // New task proposes the phase, as a field that can still change.
  await page.getByRole('button', { exact: true, name: 'New task' }).click();
  const sheet = page.getByRole('dialog', { name: 'New task' });
  const parent = sheet.getByRole('button', { name: /^Parent/ });
  await expect(parent).toHaveText(`${phase} — Onboarding Flow`);
  await expect(parent).toBeEnabled();
  await shot(page, SHOTS, 'see-all-new-task-1440-light');
  await sheet.getByRole('textbox', { name: 'Title' }).fill('Greet a returning user by name');
  await sheet.getByRole('button', { name: 'Create & open' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Greet a returning user by name' }),
  ).toBeVisible();
  const created = `DWF-${/\/p\/DWF\/(\d+)$/.exec(page.url())?.[1] ?? ''}`;
  expect((await fixture.record(created)).parent).toBe(phase);

  // Back returns to the narrowed list, the sheet put away.
  await page.goBack();
  await expect(page).toHaveURL(`${fixture.origin}/p/DWF/tasks?in=${phase}&show=in-flight`);
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => rowKeys(list)).toHaveLength(2);

  // At a 200% browser text size the sheet still proposes the phase and keeps Create in reach.
  await setTextSize(page, 32);
  await page.reload();
  await expect(page.locator('html')).toHaveCSS('font-size', '32px');
  await page.getByRole('button', { exact: true, name: 'New task' }).click();
  await expect(parent).toHaveText(`${phase} — Onboarding Flow`);
  await expect(sheet.getByRole('button', { exact: true, name: 'Create' })).toBeInViewport({
    ratio: 1,
  });
  await shot(page, SHOTS, 'see-all-new-task-1440-text-32');
});

test('changing project from a narrowed Tasks list keeps Tasks and drops the narrowing, Back restores it, and Details lands on Work', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { phase, carousel } = await seedBoard(fixture);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ height: 800, width: 1280 });
  const narrowed = `/p/DWF/tasks?in=${phase}&show=in-flight&q=carousel`;
  await page.goto(`${fixture.origin}${narrowed}`);
  const sidebar = sidebarOf(page);
  const list = page.getByRole('region', { name: 'Tasks' });
  const search = list.getByRole('searchbox', { name: 'Search tasks' });
  await expect.poll(() => rowKeys(list)).toStrictEqual([carousel]);

  await sidebar.getByRole('button', { name: /^DWF/ }).click();
  await page.getByRole('option', { name: /^DWG/ }).click();
  await expect(page).toHaveURL(/\/p\/DWG\/tasks$/);
  await expect(sidebar.getByRole('link', { name: /^Tasks/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(search).toHaveValue('');
  await expect(list.getByRole('button', { name: 'Triage the crash reports' })).toBeVisible();
  await expect(list.getByRole('button', { name: /^Filter/ })).toHaveAccessibleName('Filter');
  await shot(page, SHOTS, 'switch-project-1280-dark');

  await page.goBack();
  await expect(page).toHaveURL(`${fixture.origin}${narrowed}`);
  await expect(search).toHaveValue('carousel');
  await expect.poll(() => rowKeys(list)).toStrictEqual([carousel]);

  // Details is a tab of the project's own page, with no route to keep: the change lands on Work.
  await sidebar.getByRole('link', { name: /^Details/ }).click();
  await expect(page).toHaveURL(`${fixture.origin}/p/DWF?tab=details`);
  await sidebar.getByRole('button', { name: /^DWF/ }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: /^DWG/ }).click();
  await expect(page).toHaveURL(`${fixture.origin}/p/DWG`);
  await expect(sidebar.getByRole('link', { name: /^Work/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('a running task that needs an answer shows once on Work, on its Needs you card, and is Now’s again once answered', async ({
  page,
  pwaFixture: fixture,
}) => {
  const title = 'Show each clone’s last sync';
  await fixture.create({ key: 'DWA', name: 'Agent workflows', type: 'project' });
  const initiative = await fixture.create({ parent: 'DWA', title: 'Clones', type: 'initiative' });
  const asking = (await fixture.create({ parent: initiative.id, title, type: 'task' })).id;
  const other = (
    await fixture.create({ parent: initiative.id, title: 'Wire the dialect', type: 'task' })
  ).id;
  await fixture.move('start', other);
  await fixture.groom(asking, 'needs_answers', '- Where does the pin live?');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ height: 768, width: 1024 });
  const url = await agentActivityUrl(page, () => page.goto(`${fixture.origin}/p/DWA`));
  const agent = await serveRunningAgent(page, url, {
    project: 'DWA',
    task: asking,
    taskTitle: title,
  });
  try {
    await page.reload();
    const main = page.getByRole('main');
    const needs = main.getByRole('region', { name: /^Needs you/ });
    const now = main.getByRole('region', { name: /^Now/ });
    /** Every place the page names the task: a card's target or a row's link. */
    const mentions = main
      .getByRole('button', { exact: true, name: title })
      .or(main.getByRole('link', { exact: true, name: title }));
    const stops = main.getByRole('button', { name: /^Stop run on / });

    // The run rides on the question's card with its facts and Stop; Now keeps only its other work.
    const card = needs.locator('[data-slot="feed-card"]', { hasText: title });
    await expect(card).toContainText('Agent grooming');
    await expect(card.getByRole('button', { name: `Stop run on ${asking}` })).toBeVisible();
    await expect(mentions).toHaveCount(1);
    await expect(stops).toHaveCount(1);
    await expect(now.getByRole('heading', { level: 2 })).toHaveText(/^Now\s*1$/);
    expect(await sideways(page)).toBe(0);
    await shot(page, SHOTS, 'running-question-1024-dark');

    // Answer… by keyboard: the walkthrough takes the answer and the grooming call, and sends both.
    await card.getByRole('button', { name: `Answer ${asking}` }).focus();
    await page.keyboard.press('Enter');
    const walk = page.getByRole('dialog', { name: new RegExp(title) });
    await walk.getByRole('radio', { name: 'Answer it' }).focus();
    await page.keyboard.press('Space');
    await walk.getByRole('textbox', { name: 'Your answer' }).focus();
    await page.keyboard.type('In the project record.');
    await walk.getByRole('radio', { exact: true, name: 'Groomed' }).focus();
    await page.keyboard.press('Space');
    await shot(page, SHOTS, 'running-question-answer-1024-dark');
    await walk.getByRole('button', { name: /^Send answer/ }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await fixture.record(asking)).grooming).toBe('groomed');
    await expect(walk.getByRole('heading', { name: 'Answers recorded' })).toBeFocused();
    await walk.getByRole('button', { name: 'Close the walkthrough' }).focus();
    await page.keyboard.press('Enter');
    await expect(walk).toHaveCount(0);

    // Back on Work nothing needs you, and the run is Now's row, still once and still stoppable.
    await expect(page).toHaveURL(/\/p\/DWA$/);
    await expect(needs).toHaveCount(0);
    await expect(now.getByRole('button', { name: `Stop run on ${asking}` })).toBeVisible();
    await expect(mentions).toHaveCount(1);
    await expect(stops).toHaveCount(1);
    await shot(page, SHOTS, 'running-answered-1024-dark');
  } finally {
    await agent.end();
    // A task left asking would rename Home's switcher for the suites that follow.
    await fixture.groom(asking, 'groomed');
  }
});

test('focus on a run’s Stop follows it from its Needs you card back to Now when the question is answered elsewhere', async ({
  page,
  pwaFixture: fixture,
}) => {
  const title = 'Pin the clone’s sync source';
  await fixture.create({ key: 'DWS', name: 'Stop handoff', type: 'project' });
  const initiative = await fixture.create({ parent: 'DWS', title: 'Clones', type: 'initiative' });
  const asking = (await fixture.create({ parent: initiative.id, title, type: 'task' })).id;
  const other = (
    await fixture.create({ parent: initiative.id, title: 'Wire the dialect', type: 'task' })
  ).id;
  await fixture.move('start', other);
  await fixture.groom(asking, 'needs_answers', '- Where does the pin live?');
  await page.setViewportSize({ height: 768, width: 1024 });
  const url = await agentActivityUrl(page, () => page.goto(`${fixture.origin}/p/DWS`));
  const agent = await serveRunningAgent(page, url, {
    project: 'DWS',
    task: asking,
    taskTitle: title,
  });
  try {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      if (scheme === 'dark') {
        await fixture.groom(asking, 'needs_answers', '- Where does the pin live?');
      }
      await page.reload();
      const main = page.getByRole('main');
      const needs = main.getByRole('region', { name: /^Needs you/ });
      const now = main.getByRole('region', { name: /^Now/ });
      await needs.getByRole('button', { name: `Stop run on ${asking}` }).focus();

      // Answered from outside the page while the run keeps going: the next poll moves the run to Now.
      await fixture.groom(asking, 'groomed');
      const stop = now.getByRole('button', { name: `Stop run on ${asking}` });
      await expect(stop).toBeVisible({ timeout: 30_000 });
      await expect(stop).toBeFocused();
      await expect(main.getByRole('button', { name: /^Stop run on / })).toHaveCount(1);
      await shot(page, SHOTS, `stop-back-to-now-1024-${scheme}`);
    }
  } finally {
    await agent.end();
    await fixture.groom(asking, 'groomed');
  }
});

test('a write the connection drops changes nothing and says so, and the second try lands on the same task', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'DWR', name: 'Recovery', type: 'project' });
  const parent = await fixture.create({
    parent: 'DWR',
    title: 'Push Notifications',
    type: 'initiative',
  });
  const make = async (title: string) =>
    (await fixture.create({ parent: parent.id, title, type: 'task' })).id;
  const review = async (title: string) => {
    const id = await make(title);
    await fixture.move('start', id);
    await fixture.move('submit', id);
    return id;
  };
  // A list long enough to scroll, its reviews spread through it.
  const titles = {
    done: 'Group notification settings by channel',
    returned: 'Deep link from a notification into the right conversation',
    staged: 'Retry push token registration when the app comes back online',
  };
  const done = await review(titles.done);
  for (let n = 1; n <= 12; n += 1) {
    await make(`Ready task ${String(n)}`);
  }
  const returned = await review(titles.returned);
  for (let n = 13; n <= 24; n += 1) {
    await make(`Ready task ${String(n)}`);
  }
  const staged = await review(titles.staged);

  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/DWR/tasks?sort=oldest`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const scroller = page.getByTestId('record-scroll');
  const inspector = list.locator('[data-slot="feed-inspector"]');
  const inspect = async (name: string) => {
    await list.getByRole('button', { exact: true, name }).click();
    return list.getByRole('complementary', { name });
  };
  /** Clear the failure's notice, so the next failure's is told apart from it. */
  const dismissNotice = async () => {
    await notices(page).getByRole('button', { name: 'Dismiss' }).click();
    await expect(notices(page)).toHaveCount(0);
  };

  // Mark done from the inspector, down a scrolled list.
  await expect(rowTitle(list, returned)).toBeVisible();
  await scroller.evaluate((el) => {
    el.scrollTop = 260;
  });
  let panel = await inspect(titles.returned);
  const order = await rowKeys(list);
  const next = followerOf(order, returned) ?? '';
  const nextStatus = await fixture.status(next);
  const scrolled = await scroller.evaluate((el) => el.scrollTop);
  expect(scrolled).toBeGreaterThan(0);
  let dropped = await dropWrites(page, 1);
  const markDone = panel.getByRole('button', { name: 'Mark done' });
  await markDone.click();
  await failureNoticed(page);
  expect(dropped()).toBe(1);
  // The task, its inspector, the selection, focus and the list's place all stay.
  await expect(panel).toBeVisible();
  await expect(rowTitle(list, returned)).toHaveAttribute('aria-current', 'true');
  await expect(markDone).toBeFocused();
  await expect(markDone).not.toHaveAttribute('aria-disabled');
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(scrolled);
  expect(await fixture.status(returned)).toBe('under_review');
  await shot(page, SHOTS, 'dropped-write-inspector-1280-light');
  await dismissNotice();
  // The second press writes to the same task, and the selection moves on without writing to the next.
  await markDone.click();
  await expect.poll(() => fixture.status(returned)).toBe('done');
  await expect(rowTitle(list, next)).toBeFocused();
  await expect(inspector).toHaveCount(1);
  expect(await fixture.status(next)).toBe(nextStatus);
  await page.unrouteAll({ behavior: 'wait' });

  // Send back… keeps its dialog and the reason for the second try.
  panel = await inspect(titles.done);
  dropped = await dropWrites(page, 1);
  await panel.getByRole('button', { name: 'Send back…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send back' });
  await dialog.getByRole('textbox').fill('Split it by channel first');
  const confirm = dialog.getByRole('button', { name: 'Confirm' });
  await confirm.click();
  await failureNoticed(page);
  expect(dropped()).toBe(1);
  await expect(dialog.getByRole('textbox')).toHaveValue('Split it by channel first');
  await expect(confirm).toBeEnabled();
  // Disabling Confirm for the write dropped its focus on the dialog; the refusal gives it back.
  await expect(confirm).toBeFocused();
  expect(await fixture.status(done)).toBe('under_review');
  await dismissNotice();
  await confirm.click();
  await expect.poll(() => fixture.status(done)).toBe('in_progress');
  await expect(dialog).toHaveCount(0);
  await expect(panel).toBeVisible();
  await layersGone(page);
  await page.unrouteAll({ behavior: 'wait' });

  // Stage from the task's own page: the page stays, and Back shows the list what landed.
  panel = await inspect(titles.staged);
  await panel.getByRole('link', { name: `Open task ${staged}` }).click();
  const record = page.getByRole('main');
  await expect(record.getByRole('heading', { level: 1, name: titles.staged })).toBeVisible();
  dropped = await dropWrites(page, 1);
  const stage = record.getByRole('button', { exact: true, name: 'Stage' });
  await stage.click();
  await failureNoticed(page);
  expect(dropped()).toBe(1);
  await expect(record.getByRole('heading', { level: 1, name: titles.staged })).toBeVisible();
  await expect(stage).not.toHaveAttribute('aria-disabled');
  expect(await fixture.status(staged)).toBe('under_review');
  await shot(page, SHOTS, 'dropped-write-record-1280-light');
  await dismissNotice();
  await stage.click();
  await expect.poll(() => fixture.status(staged)).toBe('staged');
  await expect(stage).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });
  await page.goBack();
  await expect(rowTitle(list, staged)).toHaveAttribute('aria-current', 'true');
  await expect(
    list.locator(
      `[data-slot="feed-table-row"][data-key="${staged}"] [data-slot="feed-table-status"]`,
    ),
  ).toHaveText('Staged');
  expect(await sideways(page)).toBe(0);
});

test('going offline with Edit highlighted in More’s menu keeps focus on Edit, which announces disabled and runs nothing', async ({
  context,
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'DWK', name: 'Held rows', type: 'project' });
  const parent = await fixture.create({ parent: 'DWK', title: 'Sign in', type: 'initiative' });
  const { id } = await fixture.create({
    parent: parent.id,
    title: 'Remember the last email',
    type: 'task',
  });
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}${recordPath(id)}`);
  await page
    .getByRole('main')
    .getByRole('button', { name: `More actions for ${id}` })
    .click();
  const menu = page.getByRole('menu');
  const edit = menu.getByRole('menuitem', { name: 'Edit' });
  const editSheet = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('textbox', { name: 'Title' }) });
  await edit.focus();
  await expect(edit).toBeFocused();

  await context.setOffline(true);
  try {
    await expect(edit).toHaveAttribute('aria-disabled', 'true');
    await expect(edit).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press(' ');
    await edit.click({ force: true });
    await expect(menu).toBeVisible();
    await expect(edit).toBeFocused();
    await expect(editSheet).toHaveCount(0);
  } finally {
    await context.setOffline(false);
  }
  await expect(edit).not.toHaveAttribute('aria-disabled', 'true');
  await expect(editSheet).toHaveCount(0);
  await edit.click();
  await expect(editSheet).toBeVisible();
});
