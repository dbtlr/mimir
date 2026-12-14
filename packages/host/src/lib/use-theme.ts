import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { apply, clearTheme, resolve, setTheme, subscribeTheme, themeChoice } from './theme';
import type { Theme, ThemeChoice } from './theme';

// A server render has no OS preference and no storage: it renders the default
// theme, and the client's first snapshot takes over on mount.
const serverTheme = (): Theme => 'dark';
const serverChoice = (): ThemeChoice => 'system';

/**
 * The live theme, the stored choice, and the ways to change them. Seeded from
 * {@link resolve} (which the inline document script already applied, so
 * this matches the painted state). While no pick is stored the theme follows
 * OS changes; a pick is recorded by {@link setTheme}, and `system` clears it.
 *
 * Every caller reads the one store in `theme.ts`, so the shell's Toaster, the
 * "…" menu's switch, and the Appearance page stay in step.
 */
export function useTheme(): {
  theme: Theme;
  choice: ThemeChoice;
  toggle: () => void;
  choose: (choice: ThemeChoice) => void;
} {
  const theme = useSyncExternalStore(subscribeTheme, resolve, serverTheme);
  const choice = useSyncExternalStore(subscribeTheme, themeChoice, serverChoice);

  // Keep the first paint in sync with later changes to the OS or saved theme.
  useEffect(() => {
    apply(theme);
  }, [theme]);

  const toggle = useCallback(() => {
    setTheme(resolve() === 'dark' ? 'light' : 'dark');
  }, []);

  const choose = useCallback((next: ThemeChoice) => {
    if (next === 'system') {
      clearTheme();
    } else {
      setTheme(next);
    }
  }, []);

  return { choice, choose, theme, toggle };
}
