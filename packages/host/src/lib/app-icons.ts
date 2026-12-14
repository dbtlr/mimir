/**
 * The tab and header use the small drawing. The installer and notifications
 * use the full app mark. Run `bun run icons` to refresh its PNG exports.
 */
export const HEADER_MARK = '/icons/favicon-32.svg';
export const FAVICONS = [
  { href: '/icons/favicon-16.svg', sizes: '16x16' },
  { href: HEADER_MARK, sizes: '32x32' },
];

/**
 * The iPhone Home Screen icon. iOS reads apple-touch-icon only as a PNG and
 * masks its corners itself, so it is the full-bleed maskable design, opaque.
 */
export const APPLE_TOUCH_ICON = { href: '/icons/mimir-apple-touch.png', sizes: '180x180' };

/** The web manifest's icons: the SVGs, and PNG renders for installers that need a raster. */
export const MANIFEST_ICONS = [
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
];
