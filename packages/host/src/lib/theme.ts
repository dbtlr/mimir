/**
 * Theme resolution + persistence (MMR-74). The palette lives in `styles.css`
 * as a `[data-theme="light"]` token override; this module only decides which
 * theme is active and records an explicit pick.
 *
 * Default is the OS preference; an explicit pick is remembered and wins over
 * the OS (and silences OS-change following). The inline script in `document.tsx`
 * mirrors `resolve()` + `apply()` so the first paint is already themed (no
 * flash); this module owns runtime toggling and system-change following.
 *
 * UI SDK's color-scheme preference is not used (MMR-739). It follows the OS and
 * stores a choice, but it does not set `<meta name=theme-color>`, which the top
 * bar's ground needs, and the first-paint script in `document.tsx` mirrors this
 * module's rules rather than the SDK's. That preference decides who picks the
 * theme; the CSS `color-scheme` property is separate and follows `data-theme`
 * in `styles.css` (MMR-948), so the parts the browser draws match the theme.
 */
import { WELL_950 } from './theme-colors';

export type Theme = 'light' | 'dark';

/** What Appearance offers: a pinned theme, or `system` (no stored pick, follow the OS). */
export type ThemeChoice = Theme | 'system';

const STORAGE_KEY = 'mimir-theme';
const LIGHT_QUERY = '(prefers-color-scheme: light)';

/** The top bar's ground per theme, reflected onto `<meta name=theme-color>`. */
const THEME_COLOR: Record<Theme, string> = WELL_950;

export function systemTheme(): Theme {
  return globalThis.matchMedia(LIGHT_QUERY).matches ? 'light' : 'dark';
}

/**
 * The pick held in memory when storage refused a write (private mode, storage
 * disabled): it holds for this session so the menu, the Toaster, and Appearance
 * stay in step, it just does not persist. `undefined` while storage works.
 */
let sessionChoice: { pick: Theme | null } | undefined;

/** The remembered explicit pick, or null when the user has never chosen. */
export function storedChoice(): Theme | null {
  if (sessionChoice !== undefined) {
    return sessionChoice.pick;
  }
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

/** Write (or remove, with null) the pick; false when storage refused. */
function persist(pick: Theme | null): boolean {
  try {
    if (pick === null) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, pick);
    }
    return true;
  } catch {
    return false;
  }
}

/** Keep a pick that storage could not hold for the session; a write that lands ends that. */
function remember(pick: Theme | null): void {
  sessionChoice = persist(pick) ? undefined : { pick };
}

/** The stored choice as Appearance reads it: the pick, or `system` when none is stored. */
export function themeChoice(): ThemeChoice {
  return storedChoice() ?? 'system';
}

/** The active theme: an explicit pick wins, otherwise follow the OS. */
export function resolve(): Theme {
  return storedChoice() ?? systemTheme();
}

/** Reflect a theme onto the document (the `<html data-theme>` the CSS keys on). */
export function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
}

const listeners = new Set<() => void>();

/**
 * Subscribe to theme changes: a pick, a return to the system theme, or an OS
 * change while no pick is stored. Every `useTheme` reader shares this one
 * source, so the Appearance page and the shell's Toaster never diverge.
 */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  const media = globalThis.matchMedia(LIGHT_QUERY);
  const onSystemChange = () => {
    if (storedChoice() === null) {
      apply(systemTheme());
      listener();
    }
  };
  media.addEventListener('change', onSystemChange);
  return () => {
    listeners.delete(listener);
    media.removeEventListener('change', onSystemChange);
  };
}

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Record an explicit pick (so it outlives reloads where storage allows) and apply it. */
export function setTheme(theme: Theme): void {
  remember(theme);
  apply(theme);
  notify();
}

/** Forget the pick: the console follows the OS again, from now on and across reloads. */
export function clearTheme(): void {
  remember(null);
  apply(systemTheme());
  notify();
}
