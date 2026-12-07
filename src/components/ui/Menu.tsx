import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Kbd } from './Kbd';

export interface MenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  checked?: boolean;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
  testId?: string;
}

export interface MenuProps {
  items: readonly MenuItem[];
  ariaLabel: string;
  align?: 'left' | 'right';
  className?: string;
  trigger: (props: {
    open: boolean;
    toggle: () => void;
    triggerRef: React.RefObject<HTMLButtonElement | null>;
    ariaProps: {
      'aria-haspopup': 'menu';
      'aria-expanded': boolean;
    };
  }) => React.ReactNode;
}

export const Menu: React.FC<MenuProps> = ({
  items,
  ariaLabel,
  align = 'right',
  className,
  trigger,
}) => {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;

    const firstEnabled = items.findIndex((i) => !i.disabled);
    const checkedIndex = items.findIndex((i) => !i.disabled && i.checked);
    const startIdx = checkedIndex >= 0 ? checkedIndex : Math.max(0, firstEnabled);
    setActiveIndex(startIdx);
    const raf = requestAnimationFrame(() => {
      itemRefs.current[startIdx]?.focus();
    });

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, items]);

  const moveFocus = (delta: number) => {
    const enabled = items.map((item, i) => (item.disabled ? -1 : i)).filter((i) => i >= 0);
    if (enabled.length === 0) return;
    const pos = enabled.indexOf(activeIndex);
    const next = enabled[(pos + delta + enabled.length) % enabled.length];
    setActiveIndex(next);
    itemRefs.current[next]?.focus();
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocus(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocus(-1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      const first = items.findIndex((i) => !i.disabled);
      if (first >= 0) {
        setActiveIndex(first);
        itemRefs.current[first]?.focus();
      }
    } else if (event.key === 'End') {
      event.preventDefault();
      for (let i = items.length - 1; i >= 0; i--) {
        if (!items[i].disabled) {
          setActiveIndex(i);
          itemRefs.current[i]?.focus();
          break;
        }
      }
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className={cn('relative inline-flex', className)}>
      {trigger({
        open,
        toggle: () => setOpen((prev) => !prev),
        triggerRef,
        ariaProps: {
          'aria-haspopup': 'menu',
          'aria-expanded': open,
        },
      })}

      {open && (
        <div
          role="menu"
          aria-label={ariaLabel}
          onKeyDown={handleMenuKeyDown}
          className={cn(
            'absolute top-full mt-1.5 min-w-[11rem] rounded-xl bg-surface border border-line shadow-pop p-1 z-50',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          {items.map((item, idx) => {
            const isRadio = item.checked !== undefined;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role={isRadio ? 'menuitemradio' : 'menuitem'}
                aria-checked={isRadio ? item.checked : undefined}
                disabled={item.disabled}
                data-testid={item.testId}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  if (item.disabled) return;
                  item.onSelect();
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
                  item.danger
                    ? 'text-err-fg hover:bg-err-dim focus:bg-err-dim'
                    : 'text-fg hover:bg-surface-hover focus:bg-surface-hover',
                  idx === activeIndex && !item.disabled && (item.danger ? 'bg-err-dim' : 'bg-surface-hover'),
                )}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {item.icon && (
                    <span className="shrink-0 text-fg-muted inline-flex items-center" aria-hidden="true">
                      {item.icon}
                    </span>
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {item.shortcut && <Kbd keys={item.shortcut} />}
                  {isRadio && (
                    <Check
                      className={cn('w-3.5 h-3.5 text-accent', item.checked ? 'opacity-100' : 'opacity-0')}
                      aria-hidden="true"
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
