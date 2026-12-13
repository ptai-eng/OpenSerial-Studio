import { create } from 'zustand';
import {
  RECENT_COMMANDS_STORAGE_KEY,
  parseStoredRecentIds,
  pushRecentCommandId,
  type CommandDefinition,
} from '../lib/commandFuzzy.ts';
import { canOpenCommandPalette } from '../lib/overlayStack.ts';
import { useStudioStore } from './useStudioStore';

function loadRecentIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    return parseStoredRecentIds(window.localStorage.getItem(RECENT_COMMANDS_STORAGE_KEY));
  } catch {
    return [];
  }
}

function saveRecentIds(ids: readonly string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

export interface CommandStoreState {
  isOpen: boolean;
  isShortcutSheetOpen: boolean;
  commands: CommandDefinition[];
  recentIds: string[];

  openPalette: () => void;
  closePalette: () => void;
  togglePalette: () => void;
  openShortcutSheet: () => void;
  closeShortcutSheet: () => void;
  toggleShortcutSheet: () => void;
  setCommands: (commands: CommandDefinition[]) => void;
  recordRecent: (id: string) => void;
  executeCommand: (cmd: CommandDefinition) => void;
}

export const useCommandStore = create<CommandStoreState>((set, get) => ({
  isOpen: false,
  isShortcutSheetOpen: false,
  commands: [],
  recentIds: loadRecentIds(),

  openPalette: () => {
    const isFlashing = useStudioStore.getState().isFlashing;
    if (!canOpenCommandPalette({ isFlashing })) return;
    set({ isOpen: true, isShortcutSheetOpen: false });
  },

  closePalette: () => set({ isOpen: false }),

  togglePalette: () => {
    if (get().isOpen) {
      set({ isOpen: false });
      return;
    }
    get().openPalette();
  },

  openShortcutSheet: () => {
    const isFlashing = useStudioStore.getState().isFlashing;
    if (isFlashing) return;
    set({ isShortcutSheetOpen: true, isOpen: false });
  },

  closeShortcutSheet: () => set({ isShortcutSheetOpen: false }),

  toggleShortcutSheet: () => {
    if (get().isShortcutSheetOpen) {
      set({ isShortcutSheetOpen: false });
      return;
    }
    get().openShortcutSheet();
  },

  setCommands: (commands) => set({ commands }),

  recordRecent: (id) => {
    const next = pushRecentCommandId(get().recentIds, id);
    saveRecentIds(next);
    set({ recentIds: next });
  },

  executeCommand: (cmd) => {
    set({ isOpen: false });
    get().recordRecent(cmd.id);
    try {
      const result = cmd.run();
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => {
          // Command handler handles its own error feedback
        });
      }
    } catch {
      // Keep UI responsive even if a command throws synchronously
    }
  },
}));
