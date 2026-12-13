import { create } from 'zustand';
import {
  enqueueToastItem,
  type ToastInput,
  type ToastItem,
} from '../lib/toastQueue.ts';

interface ToastTimerEntry {
  timer: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
}

const activeTimers = new Map<string, ToastTimerEntry>();
let nextToastSeq = 1;

function clearToastTimer(id: string): void {
  const entry = activeTimers.get(id);
  if (entry?.timer) {
    clearTimeout(entry.timer);
  }
  activeTimers.delete(id);
}

function scheduleToastTimer(
  id: string,
  durationMs: number,
  onExpire: (toastId: string) => void,
): void {
  clearToastTimer(id);
  if (durationMs <= 0) return;

  const timer = setTimeout(() => {
    activeTimers.delete(id);
    onExpire(id);
  }, durationMs);

  activeTimers.set(id, {
    timer,
    remainingMs: durationMs,
    startedAt: Date.now(),
  });
}

export interface ToastStoreState {
  toasts: ToastItem[];
  pushToast: (input: ToastInput) => string;
  dismissToast: (id: string) => void;
  pauseToast: (id: string) => void;
  resumeToast: (id: string) => void;
  clearToasts: () => void;
}

export const useToastStore = create<ToastStoreState>((set, get) => ({
  toasts: [],

  pushToast: (input) => {
    const id = `toast-${nextToastSeq++}`;
    const now = Date.now();
    const { next, inserted, evictedIds } = enqueueToastItem(get().toasts, input, id, now);

    for (const evicted of evictedIds) {
      clearToastTimer(evicted);
    }

    set({ toasts: next });
    scheduleToastTimer(inserted.id, inserted.durationMs, (expiredId) => {
      get().dismissToast(expiredId);
    });

    return inserted.id;
  },

  dismissToast: (id) => {
    clearToastTimer(id);
    set((s) => ({
      toasts: s.toasts.filter((t) => t.id !== id),
    }));
  },

  pauseToast: (id) => {
    const entry = activeTimers.get(id);
    if (!entry || !entry.timer) return;
    clearTimeout(entry.timer);
    const elapsed = Date.now() - entry.startedAt;
    entry.timer = null;
    entry.remainingMs = Math.max(0, entry.remainingMs - elapsed);
  },

  resumeToast: (id) => {
    const entry = activeTimers.get(id);
    if (!entry || entry.timer !== null) return;
    const stillVisible = get().toasts.some((t) => t.id === id);
    if (!stillVisible) {
      activeTimers.delete(id);
      return;
    }
    const nextMs = Math.max(800, entry.remainingMs);
    scheduleToastTimer(id, nextMs, (expiredId) => {
      get().dismissToast(expiredId);
    });
  },

  clearToasts: () => {
    for (const id of activeTimers.keys()) {
      clearToastTimer(id);
    }
    set({ toasts: [] });
  },
}));

export function pushToast(input: ToastInput): string {
  return useToastStore.getState().pushToast(input);
}
