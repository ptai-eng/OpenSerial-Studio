import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertOctagon, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastVariant } from '../../lib/toastQueue';
import { useToastStore } from '../../store/toastStore';
import { cn } from '../../lib/utils';

const VARIANT_STYLES: Record<
  ToastVariant,
  { border: string; iconColor: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  ok: {
    border: 'border-ok-border',
    iconColor: 'text-ok',
    Icon: CheckCircle2,
  },
  warn: {
    border: 'border-warn-border',
    iconColor: 'text-warn',
    Icon: AlertTriangle,
  },
  error: {
    border: 'border-err-border',
    iconColor: 'text-err',
    Icon: AlertOctagon,
  },
  info: {
    border: 'border-accent-border',
    iconColor: 'text-accent',
    Icon: Info,
  },
};

export const Toaster: React.FC = () => {
  const toasts = useToastStore((s) => s.toasts);
  const dismissToast = useToastStore((s) => s.dismissToast);
  const pauseToast = useToastStore((s) => s.pauseToast);
  const resumeToast = useToastStore((s) => s.resumeToast);

  return (
    <div
      data-testid="toaster"
      aria-label="Notifications"
      className="fixed bottom-10 right-4 z-[120] flex flex-col gap-2 w-[22rem] max-w-[calc(100vw-2rem)] pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const { border, iconColor, Icon } = VARIANT_STYLES[toast.variant];
          const isError = toast.variant === 'error';

          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              role={isError ? 'alert' : 'status'}
              aria-live={isError ? 'assertive' : 'polite'}
              aria-atomic="true"
              onMouseEnter={() => pauseToast(toast.id)}
              onMouseLeave={() => resumeToast(toast.id)}
              onFocus={() => pauseToast(toast.id)}
              onBlur={() => resumeToast(toast.id)}
              className={cn(
                'pointer-events-auto rounded-xl bg-surface border shadow-pop px-3.5 py-2.5 flex items-start gap-2.5',
                border,
              )}
            >
              <Icon className={cn('w-4 h-4 shrink-0 mt-0.5', iconColor)} aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-fg leading-snug">{toast.title}</div>
                {toast.description && (
                  <p className="text-[0.6875rem] text-fg-muted mt-0.5 leading-snug break-words">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="p-0.5 rounded text-fg-subtle hover:text-fg hover:bg-surface-hover transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
