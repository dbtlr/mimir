import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The `fit` Segmented tracks in Chromium (DESIGN.md, A form): the Seeds
 * Filter's Show, a task's Size, Priority, and Grooming in its edit sheet and
 * Size and Priority in the New task sheet, and an initiative's or phase's
 * Completion. On a phone each
 * segment is at least 44 wide and its label never runs past it; a label wraps
 * to two lines only when the row cannot hold it on one, as at 320. From `md`
 * up the segments share the track in equal widths. At 200% text every segment
 * stays inside the sheet's body, the track wrapping onto more rows if it must.
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

const SHEETS = [
  { form: 'seed-filter', tracks: ['Show'] },
  { form: 'task-edit', tracks: ['Size', 'Priority', 'Grooming'] },
  // The New task sheet folds its signals; the check opens them first.
  { form: 'authoring', reveal: /^Signals/, tracks: ['Size', 'Priority'] },
  { form: 'container-edit', tracks: ['Completion'] },
];

/** The phone minimum, in CSS pixels. */
const TAP = 44;

/** Longer than a sheet's slide in. */
const SHEET_MOTION = 600;

type Segment = {
  label: string;
  width: number;
  height: number;
  /** How far the label's text runs past the segment's edges, at most. */
  overflow: number;
  lines: number;
};

/** Every segment of the named track: its box, how far its label overflows it, and its line count. */
function segmentsOf(page: Page, track: string): Promise<Segment[]> {
  return page.getByRole('radiogroup', { name: track }).evaluate((group) =>
    [...group.querySelectorAll('[role=radio]')].map((radio) => {
      const box = radio.getBoundingClientRect();
      const words = document.createTreeWalker(radio, NodeFilter.SHOW_TEXT).nextNode();
      const range = document.createRange();
      range.selectNodeContents(words ?? radio);
      const text = range.getBoundingClientRect();
      const tops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
      return {
        height: box.height,
        label: radio.textContent,
        lines: tops.size,
        overflow: Math.max(
          box.left - text.left,
          text.right - box.right,
          box.top - text.top,
          text.bottom - box.bottom,
          radio.scrollWidth - radio.clientWidth,
        ),
        width: box.width,
      };
    }),
  );
}

async function openSheet(
  page: Page,
  form: string,
  width: number,
  reveal?: RegExp,
  { largeText = false } = {},
) {
  await page.setViewportSize({ height: width < 768 ? 844 : 800, width });
  if (largeText) {
    // An operator's 200% text setting doubles the root font size.
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = '200%';
      });
    });
  }
  await page.goto(`${harness.origin}?form=${form}`);
  await page.getByRole('radiogroup').first().waitFor();
  await page.waitForTimeout(SHEET_MOTION);
  if (reveal !== undefined) {
    await page.getByRole('button', { name: reveal }).click();
  }
}

// oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
for (const { form, reveal, tracks } of SHEETS) {
  // oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
  for (const width of [320, 390]) {
    test(`${form}: every fit segment is a 44 target whose label stays inside it at ${String(width)}`, async ({
      page,
    }) => {
      await openSheet(page, form, width, reveal);
      for (const track of tracks) {
        for (const segment of await segmentsOf(page, track)) {
          const where = `${track} ${segment.label} at ${String(width)}`;
          expect(segment.width, where).toBeGreaterThanOrEqual(TAP);
          expect(segment.height, where).toBeGreaterThanOrEqual(TAP);
          expect(segment.overflow, where).toBeLessThanOrEqual(0.5);
          expect(segment.lines, where).toBeLessThanOrEqual(width === 390 ? 1 : 2);
        }
      }
    });
  }

  // oxlint-disable-next-line vitest/prefer-each -- Playwright has no `each`; this is its pattern
  for (const width of [390, 1280]) {
    test(`${form}: at 200% text every fit segment stays inside the sheet body at ${String(width)}`, async ({
      page,
    }) => {
      await openSheet(page, form, width, reveal, { largeText: true });
      const body = await page.locator('[data-slot$="-sheet-body"]').boundingBox();
      if (body === null) {
        throw new Error('The sheet body has no box');
      }
      for (const track of tracks) {
        const radios = page.getByRole('radiogroup', { name: track }).getByRole('radio');
        for (const radio of await radios.all()) {
          const box = await radio.boundingBox();
          const where = `${track} ${String(await radio.textContent())} at ${String(width)}`;
          if (box === null) {
            throw new Error(`${where} has no box`);
          }
          // The focus ring is inset, so the segment's box holds it.
          expect(box.x, where).toBeGreaterThanOrEqual(body.x - 0.5);
          expect(box.x + box.width, where).toBeLessThanOrEqual(body.x + body.width + 0.5);
          if (width < 768) {
            expect(box.width, where).toBeGreaterThanOrEqual(TAP);
            expect(box.height, where).toBeGreaterThanOrEqual(TAP);
          }
        }
        // No label clips: a label that wraps to two lines grows its segment and track.
        for (const segment of await segmentsOf(page, track)) {
          expect(
            segment.overflow,
            `${track} ${segment.label} label at ${String(width)}`,
          ).toBeLessThanOrEqual(0.5);
        }
      }
    });
  }

  test(`${form}: from md up, fit segments share the track in equal widths`, async ({ page }) => {
    await openSheet(page, form, 1280, reveal);
    for (const track of tracks) {
      const widths = (await segmentsOf(page, track)).map((segment) => segment.width);
      expect(Math.max(...widths) - Math.min(...widths), track).toBeLessThanOrEqual(1);
    }
  });
}
