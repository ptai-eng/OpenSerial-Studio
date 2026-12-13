export type ToastVariant = 'info' | 'ok' | 'warn' | 'error';

export const MAX_VISIBLE_TOASTS = 3;
export const DEFAULT_TOAST_DURATION_MS = 4000;
export const ERROR_TOAST_DURATION_MS = 8000;

export interface ToastInput {
  variant?: ToastVariant;
  title: string;
  description?: string;
  key?: string;
  durationMs?: number;
}

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
  key?: string;
  durationMs: number;
  createdAt: number;
}

export function resolveToastDuration(variant: ToastVariant, explicitDurationMs?: number): number {
  if (typeof explicitDurationMs === 'number' && Number.isFinite(explicitDurationMs)) {
    return Math.max(0, Math.round(explicitDurationMs));
  }
  return variant === 'error' ? ERROR_TOAST_DURATION_MS : DEFAULT_TOAST_DURATION_MS;
}

/**
 * Pure toast queue reducer:
 * - Deduplicates by `key` when provided (replaces existing toast with same key and bumps it to newest).
 * - Caps visible stack at `MAX_VISIBLE_TOASTS` (3), evicting oldest entries.
 */
export function enqueueToastItem(
  current: readonly ToastItem[],
  input: ToastInput,
  id: string,
  nowMs: number,
  maxVisible = MAX_VISIBLE_TOASTS,
): { next: ToastItem[]; inserted: ToastItem; evictedIds: string[] } {
  const variant: ToastVariant = input.variant ?? 'info';
  const inserted: ToastItem = {
    id,
    variant,
    title: input.title,
    description: input.description,
    key: input.key,
    durationMs: resolveToastDuration(variant, input.durationMs),
    createdAt: nowMs,
  };

  const evictedIds: string[] = [];
  const filtered: ToastItem[] = [];
  for (const item of current) {
    if (input.key && item.key === input.key) {
      evictedIds.push(item.id);
      continue;
    }
    filtered.push(item);
  }

  filtered.push(inserted);
  while (filtered.length > maxVisible) {
    const removed = filtered.shift();
    if (removed) evictedIds.push(removed.id);
  }

  return { next: filtered, inserted, evictedIds };
}
