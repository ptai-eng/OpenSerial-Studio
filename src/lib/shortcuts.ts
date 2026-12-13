export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    navigator.userAgent ??
    '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function formatShortcutLabel(keys: string, isMac = isMacPlatform()): string {
  return keys
    .replace(/\bMod\b/gi, isMac ? '⌘' : 'Ctrl')
    .replace(/\bCtrl\b/g, isMac ? '⌘' : 'Ctrl')
    .replace(/\bAlt\b/g, isMac ? '⌥' : 'Alt')
    .replace(/\bShift\b/g, isMac ? '⇧' : 'Shift');
}

export type ShortcutScope = 'Global' | 'Console' | 'Virtual Shield';

export interface ShortcutEntry {
  id: string;
  scope: ShortcutScope;
  keys: string;
  description: string;
}

export interface ShortcutGroup {
  scope: ShortcutScope;
  items: readonly ShortcutEntry[];
}

/**
 * Single source of truth for all keyboard shortcuts rendered in the `?` Shortcut Sheet
 * and referenced by Command Palette `<Kbd>` badges.
 */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    scope: 'Global',
    items: [
      {
        id: 'global.tabs',
        scope: 'Global',
        keys: '1 – 6',
        description: 'Switch workspace tabs (Telemetry, Wireless, Shield, Framebuffer, Console, Controls)',
      },
      {
        id: 'global.inspector',
        scope: 'Global',
        keys: ']',
        description: 'Toggle right Inspector panel',
      },
      {
        id: 'global.palette',
        scope: 'Global',
        keys: 'Mod+K',
        description: 'Open Command Palette',
      },
      {
        id: 'global.shortcuts',
        scope: 'Global',
        keys: '?',
        description: 'Toggle Keyboard Shortcuts reference',
      },
      {
        id: 'global.escape',
        scope: 'Global',
        keys: 'Esc',
        description: 'Close the top-most modal or overlay',
      },
    ],
  },
  {
    scope: 'Console',
    items: [
      {
        id: 'console.search',
        scope: 'Console',
        keys: '/',
        description: 'Focus Console log search filter',
      },
      {
        id: 'console.clear',
        scope: 'Console',
        keys: 'Mod+L',
        description: 'Clear Console log buffer',
      },
    ],
  },
  {
    scope: 'Virtual Shield',
    items: [
      {
        id: 'shield.buttons_1_4',
        scope: 'Virtual Shield',
        keys: 'Q W E R',
        description: 'Press Virtual Shield push buttons 1–4',
      },
      {
        id: 'shield.buttons_5_8',
        scope: 'Virtual Shield',
        keys: 'A S D F',
        description: 'Press Virtual Shield push buttons 5–8 (8-button layout)',
      },
    ],
  },
] as const;

export function getAllShortcuts(
  groups: readonly ShortcutGroup[] = SHORTCUT_GROUPS,
): ShortcutEntry[] {
  return groups.flatMap((g) => [...g.items]);
}

/**
 * Detects duplicate IDs or duplicate (scope, normalized keys) pairs across shortcut groups.
 */
export function findDuplicateShortcuts(
  groups: readonly ShortcutGroup[] = SHORTCUT_GROUPS,
): string[] {
  const seenIds = new Set<string>();
  const seenScopeKeys = new Set<string>();
  const duplicates: string[] = [];

  for (const group of groups) {
    for (const item of group.items) {
      if (seenIds.has(item.id)) {
        duplicates.push(`Duplicate shortcut id: ${item.id}`);
      }
      seenIds.add(item.id);

      const normalizedKeys = item.keys.trim().toLowerCase().replace(/\s+/g, ' ');
      const scopeKey = `${group.scope}::${normalizedKeys}`;
      if (seenScopeKeys.has(scopeKey)) {
        duplicates.push(`Duplicate shortcut binding: ${scopeKey}`);
      }
      seenScopeKeys.add(scopeKey);
    }
  }

  return duplicates;
}
