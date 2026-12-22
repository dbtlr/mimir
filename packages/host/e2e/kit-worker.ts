import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve as resolvePath } from 'node:path';

import { test as base } from '@playwright/test';

import { HOST_ROOT, freePort } from './pwa-fixture';

/** The host's own answer, once it is listening; a development host compiles the page as it is first asked for. */
async function answers(url: string, exited: () => boolean): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (exited()) {
      throw new Error('the kit host exited before it answered');
    }
    try {
      if ((await fetch(url)).ok) {
        return;
      }
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('the kit host did not answer within 60s');
}

/**
 * `/kit` in Chromium, for a pattern's option that no page uses yet: the
 * production bundle leaves the kit out, so a development host serves it
 * over an empty scratch store. A feed entry's presses, held keys, drags, and
 * layout are proved here too, since the kit holds every kind of entry at once.
 * Any other rule that a page shows is proved on that page, over the real host
 * (`pwa-worker.ts`).
 */
export const test = base.extend<{}, { kitUrl: string }>({
  kitUrl: [
    async ({ browser }, use) => {
      const data = await mkdtemp(resolvePath(tmpdir(), 'mimir-kit-'));
      const port = String(await freePort());
      const env: NodeJS.ProcessEnv = { ...process.env, MIMIR_DATA_DIR: data, MIMIR_PORT: port };
      delete env.MIMIR_DATABASE_URL;
      delete env.MIMIR_DATABASE_URL_FILE;
      const host = spawn('bun', ['scripts/dev.ts'], { cwd: HOST_ROOT, env, stdio: 'inherit' });
      try {
        const url = `http://localhost:${port}/kit`;
        await answers(url, () => host.exitCode !== null);
        // The first visit bundles the page's dependencies, which can reload it under a test.
        const page = await browser.newPage();
        await page.goto(url);
        await page.locator('[data-kit]').first().waitFor({ timeout: 60_000 });
        await page.waitForLoadState('networkidle');
        await page.close();
        await use(url);
      } finally {
        host.kill();
        await rm(data, { force: true, recursive: true });
      }
    },
    { scope: 'worker', timeout: 3 * 60_000 },
  ],
});
