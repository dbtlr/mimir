/** Page ground for the app and manifest. Keep in sync with `--color-well-900` in styles.css. */
export const WELL_900 = { dark: '#161625', light: '#f3f1ea' } as const;

/**
 * The top-bar ground per theme (`--color-well-950` in `styles.css`). The browser
 * chrome (`<meta name=theme-color>`, the manifest's `theme_color`) takes it, so
 * the status bar and the top bar read as one solid band (MMR-715).
 */
export const WELL_950 = { dark: '#10101d', light: '#fcfaf3' } as const;
