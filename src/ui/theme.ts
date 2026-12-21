export type Theme = 'system' | 'light' | 'dark';

const COLORS = { light: '#f4f4f1', dark: '#0e0e0e' };
export const THEME_KEY = 'nw-theme';

/**
 * Light / dark / follow the device. The choice is mirrored to localStorage so the
 * inline script in index.html can apply it before the app loads (no flash).
 */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode */ }
  // Browser chrome / status bar colour.
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  metas.forEach((m) => {
    const scheme = m.media.includes('dark') ? 'dark' : 'light';
    m.content = COLORS[theme === 'system' ? scheme : theme];
  });
}
