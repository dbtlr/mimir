import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Desktop project navigation: from 1024 the
 * sidebar beside a project page holds its views and its initiative
 * outline, and the page heads the view it shows. Below 1024 the drawer keeps
 * the container list and the page keeps the project header and tabs.
 */

test.use({ actionTimeout: 15_000 });

type Board = {
  task: string;
  phase: string;
  initiative: string;
  other: string;
};

let board: Board | undefined;

/** NAV: two initiatives, the first with a phase holding a task; NVB: a second project. */
async function seed(fixture: PwaFixture): Promise<Board> {
  if (board !== undefined) {
    return board;
  }
  await fixture.create({ key: 'NAV', name: 'Navigation project', type: 'project' });
  const initiative = await fixture.create({
    parent: 'NAV',
    title: 'Core Experience',
    type: 'initiative',
  });
  const phase = await fixture.create({
    parent: initiative.id,
    title: 'Onboarding Flow',
    type: 'phase',
  });
  const task = await fixture.create({
    parent: phase.id,
    title: 'Wire up the welcome carousel',
    type: 'task',
  });
  const other = await fixture.create({ parent: 'NAV', title: 'Polish', type: 'initiative' });
  await fixture.create({ parent: other.id, title: 'Animations', type: 'phase' });
  await fixture.create({ key: 'NVB', name: 'Second project', type: 'project' });
  await fixture.create({ parent: 'NVB', title: 'Bug Bash', type: 'initiative' });
  board = { initiative: initiative.id, other: other.id, phase: phase.id, task: task.id };
  return board;
}

const sidebarOf = (page: Page) => page.getByRole('complementary', { name: 'Project' });

/** A link in the sidebar whose accessible name starts with `name`. */
const sideLink = (page: Page, name: string) =>
  sidebarOf(page).getByRole('link', { name: new RegExp(`^${name}`) });

/** The sidebar's marks: each marked link's text and its `aria-current`, or `holds`. */
async function marks(sidebar: Locator): Promise<string[]> {
  return sidebar
    .locator('a[aria-current], a[data-holds]')
    .evaluateAll((links) =>
      links.map(
        (link) =>
          `${(link.getAttribute('aria-label') ?? link.textContent ?? '').replaceAll(/\s+/g, ' ').trim()}: ${
            link.getAttribute('aria-current') ?? 'holds'
          }`,
      ),
    );
}

test('Tasks, a task, its phase, and Back keep one coherent selection', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task, phase, initiative } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`${fixture.origin}/p/NAV/tasks`);
  const sidebar = sidebarOf(page);

  await expect(page.getByRole('heading', { level: 1, name: 'Tasks' })).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Tasks: page']);

  // A press on the row's ID inspects the task; the inspector's Open task leads to its page.
  await page.getByRole('link', { exact: true, name: `Open ${task}` }).click();
  await page.getByRole('link', { exact: true, name: `Open task ${task}` }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Wire up the welcome carousel' }),
  ).toBeVisible();
  // The task keeps its record header and its own tabs.
  await expect(page.getByRole('tablist', { name: 'Record views' })).toBeVisible();
  await expect
    .poll(() => marks(sidebar))
    .toStrictEqual(['Tasks: true', 'Onboarding Flow, Ready, contains this page: holds']);
  await expect(sideLink(page, 'Onboarding Flow')).toHaveAccessibleName(
    'Onboarding Flow, Ready, contains this page',
  );
  await expect(sidebar.getByRole('button', { name: 'Phases of Core Experience' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(sidebar.getByRole('button', { name: 'Phases of Polish' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );

  await sideLink(page, 'Onboarding Flow').click();
  await expect(page).toHaveURL(new RegExp(`/p/NAV/${phase.split('-')[1] ?? ''}$`));
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Onboarding Flow, Ready: page']);

  await sideLink(page, 'Core Experience').click();
  await expect(page).toHaveURL(new RegExp(`/p/NAV/${initiative.split('-')[1] ?? ''}$`));
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Core Experience, Ready: page']);

  await page.goBack();
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Onboarding Flow, Ready: page']);
  await page.goBack();
  await expect
    .poll(() => marks(sidebar))
    .toStrictEqual(['Tasks: true', 'Onboarding Flow, Ready, contains this page: holds']);
  await page.goBack();
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Tasks: page']);
  await expect(page.getByRole('heading', { level: 1, name: 'Tasks' })).toBeVisible();
  // Back restores the inspector the task was opened from; Escape puts it away, bringing Parent back.
  const inspector = page.getByRole('complementary', { name: 'Wire up the welcome carousel' });
  await expect(inspector).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(inspector).toHaveCount(0);

  // The table's Parent cell is its own link: it opens the phase, which the outline then marks.
  const row = page.locator('[data-slot="feed-table-row"]', { hasText: task });
  await row.getByRole('link', { name: 'Onboarding Flow' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/NAV/${phase.split('-')[1] ?? ''}$`));
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Onboarding Flow, Ready: page']);
  await page.goBack();
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Tasks: page']);
});

test('a deep link and a change of project carry no stale selection or open branch', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { task } = await seed(fixture);
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}/p/NAV/${task.split('-')[1] ?? ''}`);
  const sidebar = sidebarOf(page);
  await expect
    .poll(() => marks(sidebar))
    .toStrictEqual(['Tasks: true', 'Onboarding Flow, Ready, contains this page: holds']);

  // The switcher keeps the section when it changes project; a task's page has none, so NVB opens at Work.
  await sidebar.getByRole('button', { name: /^NAV/ }).click();
  await page.getByRole('option', { name: /^NVB/ }).click();
  await expect(page).toHaveURL(/\/p\/NVB$/);
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Work: page']);
  await expect(sidebar.getByRole('link', { name: /Onboarding Flow|Core Experience/ })).toHaveCount(
    0,
  );
  await expect(sidebar.getByRole('button', { name: 'Phases of Bug Bash' })).toHaveCount(0);
  await expect(sideLink(page, 'Tasks')).toHaveAttribute('href', '/p/NVB/tasks');

  await page.goBack();
  await expect
    .poll(() => marks(sidebar))
    .toStrictEqual(['Tasks: true', 'Onboarding Flow, Ready, contains this page: holds']);
});

test('the outline’s disclosures take the keyboard without navigating', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.goto(`${fixture.origin}/p/NAV?tab=details`);
  const sidebar = sidebarOf(page);
  await expect.poll(() => marks(sidebar)).toStrictEqual(['Details: page']);

  // The view links are ready before the outline, whose tree is its own read.
  const toggle = sidebar.getByRole('button', { name: 'Phases of Core Experience' });
  await expect(toggle).toBeVisible();
  await sideLink(page, 'Details').focus();
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveCSS('outline-style', 'solid');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sideLink(page, 'Onboarding Flow')).toBeHidden();

  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeFocused();
  await expect(sideLink(page, 'Onboarding Flow')).toBeVisible();
  await expect(page).toHaveURL(/\/p\/NAV\?tab=details$/);

  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sideLink(page, 'Onboarding Flow')).toBeHidden();

  // The link is its own stop after the disclosure.
  await page.keyboard.press('Tab');
  await expect(sideLink(page, 'Core Experience')).toBeFocused();
});

test('long names truncate in place and a short window scrolls the sidebar alone', async ({
  page,
  pwaFixture: fixture,
}) => {
  const long = `Coordinate the cross-platform release train for every regional storefront`;
  await fixture.create({
    key: 'LNG',
    name: `A project with a very long name ${'x'.repeat(40)}`,
    type: 'project',
  });
  const initiative = await fixture.create({ parent: 'LNG', title: long, type: 'initiative' });
  await fixture.create({ parent: initiative.id, title: `${long} phase`, type: 'phase' });
  for (const title of ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta']) {
    await fixture.create({ parent: 'LNG', title, type: 'initiative' });
  }
  await page.setViewportSize({ height: 560, width: 1024 });
  await page.goto(`${fixture.origin}/p/LNG`);
  const sidebar = sidebarOf(page);
  const row = sideLink(page, 'Coordinate');
  await expect(row).toHaveAccessibleName(new RegExp(`^${long}, \\w+$`));
  const label = row.getByText(long);
  expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await sidebar.evaluate((el) => el.getBoundingClientRect().width)).toBe(256);
  expect(await sidebar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  // The sidebar scrolls on its own to reach Settings; the page does not move.
  expect(await sidebar.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const settings = sideLink(page, 'Settings');
  await settings.scrollIntoViewIfNeeded();
  await expect(settings).toBeInViewport();
  expect(await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0)).toBe(0);
  await expect(
    page.getByTestId('record-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).resolves.toBe(0);
  // Each row keeps the 32 minimum beside the page.
  for (const link of await sidebar.getByRole('link').all()) {
    expect(await link.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(
      32,
    );
  }
});

// A page of its own for each width, so no visit starts from the copy an earlier one kept.
for (const width of [1024, 1440]) {
  test(`the views and heading stand while the project loads, at ${String(width)}`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    await seed(fixture);
    const loading = Promise.withResolvers<void>();
    await page.route('**/_serverFn/**', async (route) => {
      await loading.promise;
      await route.continue();
    });
    await page.setViewportSize({ height: 900, width });
    const sidebar = sidebarOf(page);
    try {
      await page.goto(`${fixture.origin}/p/NAV/tasks`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { level: 1, name: 'Tasks' })).toBeVisible();
      for (const view of ['Work', 'Brief', 'Tasks', 'Seeds', 'Guidance', 'Artifacts', 'Details']) {
        await expect(sideLink(page, view)).toBeVisible();
      }
      await expect(sideLink(page, 'Tasks')).toHaveAttribute('aria-current', 'page');
      await expect(sidebar.locator('[aria-busy="true"]')).toBeVisible();
    } finally {
      loading.resolve();
    }
    await expect(sidebar.getByRole('button', { name: 'Phases of Core Experience' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New task' })).toBeEnabled();
    expect(await sidebar.evaluate((el) => el.getBoundingClientRect().width)).toBe(256);
    // Tasks keeps the workspace width: the window less the sidebar and two 20 gutters.
    await expect(page.getByRole('region', { name: 'Tasks' })).toHaveCSS(
      'width',
      `${String(width - 256 - 40)}px`,
    );
  });
}

test('a phone keeps the drawer’s container list and the project’s header and tabs', async ({
  page,
  pwaFixture: fixture,
}) => {
  await seed(fixture);
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto(`${fixture.origin}/p/NAV/tasks`);
  await expect(page.getByRole('complementary', { name: 'Project' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Navigation project' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Tasks', selected: true })).toBeVisible();

  await page.getByRole('button', { name: 'Open project menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Project' });
  await expect(drawer.getByRole('link', { name: '← Home' })).toBeVisible();
  await expect(drawer.getByRole('link', { name: /^Work/ })).toHaveCount(0);
  await drawer.getByRole('link', { name: /^Core Experience/ }).click();
  await expect(page.getByRole('dialog', { name: 'Project' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Core Experience' })).toBeVisible();
});
