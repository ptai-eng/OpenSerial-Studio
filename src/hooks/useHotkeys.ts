import { useEffect } from 'react';
import { HOTKEY_TO_TAB } from '../lib/workspace';
import {
  canToggleShortcutSheet,
  hasOpenOverlay,
  resolveTopEscapeTarget,
} from '../lib/overlayStack';
import { getOverlaySnapshot } from './useAnyOverlayOpen';
import { useCommandStore } from '../store/commandStore';
import { useStudioStore } from '../store/useStudioStore';

function isInputElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return false;
}

export function useHotkeys() {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 1. Ctrl/Cmd + K works globally (even inside inputs), unless flashing is active
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        useCommandStore.getState().togglePalette();
        return;
      }

      // 2. Unified Escape stack: closes ONLY the single top-most overlay (blocked when flashing)
      if (e.key === 'Escape') {
        const target = resolveTopEscapeTarget(getOverlaySnapshot());
        if (!target) return;
        e.preventDefault();
        if (target === 'commandPalette') {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          useCommandStore.getState().closePalette();
        } else if (target === 'shortcutSheet') {
          useCommandStore.getState().closeShortcutSheet();
        } else if (target === 'settings') {
          useStudioStore.getState().openSettings(false);
        } else if (target === 'codeGen') {
          useStudioStore.getState().openCodeGen(false);
        } else if (target === 'flasher') {
          useStudioStore.getState().openFlasher(false);
        }
        return;
      }

      // 3. Remaining single-key shortcuts ignore editable inputs & modifier combos
      if (isInputElement(document.activeElement) || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      const snapshot = getOverlaySnapshot();

      // '?' toggles the Keyboard Shortcuts sheet when no other overlay is blocking
      if ((e.key === '?' || (e.key === '/' && e.shiftKey)) && canToggleShortcutSheet(snapshot)) {
        e.preventDefault();
        useCommandStore.getState().toggleShortcutSheet();
        return;
      }

      // Block workspace hotkeys (1-6, ]) whenever any overlay is open
      if (hasOpenOverlay(snapshot)) {
        return;
      }

      const { setActiveTab, toggleInspector } = useStudioStore.getState();

      const targetTab = HOTKEY_TO_TAB[e.key];
      if (targetTab) {
        e.preventDefault();
        setActiveTab(targetTab);
      } else if (e.key === ']') {
        e.preventDefault();
        toggleInspector();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}
