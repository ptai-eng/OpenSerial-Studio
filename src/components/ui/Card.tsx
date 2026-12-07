import React from 'react';
import { cn } from '../../lib/utils';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  inset?: boolean;
  padding?: 'none' | 'sm' | 'md';
}

const PADDING_CLASSES = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
} as const;

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ inset = false, padding = 'none', className, ...rest }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          inset
            ? 'bg-inset border border-line rounded-lg'
            : 'bg-surface border border-line shadow-card rounded-xl',
          PADDING_CLASSES[padding],
          className,
        )}
        {...rest}
      />
    );
  },
);
Card.displayName = 'Card';
