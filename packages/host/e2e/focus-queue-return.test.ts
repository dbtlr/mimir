import { expect, test } from '@playwright/test';

import { serveHarness } from './form-sheet/serve';
import type { Harness } from './form-sheet/serve';

/*
 * The focus queue's question walkthrough return in Chromium (ADR 0019, MMR-958
 * refinement: The return, From the focus queue): Answer… leaves the queue for
 * the walkthrough, and Close returns to /?mode=focus, where the queue opens a
 * new pass with focus on that task's Answer….
 */

let harness: Harness;

test.beforeAll(async () => {
  harness = await serveHarness();
});

test.afterAll(async () => {
  await harness.close();
});

test('returns focus to the task’s Answer… in the queue’s new pass after Close', async ({
  page,
}) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto(`${harness.origin}?form=focus-queue-return`);
  await page.getByRole('link', { name: 'Answer…' }).click();

  const layer = page.getByRole('dialog', { name: /MMR-731/u });
  await expect(layer).toBeVisible();
  await layer.getByRole('button', { name: 'Close the walkthrough' }).click();
  await expect(layer).toBeHidden();

  const answer = page.getByRole('link', { name: 'Answer…' });
  await expect(answer).toBeVisible();
  await expect(answer).toHaveAttribute('data-walkthrough-return', 'MMR-731');
  await expect(answer).toBeFocused();
});
