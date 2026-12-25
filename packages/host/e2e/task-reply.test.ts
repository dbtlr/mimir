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

/** Wait until a press where the last one landed is a new press, not a double press's second. */
const pastDoublePress = (page: Page) => page.waitForTimeout(600);
/** Sixteen window heights about `middle`. */
const around = (middle: number) => Array.from({ length: 16 }, (_, i) => middle - 8 + i);

/**
 * Press twice at `target`, as a double click does, once `between` has shown.
 * The page's clock, which the test installs, stands still from the first press
 * and moves only a little until the second, so the two stay one double press
 * however long the write takes.
 */
const pressTwice = async (page: Page, target: Locator, between: Locator) => {
  const { height, width, x, y } = await boxOf(target);
  // From the page's own clock, which an earlier double press left ahead of this process's.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  // The answer is drawn on the page's timers: 5 s of these steps move its clock under 400 ms.
  await expect
    .poll(
      async () => {
        await page.clock.runFor(4);
        return between.isVisible();
      },
      { intervals: [50] },
    )
    .toBe(true);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.clock.resume();
};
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
      const { height, width, x, y } = await boxOf(button);
      return { height, width, x, y };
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

    await test.step('in the preview at 320, where the longer label wraps', async () => {
      await page.setViewportSize({ height: 700, width: 320 });
      const panel = await openPreview(page, fixture, id);
      const buttons = [
        panel.getByRole('link', { name: `Open ${id}` }),
        footer(panel).getByRole('button'),
      ];
      const before = await edges(buttons);
      await box(panel).fill('SQLite');
      await expect(footer(panel).getByRole('button', { name: 'Reply and unblock' })).toBeVisible();
      expect(await edges(buttons)).toStrictEqual(before);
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

test('no window height sends the reply back and forth between its two places', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await withBlock(fixture, 'RPF', async (id) => {
    /** How often the field changes place at each height, and the heights it pins at. */
    const sweep = async (panel: Locator, width: number, heights: readonly number[]) => {
      const pinned: boolean[] = [];
      for (const height of heights) {
        await page.setViewportSize({ height, width });
        // Two frames settle one change; a field that never settles changes on every frame.
        const changes = await field(panel).evaluate(
          (el) =>
            new Promise<number>((resolve) => {
              let seen = 0;
              const observer = new MutationObserver((records) => {
                seen += records.length;
              });
              observer.observe(el, { attributeFilter: ['data-pinned'] });
              setTimeout(() => {
                observer.disconnect();
                resolve(seen);
              }, 120);
            }),
        );
        expect(changes, `changes at ${String(height)}`).toBeLessThanOrEqual(1);
        pinned.push((await field(panel).getAttribute('data-pinned')) !== null);
      }
      // The sweep crosses the height where the field moves.
      expect(new Set(pinned).size).toBe(2);
    };
    const phone = await openPreview(page, fixture, id);
    await sweep(phone, 390, around(440));
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(`${fixture.origin}/p/RPF/tasks`);
    await page.getByRole('button', { exact: true, name: 'Pick the store' }).click();
    const inspector = page.getByRole('complementary', { name: 'Pick the store' });
    await expect(inspector.getByText('Paragraph 1 of what')).toBeAttached();
    await sweep(inspector, 1280, around(578));
  });
});

test('a double press clears one task in the queue, and discards nothing in the preview', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await withBlock(fixture, 'RPG', async (first) => {
    await withBlock(fixture, 'RPH', async (second) => {
      await page.clock.install();
      await page.goto(`${fixture.origin}/?mode=focus`);
      const actions = page.getByRole('group', { name: /^Actions for RP[GH]-\d+$/u });
      await expect(actions).toBeVisible();
      const lead =
        (await actions.getAttribute('aria-label'))?.endsWith(first) === true ? first : second;
      const next = lead === first ? second : first;
      await pressTwice(
        page,
        actions.getByRole('button', { name: 'Unblock' }),
        page.getByRole('group', { name: `Actions for ${next}` }),
      );
      await expect.poll(() => fixture.status(lead)).toBe('ready');
      await expect(page.getByRole('group', { name: `Actions for ${next}` })).toBeVisible();
      expect(await fixture.status(next)).toBe('blocked');

      const panel = await openPreview(page, fixture, next);
      await box(panel).fill('SQLite');
      await fixture.unblock(next);
      await pressTwice(
        page,
        panel.getByRole('button', { name: 'Reply and unblock' }),
        panel.getByRole('button', { name: 'Discard reply' }),
      );
      await expect(box(panel)).toHaveValue('SQLite');

      // A later press on Discard is meant, and can be undone.
      await pastDoublePress(page);
      await panel.getByRole('button', { name: 'Discard reply' }).click();
      await expect(panel).toHaveCount(0);
      await page.getByRole('button', { name: 'Undo' }).click();
      await page.goto(`${fixture.origin}/needs-you`);
    });
  });
});

test('a reply never clears a request it does not answer', async ({ page, pwaFixture: fixture }) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await withBlock(fixture, 'RPI', async (id) => {
    await page.clock.install();
    const panel = await openPreview(page, fixture, id);
    await box(panel).fill('Yes, SQLite');
    await fixture.unblock(id);
    await fixture.blockOnYou(id, 'May I drop the production table?');
    await panel.getByRole('button', { name: 'Reply and unblock' }).click();
    await expect(
      page.getByText(`${id} now waits on something new, so nothing was sent.`),
    ).toBeVisible();
    expect(await fixture.status(id)).toBe('blocked');
    // The words stay with the request they answer, over the new one until they are discarded.
    await expect(reason(panel)).toContainText('Was blocked on you. Which store');
    await expect(box(panel)).toHaveValue('Yes, SQLite');
    await pastDoublePress(page);
    // Unblock for the new request takes Discard's place, and a double press must not reach it.
    await pressTwice(
      page,
      panel.getByRole('button', { name: 'Discard reply' }),
      footer(panel).getByRole('button', { name: 'Unblock' }),
    );
    await expect(reason(panel)).toContainText('May I drop the production table?');
    await expect(box(panel)).toHaveValue('');
    expect(await fixture.status(id)).toBe('blocked');
  });
});

test('a reply from the inspector leaves focus on More, and unsent words keep it open', async ({
  page,
  pwaFixture: fixture,
}) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  await withBlock(fixture, 'RPJ', async (id) => {
    const inspect = async (path: string) => {
      await page.goto(`${fixture.origin}${path}`);
      await page.getByRole('button', { exact: true, name: 'Pick the store' }).click();
      return page.getByRole('complementary', { name: 'Pick the store' });
    };
    const inspector = await inspect('/p/RPJ/tasks');
    await box(inspector).fill('SQLite');
    await inspector.getByRole('button', { name: 'Reply and unblock' }).click();
    await expect(inspector.getByRole('button', { name: 'Start' })).toBeVisible();
    await expect(inspector.getByRole('button', { name: `More actions for ${id}` })).toBeFocused();

    // From a list of blocked tasks, which the task leaves with its block.
    await fixture.blockOnYou(id, REASON);
    const blocked = await inspect('/p/RPJ/tasks?status=blocked');
    await box(blocked).fill('Oslo');
    await fixture.unblock(id);
    await expect(page.getByText('No tasks match.')).toBeVisible({ timeout: 30_000 });
    await expect(blocked.getByText('cleared without your reply')).toBeVisible();
    await expect(box(blocked)).toHaveValue('Oslo');
    await expect(blocked.getByRole('button', { name: 'Start' })).toBeVisible();
    await shot(page, SHOTS, 'inspector-1280-kept');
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
    await pastDoublePress(page);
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
    await expect(panel.getByText('cleared without your reply')).toBeVisible();
    await expect(box(panel)).toHaveValue('SQLite');
    await expect(reason(panel)).toContainText('Which store should the first release use?');
    // Not on Discard, where a held key would drop the words.
    await expect(panel).toBeFocused();
    await shot(page, SHOTS, 'preview-1280-unsent');
    await pastDoublePress(page);

    await panel.getByRole('button', { name: 'Discard reply' }).click();
    await expect(panel).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
  });
});
