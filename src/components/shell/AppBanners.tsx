import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Cpu, Radio, RefreshCw, X, Zap } from 'lucide-react';
import type { AppBannersModel } from '../../app/serialTypes';
import type { ConnectionStatus } from '../../hooks/useWebSerial';
import { getBrowserContextWarnings } from '../../lib/bridgeUrl';
import { isHardwareSessionBusy, type PwaUpdateController } from '../../lib/pwaUpdate';
import { registerStudioPwaUpdater } from '../../lib/registerStudioPwa';
import { isRadioBreakerActiveForView } from '../../lib/studioSync';
import { cn } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import { BaudSuggestionBanner } from '../widgets/BaudSuggestionBanner';
import { SilentPortWatchdogBanner } from '../widgets/SilentPortWatchdogBanner';

export interface AppBannersProps {
  model: AppBannersModel;
  status: ConnectionStatus;
  error: string | null;
  isRecording: boolean;
  logCount: number;
  onClearError: () => void;
  onStopRecording: () => void;
  onDisconnect: () => Promise<void> | void;
  onSwitchToBridge: () => void;
  onOpenWebFlasher: () => void;
  onOpenSettings: () => void;
}

export const AppBanners: React.FC<AppBannersProps> = ({
  model,
  status,
  error,
  isRecording,
  logCount,
  onClearError,
  onStopRecording,
  onDisconnect,
  onSwitchToBridge,
  onOpenWebFlasher,
  onOpenSettings,
}) => {
  const activeTab = useStudioStore((s) => s.activeTab);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const sourceMode = useStudioStore((s) => s.sourceMode);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const studioModeOverride = useStudioStore((s) => s.studioModeOverride);
  const setStudioModeOverride = useStudioStore((s) => s.setStudioModeOverride);
  const isFlasherOpen = useStudioStore((s) => s.isFlasherOpen);

  // Prompt-only PWA update state (never calls window.location.reload() mid-session)
  const pwaUpdaterRef = useRef<PwaUpdateController | null>(null);
  const [pwaUpdateAvailable, setPwaUpdateAvailable] = useState(false);
  const [isApplyingPwaUpdate, setIsApplyingPwaUpdate] = useState(false);

  const isRecordingRef = useRef(isRecording);
  isRecordingRef.current = isRecording;
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    const subscription = registerStudioPwaUpdater({
      onUpdateReady: () => setPwaUpdateAvailable(true),
    });
    if (!subscription) return;
    pwaUpdaterRef.current = subscription.controller;
    return () => {
      subscription.dispose();
    };
  }, []);

  const [dismissedContextWarning, setDismissedContextWarning] = useState(false);
  const contextWarnings = useMemo(() => getBrowserContextWarnings(), []);
  const activeContextWarning =
    sourceMode === 'usb' && !dismissedContextWarning ? (contextWarnings[0] ?? null) : null;

  const { brownout, baud, watchdog, studioSupport } = model;

  return (
    <>
      {/* 1. Prompt-only PWA update banner (never interrupts active serial/flash sessions) */}
      {pwaUpdateAvailable && (
        <div
          data-testid="pwa-update-banner"
          className="bg-accent-dim border-b border-accent-border px-4 py-2 flex items-center justify-between gap-3 text-xs text-fg z-20 shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <RefreshCw className="w-3.5 h-3.5 text-accent shrink-0" />
            <span className="font-semibold shrink-0">Update Ready:</span>
            <span className="text-fg-muted truncate">
              {isRecording && logCount > 0
                ? `Recording in progress (${logCount.toLocaleString()} rows in memory — export CSV first if needed). Reloading stays paused until you click below.`
                : isHardwareSessionBusy({ status, isRecording, isFlasherOpen })
                  ? 'A newer version of OpenSerial Studio was cached. Your active hardware session stays untouched until you reload.'
                  : 'A newer version of OpenSerial Studio is ready to activate.'}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isApplyingPwaUpdate}
              onClick={() => {
                const controller = pwaUpdaterRef.current;
                if (!controller) return;
                setIsApplyingPwaUpdate(true);
                void controller
                  .applyUpdate(async () => {
                    if (isRecordingRef.current) {
                      onStopRecording();
                    }
                    if (
                      statusRef.current === 'connected' ||
                      statusRef.current === 'connecting' ||
                      statusRef.current === 'released_for_flash'
                    ) {
                      await onDisconnect();
                    }
                  })
                  .then((applied) => {
                    if (!applied) {
                      setIsApplyingPwaUpdate(false);
                    }
                  });
              }}
              className="flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-surface hover:bg-surface-hover disabled:opacity-50 text-accent-fg border border-accent-border font-medium whitespace-nowrap transition-colors"
            >
              <RefreshCw className={cn('w-3 h-3', isApplyingPwaUpdate && 'animate-spin')} />
              {isHardwareSessionBusy({ status, isRecording, isFlasherOpen })
                ? 'Disconnect & Reload'
                : 'Reload to Update'}
            </button>
            <button
              type="button"
              onClick={() => {
                pwaUpdaterRef.current?.dismiss();
                setPwaUpdateAvailable(false);
              }}
              aria-label="Dismiss update notice"
              className="text-fg-muted hover:text-fg p-0.5 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 2. Passive MCU Brownout Warning + Auto-Sync Radio Circuit Breaker (ESP32 E BOD) */}
      {status === 'connected' && brownout.count > 0 && !brownout.dismissed && (() => {
        const isRadioBreakerActive = isRadioBreakerActiveForView({
          radioBrownoutTripped: brownout.radioTripped,
          studioDevice,
          activeTab,
          studioModeOverride,
        });
        return (
          <div
            data-testid="brownout-warning-banner"
            className="bg-warn-dim border-b border-warn-border px-4 py-2 flex items-center justify-between gap-3 text-xs text-fg z-20 shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Zap className="w-3.5 h-3.5 text-warn shrink-0" />
              <span className="font-semibold shrink-0">
                MCU Brownout Detected (E BOD ×{brownout.count}):
              </span>
              <span className="text-fg-muted truncate">
                {isRadioBreakerActive
                  ? 'Radio Auto-Sync paused after USB 5V brownout so Telemetry stays alive. Use a shorter data USB cable, plug directly into a PC port, or unplug extra boards.'
                  : sourceMode === 'usb'
                    ? 'Board is resetting due to USB 5V power sag. Try a shorter USB cable, direct PC port, unplug extra boards, or flash the latest low-inrush firmware.'
                    : 'Board is resetting due to USB 5V power sag. Try a shorter USB cable, direct PC port, unplug extra boards, or update firmware via USB Web Flasher.'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isRadioBreakerActive && (
                <button
                  type="button"
                  data-testid="brownout-retry-radio-btn"
                  onClick={brownout.onRetryRadio}
                  className="px-2 py-0.5 rounded bg-accent-dim hover:bg-accent/20 text-accent-fg border border-accent-border font-medium whitespace-nowrap transition-colors"
                >
                  Retry Radio
                </button>
              )}
              {isRadioBreakerActive && (activeTab === 'wireless' || studioModeOverride === 'all') && (
                <button
                  type="button"
                  data-testid="brownout-telemetry-btn"
                  onClick={() => {
                    if (studioModeOverride === 'all') {
                      setStudioModeOverride('auto');
                    }
                    setActiveTab('telemetry');
                  }}
                  className="px-2 py-0.5 rounded bg-surface hover:bg-surface-hover text-warn-fg border border-warn-border font-medium whitespace-nowrap transition-colors"
                >
                  Telemetry
                </button>
              )}
              {!isRadioBreakerActive && sourceMode === 'usb' && (
                <button
                  type="button"
                  data-testid="brownout-flasher-btn"
                  onClick={onOpenWebFlasher}
                  className="px-2 py-0.5 rounded bg-accent-dim hover:bg-accent/20 text-accent-fg border border-accent-border font-medium whitespace-nowrap transition-colors"
                >
                  Open Flasher
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab('console')}
                className="px-2 py-0.5 rounded bg-surface hover:bg-surface-hover text-warn-fg border border-warn-border font-medium whitespace-nowrap transition-colors"
              >
                Inspect Console
              </button>
              <button
                type="button"
                onClick={brownout.onDismiss}
                aria-label="Dismiss brownout notice"
                className="text-fg-muted hover:text-fg p-0.5 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* 3. Non-intrusive browser context notice for USB mode (HTTP / non-Chromium) */}
      {activeContextWarning && (
        <div className="bg-warn-dim border-b border-warn-border px-4 py-2 flex items-center justify-between gap-3 text-xs text-fg z-20">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-warn shrink-0" />
            <span className="font-semibold shrink-0">{activeContextWarning.title}:</span>
            <span className="text-fg-muted truncate">{activeContextWarning.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSwitchToBridge}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-accent-dim hover:bg-accent/20 text-accent-fg border border-accent-border font-medium transition-colors"
            >
              <Radio className="w-3 h-3" />
              Switch to Bridge
            </button>
            <button
              type="button"
              onClick={() => setDismissedContextWarning(true)}
              aria-label="Dismiss notice"
              className="text-fg-muted hover:text-fg p-0.5 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 4. Actionable connection error banner */}
      {error && (
        <div className="bg-err-dim border-b border-err-border px-4 py-2 flex items-center justify-between gap-3 text-xs text-err-fg z-20 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-err shrink-0" />
            <span className="font-mono truncate" title={error}>
              {error}
            </span>
          </div>
          <button
            type="button"
            onClick={onClearError}
            aria-label="Dismiss error"
            className="text-err-fg/75 hover:text-err-fg p-0.5 shrink-0 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 5. Non-intrusive baud rate suggestion & active Auto-Scan banner (user-confirmed only) */}
      {baud.shouldShow && (
        <BaudSuggestionBanner
          currentBaudRate={baud.currentBaudRate}
          chipLabel={baud.chipLabel}
          direction={baud.direction}
          rememberedBaud={baud.rememberedBaud}
          canAutoScan={baud.canAutoScan}
          isScanning={baud.isScanning}
          scanProgress={baud.scanProgress}
          scanNotice={baud.scanNotice}
          onAutoScan={baud.onAutoScan}
          onCancelScan={baud.onCancelScan}
          onSelectBaud={baud.onSelectBaud}
          onDismiss={baud.onDismiss}
        />
      )}

      {/* 6. 0-byte USB watchdog: 1x auto Safe Reset (wait notice) + actionable Safe Reset Board banner */}
      {status === 'connected' && sourceMode === 'usb' && !baud.isScanning && (
        <SilentPortWatchdogBanner
          state={watchdog.state}
          currentBaudRate={watchdog.currentBaudRate}
          chipLabel={watchdog.chipLabel}
          controlLinesMode={watchdog.controlLinesMode}
          canAutoScan={watchdog.canAutoScan}
          onSafeReset={watchdog.onSafeReset}
          onAutoScan={watchdog.onAutoScan}
          onOpenSettings={onOpenSettings}
          onDismiss={watchdog.onDismiss}
        />
      )}

      {/* 7. Non-blocking capability notice for connected All-in-One boards */}
      {studioSupport && (
        <div
          data-testid="studio-capability-banner"
          className={cn(
            'border-b px-4 py-1.5 flex items-center justify-between gap-3 text-xs z-20 shrink-0',
            studioSupport.supported
              ? 'bg-surface-2 border-line text-fg-muted'
              : 'bg-warn-dim border-warn-border text-fg',
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            {studioSupport.supported ? (
              <Cpu className="w-3.5 h-3.5 text-accent shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-warn shrink-0" />
            )}
            <span className="font-mono font-semibold shrink-0">{studioSupport.board}:</span>
            <span className="truncate">
              {studioSupport.supported ? studioSupport.partial : studioSupport.reason}
            </span>
          </div>
          {!studioSupport.supported && studioSupport.hasTelemetry && (
            <button
              type="button"
              onClick={() => setActiveTab('telemetry')}
              className="px-2 py-0.5 rounded bg-surface hover:bg-surface-hover text-warn-fg border border-warn-border font-medium whitespace-nowrap transition-colors"
            >
              Switch to Telemetry
            </button>
          )}
        </div>
      )}
    </>
  );
};
