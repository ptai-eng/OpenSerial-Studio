import { hasOpenOverlay, type OverlayStateSnapshot } from '../lib/overlayStack.ts';
import { useCommandStore } from '../store/commandStore';
import { useStudioStore } from '../store/useStudioStore';

export function getOverlaySnapshot(): OverlayStateSnapshot {
  const studio = useStudioStore.getState();
  const cmd = useCommandStore.getState();
  return {
    commandPalette: cmd.isOpen,
    shortcutSheet: cmd.isShortcutSheetOpen,
    settings: studio.isSettingsOpen,
    codeGen: studio.isCodeGenOpen,
    flasher: studio.isFlasherOpen,
    isFlashing: studio.isFlashing,
  };
}

export function useAnyOverlayOpen(): boolean {
  const isPaletteOpen = useCommandStore((s) => s.isOpen);
  const isShortcutOpen = useCommandStore((s) => s.isShortcutSheetOpen);
  const isSettingsOpen = useStudioStore((s) => s.isSettingsOpen);
  const isCodeGenOpen = useStudioStore((s) => s.isCodeGenOpen);
  const isFlasherOpen = useStudioStore((s) => s.isFlasherOpen);
  const isFlashing = useStudioStore((s) => s.isFlashing);

  return hasOpenOverlay({
    commandPalette: isPaletteOpen,
    shortcutSheet: isShortcutOpen,
    settings: isSettingsOpen,
    codeGen: isCodeGenOpen,
    flasher: isFlasherOpen,
    isFlashing,
  });
}
