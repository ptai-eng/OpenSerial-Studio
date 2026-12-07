import React from 'react';
import { cn } from '../../lib/utils';
import { formatShortcutLabel } from '../../lib/shortcuts';

export type IconButtonVariant = 'ghost' | 'secondary' | 'danger';
export type IconButtonSize = 'sm' | 'md';

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  'aria-label': string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  shortcut?: string;
  active?: boolean;
}

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  ghost: 'bg-transparent text-fg-muted border border-transparent hover:bg-surface-hover hover:text-fg',
  secondary: 'bg-surface border border-line text-fg-muted hover:bg-surface-hover hover:text-fg hover:border-line-strong',
  danger: 'bg-err-dim text-err-fg border border-err-border hover:bg-err/20',
};

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: 'h-7 w-7 rounded-lg',
  md: 'h-8 w-8 rounded-lg',
};

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      'aria-label': ariaLabel,
      variant = 'ghost',
      size = 'md',
      shortcut,
      active = false,
      title,
      type = 'button',
      className,
      children,
      ...rest
    },
    ref,
  ) => {
    const baseTitle = title ?? ariaLabel;
    const computedTitle = shortcut
      ? `${baseTitle} (${formatShortcutLabel(shortcut)})`
      : baseTitle;

    return (
      <button
        ref={ref}
        type={type}
        aria-label={ariaLabel}
        title={computedTitle}
        className={cn(
          'inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          active && 'bg-accent-dim text-accent-fg border-accent-border',
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    );
  },
);
IconButton.displayName = 'IconButton';
