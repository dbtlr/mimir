import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { FIELD_HUES, atRest, dropWrites, expectEdge, shot } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * New task and Promote seed after the follow-on dependency write's answer is
 * lost: the host attached the dependency, but the page never heard. The sheet
 * keeps the partial-save rule (DESIGN.md, A commit that partly failed) without
 * calling the write a failure, and Retry deps reads the task back, sends no
 * second edge, and never creates or promotes again (MMR-1009).
 */

test.use({ actionTimeout: 10_000, navigationTimeout: 15_000 });

const SHOTS = process.env.PARTIAL_SAVE_SHOTS;

const UNCONFIRMED =
  "Not confirmed: the host didn't answer, so they may have been added. Retry deps to check and add any that are missing.";

const REMOVAL_UNCONFIRMED =
  "Not confirmed: the host didn't answer, so a dependency you removed may still be attached. Retry deps to check.";

/**
 * Lose the answer to the dependency write after each create or promote: the edges it names land
 * on the host through the fixture's Engine, and the page's own request is cut,
 * as a connection that drops on the way back leaves things. (Replaying the
 * page's request from the route is refused by Start's cross-site check.)
 * Answers how many writes of each kind the page sent.
 */
async function loseDependAnswer(
  page: Page,
  fixture: PwaFixture,
): Promise<() => { create: number; depend: number; promote: number }> {
  const sent = { create: 0, depend: 0, promote: 0 };
  // A create or promote arms the loss for the dependency write that follows it.
  let armed = false;
  await page.route('**/_serverFn/**', async (route) => {
    const request = route.request();
    const body = request.postData() ?? '';
    if (request.method() !== 'POST') {
      await route.continue();
      return;
    }
    const kind = writeKind(body);
    if (kind !== undefined) {
      sent[kind] += 1;
      armed ||= kind !== 'depend';
    }
    if (kind === 'depend' && armed) {
      armed = false;
      const [id = '', ...on] = [...body.matchAll(/"s":"([A-Z]+-\d+)"/g)].map(
        (match) => match[1] ?? '',
      );
      await fixture.depend(id, on);
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });
  return () => sent;
}

/**
 * Which authoring write a server function's body carries, by the fields only it sends.
 * A dependency's removal has the same fields as its addition, so it counts as `depend` too.
 */
function writeKind(body: string): 'create' | 'depend' | 'promote' | undefined {
  if (body.includes('"on"')) {
    return 'depend';
  }
  if (body.includes('"type"')) {
    return 'create';
  }
  return body.includes('"parent"') ? 'promote' : undefined;
}

async function chooseDependency(sheet: Locator, box: Locator, title: string) {
  await box.fill(title.slice(0, 6));
  await sheet
    .page()
    .getByRole('option', { name: new RegExp(title) })
    .click();
}

async function expectNoteFit(footer: Locator, desktop: boolean) {
  if (!desktop) {
    const link = footer.getByRole('link');
    const box = await link.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    return;
  }
  const lastWordsTogether = await footer.locator('p').evaluate((note) => {
    const node = note.lastChild?.firstChild;
    if (node == null || node.textContent === null) {
      return false;
    }
    const range = document.createRange();
    range.setStart(node, node.textContent.indexOf("aren't"));
    range.setEnd(node, node.textContent.length);
    return range.getClientRects().length === 1;
  });
  expect(lastWordsTogether).toBe(true);
}

test('New task: a lost dependency answer reads as unconfirmed, Close stays, and Retry deps adds nothing twice', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'APS', name: 'Partial saves', type: 'project' });
  const home = await fixture.create({ parent: 'APS', title: 'Retry home', type: 'initiative' });
  const prereq = await fixture.create({
    parent: home.id,
    title: 'Prereq tokens',
    type: 'task',
  });
  const sent = await loseDependAnswer(page, fixture);

  // Desktop in both themes, Close once and Retry deps once; then a phone, which has no Cancel.
  const passes = [
    { end: 'close', height: 800, scheme: 'light', width: 1280 },
    { end: 'retry', height: 800, scheme: 'dark', width: 1280 },
    { end: 'retry', height: 844, scheme: 'light', width: 390 },
  ] as const;
  for (const { end, height, scheme, width } of passes) {
    const desktop = width >= 768;
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ height, width });
    await page.goto(`${fixture.origin}/p/APS/tasks`);
    await page.getByRole('button', { exact: true, name: 'New task' }).click();
    const sheet = page.getByRole('dialog', { name: 'New task' });
    await atRest(sheet);
    const footer = sheet.locator('[data-slot="form-sheet-footer"]');
    const deps = sheet.getByRole('combobox', { name: /^Depends on/ });
    await sheet.getByRole('textbox', { name: 'Title' }).fill(`Wire auth ${scheme}`);
    await chooseDependency(sheet, deps, 'Prereq tokens');
    await sheet.getByRole('button', { exact: true, name: 'Create' }).click();

    const retry = sheet.getByRole('button', { exact: true, name: 'Retry deps' });
    await expect(retry).toBeVisible();
    const link = footer.getByRole('link');
    const created = (await link.textContent()) ?? '';
    expect(created).toMatch(/^APS-\d+$/);
    // The host holds the edge, though the page never heard back.
    expect(await fixture.dependsOn(created)).toStrictEqual([prereq.id]);
    await expect(retry).toHaveAccessibleDescription(
      new RegExp(String.raw`^Created ${created}\s*\. Its dependencies aren't confirmed\.$`, 'u'),
    );
    // The note takes the danger ink of a partly-failed commit.
    await expect(footer.locator('p')).toHaveClass(/text-state-red/);
    await expect(deps).toHaveAttribute('aria-invalid', 'true');
    await expect(deps).toHaveAccessibleDescription(UNCONFIRMED);
    await expect(sheet.getByText(UNCONFIRMED)).toBeVisible();
    // Desktop's back-out reads Close, since the task stays saved; a phone has neither.
    await expect(footer.getByRole('button', { exact: true, name: 'Close' })).toHaveCount(
      desktop ? 1 : 0,
    );
    await expect(footer.getByRole('button', { exact: true, name: 'Cancel' })).toHaveCount(0);
    await expectNoteFit(footer, desktop);
    await shot(page, SHOTS, `new-task-unconfirmed-${String(width)}-${scheme}`);
    // Focus wins over the invalid edge: one accent ring, never a red edge inside it (MMR-1044).
    const box = sheet.locator('[data-slot="combobox-chips"]');
    const { accent, red } = FIELD_HUES[scheme];
    await deps.focus();
    await expectEdge(box, accent, accent);
    await shot(page, SHOTS, `new-task-unconfirmed-focused-${String(width)}-${scheme}`);
    await deps.blur();
    await expectEdge(box, red);

    if (end === 'close') {
      // Close leaves the saved task as it is.
      await footer.getByRole('button', { exact: true, name: 'Close' }).click();
      await expect(sheet).toHaveCount(0);
      expect(await fixture.dependsOn(created)).toStrictEqual([prereq.id]);
      continue;
    }
    // Retry deps reads the task back, finds the edge, and closes without a write.
    const before = { ...sent() };
    await retry.click();
    await expect(sheet).toHaveCount(0);
    expect(sent().depend).toBe(before.depend);
    expect(sent().create).toBe(before.create);
    expect(await fixture.dependsOn(created)).toStrictEqual([prereq.id]);
  }
  // One create per pass, and the only dependency writes were the ones whose answers were lost.
  expect(sent()).toMatchObject({ create: 3, depend: 3 });
});

test('Promote seed: a lost dependency answer keeps the promote, shows Close, and Retry deps never promotes again', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'APT', name: 'Partial promotes', type: 'project' });
  const home = await fixture.create({ parent: 'APT', title: 'Promote home', type: 'initiative' });
  const prereq = await fixture.create({
    parent: home.id,
    title: 'Prereq ledger',
    type: 'task',
  });
  const seed = await fixture.seed({ kind: 'idea', project: 'APT', title: 'Promote me later' });
  const sent = await loseDependAnswer(page, fixture);

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ height: 800, width: 1280 });
  await page.goto(`${fixture.origin}/p/APT/seeds`);
  const list = page.getByRole('region', { name: 'Seeds' });
  await list.getByRole('button', { exact: true, name: /^Promote me later/ }).click();
  await list
    .getByRole('complementary')
    .getByRole('button', { exact: true, name: 'Promote' })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Promote seed' });
  await atRest(sheet);
  const footer = sheet.locator('[data-slot="form-sheet-footer"]');
  await sheet.getByRole('button', { name: /^Depends on/ }).click();
  const deps = sheet.getByRole('combobox', { name: /^Tasks/ });
  await chooseDependency(sheet, deps, 'Prereq ledger');
  await sheet.getByRole('button', { exact: true, name: 'Promote' }).click();

  const retry = sheet.getByRole('button', { exact: true, name: 'Retry deps' });
  await expect(retry).toBeVisible();
  const spawned = (await footer.getByRole('link').textContent()) ?? '';
  expect(spawned).toMatch(/^APT-\d+$/);
  expect(await fixture.dependsOn(spawned)).toStrictEqual([prereq.id]);
  await expect(retry).toHaveAccessibleDescription(
    `Promoted ${seed.id} to ${spawned}. Its dependencies aren't confirmed.`,
  );
  await expect(deps).toHaveAttribute('aria-invalid', 'true');
  await expect(deps).toHaveAccessibleDescription(UNCONFIRMED);
  await expect(footer.getByRole('button', { exact: true, name: 'Close' })).toBeVisible();
  await expect(footer.getByRole('button', { exact: true, name: 'Cancel' })).toHaveCount(0);
  await expectNoteFit(footer, true);
  await shot(page, SHOTS, 'promote-unconfirmed-1280-dark');

  await retry.click();
  await expect(sheet).toHaveCount(0);
  expect(sent()).toMatchObject({ depend: 1, promote: 1 });
  expect(await fixture.dependsOn(spawned)).toStrictEqual([prereq.id]);
});

test('New task: a dependency taken off after its answer was lost leaves the saved task on Retry deps, and one added elsewhere stays', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'APR', name: 'Partial removals', type: 'project' });
  const home = await fixture.create({ parent: 'APR', title: 'Removal home', type: 'initiative' });
  const task = (title: string) => fixture.create({ parent: home.id, title, type: 'task' });
  const dropped = await task('Dropped tokens');
  const wanted = await task('Wanted tokens');
  const elsewhere = await task('Elsewhere tokens');

  for (const { height, scheme, width } of [
    { height: 800, scheme: 'dark', width: 1280 },
    { height: 844, scheme: 'light', width: 390 },
  ] as const) {
    await loseDependAnswer(page, fixture);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ height, width });
    await page.goto(`${fixture.origin}/p/APR/tasks`);
    await page.getByRole('button', { exact: true, name: 'New task' }).click();
    const sheet = page.getByRole('dialog', { name: 'New task' });
    await atRest(sheet);
    const deps = sheet.getByRole('combobox', { name: /^Depends on/ });
    await sheet.getByRole('textbox', { name: 'Title' }).fill(`Wire auth ${String(width)}`);
    await chooseDependency(sheet, deps, 'Dropped tokens');
    await sheet.getByRole('button', { exact: true, name: 'Create' }).click();
    const retry = sheet.getByRole('button', { exact: true, name: 'Retry deps' });
    await expect(retry).toBeVisible();
    const footer = sheet.locator('[data-slot="form-sheet-footer"]');
    const created = (await footer.getByRole('link').textContent()) ?? '';
    expect(await fixture.dependsOn(created)).toStrictEqual([dropped.id]);

    await fixture.depend(created, [elsewhere.id]);
    await sheet.getByRole('button', { name: `Remove ${dropped.id}` }).click();
    await chooseDependency(sheet, deps, 'Wanted tokens');

    // The removal never reaches the host: the sheet says so and adds nothing yet.
    const drops = await dropWrites(page, 1);
    await retry.click();
    await expect(deps).toHaveAccessibleDescription(REMOVAL_UNCONFIRMED);
    await expect(sheet.getByText(REMOVAL_UNCONFIRMED)).toBeVisible();
    expect(drops()).toBe(1);
    expect(new Set(await fixture.dependsOn(created))).toStrictEqual(
      new Set([dropped.id, elsewhere.id]),
    );
    await shot(page, SHOTS, `new-task-removal-unconfirmed-${String(width)}-${scheme}`);

    await retry.click();
    await expect(sheet).toHaveCount(0);
    expect(new Set(await fixture.dependsOn(created))).toStrictEqual(
      new Set([elsewhere.id, wanted.id]),
    );
    await page.unroute('**/_serverFn/**');
  }
});
