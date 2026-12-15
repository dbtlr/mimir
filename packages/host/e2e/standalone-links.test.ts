import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { boxOf, recordPath, shot } from './helpers';
import { test } from './pwa-worker';

/*
 * A link that is the whole of its paragraph, list item, or table cell is not
 * inline, so on a phone it is a 44 × 44 target; a link inside a sentence keeps
 * its inline text box and its line's height (DESIGN.md, Sizes; MMR-1007). A
 * reason that is only a URL is the same standalone link.
 */

test.use({ actionTimeout: 15_000 });

const SHOTS = process.env.STANDALONE_LINK_SHOTS;

const LONG_URL = 'https://example.com/design/notes/for/the/standalone/link/that/wraps/on/a/phone';
const DESCRIPTION = [
  '[Design notes](https://example.com/design)',
  '',
  'Read the [style guide](https://example.com/style) first.',
  '',
  '- [Go](https://example.com/go)',
  '- [Second link](https://example.com/two)',
  '',
  '| Source | Link |',
  '| --- | --- |',
  '| Spec | [Spec](https://example.com/spec) |',
  '',
  LONG_URL,
].join('\n');
const REASON = 'https://example.com/hold';

/** The Work tab's description, not a clamped preview of it. */
const description = (page: Page) => page.locator('article:not([data-clamped])').first();

/** Each measured box by name, written beside the screenshots when a run asks for them. */
const measured: Record<string, { height: number; width: number }> = {};

async function measure(name: string, link: Locator) {
  const box = await boxOf(link);
  measured[name] = { height: box.height, width: box.width };
  return box;
}

async function expectTarget(name: string, link: Locator) {
  const box = await measure(name, link);
  expect(box.height, 'a standalone link is at least 44 tall').toBeGreaterThanOrEqual(44);
  expect(box.width, 'a standalone link is at least 44 wide').toBeGreaterThanOrEqual(44);
  return box;
}

test('a standalone link is a 44 target on a phone, and a sentence link stays inline', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'SLK', name: 'Standalone links', type: 'project' });
  const initiative = await fixture.create({ parent: 'SLK', title: 'Plan', type: 'initiative' });
  const task = await fixture.create({
    description: DESCRIPTION,
    parent: initiative.id,
    title: 'Linked notes',
    type: 'task',
  });
  await fixture.blockOnYou(task.id, REASON);
  try {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto(`${fixture.origin}${recordPath(task.id)}`);
    const body = description(page);
    await expect(body.getByRole('link', { name: 'Design notes' })).toBeVisible();

    await test.step('paragraph, list item, table cell, and wrapping links are 44 targets', async () => {
      await expectTarget('paragraph', body.getByRole('link', { name: 'Design notes' }));
      await expectTarget('table cell', body.getByRole('link', { exact: true, name: 'Spec' }));
      const wrapping = await expectTarget('wrapping', body.getByRole('link', { name: LONG_URL }));
      expect(wrapping.height, 'the long link wraps onto a second line').toBeGreaterThan(44);
      expect(wrapping.right).toBeLessThanOrEqual(390);
    });

    await test.step('adjacent list links keep apart', async () => {
      const first = await expectTarget(
        'list item',
        body.getByRole('link', { exact: true, name: 'Go' }),
      );
      const second = await expectTarget(
        'next list item',
        body.getByRole('link', { name: 'Second link' }),
      );
      expect(second.top).toBeGreaterThanOrEqual(first.bottom);
    });

    await test.step('a sentence link keeps its inline box and its line height', async () => {
      const link = body.getByRole('link', { name: 'style guide' });
      const box = await measure('sentence', link);
      expect(box.height).toBeLessThan(30);
      const line = await link.evaluate((el) => {
        const paragraph = el.closest('p');
        return paragraph === null
          ? { height: 0, lineHeight: -1 }
          : {
              height: paragraph.getBoundingClientRect().height,
              lineHeight: Number.parseFloat(getComputedStyle(paragraph).lineHeight),
            };
      });
      expect(line.height).toBe(line.lineHeight);
    });

    await test.step("a hold's reason that is only a URL is a 44 target", async () => {
      await expectTarget('reason', page.getByRole('link', { name: REASON }));
    });

    await shot(page, SHOTS, 'standalone-links-390-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await shot(page, SHOTS, 'standalone-links-390-light');

    await test.step('on a desktop the links keep their text boxes', async () => {
      await page.setViewportSize({ height: 900, width: 1280 });
      const box = await measure(
        'paragraph at 1280',
        body.getByRole('link', { name: 'Design notes' }),
      );
      expect(box.height).toBeLessThan(30);
      await shot(page, SHOTS, 'standalone-links-1280-light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await shot(page, SHOTS, 'standalone-links-1280-dark');
    });
    if (SHOTS !== undefined) {
      await writeFile(join(SHOTS, 'measurements.json'), `${JSON.stringify(measured, null, 2)}\n`);
    }
  } finally {
    await fixture.unblock(task.id);
  }
});

/** The vertical middle of `link`'s first line of text. */
const firstLineMiddle = (link: Locator) =>
  link.evaluate((el) => {
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(el);
    const [first] = range.getClientRects();
    return first === undefined ? Number.NaN : (first.top + first.bottom) / 2;
  });

/** The vertical middle of the marker the browser draws for the list item that holds `link`. */
async function markerMiddle(page: Page, link: Locator): Promise<number> {
  await link.evaluate((el) => el.closest('li')?.setAttribute('data-marker-probe', ''));
  const cdp = await page.context().newCDPSession(page);
  try {
    type DomNode = {
      nodeId: number;
      pseudoType?: string;
      pseudoElements?: DomNode[];
      children?: DomNode[];
    };
    const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as {
      root: DomNode;
    };
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '[data-marker-probe]',
    });
    const find = (node: DomNode): DomNode | undefined =>
      node.nodeId === nodeId ? node : node.children?.map(find).find((hit) => hit !== undefined);
    const marker = find(root)?.pseudoElements?.find((pseudo) => pseudo.pseudoType === 'marker');
    if (marker === undefined) {
      throw new Error('the list item draws no marker');
    }
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId: marker.nodeId });
    const ys = model.content.filter((_, i) => i % 2 === 1);
    return (Math.min(...ys) + Math.max(...ys)) / 2;
  } finally {
    await link.evaluate((el) => el.closest('li')?.removeAttribute('data-marker-probe'));
    await cdp.detach();
  }
}

test('a wrapped standalone link keeps its marker and its row on its first line, and a tight parent item is a target', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'SLW', name: 'Standalone wraps', type: 'project' });
  const initiative = await fixture.create({ parent: 'SLW', title: 'Plan', type: 'initiative' });
  const task = await fixture.create({
    description: [
      `- ${LONG_URL}`,
      '- [Short](https://example.com/short)',
      '',
      '| State | Link |',
      '| --- | --- |',
      `| Wrapped | ${LONG_URL}/cell |`,
      '',
      '- [Tight parent](https://example.com/tp)',
      '  - [Tight child](https://example.com/tc)',
    ].join('\n'),
    parent: initiative.id,
    title: 'Wrapped links',
    type: 'task',
  });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto(`${fixture.origin}${recordPath(task.id)}`);
  const body = description(page);
  const listed = body.getByRole('link', { exact: true, name: LONG_URL });
  await expect(listed).toBeVisible();

  await test.step("a wrapped list link's marker sits beside its first line", async () => {
    expect((await boxOf(listed)).height, 'the link wraps').toBeGreaterThan(44);
    const marker = await markerMiddle(page, listed);
    expect(Math.abs(marker - (await firstLineMiddle(listed)))).toBeLessThanOrEqual(3);
  });

  await test.step("a wrapped cell link's row neighbour sits on its first line", async () => {
    const cell = body.getByRole('link', { name: `${LONG_URL}/cell` });
    expect((await boxOf(cell)).height, 'the link wraps').toBeGreaterThan(44);
    const neighbour = await body.getByRole('cell', { name: 'Wrapped' }).evaluate((el) => {
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      const [first] = range.getClientRects();
      return first === undefined ? Number.NaN : (first.top + first.bottom) / 2;
    });
    expect(Math.abs(neighbour - (await firstLineMiddle(cell)))).toBeLessThanOrEqual(3);
  });

  await test.step('a tight item that is one link over its nested list is a 44 target', async () => {
    const parent = await expectTarget(
      'tight parent',
      body.getByRole('link', { name: 'Tight parent' }),
    );
    const child = await expectTarget(
      'tight child',
      body.getByRole('link', { name: 'Tight child' }),
    );
    expect(child.top).toBeGreaterThanOrEqual(parent.bottom);
  });
  await shot(page, SHOTS, 'standalone-wraps-390-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, SHOTS, 'standalone-wraps-390-light');
});

/** A clamped body's verdict, read without scrolling it. */
const clampState = (article: Locator) =>
  article.evaluate((el) => ({
    clientHeight: el.clientHeight,
    overflowing: el.getAttribute('data-overflowing') === 'true',
    scrollTop: el.scrollTop,
  }));

/**
 * Whether `link`, inside the clamped `article`, shows whole and takes a tap
 * at its top and its bottom pixel. The page scroller, never the article,
 * brings it into view.
 */
async function wholeTarget(page: Page, article: Locator, link: Locator) {
  await link.evaluate((el) => {
    const scroller = el.closest('[data-testid="record-scroll"]');
    if (scroller !== null) {
      scroller.scrollTop +=
        el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 80;
    }
  });
  const clip = await boxOf(article);
  return link.evaluate((el, articleBottom) => {
    const box = el.getBoundingClientRect();
    const x = box.left + Math.min(box.width / 2, 20);
    const hits = (y: number) => {
      const target = el.ownerDocument.elementFromPoint(x, y);
      return target !== null && el.contains(target);
    };
    return {
      bottomHit: hits(box.bottom - 1),
      height: box.height,
      topHit: hits(box.top + 1),
      visible: Math.min(box.bottom, articleBottom) - box.top,
    };
  }, clip.bottom);
}

const ELEVEN = Array.from({ length: 11 }, (_, i) => `Note line ${String(i + 1)}`).join('\n');

test("a standalone link on a clamp's last line shows whole and folds the body only when more follows", async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'SLC', name: 'Standalone clamps', type: 'project' });
  const initiative = await fixture.create({ parent: 'SLC', title: 'Plan', type: 'initiative' });
  const preview = async (title: string, note: string) => {
    const task = await fixture.create({ parent: initiative.id, title, type: 'task' });
    await fixture.startWith(task.id, { harness: 'claude-code', session: title });
    await fixture.annotate(task.id, note);
    return task.id;
  };
  const exactThree = await preview(
    'Three exact',
    'First status line\nSecond status line\n\n[Third exact link](https://example.com/c3e)',
  );
  const overThree = await preview(
    'Three over',
    `First status line\n\n${LONG_URL}\n\nFourth line hidden`,
  );
  const notes = await fixture.create({ parent: initiative.id, title: 'Twelve', type: 'task' });
  await fixture.annotate(
    notes.id,
    `${ELEVEN}\n\n[**Twelfth** exact \`link\`](https://example.com/c12e)`,
  );
  await fixture.annotate(
    notes.id,
    `${ELEVEN}\n\n[Twelfth over link](https://example.com/c12o)\n\nThirteenth line hidden`,
  );
  await fixture.annotate(
    notes.id,
    `${ELEVEN.split('\n').slice(0, 10).join('\n')}\n\n${LONG_URL}\n\nThirteenth line hidden`,
  );
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ height: 844, width: 390 });

  const banner = page.locator('article[data-clamped="3"]').first();
  for (const [id, name, overflowing] of [
    [exactThree, 'Third exact link', false],
    [overThree, LONG_URL, true],
  ] as const) {
    await test.step(`the 3-line preview: ${name}`, async () => {
      await page.goto(`${fixture.origin}${recordPath(id)}`);
      const link = banner.getByRole('link', { name });
      await expect(link).toBeAttached();
      await expect.poll(async () => (await clampState(banner)).overflowing).toBe(overflowing);
      const target = await wholeTarget(page, banner, link);
      expect(target).toMatchObject({ bottomHit: true, topHit: true });
      expect(target.visible).toBeGreaterThanOrEqual(target.height - 0.5);
      expect((await clampState(banner)).scrollTop).toBe(0);
      await shot(page, SHOTS, `standalone-clamp3-${overflowing ? 'over' : 'exact'}-390-dark`);
    });
  }

  await page.goto(`${fixture.origin}${recordPath(notes.id)}`);
  await page.getByRole('tab', { name: /Timeline/ }).click();
  const note = (name: string) =>
    page.locator('li', { has: page.getByRole('link', { name }) }).last();
  for (const [name, more] of [
    ['Twelfth exact link', undefined],
    ['Twelfth over link', 'Show all 13 lines'],
    [LONG_URL, 'Show all 13 lines'],
  ] as const) {
    await test.step(`the 12-line note: ${name}`, async () => {
      const card = note(name);
      const article = card.locator('article[data-clamped="12"]');
      const link = article.getByRole('link', { name });
      await expect(link).toBeAttached();
      await expect
        .poll(async () => (await clampState(article)).overflowing)
        .toBe(more !== undefined);
      if (more === undefined) {
        await expect(card.getByRole('button', { name: /Show all/ })).toHaveCount(0);
      } else {
        await expect(card.getByRole('button', { name: more })).toBeVisible();
      }
      const target = await wholeTarget(page, article, link);
      expect(target).toMatchObject({ bottomHit: true, topHit: true });
      expect(target.visible).toBeGreaterThanOrEqual(target.height - 0.5);
      await link.focus();
      await expect(article, 'focus on a visible link keeps the note folded').toHaveAttribute(
        'data-clamped',
        '12',
      );
      expect((await clampState(article)).scrollTop).toBe(0);
    });
  }
  await shot(page, SHOTS, 'standalone-clamp12-390-dark');

  await test.step('on a desktop the exact note shows whole', async () => {
    await page.setViewportSize({ height: 900, width: 1280 });
    const card = note('Twelfth exact link');
    await expect
      .poll(async () => (await clampState(card.locator('article'))).overflowing)
      .toBe(false);
    await expect(card.getByRole('button', { name: /Show all/ })).toHaveCount(0);
  });
});
