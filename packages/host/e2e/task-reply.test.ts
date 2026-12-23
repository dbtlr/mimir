import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { atRest, boxOf, dropWrites, shot } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The reply to a task blocked on you, where it needs a real layout (DESIGN.md,
 * Reply): the field pinned over the preview's footer, its move under the
 * reason without losing the box or its focus, and buttons that stay where they
 * are while it is typed. What it sends and what its Notice says are proved in
 * src/test/task-reply.test.tsx.
 */

test.use({ actionTimeout: 15_000 });

const SHOTS = process.env.TASK_REPLY_SHOTS;
const REASON =
  'Which store should the first release use? SQLite needs no server; PostgreSQL lets two hosts share a board.';
const LONG = Array.from(
  { length: 12 },
  (_, i) => `Paragraph ${String(i + 1)} of what the store has to hold and who reads it.`,
).join('\n\n');

/** File a project whose one task is blocked on you; the host is shared, so `run` ends with it off Needs you. */
async function withBlock(
  fixture: PwaFixture,
  key: string,
  run: (id: string) => Promise<void>,
): Promise<void> {
  await fixture.create({ key, name: 'Replies', type: 'project' });
  const parent = await fixture.create({ parent: key, title: 'Release', type: 'initiative' });
  const { id } = await fixture.create({
    description: LONG,
    groomed: true,
    parent: parent.id,
    title: 'Pick the store',
    type: 'task',
  });
  await fixture.blockOnYou(id, REASON);
  try {
    await run(id);
  } finally {
    if ((await fixture.status(id)) === 'blocked') {
      await fixture.unblock(id);
    }
  }
}

/** Open the task's preview from its card's Reply… on Needs you, at rest. */
async function openPreview(page: Page, fixture: PwaFixture, id: string): Promise<Locator> {
  await page.goto(`${fixture.origin}/needs-you`);
  await page.getByRole('button', { name: `Reply to ${id}` }).click();
  const panel = page.getByRole('dialog', { name: 'Pick the store' });
  await expect(panel.getByText('Paragraph 1 of what')).toBeAttached();
  await atRest(panel);
  return panel;
}

const box = (surface: Locator) => surface.getByRole('textbox', { name: /^Your reply/u });
const footer = (panel: Locator) => panel.locator('[data-slot="preview-footer"]');
const field = (panel: Locator) => panel.locator('[data-slot="preview-reply"]');
const reason = (panel: Locator) => panel.locator('[data-slot="preview-reason"]');
const bottom = async (target: Locator) => {
  const { height, y } = await boxOf(target);
  return y + height;
};
/** The edges of a surface's buttons, by name, whose move under a typing hand this suite refuses. */
const edges = async (buttons: Locator[]) =>
  Promise.all(
    buttons.map(async (button) => {
      const { width, x, y } = await boxOf(button);
      return { width, x, y };
    }),
  );

test('a phone’s pinned reply moves under the reason while it is typed, and keeps its box', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await withBlock(fixture, 'RPA', async (id) => {
    const panel = await openPreview(page, fixture, id);
    await test.step('pinned: flush on the footer, its help 16 over the buttons', async () => {
      expect(await bottom(field(panel))).toBeCloseTo((await boxOf(footer(panel))).y, 0);
      const help = panel.getByText('Clears the block.');
      const send = panel.getByRole('button', { name: 'Unblock' });
      expect((await boxOf(send)).y - (await bottom(help))).toBeCloseTo(16, 0);
      expect((await boxOf(send)).height).toBeGreaterThanOrEqual(44);
      await shot(page, SHOTS, 'preview-390-pinned');
    });

    await box(panel).click();
    await test.step('typing: 16 under the reason, over the blocks that follow it', async () => {
      await expect(field(panel)).not.toHaveAttribute('data-pinned');
      const label = field(panel).getByText('Your reply');
      expect((await boxOf(label)).y - (await bottom(reason(panel)))).toBeCloseTo(16, 0);
      const about = panel.locator('[data-slot="preview-about"]');
      expect((await boxOf(about)).y).toBeGreaterThanOrEqual(await bottom(field(panel)));
      await expect(box(panel)).toBeFocused();
    });
    // One box throughout: what is typed next lands in it.
    await page.keyboard.type('SQLite, please');
    await expect(box(panel)).toHaveValue('SQLite, please');
    await shot(page, SHOTS, 'preview-390-typing');

    await panel.getByRole('heading', { name: 'Pick the store' }).click();
    await expect(field(panel)).toHaveAttribute('data-pinned');
    await expect(box(panel)).toHaveValue('SQLite, please');

    await panel.getByRole('button', { name: 'Reply and unblock' }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => fixture.status(id)).toBe('ready');
    await expect(page.getByText(`${id} is unblocked.`)).toBeVisible();
  });
});

test('typing moves no button beside the reply’s', async ({ page, pwaFixture: fixture }) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await withBlock(fixture, 'RPB', async (id) => {
    await test.step('in the preview', async () => {
      const panel = await openPreview(page, fixture, id);
      const buttons = [
        panel.getByRole('link', { name: `Open ${id}` }),
        footer(panel).getByRole('button'),
      ];
      const before = await edges(buttons);
      await box(panel).fill('SQLite');
      await expect(footer(panel).getByRole('button', { name: 'Reply and unblock' })).toBeVisible();
      expect(await edges(buttons)).toStrictEqual(before);
      await shot(page, SHOTS, 'preview-1280-typed');
    });

    for (const [name, width] of [
      ['a phone', 390],
      ['a desktop', 1280],
    ] as const) {
      await test.step(`in the focus queue on ${name}`, async () => {
        await page.setViewportSize({ height: 844, width });
        await page.goto(`${fixture.origin}/?mode=focus`);
        const card = page.getByRole('region', { name: 'Pick the store' });
        const actions = card.getByRole('group', { name: `Actions for ${id}` });
        const buttons = [
          actions.getByRole('button').first(),
          actions.getByRole('button', { name: 'Skip' }),
          actions.getByRole('link', { name: 'Open task page' }),
        ];
        await expect(card).toBeFocused();
        const before = await edges(buttons);
        await box(card).fill('SQLite');
        await expect(actions.getByRole('button', { name: 'Reply and unblock' })).toBeVisible();
        expect(await edges(buttons)).toStrictEqual(before);
        await shot(page, SHOTS, `queue-${String(width)}-typed`);
      });
    }
  });
});

test('a short window gives the body its least view before it pins the reply', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await withBlock(fixture, 'RPC', async (id) => {
    const panel = await openPreview(page, fixture, id);
    await expect(field(panel)).toHaveAttribute('data-pinned');
    await box(panel).fill('SQLite');
    await page.setViewportSize({ height: 400, width: 1280 });
    await expect(field(panel)).not.toHaveAttribute('data-pinned');
    await expect(box(panel)).toBeFocused();
    await expect(box(panel)).toBeInViewport({ ratio: 1 });
    await expect(footer(panel).getByRole('button', { name: 'Reply and unblock' })).toBeInViewport({
      ratio: 1,
    });
    await shot(page, SHOTS, 'preview-1280-short');
    await page.setViewportSize({ height: 900, width: 1280 });
    await expect(field(panel)).toHaveAttribute('data-pinned');
    await expect(box(panel)).toHaveValue('SQLite');
  });
});

test('a dropped write keeps the reply and the button’s focus, and the next press sends it', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await withBlock(fixture, 'RPD', async (id) => {
    const panel = await openPreview(page, fixture, id);
    const send = panel.getByRole('button', { name: 'Reply and unblock' });
    await box(panel).fill('SQLite');
    const dropped = await dropWrites(page, 1);
    await send.click();
    await expect.poll(dropped).toBe(1);
    await expect(send).toBeFocused();
    await expect(box(panel)).toHaveValue('SQLite');
    await send.click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => fixture.status(id)).toBe('ready');
  });
});

test('a reply to a block cleared elsewhere stays, in a preview that holds the focus', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await withBlock(fixture, 'RPE', async (id) => {
    const panel = await openPreview(page, fixture, id);
    await box(panel).fill('SQLite');
    await fixture.unblock(id);
    await panel.getByRole('button', { name: 'Reply and unblock' }).click();
    await expect(panel.getByText('so your reply was not sent')).toBeVisible();
    await expect(box(panel)).toHaveValue('SQLite');
    await expect(reason(panel)).toContainText('Which store should the first release use?');
    // Not on Discard, where a held key would drop the words.
    await expect(panel).toBeFocused();
    await shot(page, SHOTS, 'preview-1280-unsent');

    await panel.getByRole('button', { name: 'Discard reply' }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  });
});
