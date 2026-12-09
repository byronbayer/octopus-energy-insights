import React, { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useStoredState } from '../hooks/useStoredState';

/** What someone picked. 'system' follows the device's light or dark setting, and is where everyone starts. */
export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

/** The localStorage key. The script in index.html reads it too, so keep the two the same. */
export const THEME_KEY = 'octopus_insights_theme';

const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * The theme to show. The script in index.html works this out the same way before the page first draws,
 * so a dark page doesn't flash white while the app loads. Change both together.
 */
export const resolveTheme = (choice: ThemeChoice, prefersDark: boolean): ResolvedTheme =>
  choice === 'system' ? (prefersDark ? 'dark' : 'light') : choice;

/**
 * Greys for the parts of the charts that Recharts draws from props rather than CSS classes. The light
 * values are the slate shades the charts always used; the dark ones match the `shade` scale in index.css.
 */
export const CHART_NEUTRALS: Record<ResolvedTheme, { grid: string; tick: string; axis: string; cursor: string; brushStroke: string; brushFill: string }> = {
  light: { grid: '#e2e8f0', tick: '#94a3b8', axis: '#64748b', cursor: '#f1f5f9', brushStroke: '#e2e8f0', brushFill: '#f8fafc' },
  dark: { grid: '#334155', tick: '#64748b', axis: '#94a3b8', cursor: '#1e293b', brushStroke: '#475569', brushFill: '#020617' },
};

interface ThemeState {
  choice: ThemeChoice;
  resolved: ResolvedTheme;
  setChoice: (choice: ThemeChoice) => void;
}

// Without a provider (as in the component tests, which render to a string) everything is light.
const ThemeContext = createContext<ThemeState>({ choice: 'system', resolved: 'light', setChoice: () => {} });

const subscribeToDevice = (onChange: () => void) => {
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};
const deviceIsDark = () => window.matchMedia(DARK_QUERY).matches;

/** Keeps the `dark` class on <html> in step with the saved choice and, for 'system', the device's setting. */
export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [choice, setChoice] = useStoredState<ThemeChoice>(THEME_KEY, 'system');
  // Subscribing means a change in the device's setting shows straight away while 'system' is chosen.
  const prefersDark = useSyncExternalStore(subscribeToDevice, deviceIsDark, () => false);
  const resolved = resolveTheme(choice, prefersDark);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolved === 'dark');
    // Native parts of the page (scrollbars, form controls) follow color-scheme rather than the class.
    root.style.colorScheme = resolved;
  }, [resolved]);

  const value = useMemo(() => ({ choice, resolved, setChoice }), [choice, resolved, setChoice]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = (): ThemeState => useContext(ThemeContext);
