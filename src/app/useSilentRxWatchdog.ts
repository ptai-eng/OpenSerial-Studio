import { useCallback, useEffect, useRef, useState } from 'react';
import type { ConnectionStatus, TransportMode } from '../hooks/useWebSerial';
import type { UsbDeviceInput } from '../lib/autoSerial';
import {
  createInitialSilentRxWatchdogState,
  resolveEffectiveControlLinesBehavior,
  SILENT_RX_POST_RESET_VERIFY_MS,
  SILENT_RX_RECOVERED_NOTICE_MS,
  SILENT_RX_TIMEOUT_MS,
  transitionSilentRxWatchdog,
  type SerialControlLinesMode,
  type SilentRxWatchdogEvent,
  type SilentRxWatchdogState,
} from '../lib/serialSignals';
import type { SourceMode } from '../store/useStudioStore';

export interface UseSilentRxWatchdogParams {
  status: ConnectionStatus;
  sessionId: number;
  sourceMode: SourceMode;
  transportMode: TransportMode;
  isAutoScanning: boolean;
  controlLinesMode: SerialControlLinesMode;
  activeDeviceInput: UsbDeviceInput | null;
  safeResetBoard: (overrideMode?: SerialControlLinesMode) => Promise<boolean>;
}

export interface UseSilentRxWatchdogResult {
  state: SilentRxWatchdogState;
  onRxBytes: (byteCount: number) => void;
  onSafeReset: () => void;
  onDismiss: () => void;
}

export function useSilentRxWatchdog({
  status,
  sessionId,
  sourceMode,
  transportMode,
  isAutoScanning,
  controlLinesMode,
  activeDeviceInput,
  safeResetBoard,
}: UseSilentRxWatchdogParams): UseSilentRxWatchdogResult {
  const statusRef = useRef(status);
  statusRef.current = status;
  const sourceModeRef = useRef(sourceMode);
  sourceModeRef.current = sourceMode;
  const controlLinesModeRef = useRef<SerialControlLinesMode>(controlLinesMode);
  controlLinesModeRef.current = controlLinesMode;
  const activeDeviceInputRef = useRef<UsbDeviceInput | null>(activeDeviceInput);
  activeDeviceInputRef.current = activeDeviceInput;

  // 0-byte USB connection watchdog (max 1 automatic Safe Reset, then actionable banner)
  const [silentWatchdog, setSilentWatchdog] = useState<SilentRxWatchdogState>(
    createInitialSilentRxWatchdogState,
  );
  const silentWatchdogRef = useRef<SilentRxWatchdogState>(silentWatchdog);
  const silentWatchdogTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silentWatchdogTokenRef = useRef<number>(0);

  const clearSilentWatchdogTimer = useCallback(() => {
    if (silentWatchdogTimerRef.current !== null) {
      clearTimeout(silentWatchdogTimerRef.current);
      silentWatchdogTimerRef.current = null;
    }
  }, []);

  const dispatchSilentWatchdog = useCallback(
    (event: SilentRxWatchdogEvent): SilentRxWatchdogState => {
      const prev = silentWatchdogRef.current;
      const next = transitionSilentRxWatchdog(prev, event);
      silentWatchdogRef.current = next;
      if (next !== prev) {
        if (next.phase === 'idle' || next.phase === 'recovered') {
          clearSilentWatchdogTimer();
        }
        setSilentWatchdog(next);
      }
      return next;
    },
    [clearSilentWatchdogTimer],
  );

  const runSilentWatchdogSafeReset = useCallback(
    async (token: number) => {
      clearSilentWatchdogTimer();
      await safeResetBoard(controlLinesModeRef.current);
      if (silentWatchdogTokenRef.current !== token) {
        return;
      }
      const afterPulse = dispatchSilentWatchdog({ type: 'reset_pulse_completed' });
      if (afterPulse.phase === 'verifying_after_reset') {
        silentWatchdogTimerRef.current = setTimeout(() => {
          if (silentWatchdogTokenRef.current !== token) return;
          dispatchSilentWatchdog({ type: 'verify_timeout' });
        }, SILENT_RX_POST_RESET_VERIFY_MS);
      }
    },
    [clearSilentWatchdogTimer, dispatchSilentWatchdog, safeResetBoard],
  );

  const handleManualSafeReset = useCallback(() => {
    if (statusRef.current !== 'connected' || sourceModeRef.current !== 'usb') {
      return;
    }
    const next = dispatchSilentWatchdog({ type: 'manual_reset_requested' });
    if (next.phase !== 'manual_resetting') {
      return;
    }
    const myToken = ++silentWatchdogTokenRef.current;
    void runSilentWatchdogSafeReset(myToken);
  }, [dispatchSilentWatchdog, runSilentWatchdogSafeReset]);

  const handleDismissWatchdog = useCallback(() => {
    dispatchSilentWatchdog({ type: 'dismiss' });
  }, [dispatchSilentWatchdog]);

  const onRxBytes = useCallback(
    (byteCount: number) => {
      if (byteCount > 0 && !silentWatchdogRef.current.receivedAnyRx) {
        dispatchSilentWatchdog({ type: 'rx_bytes', byteCount });
      }
    },
    [dispatchSilentWatchdog],
  );

  // Arm 0-byte USB watchdog BEFORE consumePendingReplayBytes runs so replayed bytes immediately disarm it
  useEffect(() => {
    silentWatchdogTokenRef.current += 1;
    const myToken = silentWatchdogTokenRef.current;
    clearSilentWatchdogTimer();

    const eligible =
      status === 'connected' &&
      sourceMode === 'usb' &&
      transportMode === 'usb' &&
      !isAutoScanning;

    if (!eligible) {
      dispatchSilentWatchdog({ type: 'session_ended' });
      return () => {
        silentWatchdogTokenRef.current += 1;
        clearSilentWatchdogTimer();
      };
    }

    dispatchSilentWatchdog({ type: 'session_started', eligible: true });
    silentWatchdogTimerRef.current = setTimeout(() => {
      if (silentWatchdogTokenRef.current !== myToken) return;
      const behavior = resolveEffectiveControlLinesBehavior(
        controlLinesModeRef.current,
        activeDeviceInputRef.current,
      );
      const next = dispatchSilentWatchdog({
        type: 'initial_timeout',
        allowAutoReset: behavior.allowAutoResetWatchdog,
        skipReason: behavior.skipReason,
      });
      if (next.phase === 'auto_resetting') {
        void runSilentWatchdogSafeReset(myToken);
      }
    }, SILENT_RX_TIMEOUT_MS);

    return () => {
      silentWatchdogTokenRef.current += 1;
      clearSilentWatchdogTimer();
    };
  }, [
    status,
    sessionId,
    sourceMode,
    transportMode,
    isAutoScanning,
    clearSilentWatchdogTimer,
    dispatchSilentWatchdog,
    runSilentWatchdogSafeReset,
  ]);

  useEffect(() => {
    if (silentWatchdog.phase !== 'recovered') {
      return;
    }
    const timer = setTimeout(() => {
      dispatchSilentWatchdog({ type: 'recovered_notice_expired' });
    }, SILENT_RX_RECOVERED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [silentWatchdog.phase, dispatchSilentWatchdog]);

  return {
    state: silentWatchdog,
    onRxBytes,
    onSafeReset: handleManualSafeReset,
    onDismiss: handleDismissWatchdog,
  };
}
