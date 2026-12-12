import { expect } from '@playwright/test';

import { test } from './pwa-worker';

test.use({ actionTimeout: 15_000 });

test('Tasks fills the workspace while loading and after returning from a readable record', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'AUR', name: 'Aurora Mobile App', type: 'project' });
  const parent = await fixture.create({
    parent: 'AUR',
    title: 'Core Experience',
    type: 'initiative',
  });
  const title = 'Wire up the welcome carousel';
  const task = await fixture.create({
    description: 'A long description should stay easy to read. '.repeat(16),
    parent: parent.id,
    title,
    type: 'task',
  });

  await page.setViewportSize({ height: 900, width: 1440 });
  const loading = Promise.withResolvers<void>();
  await page.route('**/_serverFn/**', async (route) => {
    await loading.promise;
    await route.continue();
  });
  const tasks = page.getByRole('region', { name: 'Tasks' });
  const search = page.getByRole('searchbox', { name: 'Search tasks' });
  const field = page.locator('label').filter({ has: search });
  let loadingWidth: number;
  try {
    await page.goto(`${fixture.origin}/p/AUR/tasks`, { waitUntil: 'domcontentloaded' });
    await expect(tasks).toBeVisible();
    await expect(tasks.getByRole('article')).toHaveCount(0);
    await expect(tasks).toHaveCSS('width', '1144px');
    loadingWidth = await field.evaluate((el) => el.getBoundingClientRect().width);
  } finally {
    loading.resolve();
  }
  const open = tasks.getByRole('link', { name: `Open ${task.id}` });
  await expect(open).toBeVisible();
  await expect(tasks).toHaveCSS('width', '1144px');
  expect(await tasks.getByRole('article').evaluate((el) => el.getBoundingClientRect().width)).toBe(
    loadingWidth,
  );
  await open.click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCSS('width', '860px');
  const prose = page.getByText(/^A long description/);
  await expect(prose).toBeVisible();
  expect(await prose.evaluate((p) => p.clientWidth)).toBeLessThan(860);

  await page.goBack();
  await expect(open).toBeVisible();
  await expect(tasks).toHaveCSS('width', '1144px');
});

test('Tasks aligns search and sparse results with the first available card track', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'GRD', name: 'Grid', type: 'project' });
  const parent = await fixture.create({ parent: 'GRD', title: 'Mobile app', type: 'initiative' });
  for (const title of [
    'Fix crash on cold start',
    'Restore scroll position on the home feed',
    'Keep the upload session alive across screen rotation and reconnect',
    `Sync ${'x'.repeat(80)}`,
  ]) {
    await fixture.create({ parent: parent.id, title, type: 'task' });
  }
  await page.goto(`${fixture.origin}/p/GRD/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  const cards = list.getByRole('article');
  const search = page.getByRole('searchbox', { name: 'Search tasks' });
  const field = page.locator('label').filter({ has: search });
  await expect(cards).toHaveCount(4);

  // The sidebar appears at 1024: a wider window can leave a narrower grid.
  for (const [width, columns] of [
    [390, 1],
    [1023, 3],
    [1024, 2],
    [1219, 2],
    [1220, 3],
    [1280, 3],
    [1440, 3],
  ] as const) {
    await page.setViewportSize({ height: 900, width });
    await expect
      .poll(
        () =>
          cards.evaluateAll((items) => {
            const tops = items.map((item) => item.getBoundingClientRect().top);
            return tops.filter((top) => top === tops[0]).length;
          }),
        { message: `at ${width}px` },
      )
      .toBe(columns);
    const first = await cards.first().evaluate((el) => el.getBoundingClientRect());
    const box = await field.evaluate((el) => el.getBoundingClientRect());
    expect(box.left).toBe(first.left);
    expect(box.right).toBeCloseTo(first.right, 1);
    expect(
      await page.getByTestId('record-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBe(0);
  }

  const before = await cards.first().evaluate((el) => el.getBoundingClientRect().width);
  await cards.first().getByRole('button').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const behindPreview = page.getByRole('article', { includeHidden: true }).first();
  expect(await behindPreview.evaluate((el) => el.getBoundingClientRect().width)).toBe(before);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await search.fill('cold start');
  await expect(cards).toHaveCount(1);
  expect(await cards.first().evaluate((el) => el.getBoundingClientRect().width)).toBe(before);
});
