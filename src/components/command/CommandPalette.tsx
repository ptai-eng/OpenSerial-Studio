import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CornerDownLeft, Search, X } from 'lucide-react';
import {
  filterAndRankCommands,
  partitionEmptyQueryCommands,
  type CommandDefinition,
} from '../../lib/commandFuzzy';
import { hasOpenOverlay } from '../../lib/overlayStack';
import { getOverlaySnapshot } from '../../hooks/useAnyOverlayOpen';
import { useCommandStore } from '../../store/commandStore';
import { cn } from '../../lib/utils';
import { Kbd } from '../ui/Kbd';

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const selectors = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  return Array.from(container.querySelectorAll<HTMLElement>(selectors)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

export const CommandPalette: React.FC = () => {
  const isOpen = useCommandStore((s) => s.isOpen);
  const commands = useCommandStore((s) => s.commands);
  const recentIds = useCommandStore((s) => s.recentIds);
  const closePalette = useCommandStore((s) => s.closePalette);
  const openShortcutSheet = useCommandStore((s) => s.openShortcutSheet);
  const executeCommand = useCommandStore((s) => s.executeCommand);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const trimmedQuery = query.trim();

  const sections = useMemo(() => {
    if (!isOpen) return [];
    if (!trimmedQuery) {
      return partitionEmptyQueryCommands(commands, recentIds);
    }
    const ranked = filterAndRankCommands(commands, trimmedQuery, recentIds);
    return ranked.length > 0 ? [{ title: 'Results', items: ranked }] : [];
  }, [isOpen, commands, recentIds, trimmedQuery]);

  const flatItems = useMemo<CommandDefinition[]>(
    () => sections.flatMap((section) => section.items),
    [sections],
  );

  // Reset search state and focus input when palette opens; restore focus when closed cleanly
  useEffect(() => {
    if (isOpen) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuery('');
      setActiveIndex(0);
      const raf = window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(raf);
    }

    // Immediately blur search input so hotkeys ('?', '1'-'6', ']') work during exit animation
    if (inputRef.current && document.activeElement === inputRef.current) {
      inputRef.current.blur();
    }

    const prev = previousFocusRef.current;
    previousFocusRef.current = null;
    if (prev && prev.isConnected && !hasOpenOverlay(getOverlaySnapshot())) {
      prev.focus();
    }
    return undefined;
  }, [isOpen]);

  // Clamp activeIndex whenever filtered list shrinks
  useEffect(() => {
    if (flatItems.length === 0) {
      setActiveIndex(0);
    } else if (activeIndex >= flatItems.length) {
      setActiveIndex(0);
    }
  }, [flatItems.length, activeIndex]);

  // Keep active option visible inside scroll container
  const activeItem = flatItems[activeIndex];
  useEffect(() => {
    if (!isOpen || !activeItem) return;
    const node = optionRefs.current.get(activeItem.id);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [isOpen, activeItem]);

  const activeOptionId = activeItem ? `cmd-opt-${activeItem.id}` : undefined;

  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !dialogRef.current?.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !dialogRef.current?.contains(document.activeElement)
      ) {
        e.preventDefault();
        first.focus();
      }
      return;
    }

    if (flatItems.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (idx + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) => (idx - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(flatItems.length - 1);
    } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (activeItem) {
        e.preventDefault();
        executeCommand(activeItem);
      }
    }
  };

  let runningIndex = -1;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="command-palette-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              closePalette();
            }
          }}
          className="fixed inset-0 z-[100] bg-bg/75 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-4"
        >
          <motion.div
            ref={dialogRef}
            data-testid="command-palette"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={{ opacity: 0, scale: 0.98, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -4 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            onKeyDown={handleDialogKeyDown}
            className="w-full max-w-xl rounded-2xl bg-surface border border-line-strong shadow-pop overflow-hidden flex flex-col max-h-[70vh]"
          >
            {/* Search Input Header */}
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-line bg-surface">
              <Search className="w-4 h-4 text-fg-subtle shrink-0" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls="command-palette-listbox"
                aria-activedescendant={activeOptionId}
                aria-autocomplete="list"
                aria-label="Search commands"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Type a command or search (e.g. light, baud, flash, csv)…"
                className="flex-1 bg-transparent text-sm text-fg placeholder:text-fg-subtle focus:outline-none min-w-0"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setActiveIndex(0);
                    inputRef.current?.focus();
                  }}
                  aria-label="Clear search query"
                  className="p-1 rounded-md text-fg-subtle hover:text-fg hover:bg-surface-hover transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
              <Kbd keys="Esc" />
            </div>

            {/* Results Listbox */}
            <div
              id="command-palette-listbox"
              role="listbox"
              aria-label="Available commands"
              className="flex-1 overflow-y-auto py-2 px-2"
            >
              {flatItems.length === 0 ? (
                <div className="py-10 text-center">
                  <p className="text-sm text-fg-muted">
                    No commands match <span className="font-mono text-fg">"{trimmedQuery}"</span>
                  </p>
                  <p className="text-xs text-fg-subtle mt-1">
                    Try searching for a tab, baud rate, theme, flasher, or diagnostics.
                  </p>
                </div>
              ) : (
                sections.map((section) => (
                  <div key={section.title} className="mb-2 last:mb-0">
                    <div className="px-2.5 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-fg-subtle select-none">
                      {section.title}
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {section.items.map((cmd) => {
                        runningIndex += 1;
                        const itemIdx = runningIndex;
                        const isSelected = itemIdx === activeIndex;
                        const optionId = `cmd-opt-${cmd.id}`;

                        return (
                          <button
                            key={cmd.id}
                            ref={(el) => {
                              if (el) {
                                optionRefs.current.set(cmd.id, el);
                              } else {
                                optionRefs.current.delete(cmd.id);
                              }
                            }}
                            id={optionId}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            tabIndex={-1}
                            onMouseEnter={() => setActiveIndex(itemIdx)}
                            onClick={() => executeCommand(cmd)}
                            className={cn(
                              'w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer',
                              isSelected
                                ? 'bg-accent-dim text-accent-fg border border-accent-border'
                                : 'text-fg hover:bg-surface-hover border border-transparent',
                            )}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-medium truncate">{cmd.label}</span>
                              {cmd.hint && (
                                <span
                                  className={cn(
                                    'text-xs font-mono truncate',
                                    isSelected ? 'text-accent-fg/80' : 'text-fg-subtle',
                                  )}
                                >
                                  {cmd.hint}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {trimmedQuery && (
                                <span className="text-[0.6875rem] text-fg-subtle hidden sm:inline">
                                  {cmd.group}
                                </span>
                              )}
                              {cmd.shortcut && <Kbd keys={cmd.shortcut} />}
                              {isSelected && (
                                <CornerDownLeft
                                  className="w-3.5 h-3.5 text-accent shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Footer Hints */}
            <div className="px-4 py-2 border-t border-line bg-bg flex items-center justify-between gap-3 text-[0.6875rem] text-fg-subtle">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <Kbd>↑↓</Kbd> Navigate
                </span>
                <span className="inline-flex items-center gap-1">
                  <Kbd>↵</Kbd> Run
                </span>
                <span className="inline-flex items-center gap-1">
                  <Kbd keys="Esc" /> Close
                </span>
              </div>
              <button
                type="button"
                onClick={openShortcutSheet}
                className="inline-flex items-center gap-1 text-fg-muted hover:text-fg transition-colors cursor-pointer"
              >
                <span>All shortcuts</span>
                <Kbd>?</Kbd>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
