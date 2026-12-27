import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { boxOf, recordPath, shot, sideways } from './helpers';
import { test } from './pwa-worker';

/*
 * The focus queue in the console's type and target rules (DESIGN.md, Type and
 * Sizes; MMR-1012): a status word bright in sentence case with only its mark
 * hued, names in sans, button labels at 14 / 20, and every phone tap target
 * at least 44 × 44, while a long card keeps its actions in reach of the keyboard.
 */

test.use({ actionTimeout: 15_000 });

const SHOTS = process.env.FOCUS_QUEUE_SHOTS;

const LONG = Array.from(
  { length: 30 },
  (_, i) => `Paragraph ${String(i + 1)} of the context this decision turns on.`,
).join('\n\n');
const REASON = 'https://example.com/hold';

/**
 * Whether a press 21 past the middle of `link`'s box, above, below, left, and
 * right, lands on the link: a 44 × 44 target centred on it.
 */
const hitsAround = (link: Locator) =>
  link.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const hits = (px: number, py: number) => {
      const target = el.ownerDocument.elementFromPoint(px, py);
      return target !== null && el.contains(target);
    };
    return {
      above: hits(x, y - 21),
      below: hits(x, y + 21),
      left: hits(x - 21, y),
      right: hits(x + 21, y),
    };
  });

/** A text's computed voice: size, weight, case, family, and ink. */
const voiceOf = (text: Locator) =>
  text.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      color: style.color,
      family: style.fontFamily,
      size: style.fontSize,
      transform: style.textTransform,
      weight: style.fontWeight,
    };
  });

/** Whether `target` lies wholly inside the queue's scroller's visible box. */
const inView = (page: Page, target: Locator) =>
  target.evaluate((el) => {
    const main = el.closest('main');
    if (main === null) {
      return false;
    }
    const box = el.getBoundingClientRect();
    const view = main.getBoundingClientRect();
    return box.top >= view.top && box.bottom <= view.bottom;
  });

const card = (page: Page, title: string) => page.getByRole('region', { exact: true, name: title });

test('the focus queue reads in the console type and keeps 44 phone targets', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'FQT', name: 'Q', type: 'project' });
  const initiative = await fixture.create({ parent: 'FQT', title: 'A', type: 'initiative' });
  const blocked = await fixture.create({
    description: LONG,
    groomed: true,
    parent: initiative.id,
    title: 'Approve the long account review',
    type: 'task',
  });
  const asked = await fixture.create({
    description: LONG,
    parent: initiative.id,
    title: 'Name the long plugin',
    type: 'task',
  });
  await fixture.blockOnYou(blocked.id, REASON);
  await fixture.groom(asked.id, 'needs_answers', 'Which name?');
  try {
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: 844, width: 390 });
      await page.goto(`${fixture.origin}/?mode=focus`);
      const shown = card(page, 'Approve the long account review');
      await expect(shown).toBeVisible();
      const title = shown.getByRole('heading', { name: 'Approve the long account review' });

      await test.step(`${scheme}, 390: the status word is bright sentence case, its mark hued`, async () => {
        const word = shown.getByText('Blocked', { exact: true });
        const voice = await voiceOf(word);
        expect(voice).toMatchObject({ size: '13px', transform: 'none', weight: '600' });
        expect(voice.color).toBe((await voiceOf(title)).color);
        await expect(shown.locator('[data-slot="state-mark"]').first()).toHaveAttribute(
          'data-family',
          'red',
        );
        await expect(page.locator('main .microlabel')).toHaveCount(0);
      });

      await test.step(`${scheme}, 390: the trail names in sans, each a 44 target`, async () => {
        const path = shown.getByRole('navigation', { name: 'Path' });
        await expect(path.getByRole('link')).toHaveCount(2);
        for (const link of await path.getByRole('link').all()) {
          const voice = await voiceOf(link);
          await link.hover();
          expect((await voiceOf(link)).color).toBe(voice.color);
          expect(voice.family).not.toMatch(/mono/iu);
          expect(voice.size).toBe('13px');
          expect(await hitsAround(link)).toStrictEqual({
            above: true,
            below: true,
            left: true,
            right: true,
          });
        }
      });

      await test.step(`${scheme}, 390: Skip, Open task page, and Back are 44 tall`, async () => {
        const actions = shown.getByRole('group', { name: `Actions for ${blocked.id}` });
        for (const control of [
          actions.getByRole('button', { name: 'Skip' }),
          actions.getByRole('link', { name: 'Open task page' }),
        ]) {
          expect((await boxOf(control)).height).toBeGreaterThanOrEqual(44);
          expect(await voiceOf(control)).toMatchObject({ size: '14px', weight: '600' });
        }
        const back = page.getByRole('link', { name: '← Back to the list' });
        expect(await hitsAround(back)).toMatchObject({ above: true, below: true });
      });

      await test.step(`${scheme}, 390: a reason that is only a URL stays a 44 target`, async () => {
        const reason = shown.getByRole('link', { name: REASON });
        const box = await boxOf(reason);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      });

      await test.step(`${scheme}, 390: Up next leads with the question's mark and word`, async () => {
        const next = page.getByRole('region', { name: 'Up next' });
        const word = next.getByText('Question', { exact: true });
        expect((await voiceOf(word)).transform).toBe('none');
        await expect(next.getByText(asked.id, { exact: true })).toBeVisible();
      });
      await shot(page, SHOTS, `focus-queue-390-${scheme}`);
      await page.locator('main').evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await shot(page, SHOTS, `focus-queue-390-${scheme}-end`);
      await page.locator('main').evaluate((el) => {
        el.scrollTop = 0;
      });

      await page.setViewportSize({ height: 900, width: 1280 });
      await test.step(`${scheme}, 1280: buttons 36 tall with 14 labels; links keep their text boxes`, async () => {
        const actions = shown.getByRole('group', { name: `Actions for ${blocked.id}` });
        for (const control of [
          actions.getByRole('button', { name: 'Skip' }),
          actions.getByRole('link', { name: 'Open task page' }),
        ]) {
          expect((await boxOf(control)).height).toBe(36);
          expect((await voiceOf(control)).size).toBe('14px');
        }
        const project = shown.getByRole('navigation', { name: 'Path' }).getByRole('link').first();
        expect((await boxOf(project)).height).toBe(20);
        expect((await hitsAround(project)).above).toBe(false);
      });
      await shot(page, SHOTS, `focus-queue-1280-${scheme}`);
      await page.locator('main').evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await shot(page, SHOTS, `focus-queue-1280-${scheme}-end`);
      await page.locator('main').evaluate((el) => {
        el.scrollTop = 0;
      });
    }
  } finally {
    await fixture.unblock(blocked.id);
    await fixture.groom(asked.id, 'groomed');
  }
});

test('the keyboard skips a long task and opens the next, its actions in reach', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'FQK', name: 'Focus queue keys', type: 'project' });
  const initiative = await fixture.create({ parent: 'FQK', title: 'Plan', type: 'initiative' });
  const first = await fixture.create({
    description: LONG,
    groomed: true,
    parent: initiative.id,
    title: 'Skip this long block',
    type: 'task',
  });
  const second = await fixture.create({
    description: LONG,
    groomed: true,
    parent: initiative.id,
    title: 'Open this long block',
    type: 'task',
  });
  await fixture.blockOnYou(first.id, 'Approve the first account');
  await fixture.blockOnYou(second.id, 'Approve the second account');
  try {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}/?mode=focus`);
    // The queue's order is the Engine's; the test follows whichever block leads.
    const lead = page.getByRole('heading', { level: 2, name: /^(Skip|Open) this long block$/u });
    await expect(lead).toBeVisible();
    const leadTitle = (await lead.textContent()) ?? '';
    const otherTitle =
      leadTitle === 'Skip this long block' ? 'Open this long block' : 'Skip this long block';
    const other = leadTitle === 'Skip this long block' ? second : first;
    const shown = card(page, leadTitle);
    const skip = shown.getByRole('button', { name: 'Skip' });
    const open = shown.getByRole('link', { name: 'Open task page' });
    // The card takes the focus, so a held key clears no block; its actions follow the reply's box.
    await expect(shown).toBeFocused();
    await shown.getByRole('textbox', { name: /^Your reply/u }).focus();
    await page.keyboard.press('Tab');
    await expect(shown.getByRole('button', { name: 'Unblock' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(open).toBeFocused();
    expect(await inView(page, open)).toBe(true);
    await page.keyboard.press('Shift+Tab');
    await expect(skip).toBeFocused();
    expect(await inView(page, skip)).toBe(true);
    await page.keyboard.press('Enter');

    const next = card(page, otherTitle);
    await expect(next).toBeVisible();
    await expect(next).toBeFocused();
    await next.getByRole('button', { name: 'Skip' }).focus();
    await page.keyboard.press('Tab');
    const nextOpen = next.getByRole('link', { name: 'Open task page' });
    await expect(nextOpen).toBeFocused();
    expect(await inView(page, nextOpen)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${fixture.origin}${recordPath(other.id)}`);
  } finally {
    await fixture.unblock(first.id);
    await fixture.unblock(second.id);
  }
});

test('a card that turns from a block into a question takes the focus its button held, from its top', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'FQB', name: 'Focus queue both', type: 'project' });
  const initiative = await fixture.create({ parent: 'FQB', title: 'Plan', type: 'initiative' });
  const both = await fixture.create({
    description: LONG,
    parent: initiative.id,
    title: 'Blocked with a question',
    type: 'task',
  });
  await fixture.groom(both.id, 'needs_answers', 'Which name?');
  await fixture.blockOnYou(both.id, 'The account needs a second approval. '.repeat(60));
  try {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}/?mode=focus`);
    const shown = card(page, 'Blocked with a question');
    await expect(shown).toBeFocused();
    const unblock = shown.getByRole('button', { name: 'Unblock' });
    await unblock.focus();
    expect(await page.locator('main').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await expect(shown.getByText('Latest question')).toBeVisible();
    await expect(shown).toBeFocused();
    expect(await inView(page, shown.getByRole('heading', { level: 2 }))).toBe(true);
  } finally {
    await fixture.groom(both.id, 'groomed');
  }
});

/** A URL with nowhere to break, as a console or a build log prints one. */
const LONG_URL = `https://example.com/${'averylongsegment'.repeat(6)}`;

test('every card takes the focus itself, so Space scrolls it and acts on nothing', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'FQF', name: 'Focus queue focus', type: 'project' });
  const initiative = await fixture.create({ parent: 'FQF', title: 'Plan', type: 'initiative' });
  const phase = await fixture.create({ parent: initiative.id, title: 'Ship', type: 'phase' });
  const asked = await fixture.create({
    description: LONG,
    parent: phase.id,
    title: 'Name the long export',
    type: 'task',
  });
  const member = await fixture.create({
    groomed: true,
    parent: phase.id,
    title: 'Write the export',
    type: 'task',
  });
  const run = await fixture.delivery({
    agreement: 'Ship the export',
    phase: phase.id,
    tasks: [member.id],
    title: 'The export run',
  });
  await fixture.groom(asked.id, 'needs_answers', 'Which name?');
  await fixture.stopDelivery({
    id: run.id,
    on: 'you',
    reason: 'The vendor asks for a signature first. '.repeat(60),
  });
  try {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}/?mode=focus`);
    const main = page.locator('main');
    const scrolled = () => main.evaluate((el) => el.scrollTop);
    // The queue's order is the Engine's; the test follows whichever card leads.
    const names = ['Name the long export', 'The export run'];
    const shown = page.getByRole('region', { name: /^(Name the long export|The export run)$/u });
    const seen = new Set<string>();
    for (const position of [1, 2]) {
      await expect(page.getByText(`${String(position)} of 2`)).toBeVisible();
      await expect(shown).toBeFocused();
      expect(await scrolled()).toBe(0);
      for (const name of names) {
        if ((await card(page, name).count()) === 1) {
          seen.add(name);
        }
      }
      await page.keyboard.press('Enter');
      // A task's description is a read of its own: until it lands, the card fits and Space has nothing to scroll.
      await expect
        .poll(() => main.evaluate((el) => el.scrollHeight - el.clientHeight))
        .toBeGreaterThan(0);
      // Space scrolls over several frames, and a card opened before it ends is carried down with it.
      // The handle comes back once the listener is on, so no scroll can end unheard.
      const scroll = await main.evaluateHandle((el) => ({
        ended: new Promise<void>((resolve) => {
          el.addEventListener('scrollend', () => resolve(), { once: true });
        }),
      }));
      await page.keyboard.press('Space');
      await expect.poll(scrolled).toBeGreaterThan(0);
      await scroll.evaluate(({ ended }) => ended);
      await expect(page).toHaveURL(`${fixture.origin}/?mode=focus`);
      await expect(shown).toBeFocused();
      if (position === 1) {
        await shown.getByRole('button', { name: 'Skip' }).press('Enter');
      }
    }
    expect(seen).toStrictEqual(new Set(names));
  } finally {
    await fixture.groom(asked.id, 'groomed');
    await fixture.resumeDelivery(run.id);
  }
});

test('a long URL inside a sentence wraps in the card and on the task’s own page on a phone', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'FQU', name: 'Focus queue links', type: 'project' });
  const initiative = await fixture.create({ parent: 'FQU', title: 'Plan', type: 'initiative' });
  const blocked = await fixture.create({
    groomed: true,
    parent: initiative.id,
    title: 'Approve the linked account',
    type: 'task',
  });
  const asked = await fixture.create({
    parent: initiative.id,
    title: 'Name the linked plugin',
    type: 'task',
  });
  await fixture.blockOnYou(blocked.id, `Please read ${LONG_URL} before you answer`);
  await fixture.groom(asked.id, 'needs_answers', `Which name, per ${LONG_URL} here?`);
  try {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}/?mode=focus`);
    const main = page.locator('main');
    const over = () => main.evaluate((el) => el.scrollWidth - el.clientWidth);
    const shown = card(page, 'Approve the linked account');
    await expect(shown.getByRole('link', { name: LONG_URL })).toBeVisible();
    expect(await over()).toBe(0);
    await shot(page, SHOTS, 'focus-queue-inline-url-390');
    await shown.getByRole('button', { name: 'Skip' }).click();
    await expect(card(page, 'Name the linked plugin').getByText(LONG_URL)).toBeVisible();
    expect(await over()).toBe(0);

    await page.goto(`${fixture.origin}${recordPath(blocked.id)}`);
    await expect(main.getByRole('link', { name: LONG_URL })).toBeVisible();
    expect(await sideways(page)).toBe(0);
  } finally {
    await fixture.unblock(blocked.id);
    await fixture.groom(asked.id, 'groomed');
  }
});
