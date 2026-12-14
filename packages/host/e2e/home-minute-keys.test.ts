import { expect } from '@playwright/test';

import { test } from './pwa-worker';

/*
 * Home's When you have a minute (DESIGN.md, Row group's Key; MMR-941): a door
 * that opens one project's list shows that project's key in the key column,
 * a row that spans projects keeps the slot empty, and every name starts on
 * one edge. The shared board's other projects decide which rows are doors, so
 * the check holds whatever rows show; the key rules themselves are swept in
 * home-page.test.tsx.
 */

test.use({ actionTimeout: 15_000 });

test('every spare-minute name starts on one edge, past a key column at least 48 wide', async ({
  page,
  pwaFixture: fixture,
}) => {
  await fixture.create({ key: 'MNKY', name: 'Minute keys', type: 'project' });
  const work = await fixture.create({ parent: 'MNKY', title: 'Spare minutes', type: 'initiative' });
  await fixture.create({ parent: work.id, title: 'Groom me', type: 'task' });

  for (const width of [320, 1440] as const) {
    const at = `at ${String(width)}px`;
    await page.setViewportSize({ height: 900, width });
    await page.goto(fixture.origin);
    const group = page.getByRole('list', { name: 'When you have a minute' });
    await expect(group, at).toBeVisible();
    const rows = await group.locator('[data-slot="row-key"]').evaluateAll((slots) =>
      slots.map((slot) => {
        const name = slot.nextElementSibling as HTMLElement;
        return {
          key: slot.textContent,
          nameLeft: Math.round(name.getBoundingClientRect().left),
          slotWidth: slot.getBoundingClientRect().width,
        };
      }),
    );
    // A key column is every row's or none's: the board may hold no door at this moment.
    expect([0, await group.getByRole('listitem').count()], at).toContain(rows.length);
    const [first] = rows;
    for (const row of rows) {
      expect(row.slotWidth, at).toBeGreaterThanOrEqual(48);
      expect(row.nameLeft, at).toBe(first?.nameLeft);
    }
    // Home's scroller is its main, not a Work page's `record-scroll`.
    const main = page.getByRole('main');
    expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth), at).toBe(0);
  }
});
