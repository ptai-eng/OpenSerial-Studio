import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BaudScanNotice } from '../components/widgets/BaudSuggestionBanner';
import type {
  AutoScanProgress,
  AutoScanResult,
  ConnectionStatus,
  SerialConnectionOptions,
  TransportMode,
  UsbPortInfo,
} from '../hooks/useWebSerial';
import {
  BAUD_GRACE_WINDOW_MS,
  BAUD_MIN_SAMPLE_BYTES,
  BAUD_PROBE_OK_RATIO,
  BAUD_SEVERE_GARBAGE_RATIO,
  describeUsbDevice,
  estimateBaudDirection,
  loadRememberedUsbBaud,
  resolveAutoScanCandidates,
  saveRememberedUsbBaud,
  scoreBaudSample,
  type BaudDirection,
  type UsbDeviceDescription,
  type UsbDeviceInput,
} from '../lib/autoSerial';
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
import {
  buildStudioHelloCommand,
  buildTabModeCommand,
  describePartialCapabilities,
  isRadioBreakerActiveForView,
  isTabSupportedByCaps,
  resolveDesiredStudioMode,
  shouldAutoProbeStudioFromBinaryPixels,
} from '../lib/studioSync';
import { useRfBenchStore } from '../store/rfBenchStore';
import { useStudioStore, type SourceMode } from '../store/useStudioStore';
import type {
  AppBannersModel,
  SerialPipelineDiagnosticsSink,
  StudioSupportNotice,
} from './serialTypes';

export interface UseSerialDiagnosticsParams {
  status: ConnectionStatus;
  sessionId: number;
  sourceMode: SourceMode;
  transportMode: TransportMode;
  baudRate: number;
  controlLinesMode: SerialControlLinesMode;
  usbPortInfo: UsbPortInfo | null;
  bridgeStatus: any | null;
  rxFramingErrorCount: number;
  isAutoScanning: boolean;
  autoScanProgress: AutoScanProgress | null;
  safeResetBoard: (overrideMode?: SerialControlLinesMode) => Promise<boolean>;
  reconnectWithBaud: (
    newBaudRate: number,
    options?: Omit<SerialConnectionOptions, 'baudRate'>,
  ) => Promise<unknown> | void;
  autoDetectBaud: (
    candidates: number[],
    fallbackBaud: number,
    onProgress?: (progress: AutoScanProgress) => void,
    options?: Omit<SerialConnectionOptions, 'baudRate'>,
  ) => Promise<AutoScanResult>;
  cancelAutoDetectBaud: () => void;
  sendCommand: (line: string) => void;
}

export interface UseSerialDiagnosticsResult {
  sink: SerialPipelineDiagnosticsSink;
  bannerModel: AppBannersModel;
  activeDeviceDesc: UsbDeviceDescription;
  canAutoScanBaud: boolean;
  handleAutoScanBaud: () => Promise<void>;
  radioBrownoutTripped: boolean;
}

export function useSerialDiagnostics({
  status,
  sessionId,
  sourceMode,
  transportMode,
  baudRate,
  controlLinesMode,
  usbPortInfo,
  bridgeStatus,
  rxFramingErrorCount,
  isAutoScanning,
  autoScanProgress,
  safeResetBoard,
  reconnectWithBaud,
  autoDetectBaud,
  cancelAutoDetectBaud,
  sendCommand,
}: UseSerialDiagnosticsParams): UseSerialDiagnosticsResult {
  const activeTab = useStudioStore((s) => s.activeTab);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const studioModeOverride = useStudioStore((s) => s.studioModeOverride);
  const setStudioDevice = useStudioStore((s) => s.setStudioDevice);
  const setUsbDeviceLabel = useStudioStore((s) => s.setUsbDeviceLabel);
  const setBaudRate = useStudioStore((s) => s.setBaudRate);
  const setBaudMode = useStudioStore((s) => s.setBaudMode);

  // Identify connected USB-UART chip (for StatusBar label, per-device baud memory & native USB CDC check)
  const activeDeviceInput = useMemo<UsbDeviceInput | null>(() => {
    if (sourceMode === 'bridge') {
      const ports: any[] = Array.isArray(bridgeStatus?.availablePorts)
        ? bridgeStatus.availablePorts
        : [];
      const activePortObj = ports.find((p) => p?.path === bridgeStatus?.activePort);
      return activePortObj
        ? { vendorId: activePortObj.vendorId, productId: activePortObj.productId }
        : null;
    }
    return usbPortInfo;
  }, [sourceMode, bridgeStatus, usbPortInfo]);

  const activeDeviceDesc = useMemo(
    () => describeUsbDevice(activeDeviceInput),
    [activeDeviceInput],
  );

  const [rememberedBaudTick, setRememberedBaudTick] = useState(0);
  const rememberedBaud = useMemo(() => {
    void rememberedBaudTick;
    return loadRememberedUsbBaud(activeDeviceInput);
  }, [activeDeviceInput, rememberedBaudTick]);

  useEffect(() => {
    setUsbDeviceLabel(status === 'connected' ? activeDeviceDesc.chipLabel : null);
  }, [status, activeDeviceDesc.chipLabel, setUsbDeviceLabel]);

  useEffect(() => {
    if (sourceMode === 'bridge' && status === 'connected' && bridgeStatus?.rfBench) {
      useRfBenchStore.getState().setBridgeInfo(bridgeStatus.rfBench);
    } else {
      useRfBenchStore.getState().setBridgeInfo(null);
    }
  }, [sourceMode, status, bridgeStatus]);

  // Baud suggestion banner & active Auto-Scan state (never silently reopens port without user click)
  const [showBaudSuggestion, setShowBaudSuggestion] = useState(false);
  const [baudDirection, setBaudDirection] = useState<BaudDirection>('unknown');
  const [scanNotice, setScanNotice] = useState<BaudScanNotice | null>(null);
  const scanNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Passive MCU brownout detector + Auto-Sync radio circuit breaker (ESP32 E BOD)
  const [brownoutCount, setBrownoutCount] = useState(0);
  const [brownoutDismissed, setBrownoutDismissed] = useState(false);
  const [radioBrownoutTripped, setRadioBrownoutTripped] = useState(false);
  const brownoutCountRef = useRef(0);

  const statusRef = useRef(status);
  statusRef.current = status;
  const sourceModeRef = useRef(sourceMode);
  sourceModeRef.current = sourceMode;
  const baudRateRef = useRef(baudRate);
  baudRateRef.current = baudRate;
  const controlLinesModeRef = useRef<SerialControlLinesMode>(controlLinesMode);
  controlLinesModeRef.current = controlLinesMode;
  const activeDeviceInputRef = useRef<UsbDeviceInput | null>(activeDeviceInput);
  activeDeviceInputRef.current = activeDeviceInput;
  const sendCommandRef = useRef(sendCommand);
  sendCommandRef.current = sendCommand;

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

  const isNativeUsbCdcRef = useRef(false);
  isNativeUsbCdcRef.current = activeDeviceDesc.isNativeUsbCdc;
  const connectedAtMsRef = useRef<number>(0);
  const baudSampleBufRef = useRef<number[]>([]);
  const garbledSampleRef = useRef<number[]>([]);
  const consecutiveGarbageRef = useRef<number>(0);
  const binaryPixelsForProbeRef = useRef<number>(0);
  const binaryStudioProbeAttemptsRef = useRef<number>(0);
  const binaryStudioLastProbeAtMsRef = useRef<number>(0);
  const baudDismissedRef = useRef<boolean>(false);
  const savedBaudForSessionRef = useRef<number | null>(null);
  const showBaudSuggestionRef = useRef<boolean>(false);
  showBaudSuggestionRef.current = showBaudSuggestion;

  const showTransientScanNotice = useCallback((notice: BaudScanNotice, durationMs: number) => {
    if (scanNoticeTimerRef.current) {
      clearTimeout(scanNoticeTimerRef.current);
    }
    setScanNotice(notice);
    scanNoticeTimerRef.current = setTimeout(() => {
      setScanNotice(null);
      scanNoticeTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (scanNoticeTimerRef.current) {
        clearTimeout(scanNoticeTimerRef.current);
      }
    };
  }, []);

  // Debounced All-in-One Auto-Sync Tab dispatcher (zero unsolicited TX before os_studio handshake)
  const lastSyncedStudioRef = useRef<{ key: string; atMs: number } | null>(null);
  const prevBlockedByBreakerRef = useRef(false);
  useEffect(() => {
    if (status !== 'connected' || !studioDevice) {
      prevBlockedByBreakerRef.current = false;
      return;
    }
    const blockedNow = isRadioBreakerActiveForView({
      radioBrownoutTripped,
      studioDevice,
      activeTab,
      studioModeOverride,
    });
    if (blockedNow) {
      if (!prevBlockedByBreakerRef.current) {
        setBrownoutDismissed(false);
      }
      prevBlockedByBreakerRef.current = true;
      return;
    }
    prevBlockedByBreakerRef.current = false;

    const desiredMode = resolveDesiredStudioMode(activeTab, studioModeOverride);
    if (!desiredMode) return;
    if (
      studioModeOverride === 'auto' &&
      !isTabSupportedByCaps(activeTab, studioDevice.caps).supported
    ) {
      return;
    }

    const syncKey = `${sessionId}:${studioDevice.board}:${desiredMode}`;
    if (studioDevice.mode === desiredMode) {
      lastSyncedStudioRef.current = { key: syncKey, atMs: Date.now() };
      return;
    }

    const lastSent = lastSyncedStudioRef.current;
    if (lastSent && lastSent.key === syncKey && Date.now() - lastSent.atMs < 800) {
      return;
    }

    const timer = setTimeout(() => {
      lastSyncedStudioRef.current = { key: syncKey, atMs: Date.now() };
      sendCommandRef.current(buildTabModeCommand(desiredMode));
    }, 150);

    return () => clearTimeout(timer);
  }, [activeTab, status, sessionId, studioDevice, studioModeOverride, radioBrownoutTripped]);

  const activeStudioSupport = useMemo<StudioSupportNotice | null>(() => {
    if (status !== 'connected' || !studioDevice) return null;
    const support = isTabSupportedByCaps(activeTab, studioDevice.caps);
    const partial = support.supported
      ? describePartialCapabilities(activeTab, studioDevice.caps)
      : null;
    if (support.supported && !partial) return null;
    return {
      board: studioDevice.board,
      supported: support.supported,
      reason: support.reason,
      partial,
      hasTelemetry: studioDevice.caps.includes('telemetry'),
    };
  }, [status, studioDevice, activeTab]);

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

  useEffect(() => {
    if (
      status !== 'connected' ||
      isNativeUsbCdcRef.current ||
      rxFramingErrorCount < 3 ||
      baudDismissedRef.current ||
      showBaudSuggestionRef.current
    ) {
      return;
    }
    if (Date.now() - connectedAtMsRef.current < BAUD_GRACE_WINDOW_MS) {
      return;
    }
    setBaudDirection('unknown');
    setShowBaudSuggestion(true);
  }, [status, rxFramingErrorCount]);

  const recordReadableTraffic = useCallback(() => {
    if (
      !isNativeUsbCdcRef.current &&
      activeDeviceInputRef.current &&
      savedBaudForSessionRef.current !== baudRateRef.current
    ) {
      saveRememberedUsbBaud(activeDeviceInputRef.current, baudRateRef.current);
      savedBaudForSessionRef.current = baudRateRef.current;
      setRememberedBaudTick((n) => n + 1);
    }
  }, []);

  const resetSessionState = useCallback(() => {
    baudSampleBufRef.current = [];
    garbledSampleRef.current = [];
    consecutiveGarbageRef.current = 0;
    binaryPixelsForProbeRef.current = 0;
    binaryStudioProbeAttemptsRef.current = 0;
    binaryStudioLastProbeAtMsRef.current = 0;
    baudDismissedRef.current = false;
    savedBaudForSessionRef.current = null;
    brownoutCountRef.current = 0;
    setBrownoutCount(0);
    setBrownoutDismissed(false);
    setRadioBrownoutTripped(false);
    setBaudDirection('unknown');
    setShowBaudSuggestion(false);
  }, []);

  const sink = useMemo<SerialPipelineDiagnosticsSink>(
    () => ({
      onRxBytes: (byteCount: number) => {
        if (byteCount > 0 && !silentWatchdogRef.current.receivedAnyRx) {
          dispatchSilentWatchdog({ type: 'rx_bytes', byteCount });
        }
      },
      onRawChunkForBaud: (chunk: Uint8Array) => {
        // Passive baud garbage detector & per-device baud memory (skips first 1.5s grace window & native USB CDC)
        if (
          statusRef.current === 'connected' &&
          !isNativeUsbCdcRef.current &&
          Date.now() - connectedAtMsRef.current >= BAUD_GRACE_WINDOW_MS
        ) {
          const buf = baudSampleBufRef.current;
          for (let i = 0; i < chunk.length && buf.length < 256; i++) {
            buf.push(chunk[i]);
          }

          if (buf.length >= 32) {
            const sample = new Uint8Array(buf);
            const res = scoreBaudSample(sample, 32);
            baudSampleBufRef.current = [];

            if (res.verdict === 'binary') {
              baudDismissedRef.current = true;
            } else if (res.verdict === 'garbage') {
              const gBuf = garbledSampleRef.current;
              for (let i = 0; i < sample.length && gBuf.length < 256; i++) {
                gBuf.push(sample[i]);
              }
              if (!baudDismissedRef.current && !showBaudSuggestionRef.current) {
                consecutiveGarbageRef.current += 1;
                const severeSingleSample =
                  sample.length >= BAUD_MIN_SAMPLE_BYTES &&
                  res.printableRatio < BAUD_SEVERE_GARBAGE_RATIO;
                if (consecutiveGarbageRef.current >= 2 || severeSingleSample) {
                  setBaudDirection(estimateBaudDirection(new Uint8Array(garbledSampleRef.current)));
                  setShowBaudSuggestion(true);
                }
              }
            } else if (res.verdict === 'ok') {
              consecutiveGarbageRef.current = 0;
              garbledSampleRef.current = [];
              if (
                res.printableRatio >= BAUD_PROBE_OK_RATIO &&
                activeDeviceInputRef.current &&
                savedBaudForSessionRef.current !== baudRateRef.current
              ) {
                saveRememberedUsbBaud(activeDeviceInputRef.current, baudRateRef.current);
                savedBaudForSessionRef.current = baudRateRef.current;
                setRememberedBaudTick((n) => n + 1);
              }
            }
          }
        }
      },
      onBinaryStreamConfirmed: (pixelCount: number) => {
        const studioState = useStudioStore.getState();
        binaryPixelsForProbeRef.current += pixelCount;
        // Binary pixel stream confirmed — suppress baud warning for this session
        baudDismissedRef.current = true;
        if (showBaudSuggestionRef.current) setShowBaudSuggestion(false);

        // Break STUDIO_MODE_FRAMEBUFFER reconnect deadlock: firmware mutes periodic
        // 3s os_studio heartbeats while streaming binary pixels, so send up to 2x studio_hello
        // probes (600ms apart) once >=8 OpenSerial binary pixel packets confirm our protocol.
        const nowMs = Date.now();
        if (
          shouldAutoProbeStudioFromBinaryPixels({
            status: statusRef.current,
            hasStudioDevice: Boolean(studioState.studioDevice),
            studioModeOverride: studioState.studioModeOverride,
            probeAttempts: binaryStudioProbeAttemptsRef.current,
            lastProbeAtMs: binaryStudioLastProbeAtMsRef.current,
            nowMs,
            confirmedBinaryPixels: binaryPixelsForProbeRef.current,
          })
        ) {
          binaryStudioProbeAttemptsRef.current += 1;
          binaryStudioLastProbeAtMsRef.current = nowMs;
          sendCommandRef.current(buildStudioHelloCommand());
        }
      },
      onReadableTraffic: recordReadableTraffic,
      onBrownoutLine: () => {
        brownoutCountRef.current += 1;
        setBrownoutCount(brownoutCountRef.current);
        setBrownoutDismissed(false);
        setRadioBrownoutTripped(true);
      },
      onConnected: (connectedAtMs: number) => {
        connectedAtMsRef.current = connectedAtMs;
      },
      resetSessionState,
      resetStudioSyncCursor: () => {
        lastSyncedStudioRef.current = null;
      },
      onDisconnected: () => {
        if (scanNoticeTimerRef.current) {
          clearTimeout(scanNoticeTimerRef.current);
          scanNoticeTimerRef.current = null;
        }
        setScanNotice(null);
        setStudioDevice(null);
        lastSyncedStudioRef.current = null;
      },
    }),
    [dispatchSilentWatchdog, recordReadableTraffic, resetSessionState, setStudioDevice],
  );

  const canAutoScanBaud =
    sourceMode === 'usb' && status === 'connected' && !activeDeviceDesc.isNativeUsbCdc;

  const handleAutoScanBaud = useCallback(async () => {
    if (!canAutoScanBaud || isAutoScanning) return;

    const sampleForDir =
      garbledSampleRef.current.length >= 16
        ? garbledSampleRef.current
        : baudSampleBufRef.current;
    const effectiveDirection: BaudDirection =
      sampleForDir.length >= 16
        ? estimateBaudDirection(new Uint8Array(sampleForDir))
        : baudDirection;
    const confirmedCurrentGarbled =
      showBaudSuggestionRef.current ||
      garbledSampleRef.current.length >= 16 ||
      rxFramingErrorCount >= 3;

    const candidates = resolveAutoScanCandidates(
      baudRate,
      {
        direction: effectiveDirection,
        rememberedBaud,
        includeCurrent: !confirmedCurrentGarbled,
      },
      7,
    );

    if (scanNoticeTimerRef.current) {
      clearTimeout(scanNoticeTimerRef.current);
      scanNoticeTimerRef.current = null;
    }
    setScanNotice(null);
    setShowBaudSuggestion(false);

    const result = await autoDetectBaud(candidates, baudRate);

    if (result.matchedBaud !== null) {
      setBaudRate(result.matchedBaud);
      setBaudMode('auto');
      if (activeDeviceInputRef.current) {
        saveRememberedUsbBaud(activeDeviceInputRef.current, result.matchedBaud);
        savedBaudForSessionRef.current = result.matchedBaud;
        setRememberedBaudTick((n) => n + 1);
      }
      const deviceSuffix = activeDeviceDesc.chipLabel ? ` (${activeDeviceDesc.chipLabel})` : '';
      showTransientScanNotice(
        {
          type: 'matched',
          message: `Locked ${result.matchedBaud} bps${deviceSuffix} — readable UART stream detected.`,
        },
        6000,
      );
    } else if (!result.cancelled && !result.error) {
      showTransientScanNotice(
        {
          type: 'not_found',
          message: `No readable UART stream found across standard baud rates (reopened ${baudRate} bps). Try Settings for a custom baud.`,
        },
        7000,
      );
    }
  }, [
    activeDeviceDesc.chipLabel,
    autoDetectBaud,
    baudDirection,
    baudRate,
    canAutoScanBaud,
    isAutoScanning,
    rememberedBaud,
    rxFramingErrorCount,
    setBaudMode,
    setBaudRate,
    showTransientScanNotice,
  ]);

  const handleRetryRadioFromBrownout = useCallback(() => {
    const targetMode = resolveDesiredStudioMode(activeTab, studioModeOverride);
    brownoutCountRef.current = 0;
    setBrownoutCount(0);
    setBrownoutDismissed(false);
    setRadioBrownoutTripped(false);
    if (studioDevice && targetMode) {
      lastSyncedStudioRef.current = {
        key: `${sessionId}:${studioDevice.board}:${targetMode}`,
        atMs: Date.now(),
      };
      sendCommandRef.current(buildTabModeCommand(targetMode));
    } else {
      lastSyncedStudioRef.current = null;
    }
  }, [activeTab, sessionId, studioDevice, studioModeOverride]);

  const handleDismissBrownout = useCallback(() => {
    setBrownoutDismissed(true);
  }, []);

  const handleSelectSuggestedBaud = useCallback(
    (nextBaud: number) => {
      setBaudRate(nextBaud);
      setBaudMode('manual');
      setShowBaudSuggestion(false);
      setScanNotice(null);
      reconnectWithBaud(nextBaud);
    },
    [reconnectWithBaud, setBaudMode, setBaudRate],
  );

  const handleDismissBaud = useCallback(() => {
    if (scanNotice) {
      setScanNotice(null);
      if (scanNoticeTimerRef.current) {
        clearTimeout(scanNoticeTimerRef.current);
        scanNoticeTimerRef.current = null;
      }
    } else {
      baudDismissedRef.current = true;
      setShowBaudSuggestion(false);
    }
  }, [scanNotice]);

  const handleDismissWatchdog = useCallback(() => {
    dispatchSilentWatchdog({ type: 'dismiss' });
  }, [dispatchSilentWatchdog]);

  const shouldShowBaudBanner =
    isAutoScanning || Boolean(scanNotice) || (showBaudSuggestion && status === 'connected');

  const bannerModel = useMemo<AppBannersModel>(
    () => ({
      brownout: {
        count: brownoutCount,
        dismissed: brownoutDismissed,
        radioTripped: radioBrownoutTripped,
        onRetryRadio: handleRetryRadioFromBrownout,
        onDismiss: handleDismissBrownout,
      },
      baud: {
        shouldShow: shouldShowBaudBanner,
        currentBaudRate: baudRate,
        chipLabel: activeDeviceDesc.chipLabel,
        direction: baudDirection,
        rememberedBaud,
        canAutoScan: canAutoScanBaud,
        isScanning: isAutoScanning,
        scanProgress: autoScanProgress,
        scanNotice,
        onAutoScan: handleAutoScanBaud,
        onCancelScan: cancelAutoDetectBaud,
        onSelectBaud: handleSelectSuggestedBaud,
        onDismiss: handleDismissBaud,
      },
      watchdog: {
        state: silentWatchdog,
        currentBaudRate: baudRate,
        chipLabel: activeDeviceDesc.chipLabel,
        controlLinesMode,
        canAutoScan: canAutoScanBaud,
        onSafeReset: handleManualSafeReset,
        onAutoScan: handleAutoScanBaud,
        onDismiss: handleDismissWatchdog,
      },
      studioSupport: activeStudioSupport,
    }),
    [
      activeDeviceDesc.chipLabel,
      activeStudioSupport,
      autoScanProgress,
      baudDirection,
      baudRate,
      brownoutCount,
      brownoutDismissed,
      canAutoScanBaud,
      cancelAutoDetectBaud,
      controlLinesMode,
      handleAutoScanBaud,
      handleDismissBaud,
      handleDismissBrownout,
      handleDismissWatchdog,
      handleManualSafeReset,
      handleRetryRadioFromBrownout,
      handleSelectSuggestedBaud,
      isAutoScanning,
      radioBrownoutTripped,
      rememberedBaud,
      scanNotice,
      shouldShowBaudBanner,
      silentWatchdog,
    ],
  );

  return {
    sink,
    bannerModel,
    activeDeviceDesc,
    canAutoScanBaud,
    handleAutoScanBaud,
    radioBrownoutTripped,
  };
}
