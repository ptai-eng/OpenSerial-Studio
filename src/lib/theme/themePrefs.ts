export type ThemePref = 'system' | 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';

export const UI_PREFS_STORAGE_KEY = 'openserial_studio_ui_v1';

export const LEGACY_STORAGE_KEYS = [
  UI_PREFS_STORAGE_KEY,
  'openserial_studio_workspace_v2',
  'openserial_studio_bridge_v1',
  'openserial_studio_shield_v1',
  'openserial_studio_usb_baud_v1',
] as const;

export const THEME_META_COLOR: Record<ResolvedTheme, string> = {
  dark: '#08090b',
  light: '#f7f8fa',
};

export interface StorageLike {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
}

export function parseThemePref(value: unknown): ThemePref | null {
  if (value === 'light' || value === 'dark' || value === 'system') {
    return value;
  }
  return null;
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): ResolvedTheme {
  return pref === 'dark' || (pref === 'system' && systemDark) ? 'dark' : 'light';
}

/**
 * Mirrors `public/theme-init.js` byte-for-logic:
 * - Explicit valid `themePref` in `openserial_studio_ui_v1` wins.
 * - Otherwise, if any legacy v3.x key exists, keep existing users on `dark`.
 * - Brand-new users (no keys) default to `system`.
 * - Malformed JSON in `openserial_studio_ui_v1` falls back safely to `system`.
 */
export function detectInitialThemePref(storage: StorageLike | null | undefined): ThemePref {
  if (!storage) return 'system';
  try {
    const raw = storage.getItem(UI_PREFS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown> | null) : null;
    const saved = parsed && typeof parsed === 'object' ? parseThemePref(parsed.themePref) : null;
    if (saved) {
      return saved;
    }
    for (const key of LEGACY_STORAGE_KEYS) {
      if (storage.getItem(key) !== null) {
        return 'dark';
      }
    }
    return 'system';
  } catch {
    return 'system';
  }
}

export function mergeUiPrefs(
  existingRaw: string | null,
  patch: Record<string, unknown>,
): string {
  let base: Record<string, unknown> = {};
  if (existingRaw) {
    try {
      const parsed: unknown = JSON.parse(existingRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        base = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      base = {};
    }
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      base[key] = value;
    }
  }
  return JSON.stringify(base);
}
