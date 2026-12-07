import React from 'react';
import { MoreHorizontal } from 'lucide-react';
import { cn } from '../../lib/utils';
import { IconButton } from './IconButton';
import { Menu, type MenuItem } from './Menu';

export interface ToolbarProps extends React.HTMLAttributes<HTMLDivElement> {
  borderless?: boolean;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  borderless = false,
  className,
  children,
  ...rest
}) => {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 flex-wrap px-3 py-2 min-h-11 bg-surface/70 select-none shrink-0',
        !borderless && 'border-b border-line',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
};

export const ToolbarStart: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  children,
  ...rest
}) => (
  <div className={cn('flex items-center gap-2 min-w-0 flex-wrap', className)} {...rest}>
    {children}
  </div>
);

export interface ToolbarEndProps extends React.HTMLAttributes<HTMLDivElement> {
  overflow?: readonly MenuItem[];
  overflowLabel?: string;
}

export const ToolbarEnd: React.FC<ToolbarEndProps> = ({
  overflow,
  overflowLabel = 'More actions',
  className,
  children,
  ...rest
}) => (
  <div className={cn('flex items-center gap-2 shrink-0 flex-wrap', className)} {...rest}>
    {children}
    {overflow && overflow.length > 0 && (
      <Menu
        ariaLabel={overflowLabel}
        items={overflow}
        trigger={({ open, toggle, triggerRef, ariaProps }) => (
          <IconButton
            ref={triggerRef}
            aria-label={overflowLabel}
            variant="secondary"
            size="sm"
            active={open}
            onClick={toggle}
            {...ariaProps}
          >
            <MoreHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          </IconButton>
        )}
      />
    )}
  </div>
);
