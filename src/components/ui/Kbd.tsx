import React from 'react';
import { cn } from '../../lib/utils';
import { formatShortcutLabel } from '../../lib/shortcuts';

export interface KbdProps extends React.HTMLAttributes<HTMLElement> {
  keys?: string;
}

export const Kbd: React.FC<KbdProps> = ({ keys, children, className, ...rest }) => {
  const display = keys !== undefined ? formatShortcutLabel(keys) : children;
  return (
    <kbd
      className={cn(
        'inline-flex items-center justify-center font-mono text-[0.625rem] leading-none px-1.5 py-0.5 rounded bg-surface-2 border border-line text-fg-subtle select-none whitespace-nowrap',
        className,
      )}
      {...rest}
    >
      {display}
    </kbd>
  );
};
