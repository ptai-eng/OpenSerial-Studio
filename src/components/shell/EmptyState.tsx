import React from 'react';
import { ArrowRight, Loader2, type LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Badge } from '../ui/Badge';
import { Button, type ButtonVariant } from '../ui/Button';
import { Card } from '../ui/Card';
import { Kbd } from '../ui/Kbd';

export interface EmptyStateAction {
  label: string;
  onClick: () => void;
  variant?: Extract<ButtonVariant, 'primary' | 'secondary' | 'ghost'>;
  icon?: React.ReactNode;
  disabled?: boolean;
  testId?: string;
}

export interface EmptyStateProps {
  icon?: LucideIcon;
  badge?: string;
  title: string;
  description: string;
  actions?: readonly EmptyStateAction[];
  hint?: { kbd: string; text: string };
  code?: string;
  status?: 'idle' | 'waiting';
  elapsedLabel?: string;
  testId?: string;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  badge,
  title,
  description,
  actions,
  hint,
  code,
  status = 'idle',
  elapsedLabel,
  testId,
  className,
}) => {
  return (
    <div
      data-testid={testId}
      className={cn(
        'w-full max-w-xl mx-auto my-auto px-6 py-5 flex flex-col items-center text-center',
        className,
      )}
    >
      {(badge || status === 'waiting') && (
        <div className="flex items-center gap-2 mb-3">
          {badge && (
            <Badge tone="accent" dot={status === 'waiting'} pulse={status === 'waiting'}>
              {badge}
            </Badge>
          )}
          {elapsedLabel && (
            <Badge tone="neutral" className="tabular-nums">
              {elapsedLabel}
            </Badge>
          )}
        </div>
      )}

      {Icon && (
        <div className="w-11 h-11 rounded-xl bg-surface border border-line shadow-card flex items-center justify-center mb-3">
          {status === 'waiting' ? (
            <Loader2 className="w-5 h-5 text-accent animate-spin" aria-hidden="true" />
          ) : (
            <Icon className="w-5 h-5 text-accent" aria-hidden="true" />
          )}
        </div>
      )}

      <h3 className="text-base font-semibold text-fg tracking-tight mb-1.5">{title}</h3>
      <p className="text-xs text-fg-muted max-w-md leading-relaxed mb-4">{description}</p>

      {code && (
        <Card inset className="w-full p-3.5 text-left mb-4 overflow-x-auto">
          <pre className="font-mono text-[0.6875rem] leading-relaxed text-fg-muted whitespace-pre-wrap break-words">
            {code}
          </pre>
        </Card>
      )}

      {actions && actions.length > 0 && (
        <div className="flex items-center justify-center flex-wrap gap-2">
          {actions.map((action, idx) => (
            <Button
              key={`${action.label}-${idx}`}
              variant={action.variant ?? (idx === 0 ? 'primary' : 'secondary')}
              onClick={action.onClick}
              disabled={action.disabled}
              data-testid={action.testId}
              leftIcon={action.icon}
              rightIcon={idx === 0 && !action.icon ? <ArrowRight className="w-3.5 h-3.5" /> : undefined}
            >
              {action.label}
            </Button>
          ))}
        </div>
      )}

      {hint && (
        <p className="mt-4 text-[0.6875rem] text-fg-subtle flex items-center gap-1.5">
          <Kbd keys={hint.kbd} />
          <span>{hint.text}</span>
        </p>
      )}
    </div>
  );
};
