import { expect } from '@playwright/test';

import { test } from './pwa-worker';

test('the Mimir link has a full touch target and takes the operator Home', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.goto(`${fixture.origin}/projects`);
  const home = page.getByRole('banner').getByRole('link', { exact: true, name: 'Mimir' });
  for (const [width, height] of [
    [390, 444],
    [820, 36],
    [1280, 36],
  ] as const) {
    await page.setViewportSize({ height: 844, width });
    await expect(home).toBeVisible();
    expect((await home.boundingBox())?.height).toBeGreaterThanOrEqual(height);
  }
  await home.click();
  await expect(page).toHaveURL(`${fixture.origin}/`);
});

test('the installed splash and browser chrome match the console surfaces', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(fixture.origin);
  const header = page.getByRole('banner');
  const chrome = page.locator('meta[name="theme-color"]');
  const manifest = await page.request.get(`${fixture.origin}/manifest.webmanifest`);
  expect(await manifest.json()).toMatchObject({
    background_color: '#161625',
    theme_color: '#10101d',
  });
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(22, 22, 37)');
  await expect(header).toHaveCSS('background-color', 'rgb(16, 16, 29)');
  await expect(chrome).toHaveAttribute('content', '#10101d');

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(243, 241, 234)');
  await expect(header).toHaveCSS('background-color', 'rgb(252, 250, 243)');
  await expect(chrome).toHaveAttribute('content', '#fcfaf3');
});

test('a saved light theme colors the browser before the app bundle loads', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('mimir-theme', 'light'));
  await page.route('**/*.js', (route) => route.abort());
  await page.goto(fixture.origin);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#fcfaf3');
});
