import { useEffect } from 'react';
import { useStudioStore } from '../store/useStudioStore';
import { resolveTheme, THEME_META_COLOR } from '../lib/theme/themePrefs';

export function useThemeSync(): void {
  const themePref = useStudioStore((s) => s.themePref);
  const syncResolvedTheme = useStudioStore((s) => s.syncResolvedTheme);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;

    const apply = (systemDark: boolean) => {
      const resolved = resolveTheme(themePref, systemDark);
      const root = document.documentElement;
      if (root.dataset.theme !== resolved) {
        root.dataset.theme = resolved;
      }
      if (root.dataset.themePref !== themePref) {
        root.dataset.themePref = themePref;
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', THEME_META_COLOR[resolved]);
      }
      syncResolvedTheme(resolved);
    };

    apply(mq ? mq.matches : true);

    if (themePref !== 'system' || !mq) return;

    const handleChange = (event: MediaQueryListEvent) => {
      apply(event.matches);
    };
    mq.addEventListener('change', handleChange);
    return () => {
      mq.removeEventListener('change', handleChange);
    };
  }, [themePref, syncResolvedTheme]);
}
