import { HeadContent, Scripts } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { APPLE_TOUCH_ICON, FAVICONS } from './lib/app-icons';
import { WELL_950 } from './lib/theme-colors';

import stylesheet from './styles.css?url';

// Run before the stylesheet or app bundle loads. Mirror resolve() and apply() in lib/theme.
const themeScript = `(function(){
  var pick;
  try { pick = localStorage.getItem('mimir-theme') } catch {}
  var theme = pick === 'light' || pick === 'dark' ? pick :
    window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = ${JSON.stringify(WELL_950)}[theme];
})()`;

/** Start prerenders only this data-free document in SPA mode. */
export function Document({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        {/* The scale is fixed at 1, so the console holds its size on a phone as an
            installed app does. `maximum-scale` stops iOS zooming the page when a
            field under 16px takes focus (control text is 15px) and leaving it
            zoomed. `user-scalable=no` stops a pinch in Android browsers; iOS
            ignores it for a pinch, where the `touch-action` lock in
            `styles.css` holds instead. Desktop browsers ignore the tag. */}
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"
        />
        <meta name="theme-color" content={WELL_950.dark} />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {FAVICONS.map(({ href, sizes }) => (
          <link key={href} rel="icon" type="image/svg+xml" sizes={sizes} href={href} />
        ))}
        <link rel="apple-touch-icon" sizes={APPLE_TOUCH_ICON.sizes} href={APPLE_TOUCH_ICON.href} />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="stylesheet" href={stylesheet} />
        <title>Mimir</title>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
