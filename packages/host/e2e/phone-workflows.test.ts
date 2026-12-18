import { expect } from '@playwright/test';

import { atRest, layersGone, pastTheSides, recordPath, shot, sideways } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The phone beside the desktop workspace (ADR 0050; MMR-968): the drawer, the
 * modal preview, the record's actions and the sheets still carry a whole
 * errand by touch, and the desktop's sidebar, table and inspector begin at
 * their breakpoints and not a pixel below.
 */

test.use({ actionTimeout: 15_000 });

/** Where screenshots go when a run asks for them; nothing is written otherwise. */
const SHOTS = process.env.WORKFLOW_SHOTS;

type Board = { ready: string; review: string };

/** A project with one initiative holding a ready task, a running one, and one under review. */
async function seedProject(fixture: PwaFixture, key: string, name: string): Promise<Board> {
  await fixture.create({ key, name, type: 'project' });
  const initiative = await fixture.create({
    parent: key,
    title: 'Core Experience',
    type: 'initiative',
  });
  const make = async (title: string) =>
    (
      await fixture.create({
        description: `About: ${title}.`,
        parent: initiative.id,
        title,
        type: 'task',
      })
    ).id;
  const ready = await make('Remember the last email');
  const running = await make('Wire up the welcome carousel');
  await fixture.move('start', running);
  const review = await make('Skip onboarding for returning users');
  await fixture.move('start', review);
  await fixture.move('submit', review);
  return { ready, review };
}

test.describe('by touch', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('a phone goes from Work through the drawer and a preview to a task, starts it and renames it', async ({
    page,
    pwaFixture: fixture,
  }) => {
    const { ready } = await seedProject(fixture, 'PHW', 'Phone workflows');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}/p/PHW`);
    await expect(page.getByRole('heading', { level: 1, name: 'Phone workflows' })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Project' })).toHaveCount(0);

    // The drawer lists the project's containers, and a link in it closes it.
    await page.getByRole('button', { name: 'Open project menu' }).tap();
    const drawer = page.getByRole('dialog', { name: 'Project' });
    await atRest(drawer);
    await shot(page, SHOTS, 'phone-drawer-390-dark');
    await drawer.getByRole('link', { name: /^Core Experience/ }).tap();
    await expect(page.getByRole('heading', { level: 1, name: 'Core Experience' })).toBeVisible();
    await layersGone(page);
    expect(await sideways(page)).toBe(0);

    // Back to the project, and its Tasks tab: cards, and a tap previews one without leaving.
    await page.getByRole('button', { name: 'Open project menu' }).tap();
    await atRest(drawer);
    await drawer.getByRole('link', { name: '← Phone workflows' }).tap();
    await layersGone(page);
    await page.getByRole('tab', { name: 'Tasks' }).tap();
    const list = page.getByRole('region', { name: 'Tasks' });
    await expect(list.locator('[data-slot="feed-table-row"]')).toHaveCount(0);
    const listUrl = page.url();
    await list.getByRole('button', { exact: true, name: 'Remember the last email' }).tap();
    const preview = page.getByRole('dialog', { name: 'Remember the last email' });
    await atRest(preview);
    await expect(preview.getByText('About: Remember the last email.')).toBeVisible();
    expect(page.url()).toBe(listUrl);
    await shot(page, SHOTS, 'phone-preview-390-dark');
    await preview.getByRole('link', { name: `Open ${ready}` }).tap();
    await expect(page).toHaveURL(new RegExp(`${recordPath(ready)}$`));
    await layersGone(page);

    // The record's primary action, then Edit from More's sheet.
    const main = page.getByRole('main');
    await main.getByRole('button', { exact: true, name: 'Start' }).tap();
    await expect.poll(() => fixture.status(ready)).toBe('in_progress');
    await main.getByRole('button', { name: `More actions for ${ready}` }).tap();
    const more = page.getByRole('dialog', { name: 'Remember the last email' });
    await atRest(more);
    await more.getByRole('button', { exact: true, name: 'Edit' }).tap();
    const edit = page
      .getByRole('dialog')
      .filter({ has: page.getByRole('textbox', { name: 'Title' }) });
    await atRest(edit);
    await edit.getByRole('textbox', { name: 'Title' }).fill('Remember the last email address');
    await shot(page, SHOTS, 'phone-edit-390-dark');
    await edit.getByRole('button', { exact: true, name: 'Save' }).tap();
    await expect(
      main.getByRole('heading', { level: 1, name: 'Remember the last email address' }),
    ).toBeVisible();
    expect((await fixture.record(ready)).title).toBe('Remember the last email address');
    expect(await sideways(page)).toBe(0);
  });

  test('the Filter and New task sheets fit a 320 phone and work by touch', async ({
    page,
    pwaFixture: fixture,
  }) => {
    await seedProject(fixture, 'PHS', 'Phone sheets');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ height: 568, width: 320 });
    await page.goto(`${fixture.origin}/p/PHS/tasks`);
    const list = page.getByRole('region', { name: 'Tasks' });
    const cards = list.locator('[data-slot="feed-card"]');
    await expect(cards).toHaveCount(3);

    // New task: the title is typed, Create is in reach under it, and the new card joins the list.
    await page.getByRole('button', { exact: true, name: 'New task' }).tap();
    const sheet = page.getByRole('dialog', { name: 'New task' });
    await atRest(sheet);
    await sheet.getByRole('textbox', { name: 'Title' }).fill('Offer a passkey at sign in');
    const create = sheet.getByRole('button', { exact: true, name: 'Create' });
    await expect(create).toBeInViewport({ ratio: 1 });
    expect(await pastTheSides(sheet)).toBe(0);
    await shot(page, SHOTS, 'phone-new-task-320-light');
    await create.tap();
    await expect(
      list.getByRole('button', { exact: true, name: 'Offer a passkey at sign in' }),
    ).toBeVisible();
    await expect(cards).toHaveCount(4);
    await layersGone(page);

    // Filter: a Show option narrows the count on its button, and the button applies it.
    await list.getByRole('button', { name: /^Filter/ }).tap();
    const filter = page.getByRole('dialog', { name: 'Filter tasks' });
    await atRest(filter);
    // The radio itself is visually hidden; its label is what a finger meets.
    await filter
      .locator('label')
      .filter({ hasText: /^In flight$/ })
      .tap();
    await expect(filter.getByRole('radio', { name: 'In flight' })).toBeChecked();
    const apply = filter.getByRole('button', { name: 'Show 2 tasks' });
    await expect(apply).toBeInViewport({ ratio: 1 });
    expect(await pastTheSides(filter)).toBe(0);
    await shot(page, SHOTS, 'phone-filter-320-light');
    await apply.tap();
    await expect(page).toHaveURL(/show=in-flight/);
    await expect(cards).toHaveCount(2);
    await layersGone(page);
    expect(await sideways(page)).toBe(0);
  });

  test('a host that goes away holds a review’s actions under the Offline notice, and gives them back', async ({
    page,
    pwaFixture: fixture,
  }) => {
    const { review } = await seedProject(fixture, 'PHO', 'Phone offline');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}${recordPath(review)}`);
    const approve = page.getByRole('main').getByRole('button', { name: 'Approve' });
    const offline = page.getByRole('status').filter({ hasText: 'Offline' });
    await expect(approve).toBeEnabled();

    // The console finds the host gone on its own, within its health check's interval.
    fixture.setHostOnline(false);
    try {
      await expect(offline).toBeVisible({ timeout: 30_000 });
      await expect(approve).toBeDisabled();
      expect(await sideways(page)).toBe(0);
      await shot(page, SHOTS, 'phone-host-away-390-light');
    } finally {
      fixture.setHostOnline(true);
    }
    await expect(offline).toHaveCount(0, { timeout: 30_000 });
    await approve.tap();
    await expect.poll(() => fixture.status(review)).toBe('done');
  });

  test('going offline with Edit focused in More’s sheet keeps focus on Edit, which announces disabled and runs nothing', async ({
    context,
    page,
    pwaFixture: fixture,
  }) => {
    const { ready } = await seedProject(fixture, 'PHK', 'Phone held rows');
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}${recordPath(ready)}`);
    await page
      .getByRole('main')
      .getByRole('button', { name: `More actions for ${ready}` })
      .tap();
    const more = page.getByRole('dialog', { name: 'Remember the last email' });
    await atRest(more);
    const edit = more.getByRole('button', { exact: true, name: 'Edit' });
    const editSheet = page
      .getByRole('dialog')
      .filter({ has: page.getByRole('textbox', { name: 'Title' }) });
    await edit.focus();
    await expect(edit).toBeFocused();

    await context.setOffline(true);
    try {
      // The row turns unavailable where it stands: still focused, announced disabled, inert.
      await expect(edit).toHaveAttribute('aria-disabled', 'true');
      await expect(edit).toBeFocused();
      await page.keyboard.press('Enter');
      await page.keyboard.press(' ');
      await edit.tap({ force: true });
      await expect(more).toBeVisible();
      await expect(edit).toBeFocused();
      await expect(editSheet).toHaveCount(0);

      // Opened while offline, the unavailable row is still a Tab stop: the sheet's first.
      await page.keyboard.press('Escape');
      await layersGone(page);
      await page
        .getByRole('main')
        .getByRole('button', { name: `More actions for ${ready}` })
        .tap();
      await atRest(more);
      await expect(edit).toHaveAttribute('aria-disabled', 'true');
      await page.keyboard.press('Tab');
      await expect(edit).toBeFocused();
    } finally {
      await context.setOffline(false);
    }
    // Back online the same row runs again; the presses above ran nothing.
    await expect(edit).not.toHaveAttribute('aria-disabled', 'true');
    await expect(editSheet).toHaveCount(0);
    await edit.tap();
    await atRest(editSheet);
  });
});

test('the sidebar begins at 1024, and the table, its inspector and the three review outcomes at 768', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { review } = await seedProject(fixture, 'PHE', 'Phone edges');
  const title = 'Skip onboarding for returning users';
  const sidebar = page.getByRole('complementary', { name: 'Project' });
  const menu = page.getByRole('button', { name: 'Open project menu' });
  const tabs = page.getByRole('tablist', { name: 'Record views' });
  const list = page.getByRole('region', { name: 'Tasks' });
  const rows = list.locator('[data-slot="feed-table-row"]');
  const cards = list.locator('[data-slot="feed-card"]');
  const header = page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) });

  // One pixel short of 768: cards, a press that previews in a modal layer, and Approve on the task's page.
  await page.setViewportSize({ height: 800, width: 767 });
  await page.goto(`${fixture.origin}/p/PHE/tasks`);
  await expect(cards).toHaveCount(3);
  await expect(rows).toHaveCount(0);
  await list.getByRole('button', { exact: true, name: title }).click();
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
  await expect(list.getByRole('complementary')).toHaveCount(0);
  expect(await sideways(page)).toBe(0);
  await page.goto(`${fixture.origin}${recordPath(review)}`);
  await expect(header.getByRole('button', { name: 'Approve' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Stage' })).toHaveCount(0);

  // At 768: the table, a press that inspects with no layer over the page, and the three outcomes.
  await page.setViewportSize({ height: 800, width: 768 });
  await page.goto(`${fixture.origin}/p/PHE/tasks`);
  await expect(rows).toHaveCount(3);
  await expect(cards).toHaveCount(0);
  await list.getByRole('button', { exact: true, name: title }).click();
  await expect(list.getByRole('complementary', { name: title })).toBeVisible();
  await layersGone(page);
  expect(await sideways(page)).toBe(0);
  await page.goto(`${fixture.origin}${recordPath(review)}`);
  await expect(header.getByRole('button', { name: 'Stage' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Mark done' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Send back…' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Approve' })).toHaveCount(0);

  // One pixel short of 1024 the drawer and the project's own header and tabs still stand.
  await page.setViewportSize({ height: 768, width: 1023 });
  await page.goto(`${fixture.origin}/p/PHE/tasks`);
  await expect(rows).toHaveCount(3);
  await expect(sidebar).toHaveCount(0);
  await expect(menu).toBeVisible();
  await expect(tabs).toBeVisible();
  expect(await sideways(page)).toBe(0);

  // At 1024 the sidebar holds the project's views in their place.
  await page.setViewportSize({ height: 768, width: 1024 });
  await page.goto(`${fixture.origin}/p/PHE/tasks`);
  await expect(rows).toHaveCount(3);
  await expect(sidebar).toBeVisible();
  await expect(menu).toHaveCount(0);
  await expect(tabs).toHaveCount(0);
  expect(await sideways(page)).toBe(0);
});
