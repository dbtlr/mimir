import { expect } from '@playwright/test';
import type { Locator } from '@playwright/test';

import { contrast, paintedAt, recordPath, shot } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Two contract figures measured on the rendered page (MMR-1021): a highlighted
 * destructive Action menu row keeps its red label at 4.5:1 or better against
 * the fill the browser actually composites under it (DESIGN.md, Color roles),
 * and a Row group's lead mark centres on the name's first line (DESIGN.md,
 * Lead mark).
 */

const SHOTS = process.env.MEASURE_SHOTS;

/** The computed label colour; the test fails if it is not opaque sRGB. */
const labelColour = (target: Locator) =>
  target.evaluate((el) => {
    const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(getComputedStyle(el).color);
    if (match === null) {
      throw new Error(`label colour is not opaque rgb: ${getComputedStyle(el).color}`);
    }
    return [Number(match[1]), Number(match[2]), Number(match[3])] as const;
  });

async function seed(fixture: PwaFixture, key: string): Promise<{ task: string }> {
  await fixture.create({ key, name: 'Contract measures', type: 'project' });
  await fixture.create({ parent: key, title: 'Quiet part', type: 'initiative' });
  await fixture.create({
    parent: key,
    title: 'A part whose title runs long enough to wrap onto a second line on a phone',
    type: 'initiative',
  });
  const work = await fixture.create({ parent: key, title: 'Measured part', type: 'initiative' });
  const task = await fixture.create({ parent: work.id, title: 'Measure the menu', type: 'task' });
  return { task: task.id };
}

let seeded: { task: string } | undefined;

for (const scheme of ['dark', 'light'] as const) {
  test(`in ${scheme}, the highlighted Abandon… row keeps its red label at 4.5:1 on its painted fill`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    seeded ??= await seed(fixture, 'CMS');
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(`${fixture.origin}${recordPath(seeded.task)}`);
    await page
      .getByRole('main')
      .getByRole('button', { name: `More actions for ${seeded.task}` })
      .click();
    const menu = page.getByRole('menu');
    // At rest, with the highlight on another row, before the resting sample.
    await menu.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    const edit = page.getByRole('menuitem', { name: 'Edit' });
    await edit.hover();
    await expect(edit).toHaveAttribute('data-highlighted', '');
    const row = page.getByRole('menuitem', { name: /^Abandon/ });
    const box = await row.boundingBox();
    const middle = (box?.height ?? 0) / 2;
    // The hairline's pixel at the row's leading edge, and one inside the fill clear of the label.
    const look = async () => ({
      edge: await paintedAt(page, row, 0, middle),
      fill: await paintedAt(page, row, (box?.width ?? 0) - 12, middle),
    });
    const resting = await look();
    await row.hover();
    await expect(row).toHaveAttribute('data-highlighted', '');
    const highlighted = await look();
    const label = await labelColour(row);
    await shot(page, SHOTS, `destructive-highlight-1280-${scheme}`);
    const ratio = contrast(label, highlighted.fill);
    console.log(`MEASURE`, {
      description: `label rgb(${label.join(', ')}) on rgb(${highlighted.fill.join(', ')}): ${ratio.toFixed(2)}:1; resting ${JSON.stringify(resting)}, highlighted ${JSON.stringify(highlighted)}`,
      type: `${scheme} highlighted destructive`,
    });
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    // The highlight still shows: the row's fill or its hairline changes.
    expect(highlighted).not.toEqual(resting);

    // A keyboard move changes the highlight while the pointer stays on Abandon.
    await page.keyboard.press('ArrowUp');
    await expect(row).not.toHaveAttribute('data-highlighted');
    expect(await row.evaluate((el) => el.matches(':hover'))).toBe(true);
    const hovered = await look();
    const hoverRatio = contrast(await labelColour(row), hovered.fill);
    console.log('MEASURE', { hoverRatio, type: `${scheme} destructive hover only` });
    expect(hoverRatio).toBeGreaterThanOrEqual(4.5);
  });
}

/** Each lead mark's centre less its name's first-line centre, per row. */
const leadOffsets = (group: Locator) =>
  group.locator('a:has(svg)').evaluateAll((rows) =>
    rows.map((row) => {
      const mark = row.querySelector('svg');
      const name = row.querySelector('.line-clamp-2');
      if (mark === null || name === null) {
        return { name: '', offset: Number.NaN };
      }
      const markBox = mark.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(name);
      const lineHeight = Number.parseFloat(getComputedStyle(name).lineHeight);
      const nameTop = name.getBoundingClientRect().top;
      return {
        lines: Math.round(name.getBoundingClientRect().height / lineHeight),
        name: name.textContent ?? '',
        offset: markBox.top + markBox.height / 2 - (nameTop + lineHeight / 2),
        size: markBox.height,
      };
    }),
  );

for (const scheme of ['dark', 'light'] as const) {
  for (const width of [390, 1280] as const) {
    test(`in ${scheme} at ${width}, a Parts row's lead mark centres on its name's first line`, async ({
      page,
      pwaFixture: fixture,
    }) => {
      seeded ??= await seed(fixture, 'CMS');
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${fixture.origin}/p/CMS`);
      const parts = page.getByRole('main').getByRole('list').filter({ hasText: 'Measured part' });
      await expect(parts).toBeVisible();
      const offsets = await leadOffsets(parts);
      await shot(page, SHOTS, `parts-lead-${String(width)}-${scheme}`);
      console.log(`MEASURE`, {
        description: JSON.stringify(offsets),
        type: `${scheme} ${width} lead offsets`,
      });
      expect(offsets.length).toBe(3);
      for (const { offset } of offsets) {
        expect(Math.abs(offset)).toBeLessThanOrEqual(0.5);
      }
    });
  }
}
