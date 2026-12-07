import React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, X, Zap } from 'lucide-react';
import { getSuggestedBaudCandidates, type BaudDirection } from '../../lib/autoSerial';
import type { AutoScanProgress } from '../../hooks/useWebSerial';

export interface BaudScanNotice {
  type: 'matched' | 'not_found';
  message: string;
}

interface BaudSuggestionBannerProps {
  currentBaudRate: number;
  chipLabel?: string | null;
  direction?: BaudDirection;
  rememberedBaud?: number | null;
  canAutoScan?: boolean;
  isScanning?: boolean;
  scanProgress?: AutoScanProgress | null;
  scanNotice?: BaudScanNotice | null;
  onAutoScan?: () => void;
  onCancelScan?: () => void;
  onSelectBaud: (baud: number) => void;
  onDismiss: () => void;
}

export const BaudSuggestionBanner: React.FC<BaudSuggestionBannerProps> = ({
  currentBaudRate,
  chipLabel,
  direction = 'unknown',
  rememberedBaud = null,
  canAutoScan = false,
  isScanning = false,
  scanProgress = null,
  scanNotice = null,
  onAutoScan,
  onCancelScan,
  onSelectBaud,
  onDismiss,
}) => {
  if (isScanning) {
    return (
      <div className="bg-accent-dim border-b border-accent-border px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-fg z-20 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Loader2 className="w-3.5 h-3.5 text-accent animate-spin shrink-0" />
          <span className="font-medium">
            {scanProgress ? (
              <>
                Auto-scanning baud rate: testing{' '}
                <span className="font-mono text-accent-fg font-semibold">{scanProgress.currentBaud} bps</span>{' '}
                <span className="font-mono text-fg-muted">
                  ({scanProgress.index}/{scanProgress.total})
                </span>
              </>
            ) : (
              'Auto-scanning standard baud rates...'
            )}
            <span className="text-fg-muted hidden sm:inline">
              {' '}
              — listening for readable UART traffic
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={onCancelScan}
          className="px-2.5 py-0.5 rounded bg-surface hover:bg-surface-hover text-fg border border-line font-medium transition-colors shrink-0"
        >
          Cancel
        </button>
      </div>
    );
  }

  if (scanNotice) {
    const isMatched = scanNotice.type === 'matched';
    return (
      <div
        className={
          isMatched
            ? 'bg-ok-dim border-b border-ok-border px-4 py-2 flex items-center justify-between gap-2 text-xs text-fg z-20 shrink-0'
            : 'bg-warn-dim border-b border-warn-border px-4 py-2 flex items-center justify-between gap-2 text-xs text-fg z-20 shrink-0'
        }
      >
        <div className="flex items-center gap-2 min-w-0">
          {isMatched ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-warn shrink-0" />
          )}
          <span className="font-medium truncate">{scanNotice.message}</span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss baud scan notice"
          className="text-fg-muted hover:text-fg p-0.5 shrink-0 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  const suggestions = getSuggestedBaudCandidates(currentBaudRate, {
    direction,
    rememberedBaud,
  }).slice(0, 5);

  const directionHint =
    direction === 'higher'
      ? 'likely higher baud'
      : direction === 'lower'
        ? 'likely lower baud'
        : null;

  return (
    <div className="bg-warn-dim border-b border-warn-border px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-fg z-20 shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="w-3.5 h-3.5 text-warn shrink-0" />
        <span className="font-medium">
          Incoming stream looks garbled at{' '}
          <span className="font-mono text-warn-fg font-semibold">{currentBaudRate} bps</span>
          {chipLabel ? <span className="text-fg-muted"> ({chipLabel})</span> : null}
          {directionHint ? (
            <span className="text-warn-fg"> · {directionHint}</span>
          ) : null}
          .
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {canAutoScan && onAutoScan && (
          <button
            type="button"
            onClick={onAutoScan}
            className="flex items-center gap-1 px-2.5 py-0.5 rounded bg-accent-dim hover:bg-accent/20 text-accent-fg border border-accent-border font-semibold transition-colors"
            title="Automatically probe standard baud rates on this port without re-opening the browser picker"
          >
            <Zap className="w-3 h-3 text-accent" />
            <span>Auto-Scan Baud</span>
          </button>
        )}

        {suggestions.map((baud) => {
          const isRemembered = rememberedBaud !== null && baud === rememberedBaud;
          return (
            <button
              key={baud}
              type="button"
              onClick={() => onSelectBaud(baud)}
              className={
                isRemembered
                  ? 'px-2 py-0.5 rounded bg-accent-dim hover:bg-accent/20 text-accent-fg border border-accent-border font-mono font-semibold transition-colors'
                  : 'px-2 py-0.5 rounded bg-surface hover:bg-surface-hover text-accent-fg border border-line font-mono font-medium transition-colors'
              }
              title={
                isRemembered
                  ? `Last working baud for this USB device — click to reconnect at ${baud} bps`
                  : `Reconnect port at ${baud} bps`
              }
            >
              {baud}
            </button>
          );
        })}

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
          aria-label="Dismiss baud suggestion"
          className="text-fg-muted hover:text-fg p-0.5 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
