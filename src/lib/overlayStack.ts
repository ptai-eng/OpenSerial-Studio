export type OverlayTarget =
  | 'commandPalette'
  | 'shortcutSheet'
  | 'settings'
  | 'codeGen'
  | 'flasher';

export interface OverlayStateSnapshot {
  commandPalette: boolean;
  shortcutSheet: boolean;
  settings: boolean;
  codeGen: boolean;
  flasher: boolean;
  isFlashing: boolean;
}

/**
 * Top-down overlay precedence for Escape handling and global hotkey gating:
 * Command Palette > Shortcut Sheet > Settings > Code Generator > Web Flasher.
 */
export const OVERLAY_PRIORITY: readonly OverlayTarget[] = [
  'commandPalette',
  'shortcutSheet',
  'settings',
  'codeGen',
  'flasher',
] as const;

export function hasOpenOverlay(snapshot: OverlayStateSnapshot): boolean {
  return (
    snapshot.commandPalette ||
    snapshot.shortcutSheet ||
    snapshot.settings ||
    snapshot.codeGen ||
    snapshot.flasher
  );
}

/**
 * Resolves which single overlay should close on Escape.
 * Returns `null` when no overlay is open OR when the top-most overlay is the
 * Web Flasher and an active hardware flash operation (`isFlashing`) is locked.
 */
export function resolveTopEscapeTarget(snapshot: OverlayStateSnapshot): OverlayTarget | null {
  for (const target of OVERLAY_PRIORITY) {
    if (!snapshot[target]) continue;
    if (target === 'flasher' && snapshot.isFlashing) {
      return null;
    }
    return target;
  }
  return null;
}

export function canOpenCommandPalette(
  snapshot: Pick<OverlayStateSnapshot, 'isFlashing'>,
): boolean {
  return !snapshot.isFlashing;
}

export function canToggleShortcutSheet(snapshot: OverlayStateSnapshot): boolean {
  if (snapshot.shortcutSheet) return true;
  if (snapshot.isFlashing) return false;
  return !snapshot.commandPalette && !snapshot.settings && !snapshot.codeGen && !snapshot.flasher;
}
