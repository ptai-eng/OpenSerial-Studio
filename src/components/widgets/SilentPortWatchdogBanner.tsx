import React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, SlidersHorizontal, X, Zap } from 'lucide-react';
import type {
  SerialControlLinesMode,
  SilentRxWatchdogState,
} from '../../lib/serialSignals';

export interface SilentPortWatchdogBannerProps {
  state: SilentRxWatchdogState;
  currentBaudRate: number;
  chipLabel?: string | null;
  controlLinesMode: SerialControlLinesMode;
  canAutoScan?: boolean;
  onSafeReset: () => void;
  onAutoScan?: () => void;
  onOpenSettings: () => void;
  onDismiss: () => void;
}

export const SilentPortWatchdogBanner: React.FC<SilentPortWatchdogBannerProps> = ({
  state,
  currentBaudRate,
  chipLabel,
  controlLinesMode,
  canAutoScan = false,
  onSafeReset,
  onAutoScan,
  onOpenSettings,
  onDismiss,
}) => {
  if (state.phase === 'idle' || state.phase === 'armed') {
    return null;
  }

  const deviceTag = chipLabel ? ` (${chipLabel})` : '';

  if (
    state.phase === 'auto_resetting' ||
    state.phase === 'manual_resetting' ||
    state.phase === 'verifying_after_reset'
  ) {
    const isAuto = state.phase === 'auto_resetting';
    const isManual = state.phase === 'manual_resetting';
    return (
      <div
        data-testid="silent-watchdog-waiting-banner"
        role="status"
        aria-live="polite"
        className="bg-accent-dim border-b border-accent-border px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-fg z-20 shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Loader2 className="w-3.5 h-3.5 text-accent animate-spin shrink-0" />
          <span className="font-medium">
            {isAuto ? (
              <>
                No data received after 3s at{' '}
                <span className="font-mono text-accent-fg font-semibold">{currentBaudRate} bps</span>
                {deviceTag ? <span className="text-fg-muted">{deviceTag}</span> : null} — running
                automatic Safe Reset once (1/1), please wait...
              </>
            ) : isManual ? (
              <>
                Sending Safe Reset pulse at{' '}
                <span className="font-mono text-accent-fg font-semibold">{currentBaudRate} bps</span>
                {deviceTag ? <span className="text-fg-muted">{deviceTag}</span> : null} — please
                wait...
              </>
            ) : (
              <>
                Safe Reset sent — waiting for board boot and serial data
                <span className="text-fg-muted hidden sm:inline">
                  {' '}
                  (please wait ~3s)...
                </span>
              </>
            )}
          </span>
        </div>

        {state.phase === 'verifying_after_reset' && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss reset waiting notice"
            className="text-fg-muted hover:text-fg p-0.5 shrink-0 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  if (state.phase === 'recovered') {
    return (
      <div
        data-testid="silent-watchdog-recovered-banner"
        role="status"
        aria-live="polite"
        className="bg-ok-dim border-b border-ok-border px-4 py-2 flex items-center justify-between gap-2 text-xs text-fg z-20 shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0" />
          <span className="font-medium truncate">
            Board recovered via Safe Reset{deviceTag} — receiving live serial data.
          </span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss recovery notice"
          className="text-fg-muted hover:text-fg p-0.5 shrink-0 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const stallDetail = state.autoResetAttempted
    ? 'Still 0 bytes after automatic Safe Reset (1/1). Check baud rate, TX/RX wiring, or retry Safe Reset.'
    : state.skipReason === 'no-touch-mode' || controlLinesMode === 'no-touch'
      ? '0 bytes after 3s (auto-reset skipped because Control Lines is set to No-Touch).'
      : state.skipReason === 'native-cdc-mode' ||
          state.skipReason === 'native-cdc-auto' ||
          controlLinesMode === 'native-cdc'
        ? '0 bytes after 3s (auto-reset skipped for Native USB-CDC to keep DTR high). Press board RESET or send a newline.'
        : '0 bytes received after 3s. Check baud rate, wiring, or try Safe Reset Board.';

  return (
    <div
      data-testid="silent-watchdog-stalled-banner"
      role="status"
      aria-live="polite"
      className="bg-warn-dim border-b border-warn-border px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-fg z-20 shrink-0"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="w-3.5 h-3.5 text-warn shrink-0" />
        <span className="font-medium">
          Connected at{' '}
          <span className="font-mono text-warn-fg font-semibold">{currentBaudRate} bps</span>
          {deviceTag ? <span className="text-fg-muted">{deviceTag}</span> : null}:{' '}
          {stallDetail}{' '}
          <span className="text-fg-muted hidden lg:inline">
            Ignore if waiting on an idle REPL or slow sensor.
          </span>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        <button
          type="button"
          data-testid="safe-reset-board-btn"
          onClick={onSafeReset}
          className="flex items-center gap-1 px-2.5 py-0.5 rounded bg-accent-dim hover:bg-accent/20 text-accent-fg border border-accent-border font-semibold transition-colors"
          title="Pulse EN/DTR/RTS cleanly (Windows usbser.sys-safe) to reboot the board into flash mode"
        >
          <RotateCcw className="w-3 h-3 text-accent" />
          <span>Safe Reset Board</span>
        </button>

        {canAutoScan && onAutoScan && (
          <button
            type="button"
            onClick={onAutoScan}
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-surface hover:bg-surface-hover text-warn-fg border border-warn-border font-medium transition-colors"
            title="Automatically probe standard baud rates on this USB port"
          >
            <Zap className="w-3 h-3 text-warn" />
            <span>Auto-Scan Baud</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-1 px-2 py-0.5 rounded bg-surface hover:bg-surface-hover text-fg border border-line font-medium transition-colors"
          title="Configure DTR/RTS Control Lines override in Settings"
        >
          <SlidersHorizontal className="w-3 h-3 text-fg-muted" />
          <span>Control Lines</span>
        </button>

        <button
          type="button"
          onClick={onDismiss}
          className="px-2 py-0.5 rounded text-fg-muted hover:text-fg hover:bg-surface-hover transition-colors"
        >
          Ignore
        </button>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss silent port notice"
          className="text-fg-muted hover:text-fg p-0.5 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
