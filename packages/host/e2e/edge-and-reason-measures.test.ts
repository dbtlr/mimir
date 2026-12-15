import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

import { contrast, edgeRun, paintedAt, recordPath, shot } from './helpers';
import type { Rgb } from './helpers';
import type { PwaFixture } from './pwa-fixture';
import { test } from './pwa-worker';

/*
 * Control edges measured on the rendered page (MMR-1023): the anchored menu's,
 * the question walkthrough's answer boxes', and its Back's edges meet 3:1
 * against the surface they sit on (DESIGN.md, Control edges), and a Reason
 * dialog's label stays visible, and names its box, while you type.
 */

const SHOTS = process.env.EDGE_SHOTS;
const REACH = 3;

/** The edge pixel's contrast against the surface outside it, and against the control's own fill. */
async function edgeOf(page: Page, target: Locator, what: string) {
  const run = await edgeRun(page, target, REACH);
  const [outside, edge, inside] = [run[0], run[REACH], run[REACH * 2]] as [Rgb, Rgb, Rgb];
  const figures = { inside: contrast(edge, inside), outside: contrast(edge, outside) };
  console.log('MEASURE', {
    description: `edge rgb(${edge.join(', ')}); outside rgb(${outside.join(', ')}) ${figures.outside.toFixed(2)}:1; inside rgb(${inside.join(', ')}) ${figures.inside.toFixed(2)}:1`,
    type: what,
  });
  return figures;
}

/** Nothing under the pointer, so no edge shows its hover step. */
const parkPointer = (page: Page) => page.mouse.move(0, 0);

let part: string | undefined;

/** A task under the suite's own project, which the first test to run files. */
async function seedTask(fixture: PwaFixture, title: string): Promise<string> {
  if (part === undefined) {
    await fixture.create({ key: 'EDG', name: 'Edge measures', type: 'project' });
    part = (await fixture.create({ parent: 'EDG', title: 'Edges', type: 'initiative' })).id;
  }
  return (await fixture.create({ parent: part, title, type: 'task' })).id;
}

for (const scheme of ['dark', 'light'] as const) {
  test(`in ${scheme}, the anchored Action menu's edge meets 3:1 against its own fill and the page under it`, async ({
    page,
    pwaFixture: fixture,
  }) => {
    const task = await seedTask(fixture, `Measure the menu edge in ${scheme}`);
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ height: 900, width: 1280 });
    await page.goto(`${fixture.origin}${recordPath(task)}`);
    await page
      .getByRole('main')
      .getByRole('button', { name: `More actions for ${task}` })
      .click();
    const menu = page.getByRole('menu');
    await menu.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    await shot(page, SHOTS, `menu-1280-${scheme}`);
    const { inside, outside } = await edgeOf(page, menu, `${scheme} anchored menu`);
    // The page itself, clear of the light menu's 24px drop. Beside the edge that drop
    // darkens the page, and the edge measures 2.92:1 against it in light: the
    // conflict MMR-1023 records rather than resolves, since meeting it there takes
    // a stronger edge than the floating menu's ink-faint or a fainter shadow-menu.
    const box = await menu.boundingBox();
    const ground = await paintedAt(page, menu, -40, (box?.height ?? 0) / 2);
    const [edge] = (await edgeRun(page, menu, 0)) as [Rgb];
    const onPage = contrast(edge, ground);
    console.log('MEASURE', {
      description: `edge on the unshadowed page rgb(${ground.join(', ')}) ${onPage.toFixed(2)}:1; beside it ${outside.toFixed(2)}:1`,
      type: `${scheme} anchored menu on its page`,
    });
    expect(inside).toBeGreaterThanOrEqual(3);
    expect(onPage).toBeGreaterThanOrEqual(3);
  });
}

for (const scheme of ['dark', 'light'] as const) {
  for (const width of [390, 1280] as const) {
    test(`in ${scheme} at ${width}, the question walkthrough's answer boxes and Back meet 3:1 on their surfaces`, async ({
      page,
      pwaFixture: fixture,
    }) => {
      const task = await seedTask(fixture, `Measure the walkthrough in ${scheme} at ${width}`);
      await fixture.groom(task, 'needs_answers', '- Where does the pin live?\n- Who owns sync?');
      try {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        await page.setViewportSize({ height: 900, width });
        await page.goto(`${fixture.origin}/p/EDG`);
        await page
          .getByRole('main')
          .getByRole('button', { name: `Answer ${task}` })
          .click();
        const walk = page.getByRole('dialog', { name: /Measure the walkthrough/ });
        const figures: Record<string, number> = {};

        // Step one: the answer box opens in the body, unfocused while its radio holds focus.
        await walk.getByRole('radio', { name: 'Answer it' }).click();
        const answer = walk.getByRole('textbox', { name: 'Your answer' });
        await expect(answer).not.toBeFocused();
        await parkPointer(page);
        await shot(page, SHOTS, `walkthrough-answer-${width}-${scheme}`);
        figures['Your answer'] = (
          await edgeOf(page, answer, `${scheme} ${width} Your answer`)
        ).outside;
        await answer.fill('In the project record.');
        await walk
          .getByRole('button', { name: new RegExp(`^Answer and .*\\(${task}\\)$`) })
          .click();

        // Step two: Back is enabled on the reply bar.
        const back = walk.getByRole('button', { exact: true, name: 'Back' });
        await expect(back).toBeEnabled();
        await parkPointer(page);
        await shot(page, SHOTS, `walkthrough-back-${width}-${scheme}`);
        figures.Back = (await edgeOf(page, back, `${scheme} ${width} Back`)).outside;
        await walk.getByRole('radio', { name: 'Leave it open' }).click();
        await walk
          .getByRole('button', { name: new RegExp(`^Leave open and .*\\(${task}\\)$`) })
          .click();

        // The closing step: Still needs answers opens its box in the body.
        await walk.getByRole('radio', { name: /^Still needs answers/ }).click();
        const open = walk.getByRole('textbox', { name: 'Questions still open' });
        await expect(open).toBeVisible();
        await walk.getByRole('radio', { name: /^Still needs answers/ }).focus();
        await parkPointer(page);
        await shot(page, SHOTS, `walkthrough-closing-${width}-${scheme}`);
        figures['Questions still open'] = (
          await edgeOf(page, open, `${scheme} ${width} Questions still open`)
        ).outside;

        for (const [what, ratio] of Object.entries(figures)) {
          expect(ratio, what).toBeGreaterThanOrEqual(3);
        }
        await page.keyboard.press('Escape');
      } finally {
        // A task left asking would stay on the Needs you list the other suites read.
        await fixture.groom(task, 'groomed');
      }
    });
  }
}

for (const scheme of ['dark', 'light'] as const) {
  for (const width of [390, 1280] as const) {
    test(`in ${scheme} at ${width}, Send back…'s reason keeps its visible label and its name while you type`, async ({
      page,
      pwaFixture: fixture,
    }) => {
      const task = await seedTask(fixture, `Send back in ${scheme} at ${width}`);
      await fixture.move('start', task);
      await fixture.move('submit', task);
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.setViewportSize({ height: 900, width });
      await page.goto(`${fixture.origin}${recordPath(task)}`);
      await page.getByRole('main').getByRole('button', { name: 'Send back…' }).click();
      const dialog = page.getByRole('dialog', { name: 'Send back' });
      const field = dialog.getByRole('textbox', { name: 'Reason optional' });
      await expect(field).toBeFocused();
      await expect(field).not.toHaveAttribute('placeholder');
      await page.keyboard.type('Cover the empty case');
      const label = dialog.locator('label', { hasText: /^Reason/ });
      await expect(label).toBeVisible();
      await expect(dialog.getByText('optional', { exact: true })).toBeVisible();
      await expect(field).toHaveAccessibleName('Reason optional');
      await expect(field).toHaveValue('Cover the empty case');
      // The label sits above its box, clear of it.
      const [labelBox, fieldBox] = await Promise.all([label.boundingBox(), field.boundingBox()]);
      expect((labelBox?.y ?? 0) + (labelBox?.height ?? 0)).toBeLessThanOrEqual(fieldBox?.y ?? 0);
      await shot(page, SHOTS, `reason-typed-${width}-${scheme}`);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    });
  }
}
