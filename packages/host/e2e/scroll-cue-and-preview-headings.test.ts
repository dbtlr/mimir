import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { boxOf } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * The pinned header's scroll cue (MMR-938) and a preview's description
 * headings (MMR-943), in Chromium, which computes the colours and type jsdom
 * cannot. Once a body has scrolled, its pinned head's closing hairline steps
 * from `line` to `ink-ghost` in dark and `line-bright` in light; the
 * switcher's search box has no hairline at rest, so its rule shows only while
 * the list is scrolled, 8 below the box. A preview's description headings
 * read at the text they head, 14 / 23, 600, under the 17 / 600 title.
 */

test.use({ actionTimeout: 15_000 });

const SCHEMES = ['dark', 'light'] as const;

/** The step each theme takes once scrolled (DESIGN.md, Sheets). */
const STEPPED: Record<(typeof SCHEMES)[number], string> = {
  dark: 'ink-ghost',
  light: 'line-bright',
};

/** A Meridian colour token as the page computes it for a border, so it compares with a computed edge. */
const tokenColor = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.borderBottom = `1px solid var(--color-${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).borderBottomColor;
    probe.remove();
    return color;
  }, token);

const ruleOf = (head: Locator) =>
  head.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      color: style.borderBottomColor,
      shadow: style.boxShadow,
      width: style.borderBottomWidth,
    };
  });

/** A block's computed size and line height. */
const typeOf = (target: Locator) =>
  target.evaluate((el) => {
    const style = getComputedStyle(el);
    return { lineHeight: style.lineHeight, size: style.fontSize };
  });

/** Turns the wheel over `target`, as a person scrolling it would. */
async function wheelOver(page: Page, target: Locator, deltaY: number) {
  const box = await boxOf(target);
  await page.mouse.move(box.left + box.width / 2, box.top + Math.min(box.height / 2, 120));
  await page.mouse.wheel(0, deltaY);
}

async function seedDescribedTask(fixture: PwaFixture, key: string) {
  await fixture.create({ key, name: 'Scroll cue', type: 'project' });
  const work = await fixture.create({ parent: key, title: 'Cues', type: 'initiative' });
  const title = 'Cache the home feed locally';
  const { id } = await fixture.create({
    description: [
      'Read the last good home feed from disk before the network answers.',
      '# Acceptance',
      ...Array.from(
        { length: 24 },
        (_, n) => `- A cold start with no network shows feed ${String(n + 1)}.`,
      ),
      '#### Out of scope',
      'Images stay on the network; only the feed’s text is cached.',
    ].join('\n\n'),
    parent: work.id,
    title,
    type: 'task',
  });
  await fixture.move('start', id);
  return { id, title };
}

test('the inspector’s scrolled header steps its hairline and its description headings read at 14 / 600 under the title, in both themes', async ({
  page,
  pwaFixture: fixture,
}) => {
  const { title } = await seedDescribedTask(fixture, 'SCI');
  await page.setViewportSize({ height: 800, width: 1440 });
  try {
    for (const scheme of SCHEMES) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${fixture.origin}/p/SCI/tasks`);
      const list = page.getByRole('region', { name: 'Tasks' });
      await list.getByRole('button', { exact: true, name: title }).click();
      const panel = list.getByRole('complementary', { name: title });
      await expect(panel).toBeVisible();
      const header = panel.locator('[data-slot="preview-scroller"] header').first();
      const line = await tokenColor(page, 'line');
      const stepped = await tokenColor(page, STEPPED[scheme]);
      expect(stepped, scheme).not.toBe(line);

      // As it opens the header closes on `line` with no shadow.
      const atRest = { color: line, shadow: 'none', width: '1px' };
      expect(await ruleOf(header), scheme).toStrictEqual(atRest);

      await panel.getByRole('button', { name: 'Show the full description' }).click();

      // Every heading level reads at the text it heads, below the title.
      const titleSize = await panel
        .getByRole('heading', { exact: true, name: title })
        .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
      for (const name of ['Acceptance', 'Out of scope']) {
        const heading = await panel.getByRole('heading', { exact: true, name }).evaluate((el) => {
          const style = getComputedStyle(el);
          return { lineHeight: style.lineHeight, size: style.fontSize, weight: style.fontWeight };
        });
        expect(heading, `${scheme} ${name}`).toStrictEqual({
          lineHeight: '23px',
          size: '14px',
          weight: '600',
        });
        expect(Number.parseFloat(heading.size), `${scheme} ${name}`).toBeLessThan(titleSize);
      }

      // Back at the top the header closes on `line` with no shadow again: the press scrolled the
      // body to reach the button.
      await wheelOver(page, panel.locator('[data-slot="preview-body"]'), -2000);
      await expect(header, scheme).not.toHaveAttribute('data-scrolled');
      await expect.poll(async () => ruleOf(header), scheme).toStrictEqual(atRest);

      await wheelOver(page, panel.locator('[data-slot="preview-body"]'), 300);
      await expect(header, scheme).toHaveAttribute('data-scrolled', '');
      await expect.poll(async () => (await ruleOf(header)).color, scheme).toBe(stepped);
      expect((await ruleOf(header)).shadow, scheme).not.toBe('none');

      // Back at the top the cue goes.
      await wheelOver(page, panel.locator('[data-slot="preview-body"]'), -2000);
      await expect(header, scheme).not.toHaveAttribute('data-scrolled');
      await expect.poll(async () => (await ruleOf(header)).color, scheme).toBe(line);
    }
  } finally {
    await page.emulateMedia({ colorScheme: 'dark' });
  }
});

test('the switcher’s rule shows only once its list scrolls, 8 below the search box, in both themes', async ({
  page,
  pwaFixture: fixture,
}) => {
  // Enough projects that the switcher's list scrolls, however few the other suites filed.
  const keys = Array.from({ length: 20 }, (_, n) => `SW${String.fromCodePoint(65 + n)}`);
  for (const key of keys) {
    await fixture.create({ key, name: `Switcher ${key}`, type: 'project' });
  }
  await page.setViewportSize({ height: 800, width: 1280 });
  try {
    for (const scheme of SCHEMES) {
      await page.emulateMedia({ colorScheme: scheme });
      // A project's switcher opens scrolled to reveal that project, wherever its activity puts it;
      // Home's opens on All projects, its first row, so its list starts at its top.
      await page.goto(fixture.origin);
      await page.getByRole('button', { name: /^All projects/ }).click();
      const search = page.getByRole('combobox', { name: 'Find a project' });
      await expect(search).toBeFocused();
      const head = page.locator('[data-slot="switcher-head"]');
      const list = page.getByRole('listbox', { name: 'Projects' });
      const stepped = await tokenColor(page, STEPPED[scheme]);
      expect(await list.evaluate((el) => el.parentElement?.scrollTop), scheme).toBe(0);

      // At rest the head shows no rule and no shadow.
      expect(await ruleOf(head), scheme).toStrictEqual({
        color: 'rgba(0, 0, 0, 0)',
        shadow: 'none',
        width: '1px',
      });

      await wheelOver(page, list, 200);
      await expect(head, scheme).toHaveAttribute('data-scrolled', '');
      await expect.poll(async () => (await ruleOf(head)).color, scheme).toBe(stepped);
      expect((await ruleOf(head)).shadow, scheme).not.toBe('none');
      // The rule sits 8 below the search box, so it never doubles the box's own edge.
      const rule = (await boxOf(head)).bottom - 1;
      expect(rule - (await boxOf(search)).bottom, scheme).toBeCloseTo(8, 0);

      await page.keyboard.press('Escape');
      await expect(search).toHaveCount(0);
    }
  } finally {
    await page.emulateMedia({ colorScheme: 'dark' });
  }
});

test('a preview keeps a heading-led lead paragraph, and only a paragraph, at 16 / 25 and every code block at the Work tab’s 12 / 20', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'SCB', name: 'Preview blocks', type: 'project' });
  const work = await fixture.create({ parent: 'SCB', title: 'Blocks', type: 'initiative' });
  const led = await fixture.create({
    // A footnote shows the description whole, so it leads with nothing above it.
    description: [
      '# Context',
      'The first paragraph of the whole description.[^1]',
      'A second paragraph after it.',
      '[^1]: A footnote.',
    ].join('\n\n'),
    parent: work.id,
    title: 'Whole led by a heading',
    type: 'task',
  });
  const listed = await fixture.create({
    description: ['# Context', '- A first item.[^1]', '- A second item.', '[^1]: A footnote.'].join(
      '\n\n',
    ),
    parent: work.id,
    title: 'Whole led by a heading and a list',
    type: 'task',
  });
  const coded = await fixture.create({
    description: [
      'Opening paragraph.',
      '```\ncode alpha\nline two\nline three\n```',
      'A middle paragraph.',
      '```\ncode beta\nline two\nline three\n```',
    ].join('\n\n'),
    parent: work.id,
    title: 'Split with code blocks',
    type: 'task',
  });
  await fixture.move('start', led.id);
  await fixture.move('start', listed.id);
  await fixture.move('start', coded.id);
  await page.setViewportSize({ height: 900, width: 1440 });
  await page.goto(`${fixture.origin}/p/SCB/tasks`);
  const list = page.getByRole('region', { name: 'Tasks' });
  // The paragraph under a leading heading is the lead, 16 / 25; only what follows it drops to 14 / 23.
  await list.getByRole('button', { exact: true, name: 'Whole led by a heading' }).click();
  const ledPanel = list.getByRole('complementary', { name: 'Whole led by a heading' });
  await expect(ledPanel).toBeVisible();
  const first = ledPanel.locator('p', { hasText: 'The first paragraph of the whole description.' });
  const second = ledPanel.locator('p', { hasText: 'A second paragraph after it.' });
  expect(await typeOf(first)).toStrictEqual({ lineHeight: '25px', size: '16px' });
  expect(await typeOf(second)).toStrictEqual({ lineHeight: '23px', size: '14px' });

  // A lead is a paragraph: a list under a leading heading is the rest's 14 / 23.
  await list
    .getByRole('button', { exact: true, name: 'Whole led by a heading and a list' })
    .click();
  const listedPanel = list.getByRole('complementary', {
    name: 'Whole led by a heading and a list',
  });
  await expect(listedPanel).toBeVisible();
  const items = listedPanel.locator('li', { hasText: /item/ });
  await expect(items).toHaveCount(2);
  expect(await typeOf(items.nth(0))).toStrictEqual({ lineHeight: '23px', size: '14px' });
  expect(await typeOf(items.nth(1))).toStrictEqual({ lineHeight: '23px', size: '14px' });

  // Every code block keeps the Work tab's 12 / 20, the first of the rest and any after it alike.
  await list.getByRole('button', { exact: true, name: 'Split with code blocks' }).click();
  const codedPanel = list.getByRole('complementary', { name: 'Split with code blocks' });
  await expect(codedPanel).toBeVisible();
  await codedPanel.getByRole('button', { name: 'Show the full description' }).click();
  const blocks = codedPanel.locator('pre');
  await expect(blocks).toHaveCount(2);
  expect(await typeOf(blocks.nth(0))).toStrictEqual({ lineHeight: '20px', size: '12px' });
  expect(await typeOf(blocks.nth(1))).toStrictEqual({ lineHeight: '20px', size: '12px' });
});
