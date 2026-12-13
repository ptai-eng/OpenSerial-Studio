import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Keyboard, X } from 'lucide-react';
import { SHORTCUT_GROUPS } from '../../lib/shortcuts';
import { hasOpenOverlay } from '../../lib/overlayStack';
import { getOverlaySnapshot } from '../../hooks/useAnyOverlayOpen';
import { useCommandStore } from '../../store/commandStore';
import { Kbd } from '../ui/Kbd';

export const ShortcutSheet: React.FC = () => {
  const isOpen = useCommandStore((s) => s.isShortcutSheetOpen);
  const closeShortcutSheet = useCommandStore((s) => s.closeShortcutSheet);

  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const raf = window.requestAnimationFrame(() => {
        closeBtnRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    }

    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && prev.isConnected && !hasOpenOverlay(getOverlaySnapshot())) {
      prev.focus();
    }
    return undefined;
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="shortcut-sheet-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closeShortcutSheet();
            }
          }}
          className="fixed inset-0 z-[90] bg-bg/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <motion.div
            data-testid="shortcut-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcut-sheet-title"
            initial={{ opacity: 0, scale: 0.98, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="w-full max-w-lg rounded-2xl bg-surface border border-line-strong shadow-pop overflow-hidden flex flex-col max-h-[82vh]"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-line bg-surface">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-accent-dim border border-accent-border flex items-center justify-center shrink-0">
                  <Keyboard className="w-4 h-4 text-accent" aria-hidden="true" />
                </div>
                <div>
                  <h2 id="shortcut-sheet-title" className="text-sm font-semibold text-fg">
                    Keyboard Shortcuts
                  </h2>
                  <p className="text-[0.6875rem] text-fg-subtle">
                    Press <Kbd>?</Kbd> anytime outside text inputs to toggle this sheet
                  </p>
                </div>
              </div>

              <button
                ref={closeBtnRef}
                type="button"
                onClick={closeShortcutSheet}
                aria-label="Close keyboard shortcuts"
                className="p-1.5 rounded-lg text-fg-subtle hover:text-fg hover:bg-surface-hover transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-5 bg-bg">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.scope} aria-label={`${group.scope} shortcuts`}>
                  <h3 className="text-[0.6875rem] font-semibold uppercase tracking-wider text-fg-subtle mb-2">
                    {group.scope}
                  </h3>
                  <div className="rounded-xl border border-line bg-surface divide-y divide-line overflow-hidden">
                    {group.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-4 px-3.5 py-2.5"
                      >
                        <span className="text-xs text-fg-muted">{item.description}</span>
                        <Kbd keys={item.keys} className="shrink-0" />
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
