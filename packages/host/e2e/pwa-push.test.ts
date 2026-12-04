import { expect } from '@playwright/test';

import { test } from './pwa-worker';

// The headless shell reports notifications as denied to a page and its worker
// whatever the context grants, so no notification shows there; full Chromium in
// headless mode honours the grant (seed MMR-s175). A PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
// override must name a full Chromium build, or the denial returns.
test.use({ actionTimeout: 15_000, channel: 'chromium' });

/**
 * MMR-710: the installed console shows a Web Push and a tap on it opens the
 * record it names. The push is delivered through the DevTools Protocol, as the
 * browser's push service would; the tap is a `notificationclick` the worker
 * receives for the notification the push showed.
 */
test('a delivered push shows a notification and a tap opens its record', async ({
  context,
  pwaFixture: fixture,
}) => {
  await context.grantPermissions(['notifications'], { origin: fixture.origin });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const registration = new Promise<string>((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const found = registrations.find((entry) => entry.scopeURL === `${fixture.origin}/`);
      if (found !== undefined) {
        resolve(found.registrationId);
      }
    });
  });
  await cdp.send('ServiceWorker.enable');
  await page.goto(fixture.origin);
  await page.evaluate(() => navigator.serviceWorker.ready);
  // A first load is not controlled; the installed app is, and only a
  // controlled window accepts the worker's navigate().
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);

  const target = `${fixture.origin}/p/PWA/tasks`;
  await cdp.send('ServiceWorker.deliverPushMessage', {
    data: JSON.stringify({
      app_badge: 1,
      notification: {
        body: 'A decision is waiting.',
        dir: 'ltr',
        lang: 'en',
        navigate: target,
        tag: 'decision:PWA-1',
        title: 'Decision needed',
      },
      web_push: 8030,
    }),
    origin: fixture.origin,
    registrationId: await registration,
  });

  const worker = context.serviceWorkers().find((entry) => entry.url().startsWith(fixture.origin));
  if (worker === undefined) {
    throw new Error('the console service worker is not running');
  }
  // The worker's own scope has no DOM typings here, so its code goes in as source.
  const shownNotifications = `self.registration.getNotifications().then(
    (shown) => shown.map((entry) => [entry.title, entry.tag]))`;
  await expect
    .poll(() => worker.evaluate(shownNotifications))
    .toEqual([['Decision needed', 'decision:PWA-1']]);

  await worker.evaluate(`self.registration.getNotifications().then(([notification]) =>
    self.dispatchEvent(new NotificationEvent('notificationclick', { notification }))
  )`);
  await page.waitForURL(target);
  await expect.poll(() => worker.evaluate(shownNotifications)).toEqual([]);
});

/**
 * MMR-872: a tap on the morning pass's push opens the inbox. The push is a
 * `push` event dispatched inside the worker, which runs the same handlers a
 * delivered push does.
 */
test('a briefs push shows its notification and a tap opens the inbox', async ({
  context,
  pwaFixture: fixture,
}) => {
  await context.grantPermissions(['notifications'], { origin: fixture.origin });
  const page = await context.newPage();
  await page.goto(fixture.origin);
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Only a controlled window accepts the worker's navigate(), so reload under it.
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  const worker = context.serviceWorkers().find((entry) => entry.url().startsWith(fixture.origin));
  if (worker === undefined) {
    throw new Error('the console service worker is not running');
  }

  const inbox = `${fixture.origin}/inbox`;
  const payload = JSON.stringify({
    notification: {
      body: 'PWA',
      dir: 'ltr',
      lang: 'en',
      navigate: inbox,
      tag: 'briefs:/inbox',
      title: '1 project has a new brief',
    },
    web_push: 8030,
  });
  // The worker's own scope has no DOM typings here, so its code goes in as source.
  await worker.evaluate(
    `self.dispatchEvent(new PushEvent('push', { data: ${JSON.stringify(payload)} }))`,
  );
  const shownNotifications = `self.registration.getNotifications().then(
    (shown) => shown.map((entry) => [entry.title, entry.tag]))`;
  await expect
    .poll(() => worker.evaluate(shownNotifications))
    .toEqual([['1 project has a new brief', 'briefs:/inbox']]);

  await worker.evaluate(`self.registration.getNotifications().then(([notification]) =>
    self.dispatchEvent(new NotificationEvent('notificationclick', { notification }))
  )`);
  await page.waitForURL(inbox);
  await expect.poll(() => worker.evaluate(shownNotifications)).toEqual([]);
});
