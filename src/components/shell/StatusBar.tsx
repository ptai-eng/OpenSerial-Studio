import React, { useEffect, useState } from 'react';
import { useStudioStore } from '../../store/useStudioStore';
import { useCommandStore } from '../../store/commandStore';
import { redactBridgeUrl, resolveEffectiveBridgeWsUrl } from '../../lib/bridgeUrl';
import { formatConsoleAsciiText } from '../../lib/parser';
import { cn } from '../../lib/utils';

export const StatusBar: React.FC = () => {
  const status = useStudioStore((s) => s.status);
  const sourceMode = useStudioStore((s) => s.sourceMode);
  const baudRate = useStudioStore((s) => s.baudRate);
  const bridgeWsUrl = useStudioStore((s) => s.bridgeWsUrl);
  const activeProtocol = useStudioStore((s) => s.activeProtocol);
  const bridgeStatus = useStudioStore((s) => s.bridgeStatus);
  const usbDeviceLabel = useStudioStore((s) => s.usbDeviceLabel);
  const lastRxLine = useStudioStore((s) => s.lastRxLine);
  const error = useStudioStore((s) => s.error);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const rateMeter = useStudioStore((s) => s.rateMeter);

  const [rates, setRates] = useState({ linesPerSec: 0, bytesPerSec: 0 });

  useEffect(() => {
    if (status !== 'connected') {
      setRates({ linesPerSec: 0, bytesPerSec: 0 });
      return;
    }
    const interval = setInterval(() => {
      setRates(rateMeter.getRates());
    }, 500);
    return () => clearInterval(interval);
  }, [rateMeter, status]);

  const kbPerSec = (rates.bytesPerSec / 1024).toFixed(1);
  const effectiveBridgeUrl = redactBridgeUrl(
    resolveEffectiveBridgeWsUrl(bridgeWsUrl, typeof window !== 'undefined' ? window.location : null),
  );

  // Compute active port or source label
  let sourceLabel = 'No Port';
  let sourceTitle = 'No USB serial port connected';
  if (sourceMode === 'bridge') {
    if (status === 'connected' || status === 'released_for_flash') {
      sourceLabel = bridgeStatus?.activePort || effectiveBridgeUrl;
      sourceTitle = bridgeStatus?.activePort
        ? `${bridgeStatus.activePort} (${effectiveBridgeUrl})`
        : effectiveBridgeUrl;
    } else if (status === 'connecting') {
      sourceLabel = 'Bridge · Connecting';
      sourceTitle = `Connecting to ${effectiveBridgeUrl}`;
    } else {
      sourceLabel = 'Bridge · Offline';
      sourceTitle = `Bridge target: ${effectiveBridgeUrl}`;
    }
  } else if (status === 'connected') {
    sourceLabel = usbDeviceLabel || 'USB CDC';
    sourceTitle = sourceLabel;
  }

  return (
    <div
      className={cn(
        'h-7 border-t border-line bg-bg px-3 flex items-center justify-between text-[0.6875rem] font-mono text-fg-muted select-none z-20 transition-colors shrink-0',
        error ? 'bg-err-dim text-err-fg border-err-border' : '',
      )}
    >
      {/* Left: Port, Baud, Protocol, Rates */}
      <div className="flex items-center gap-3 overflow-hidden">
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={cn(
              'w-2 h-2 rounded-full',
              status === 'connected'
                ? 'bg-ok'
                : status === 'connecting'
                  ? 'bg-warn animate-pulse'
                  : status === 'released_for_flash'
                    ? 'bg-warn'
                    : status === 'error'
                      ? 'bg-err'
                      : 'bg-fg-subtle',
            )}
          />
          <span
            className="text-fg font-medium truncate max-w-[10rem] sm:max-w-[15rem]"
            title={sourceTitle}
          >
            {sourceLabel}
          </span>
        </div>

        <span className="text-fg-subtle">·</span>
        <span className="shrink-0 tabular-nums">{baudRate} bps</span>

        <span className="text-fg-subtle">·</span>
        <span className="shrink-0 text-fg">
          {activeProtocol ? activeProtocol.toUpperCase() : 'RAW'}
        </span>

        <span className="text-fg-subtle hidden sm:inline">·</span>
        <span className="shrink-0 hidden sm:inline text-accent-fg tabular-nums">
          {rates.linesPerSec} lines/s
        </span>

        <span className="text-fg-subtle hidden sm:inline">·</span>
        <span className="shrink-0 hidden sm:inline text-fg tabular-nums">
          {kbPerSec} kB/s
        </span>

        <span className="text-fg-subtle hidden md:inline">·</span>
        <span className="shrink-0 hidden md:inline text-fg-subtle">0 dropped</span>
      </div>

      {/* Right: Last RX Line (Click to jump to Console) */}
      <div className="flex items-center gap-2 overflow-hidden pl-4">
        {lastRxLine ? (
          <button
            type="button"
            onClick={() => setActiveTab('console')}
            title="Click to view full log in Console"
            className="flex items-center gap-1.5 truncate max-w-[12.5rem] sm:max-w-[20rem] md:max-w-[30rem] text-fg-muted hover:text-fg hover:bg-surface-hover px-1.5 py-0.5 rounded transition-colors text-left cursor-pointer"
          >
            <span className="text-fg-subtle shrink-0">RX:</span>
            <span className="truncate">{formatConsoleAsciiText(lastRxLine)}</span>
          </button>
        ) : rates.bytesPerSec > 0 ? (
          <button
            type="button"
            onClick={() => setActiveTab('framebuffer')}
            title="Receiving binary Framebuffer stream — click to open Framebuffer"
            className="flex items-center gap-1.5 truncate text-accent-fg hover:bg-surface-hover px-1.5 py-0.5 rounded transition-colors text-left cursor-pointer"
          >
            <span className="truncate">Binary stream ({kbPerSec} kB/s)</span>
          </button>
        ) : (
          <span className="text-fg-subtle italic">No incoming data</span>
        )}
        <span className="text-fg-subtle hidden sm:inline">·</span>
        <button
          type="button"
          onClick={() => useCommandStore.getState().openShortcutSheet()}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          className="hidden sm:inline-flex items-center justify-center w-5 h-5 rounded text-[0.6875rem] font-mono text-fg-subtle hover:text-fg hover:bg-surface-hover transition-colors shrink-0 cursor-pointer"
        >
          ?
        </button>
      </div>
    </div>
  );
};
