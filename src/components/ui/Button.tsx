import React from 'react';
import { cn } from '../../lib/utils';
import { Kbd } from './Kbd';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  kbd?: string;
  active?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-accent-solid text-on-accent border border-transparent hover:brightness-110 active:brightness-95 shadow-card',
  secondary:
    'bg-surface-2 text-fg border border-line hover:bg-surface-hover hover:border-line-strong',
  ghost:
    'bg-transparent text-fg-muted border border-transparent hover:bg-surface-hover hover:text-fg',
  danger:
    'bg-err-dim text-err-fg border border-err-border hover:bg-err/20',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-xs gap-1.5 rounded-lg',
  md: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'md',
      leftIcon,
      rightIcon,
      kbd,
      active = false,
      type = 'button',
      className,
      children,
      ...rest
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          active && variant === 'secondary' && 'bg-accent-dim text-accent-fg border-accent-border',
          active && variant === 'ghost' && 'bg-surface-2 text-fg border-line',
          className,
        )}
        {...rest}
      >
        {leftIcon && <span className="shrink-0 inline-flex items-center" aria-hidden="true">{leftIcon}</span>}
        {children}
        {rightIcon && <span className="shrink-0 inline-flex items-center" aria-hidden="true">{rightIcon}</span>}
        {kbd && <Kbd keys={kbd} className="ml-0.5" />}
      </button>
    );
  },
);
Button.displayName = 'Button';
