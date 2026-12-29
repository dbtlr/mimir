import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import {
  FIELD_HUES,
  atRest,
  boxOf,
  dropWrites,
  expectClearRing,
  servePushOn,
  setTextSize,
  shot,
} from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Settings › Notifications in Chromium: the table for every device holds at
 * every width, each of its switches has a 44 × 44 target of its own, focus
 * survives a save and a row that leaves, and a change the admin command makes
 * reaches an open page. The rules without layout or focus are proved in
 * src/test/kind-settings-page.test.tsx.
 */

const SHOTS = process.env.SETTINGS_SHOTS;

const PATH = '/settings/notifications';

type Edges = { bottom: number; left: number; right: number; top: number };

const overlap = (a: Edges, b: Edges) =>
  a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

/** Open the page and answer the table's 16 switches. */
async function open(page: Page, fixture: PwaFixture, width: number) {
  await page.setViewportSize({ height: 900, width });
  await page.goto(`${fixture.origin}${PATH}`);
  const switches = page.getByRole('table').getByRole('switch');
  await expect(switches).toHaveCount(16);
  return switches;
}

for (const width of [320, 390, 1280] as const) {
  test(`at ${width}, every switch has its own 44 × 44 target and nothing overflows`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const switches = await open(page, fixture, width);
    // How far from its centre a press still reaches each switch, a pixel at a time.
    const targets = await switches.evaluateAll((all) =>
      all.map((control) => {
        control.scrollIntoView({ block: 'center' });
        const { height, left, top, width: wide } = control.getBoundingClientRect();
        const run = (dx: number, dy: number) => {
          let far = 0;
          while (
            control.contains(
              document.elementFromPoint(
                left + wide / 2 + dx * (far + 1),
                top + height / 2 + dy * (far + 1),
              ),
            )
          ) {
            far += 1;
          }
          return far;
        };
        return { down: run(0, 1), left: run(-1, 0), right: run(1, 0), up: run(0, -1) };
      }),
    );
    // A point on the far edge belongs to the next pixel, so 22 out reads as 21 or 22.
    for (const reach of targets.flatMap((target) => Object.values(target))) {
      expect(reach).toBeGreaterThanOrEqual(21);
      expect(reach).toBeLessThanOrEqual(22);
    }
    const overflow = await page.getByRole('main').evaluate((main) => ({
      clipped: [...main.querySelectorAll('th, th span')]
        .filter((cell) => cell.scrollWidth > cell.clientWidth && cell.clientWidth > 0)
        .map((cell) => cell.textContent),
      sideways: main.scrollWidth - main.clientWidth,
    }));
    expect(overflow).toStrictEqual({ clipped: [], sideways: 0 });
    // The card hides what runs past it, so its own overflow is read apart.
    const past = await page
      .getByRole('table')
      .evaluate((table) => table.scrollWidth - (table.parentElement?.clientWidth ?? 0));
    expect(past).toBe(0);
  });
}

test('groups sit 32 apart, and a note wraps at 440', async ({ page, pwaFixture: fixture }) => {
  await servePushOn(page, () => page.goto(`${fixture.origin}${PATH}`), 'Linux · Chrome');
  await open(page, fixture, 1280);
  // This device's last line, which grows its group, comes with its row, after the table.
  await expect(page.getByText(/^No notification yet\./)).toBeVisible();
  const groups = ['Every device', 'This device', 'Notify this device about'];
  const boxes = await Promise.all(
    groups.map(async (name) => boxOf(page.getByRole('region', { exact: true, name }))),
  );
  const title = await boxOf(page.getByRole('heading', { level: 1 }));
  const [first, second, third] = boxes;
  expect([
    first.top - title.bottom,
    second.top - first.bottom,
    third.top - second.bottom,
  ]).toStrictEqual([20, 32, 32]);
  const note = await boxOf(page.getByText(/^Badge kinds count on the app icon/));
  expect(note.width).toBeLessThanOrEqual(440);
});

for (const width of [320, 390]) {
  test(`at ${width}, each browser’s row says in full which kinds it mutes`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    await servePushOn(page, () => page.goto(`${fixture.origin}${PATH}`), 'Linux · Chrome');
    await open(page, fixture, width);
    const rows = page
      .getByRole('region', { name: /^Subscribed browsers/u })
      .getByText(/Stopped deliveries\u00A0off$/u);
    await expect(rows).toHaveCount(2);
    const clipped = await rows.evaluateAll(
      (all) => all.filter((el) => el.scrollWidth > el.clientWidth && el.clientWidth > 0).length,
    );
    expect(clipped).toBe(0);
    const main = page.getByRole('main');
    expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  });
}

test('a switch keeps focus through its save, and returns when the save is lost', async ({
  page,
  pwaFixture: fixture,
}) => {
  await open(page, fixture, 1280);
  const briefs = page.getByRole('switch', { name: 'Briefs: Badge' });
  const dropped = await dropWrites(page, 1);
  await briefs.focus();
  await page.keyboard.press('Space');
  await expect(page.getByText("Badge for “Briefs” couldn't be saved. Try again.")).toBeVisible();
  expect(dropped()).toBe(1);
  await expect(briefs).not.toBeChecked();
  await expect(briefs).toBeFocused();
  try {
    await page.keyboard.press('Space');
    await expect(briefs).toBeChecked();
    await expect(briefs).not.toHaveAttribute('aria-readonly', 'true');
    await expect(briefs).toBeFocused();
    await page.reload();
    await expect(briefs).toBeChecked();
  } finally {
    await fixture.kinds('reset', 'brief');
  }
});

test('a switch and Retry keep focus while the host does not answer', async ({
  page,
  pwaFixture: fixture,
}) => {
  await open(page, fixture, 1280);
  const briefs = page.getByRole('switch', { name: 'Briefs: Badge' });
  await briefs.focus();
  try {
    fixture.setHostOnline(false);
    await page.keyboard.press('Space');
    await expect(page.getByText(/^Offline/)).toBeVisible();
    await expect(briefs).toBeFocused();
    await expect(briefs).not.toBeChecked();

    // Opened with no answer at all, the page has only its Retry to hold.
    await page.reload();
    const retry = page.getByRole('button', { name: 'Retry' });
    await retry.focus();
    const group = page.getByRole('region', { exact: true, name: 'Every device' });
    const { height } = await boxOf(group);
    const asked = page.waitForRequest((request) => request.url().includes('/_serverFn/'));
    await page.keyboard.press('Enter');
    await asked;
    await expect(retry).toBeFocused();
    expect((await boxOf(group)).height).toBe(height);
  } finally {
    fixture.setHostOnline(true);
  }
});

for (const [width, size] of [
  [390, 32],
  [320, 24],
  [320, 32],
] as const) {
  test(`at ${width} with ${size}px text, no words or switch in the table meet`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    await setTextSize(page, size);
    await open(page, fixture, width);
    // Every heading's words and every switch, each clear of the others and inside the card.
    const { card, parts } = await page.getByRole('table').evaluate((table) => ({
      card: (table.parentElement ?? table).getBoundingClientRect().toJSON() as Edges,
      parts: [...table.querySelectorAll('th, [role="switch"]')].flatMap((part) => {
        const words = document.createRange();
        words.selectNodeContents(part);
        const boxes = part.matches('th')
          ? [...words.getClientRects()]
          : [part.getBoundingClientRect()];
        const name = part.getAttribute('aria-label') ?? part.textContent;
        return boxes.map((box) => ({ box: box.toJSON() as Edges, name }));
      }),
    }));
    const outside = parts.filter(({ box }) => box.left < card.left || box.right > card.right);
    const met = parts.flatMap((part, at) =>
      parts
        .slice(at + 1)
        .filter((other) => other.name !== part.name && overlap(part.box, other.box))
        .map((other) => `${part.name} meets ${other.name}`),
    );
    expect(outside).toStrictEqual([]);
    expect(met).toStrictEqual([]);
  });
}

test("a change the admin command makes shows on the open page, and focus on a kind that leaves this device's list moves to the next", async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await servePushOn(page, () => page.goto(`${fixture.origin}${PATH}`), 'Linux · Chrome');
  await open(page, fixture, 1280);
  const list = page.getByRole('region', { name: 'Notify this device about' });
  await expect(list.getByRole('switch')).toHaveCount(3);
  await list.getByRole('switch', { name: 'Stopped deliveries' }).focus();
  try {
    await fixture.kinds('set', 'delivery_stopped', 'push', 'off');
    await expect(page.getByRole('switch', { name: 'Stopped deliveries: Notify' })).not.toBeChecked({
      timeout: 20_000,
    });
    await expect(list.getByRole('switch')).toHaveCount(2);
    await expect(list.getByRole('switch', { name: 'Decisions at milestone' })).toBeFocused();
    await fixture.kinds('set', 'decisions_milestone', 'push', 'off');
    const landing = list.getByRole('heading', { name: 'Notify this device about' });
    await expect(landing).toBeFocused({ timeout: 20_000 });
    await expectClearRing(landing, FIELD_HUES.dark.accent);
    await fixture.kinds('set', 'blocked_holding', 'push', 'off');
    await expect(
      page.getByText('No kind has Notify on, so this device gets no notifications.'),
    ).toBeVisible({ timeout: 20_000 });
    // The whole group left with focus in it, so focus goes on to the next control.
    await expect(page.getByRole('button', { name: 'Actions for Android · Chrome' })).toBeFocused();
    await shot(page, SHOTS, 'none-1280');
  } finally {
    await fixture.kinds('reset', 'blocked_holding');
    await fixture.kinds('reset', 'delivery_stopped');
    await fixture.kinds('reset', 'decisions_milestone');
  }
});

for (const scheme of ['dark', 'light'] as const) {
  for (const width of [320, 390, 1280] as const) {
    test(`shots in ${scheme} at ${width}`, async ({ page, pwaFixture: fixture }) => {
      test.skip(SHOTS === undefined, 'only when a run asks for screenshots');
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await servePushOn(
        page,
        () => page.goto(`${fixture.origin}${PATH}`),
        width < 768 ? 'iPhone · Safari' : 'Linux · Chrome',
      );
      await open(page, fixture, width);
      await expect(page.getByRole('region', { name: 'Notify this device about' })).toBeVisible();
      const grow = await page
        .getByRole('main')
        .evaluate((main) => main.scrollHeight - main.clientHeight);
      await page.setViewportSize({ height: 900 + grow, width });
      await shot(page, SHOTS, `on-${width}-${scheme}`);
      if (width === 390) {
        await page.getByRole('button', { name: /^Android · Chrome,/ }).click();
        await page.getByRole('button', { name: 'Choose what notifies…' }).click();
        const sheet = page.getByRole('dialog').filter({ has: page.getByRole('switch') });
        await expect(sheet.getByRole('switch')).toHaveCount(3);
        await atRest(sheet);
        await shot(page, SHOTS, `sheet-${width}-${scheme}`);
      }
    });
  }
}
