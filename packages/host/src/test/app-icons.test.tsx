// The icons are static files in public/, read as bytes to check their size.
// oxlint-disable-next-line import/no-nodejs-modules
import { readFileSync } from 'node:fs';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { Document } from '../document';
import { APPLE_TOUCH_ICON, MANIFEST_ICONS } from '../lib/app-icons';

vi.mock('@tanstack/react-router', () => ({ HeadContent: () => null, Scripts: () => null }));

/** A PNG's pixel size, from its IHDR chunk (width and height follow the signature and chunk header). */
function pngSize(path: string): string {
  const bytes = readFileSync(`public${path}`);
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

describe('the installed app icons (MMR-917)', () => {
  it('links a 180 x 180 PNG as the iPhone Home Screen icon, which iOS reads only as a PNG', () => {
    const html = renderToStaticMarkup(<Document>{null}</Document>);
    expect(html).toContain(
      '<link rel="apple-touch-icon" sizes="180x180" href="/icons/mimir-apple-touch.png"/>',
    );
    expect(APPLE_TOUCH_ICON).toEqual({ href: '/icons/mimir-apple-touch.png', sizes: '180x180' });
    expect(pngSize(APPLE_TOUCH_ICON.href)).toBe('180x180');
  });

  it('renders the iPhone icon opaque, since iOS shows transparent corners as black', () => {
    // IHDR's color type: 2 is RGB with no alpha channel.
    expect(readFileSync(`public${APPLE_TOUCH_ICON.href}`)[25]).toBe(2);
  });

  it('lists PNG renders beside the SVGs, so Android installs a raster icon at 192 and 512', () => {
    expect(MANIFEST_ICONS).toEqual([
      { purpose: 'any', sizes: 'any', src: '/icons/mimir.svg', type: 'image/svg+xml' },
      {
        purpose: 'maskable',
        sizes: 'any',
        src: '/icons/mimir-maskable.svg',
        type: 'image/svg+xml',
      },
      { purpose: 'any', sizes: '192x192', src: '/icons/mimir-192.png', type: 'image/png' },
      { purpose: 'any', sizes: '512x512', src: '/icons/mimir-512.png', type: 'image/png' },
      {
        purpose: 'maskable',
        sizes: '512x512',
        src: '/icons/mimir-maskable-512.png',
        type: 'image/png',
      },
    ]);
  });

  it.each(MANIFEST_ICONS.filter((icon) => icon.type === 'image/png'))(
    'renders $src at the size the manifest declares',
    (icon) => {
      expect(pngSize(icon.src)).toBe(icon.sizes);
    },
  );
});
