import { expect } from '@playwright/test';
import type { Locator, Page, Request, Route } from '@playwright/test';

import { atRest, boxOf, layersGone, pastTheSides } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Settings › Access grants in Chromium, over the real host: a grant works from
 * its creation to its revoke, its token leaves the create answer for nowhere
 * else, focus lands where the page says, and a phone's targets are 44. The
 * rules without layout or a host are proved in src/test/access-grants-page.test.tsx.
 */

// A trace keeps a copy of the page's text in the page, where the last test looks for the token.
test.use({ trace: 'off' });

const PATH = '/settings/access-grants';
const LONG = 'quarterly-dependency-upgrade-reviewer-eu-west';

const PHONE = { height: 844, width: 390 };
const DESKTOP = { height: 800, width: 1280 };

async function open(page: Page, fixture: PwaFixture, size: { height: number; width: number }) {
  await page.setViewportSize(size);
  await page.goto(`${fixture.origin}${PATH}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Access grants' })).toBeVisible();
}

const row = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });

/** Open New grant, fill it as a manage grant, and answer the sheet once it is still. */
async function fill(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'New grant' }).click();
  const sheet = page.getByRole('dialog');
  await atRest(sheet);
  await expect(sheet.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.type(name);
  await sheet.getByRole('radio', { name: 'Manage' }).click();
  return sheet;
}

/** The host's answer to one MCP call with `token`, as its status alone. */
const callMcp = async (fixture: PwaFixture, token: string) => {
  const answer = await fetch(`${fixture.origin}/mcp`, {
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list' }),
    headers: {
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    method: 'POST',
  });
  return answer.status;
};

/** Every value the page's origin keeps between visits, as one string. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const held: unknown[] = [Object.entries(localStorage), Object.entries(sessionStorage)];
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- it runs in the page, which holds only this callback
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.addEventListener('success', () => resolve(request.result));
        request.addEventListener('error', () => reject(new Error('IndexedDB read failed')));
      });
    for (const { name = '' } of await indexedDB.databases()) {
      const db = await done(indexedDB.open(name));
      for (const store of db.objectStoreNames) {
        held.push(await done(db.transaction(store).objectStore(store).getAll()));
      }
      db.close();
    }
    return JSON.stringify(held);
  });

/** Every one of `targets` takes a thumb: 44 × 44 at least. */
async function tall(targets: Locator[]) {
  const boxes = await Promise.all(targets.map((target) => boxOf(target)));
  expect(boxes.filter(({ height, width: wide }) => height < 44 || wide < 44)).toStrictEqual([]);
}

test('a grant made here works until it is revoked here, and its token is only in the create answer', async ({
  page,
  pwaFixture: fixture,
}) => {
  const answers: Promise<{ text: string; write: boolean }>[] = [];
  /** The calls whose answers are not read yet. */
  const unread = new Set<Request>();
  page.on('request', (request) => {
    if (request.url().includes('/_serverFn/')) {
      unread.add(request);
    }
  });
  page.on('requestfailed', (request) => unread.delete(request));
  page.on('response', (response) => {
    const request = response.request();
    if (unread.has(request)) {
      answers.push(
        (async () => {
          const text = await response.text();
          unread.delete(request);
          return { text, write: request.method() === 'POST' };
        })(),
      );
    }
  });
  /** While the page leaves, the calls that wait short of the host. */
  const held = new Map<Request, Route>();
  let leaving = false;
  // Set before the first call and never removed: a call made while either happens can be answered
  // with no event here.
  await page.route('**/_serverFn/**', async (route) => {
    if (leaving) {
      held.set(route.request(), route);
    } else {
      await route.continue();
    }
  });
  await open(page, fixture, DESKTOP);
  const sheet = await fill(page, 'errand');
  await page.keyboard.press('Tab');
  await sheet.getByRole('button', { name: 'Create grant' }).click();
  const token = (await sheet.locator('[data-slot="copy-value"]').first().textContent()) ?? '';
  expect(token).toMatch(/^[\w-]{43}$/u);
  await expect.poll(() => callMcp(fixture, token)).toBe(200);
  await expect(sheet.getByText(`${fixture.origin}/mcp`, { exact: false })).toBeVisible();

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const copy = sheet.getByRole('button', { name: 'Copy token' });
  const { width } = await boxOf(copy);
  await copy.click();
  const copied = sheet.getByRole('button', { name: 'Copied' });
  await expect(copied).toBeVisible();
  expect((await boxOf(copied)).width).toBe(width);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);
  await expect(copy).toBeVisible();

  await sheet.getByRole('button', { name: 'Done' }).click();
  await layersGone(page);
  // A reload throws away the body of an answer still being read, so none may be on its way.
  leaving = true;
  await expect.poll(() => [...unread].filter((request) => !held.has(request))).toHaveLength(0);
  // The list reads the grant again, now used, and the snapshot is written behind it.
  await page.reload({ waitUntil: 'commit' });
  leaving = false;
  await Promise.all([...held.values()].map((route) => route.continue()));
  await expect(row(page, 'errand')).toContainText('Used just now.');
  // The snapshot holds the board by now, so what it leaves out is left out.
  await expect.poll(() => stored(page)).toContain('Offline-ready operator project');
  expect(await stored(page)).not.toContain(token);
  expect(page.url()).not.toContain(token);
  expect(await page.content()).not.toContain(token);

  await row(page, 'errand').getByRole('button', { name: 'Revoke errand' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke errand' }).click();
  await expect(row(page, 'errand')).toHaveCount(0);
  expect(await callMcp(fixture, token)).toBe(401);

  const holding = (await Promise.all(answers)).filter(({ text }) => text.includes(token));
  expect(holding.map(({ write }) => write)).toStrictEqual([true]);
  expect(fixture.hostLog().filter((line) => line.includes(token))).toStrictEqual([]);
});

for (const size of [PHONE, DESKTOP]) {
  test(`at ${size.width}, Escape and a press outside keep the token, and focus follows the step`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const name = `focus-${String(size.width)}`;
    await open(page, fixture, size);
    const sheet = await fill(page, name);
    // Enter in a field sends the form, and the same key held must press nothing on the next step.
    await sheet.getByRole('textbox', { name: 'Name' }).press('Enter');
    const token = sheet.locator('[data-slot="copy-value"]').first();
    await expect(token).toBeVisible();
    await expect(sheet.getByRole('heading', { name: `Connect ${name}` })).toBeFocused();
    await page.keyboard.press('Escape');
    // The scrim, which a phone's full-screen sheet leaves none of.
    if (size === DESKTOP) {
      await page.mouse.click(200, 400);
    }
    await atRest(sheet);
    await expect(token).toBeVisible();
    await sheet.getByRole('button', { name: 'Done' }).click();
    await layersGone(page);
    await expect(page.getByRole('button', { name: 'New grant' })).toBeFocused();
    await fixture.grants('revoke', name);
  });
}

for (const size of [PHONE, DESKTOP]) {
  test(`at ${String(size.width)}, the second press of a double press on Create grant does not close the token`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    await open(page, fixture, size);
    const sheet = await fill(page, `double-${String(size.width)}`);
    const commit = await boxOf(sheet.getByRole('button', { name: 'Create grant' }));
    const at = [commit.x + commit.width / 2, commit.y + commit.height / 2] as const;
    await page.mouse.click(...at);
    await expect(sheet.getByRole('button', { name: 'Done' })).toBeVisible();
    await page.mouse.click(...at);
    await expect(sheet.getByRole('button', { name: 'Copy token' })).toBeVisible();
    // The next press is its own, and Done takes it.
    await sheet.getByRole('button', { name: 'Done' }).click();
    await layersGone(page);
    await fixture.grants('revoke', `double-${String(size.width)}`);
  });
}

test('a revoked grant hands focus to the next grant’s name, then to the page’s title', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.grants('grant', 'leave-a', '--access', 'manage');
  await fixture.grants('grant', 'leave-b', '--access', 'manage');
  await open(page, fixture, DESKTOP);
  const revoke = async (name: string) => {
    await row(page, name).getByRole('button').click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await dialog.getByRole('button', { name: `Revoke ${name}` }).click();
    await expect(row(page, name)).toHaveCount(0);
  };
  await row(page, 'leave-a').getByRole('button').click();
  await page.keyboard.press('Escape');
  await layersGone(page);
  await expect(row(page, 'leave-a').getByRole('button')).toBeFocused();
  await revoke('leave-a');
  await expect(page.getByText('leave-b', { exact: true })).toBeFocused();
  await revoke('leave-b');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

for (const width of [320, 390]) {
  test(`at ${width}, every target is 44 tall, and a long name stays inside`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const name = `${LONG}-${String(width)}`;
    await fixture.grants('grant', name, '--access', 'write', '--project', 'PWA', '--days', '30');
    await open(page, fixture, { height: 844, width });
    const newGrant = page.getByRole('button', { name: 'New grant' });
    await tall([newGrant, row(page, name).getByRole('button')]);
    expect(
      await page.getByRole('main').evaluate((main) => main.scrollWidth - main.clientWidth),
    ).toBe(0);

    // The action stands beside the title, with the subtitle under both.
    const title = await boxOf(page.getByRole('heading', { level: 1 }));
    const action = await boxOf(newGrant);
    const subtitle = await boxOf(page.getByText('Remote agents that reach this board'));
    expect(action.left).toBeGreaterThanOrEqual(title.right);
    expect(action.top).toBeLessThan(title.bottom);
    expect(subtitle.top - Math.max(title.bottom, action.bottom)).toBe(4);

    await row(page, name).getByRole('button').click();
    const dialog = page.getByRole('alertdialog');
    await atRest(dialog);
    await tall(await dialog.getByRole('button').all());
    expect(await pastTheSides(dialog)).toBe(0);
    const inside = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(inside).toBe(0);
    // The commit shortens the name, so both answers share a row from 390.
    const [cancel, commit] = await Promise.all(
      [/^Cancel$/u, /^Revoke/u].map((answer) =>
        boxOf(dialog.getByRole('button', { name: answer })),
      ),
    );
    expect(commit?.top === cancel?.top).toBe(width === 390);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await layersGone(page);

    await newGrant.click();
    const sheet = page.getByRole('dialog');
    await atRest(sheet);
    await tall([
      sheet.getByRole('button', { name: 'Close' }),
      ...(await sheet.getByRole('radio').all()),
      sheet.getByRole('button', { name: 'Show projects' }),
      sheet.getByRole('combobox', { name: 'Expires' }),
      sheet.getByRole('button', { name: 'Create grant' }),
    ]);
    await sheet.getByRole('textbox', { name: 'Name' }).fill(`${name}-b`);
    await sheet.getByRole('radio', { name: 'Manage' }).click();
    await sheet.getByRole('button', { name: 'Create grant' }).click();
    await expect(sheet.getByRole('button', { name: 'Copy token' })).toBeVisible();
    await tall([
      ...(await sheet.getByRole('button').all()),
      ...(await sheet.getByRole('radio').all()),
    ]);
    expect(await pastTheSides(sheet)).toBe(0);
    await sheet.getByRole('button', { name: 'Done' }).click();
    await fixture.grants('revoke', name);
    await fixture.grants('revoke', `${name}-b`);
  });
}

test('the Projects box lists every project on a press, and Escape closes the list alone', async ({
  page,
  pwaFixture: fixture,
}) => {
  await open(page, fixture, DESKTOP);
  await page.getByRole('button', { name: 'New grant' }).click();
  const sheet = page.getByRole('dialog');
  await atRest(sheet);
  const box = sheet.getByRole('combobox', { name: 'Projects' });
  await box.click();
  const project = page.getByRole('option', { name: /PWA/u });
  await expect(project).toBeVisible();
  await project.click();
  await page.keyboard.press('Escape');
  await expect(project).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Remove PWA' })).toBeVisible();
  await expect(sheet.getByRole('textbox', { name: 'Name' })).toBeVisible();
  // The chevron opens it too.
  await sheet.getByRole('button', { name: 'Show projects' }).click();
  await expect(project).toBeVisible();
});

test('a long Projects list cuts a row to show it goes on, and stays off the footer', async ({
  page,
  pwaFixture: fixture,
}) => {
  for (const last of 'ABCDEFGHI') {
    await fixture.create({ key: `LGA${last}`, name: `Long list ${last}`, type: 'project' });
  }
  for (const size of [PHONE, DESKTOP]) {
    await open(page, fixture, size);
    await page.getByRole('button', { name: 'New grant' }).click();
    const sheet = page.getByRole('dialog');
    await atRest(sheet);
    await sheet.getByRole('combobox', { name: 'Projects' }).click();
    const options = page.getByRole('option');
    await expect(options.filter({ hasText: 'LGAA' })).toBeVisible();
    const popup = page.locator('[data-slot="combobox-content"][data-open]');
    await expect(popup).toHaveCSS('opacity', '1');
    await atRest(popup);
    const list = await boxOf(popup);
    const end = list.y + list.height;
    const footer = await boxOf(sheet.locator('[data-slot="form-sheet-footer"]'));
    expect(footer.y - end, 'clear of the footer').toBeGreaterThanOrEqual(12);
    const rows = await Promise.all((await options.all()).map((option) => boxOf(option)));
    const cut = rows.find(({ height, y }) => y < end && y + height > end);
    // Enough shows to be read as a row, and enough is missing to be seen as cut.
    const shown = cut === undefined ? 1 : (end - cut.y) / cut.height;
    expect(shown, 'the part of the last row that shows').toBeGreaterThan(0.3);
    expect(shown, 'the part of the last row that shows').toBeLessThan(0.75);
  }
});

test('a row’s lines are 20 tall with keys in them, and an expired grant’s last use stays whole', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.grants('grant', 'lines', '--access', 'read', '--project', 'PWA', '--days', '1');
  await fixture.damageStore(
    "UPDATE access_grant SET created_at = '2026-11-18T10:00:00.000Z', last_used_at = '2026-12-18T07:00:00.000Z', expires_at = ? WHERE name = 'lines'",
    '2026-12-18T10:00:00.000Z',
  );
  await open(page, fixture, PHONE);
  const grant = row(page, 'lines');
  expect((await boxOf(grant.getByText('lines', { exact: true }))).height).toBe(20);
  expect((await boxOf(grant.getByText(/^Read/u).locator('..'))).height).toBe(20);
  const lastUse = grant.getByText('Last used that day.');
  expect(await lastUse.evaluate((el) => el.getClientRects().length)).toBe(1);
  const mark = await boxOf(grant.locator('[data-slot="state-mark"]'));
  const text = await boxOf(grant.getByText('lines', { exact: true }));
  expect(Math.abs(mark.top + mark.height / 2 - (text.top + text.height / 2))).toBeLessThanOrEqual(
    1,
  );
  await fixture.grants('revoke', 'lines');
});

test('the token leaves the page’s memory once the sheet closes', async ({
  page,
  pwaFixture: fixture,
}) => {
  await open(page, fixture, DESKTOP);
  // Read from the answer, not the page, so the reading leaves no copy there.
  const created = page.waitForResponse(
    (response) => response.url().includes('/_serverFn/') && response.request().method() === 'POST',
  );
  const sheet = await fill(page, 'forgotten');
  await sheet.getByRole('button', { name: 'Create grant' }).click();
  const token =
    /[\w-]{43}/u.exec((await (await created).text()).replaceAll(/x-tss[\w-]*/gu, ''))?.[0] ?? '';
  expect(token).not.toBe('');
  const cdp = await page.context().newCDPSession(page);
  const held = async () => {
    let heap = '';
    const take = ({ chunk }: { chunk: string }) => {
      heap += chunk;
    };
    cdp.on('HeapProfiler.addHeapSnapshotChunk', take);
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
    cdp.off('HeapProfiler.addHeapSnapshotChunk', take);
    return heap.includes(token);
  };
  await expect(sheet.getByRole('button', { name: 'Copy token' })).toBeVisible();
  expect(await held()).toBe(true);
  await sheet.getByRole('button', { name: 'Done' }).click();
  await layersGone(page);
  await expect.poll(held, { timeout: 30_000 }).toBe(false);
  await fixture.grants('revoke', 'forgotten');
});
