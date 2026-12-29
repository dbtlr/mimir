import { expect } from '@playwright/test';
import type { Locator } from '@playwright/test';

import { FIELD_HUES, expectEdge, shot } from './helpers';
import { test } from './kit-worker';

/*
 * An invalid field's edge, measured on `/kit`, which shows every kind at once:
 * red at rest, and on focus the same single accent ring a valid field draws,
 * never a red edge inside an accent outline (DESIGN.md, Control edge and Focus
 * on a field; MMR-1044). jsdom does not order the utility classes that decide it.
 */

const SHOTS = process.env.INVALID_FIELD_SHOTS;

const hueOf = (text: Locator) => text.evaluate((el) => getComputedStyle(el).color);

test('an invalid field of every kind draws one accent ring on focus, and its red edge again after', async ({
  kitUrl,
  page,
}) => {
  for (const { scheme, width } of [
    { scheme: 'dark', width: 1280 },
    { scheme: 'light', width: 390 },
  ] as const) {
    const { accent, ink, red } = FIELD_HUES[scheme];
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ height: 900, width });
    await page.goto(kitUrl);
    const fields = page.getByRole('group', { name: 'Invalid fields' });
    const chips = fields.locator('[data-slot="combobox-chips"]');
    const waits = fields.getByRole('combobox', { name: 'Depends on' });
    const title = fields.getByRole('textbox', { name: 'Title' });
    const summary = fields.getByRole('textbox', { name: 'Summary' });
    const tags = fields.getByRole('textbox', { name: 'Tags' });
    const kind = fields.getByRole('combobox', { name: /^Kind/ });
    const parent = fields.getByRole('combobox', { name: 'Parent' });
    const project = fields.getByRole('button', { name: /^Project/ });
    for (const [control, box] of [
      [title, title],
      [summary, summary],
      [kind, kind],
      [tags, tags],
      [parent, parent],
      [project, project],
      [waits, chips],
    ] as const) {
      await expect(control).toHaveAttribute('aria-invalid', 'true');
      await expectEdge(box, red);
      await control.focus();
      await expectEdge(box, accent, accent);
      await control.blur();
      await expectEdge(box, red);
    }
    // The edge and the error line carry the error, so every label stays ink (MMR-1167).
    for (const label of ['Title', 'Summary', 'Kind', 'Tags', 'Parent', 'Project', 'Depends on']) {
      expect(await hueOf(fields.getByText(label, { exact: true })), label).toBe(ink);
    }
    const errors = fields.getByText(/^Not (added|moved|saved): /);
    await expect(errors).toHaveCount(7);
    for (const line of await errors.all()) {
      expect(await hueOf(line)).toBe(red);
    }
    // A pointer opens these without a focus ring; their open state still asks for the accent edge.
    for (const control of [kind, project]) {
      await control.click();
      await expect(control).toHaveAttribute('aria-expanded', 'true');
      await expect
        .poll(() => control.evaluate((el) => getComputedStyle(el).borderTopColor))
        .toBe(accent);
      await page.keyboard.press('Escape');
      // Closing hands focus back once the popup has gone, so moving on sooner would lose it.
      await expect(control).toBeFocused();
    }
    await title.focus();
    await expectEdge(title, accent, accent);
    await fields.scrollIntoViewIfNeeded();
    await shot(page, SHOTS, `invalid-fields-${String(width)}-${scheme}`);
  }
});
