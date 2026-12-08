/// <reference types="bun" />

// Renders the installed app's PNG icons from the two SVGs in public/icons with
// the repository's Playwright Chromium. Run `bun run icons` from
// packages/host after an SVG changes, and commit the PNGs it writes.

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { chromium } from '@playwright/test';

const ICONS = resolve(import.meta.dir, '../public/icons');

/**
 * Each PNG, its source SVG, and its pixel size. The regular mark keeps its
 * transparent rounded corners for "any"; the iPhone icon comes from the
 * full-bleed maskable design, because iOS masks the corners itself and shows
 * transparency as black.
 */
const RENDERS = [
  { output: 'mimir-apple-touch.png', size: 180, source: 'mimir-maskable.svg' },
  { output: 'mimir-192.png', size: 192, source: 'mimir.svg' },
  { output: 'mimir-512.png', size: 512, source: 'mimir.svg' },
  { output: 'mimir-maskable-512.png', size: 512, source: 'mimir-maskable.svg' },
] as const;

async function renderIcons(): Promise<void> {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  });
  try {
    for (const { output, size, source } of RENDERS) {
      const page = await browser.newPage({
        deviceScaleFactor: 1,
        viewport: { height: size, width: size },
      });
      const svg = await readFile(resolve(ICONS, source), 'utf8');
      const sized = svg.replace(
        '<svg ',
        `<svg width="${size}" height="${size}" style="display:block" `,
      );
      await page.setContent(
        `<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`,
      );
      await page.screenshot({
        clip: { height: size, width: size, x: 0, y: 0 },
        omitBackground: true,
        path: resolve(ICONS, output),
      });
      await page.close();
      console.log(`icons: ${output} ${size}x${size} from ${source}`);
    }
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  await renderIcons();
}
