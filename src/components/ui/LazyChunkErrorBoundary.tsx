import React from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface LazyChunkErrorBoundaryProps {
  children: React.ReactNode;
  label?: string;
  onReset?: () => void;
  className?: string;
}

interface LazyChunkErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class LazyChunkErrorBoundary extends React.Component<
  LazyChunkErrorBoundaryProps,
  LazyChunkErrorBoundaryState
> {
  state: LazyChunkErrorBoundaryState = { hasError: false, errorMessage: null };

  static getDerivedStateFromError(error: unknown): LazyChunkErrorBoundaryState {
    const errorMessage = error instanceof Error ? error.message : 'Unable to load module.';
    return { hasError: true, errorMessage };
  }

  componentDidCatch(_error: unknown) {
    // Error captured in state for user-driven recovery; never auto-reloads mid-session.
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: null });
    this.props.onReset?.();
  };

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const label = this.props.label ?? 'this view';
    return (
      <div
        role="alert"
        data-testid="lazy-chunk-error"
        className={cn(
          'flex h-full w-full items-center justify-center bg-bg p-6 text-fg',
          this.props.className,
        )}
      >
        <div className="max-w-md w-full rounded-xl border border-line bg-surface p-5 shadow-card flex flex-col items-center text-center gap-3">
          <div className="w-10 h-10 rounded-lg border border-warn-border bg-warn-dim flex items-center justify-center">
            <AlertTriangle className="w-5 h-5 text-warn" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-fg">Failed to load {label}</h3>
            <p className="text-xs text-fg-muted leading-relaxed">
              The module chunk could not be loaded — usually after an app update or dropped
              connection. Active serial sessions remain untouched until you reload.
            </p>
            {this.state.errorMessage && (
              <p className="font-mono text-[0.6875rem] text-fg-muted break-words pt-1">
                {this.state.errorMessage}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-hover border border-line text-xs font-medium text-fg transition-colors"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent-dim hover:bg-accent/20 border border-accent-border text-xs font-medium text-accent-fg transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reload Studio
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export interface TabLoadingFallbackProps {
  label?: string;
  className?: string;
}

export const TabLoadingFallback: React.FC<TabLoadingFallbackProps> = ({ label, className }) => (
  <div
    data-testid="tab-loading-fallback"
    className={cn(
      'flex h-full w-full items-center justify-center gap-2 bg-bg text-xs text-fg-muted',
      className,
    )}
  >
    <Loader2 className="w-4 h-4 text-accent animate-spin" aria-hidden="true" />
    <span>{label ? `Loading ${label}...` : 'Loading view...'}</span>
  </div>
);
