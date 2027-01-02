import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BaudScanNotice } from '../components/widgets/BaudSuggestionBanner';
import type {
  AutoScanProgress,
  AutoScanResult,
  ConnectionStatus,
  SerialConnectionOptions,
} from '../hooks/useWebSerial';
import {
  BAUD_GRACE_WINDOW_MS,
  BAUD_MIN_SAMPLE_BYTES,
  BAUD_PROBE_OK_RATIO,
  BAUD_SEVERE_GARBAGE_RATIO,
  estimateBaudDirection,
  loadRememberedUsbBaud,
  resolveAutoScanCandidates,
  saveRememberedUsbBaud,
  scoreBaudSample,
  type BaudDirection,
  type UsbDeviceDescription,
  type UsbDeviceInput,
} from '../lib/autoSerial';
import { useStudioStore, type SourceMode } from '../store/useStudioStore';
import type { AppBannersModel } from './serialTypes';

export interface UseBaudDiagnosticsParams {
  status: ConnectionStatus;
  sourceMode: SourceMode;
  baudRate: number;
  activeDeviceInput: UsbDeviceInput | null;
  activeDeviceDesc: UsbDeviceDescription;
  rxFramingErrorCount: number;
  isAutoScanning: boolean;
  autoScanProgress: AutoScanProgress | null;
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
}

export interface UseBaudDiagnosticsResult {
  baudBanner: AppBannersModel['baud'];
  canAutoScanBaud: boolean;
  handleAutoScanBaud: () => Promise<void>;
  onRawChunkForBaud: (chunk: Uint8Array) => void;
  onReadableTraffic: () => void;
  suppressForBinaryStream: () => void;
  onConnected: (connectedAtMs: number) => void;
  resetSessionState: () => void;
  onDisconnected: () => void;
}

export function useBaudDiagnostics({
  status,
  sourceMode,
  baudRate,
  activeDeviceInput,
  activeDeviceDesc,
  rxFramingErrorCount,
  isAutoScanning,
  autoScanProgress,
  reconnectWithBaud,
  autoDetectBaud,
  cancelAutoDetectBaud,
}: UseBaudDiagnosticsParams): UseBaudDiagnosticsResult {
  const setBaudRate = useStudioStore((s) => s.setBaudRate);
  const setBaudMode = useStudioStore((s) => s.setBaudMode);

  const [rememberedBaudTick, setRememberedBaudTick] = useState(0);
  const rememberedBaud = useMemo(() => {
    void rememberedBaudTick;
    return loadRememberedUsbBaud(activeDeviceInput);
  }, [activeDeviceInput, rememberedBaudTick]);

  // Baud suggestion banner & active Auto-Scan state (never silently reopens port without user click)
  const [showBaudSuggestion, setShowBaudSuggestion] = useState(false);
  const [baudDirection, setBaudDirection] = useState<BaudDirection>('unknown');
  const [scanNotice, setScanNotice] = useState<BaudScanNotice | null>(null);
  const scanNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const statusRef = useRef(status);
  statusRef.current = status;
  const baudRateRef = useRef(baudRate);
  baudRateRef.current = baudRate;
  const activeDeviceInputRef = useRef<UsbDeviceInput | null>(activeDeviceInput);
  activeDeviceInputRef.current = activeDeviceInput;
  const isNativeUsbCdcRef = useRef(false);
  isNativeUsbCdcRef.current = activeDeviceDesc.isNativeUsbCdc;

  const connectedAtMsRef = useRef<number>(0);
  const baudSampleBufRef = useRef<number[]>([]);
  const garbledSampleRef = useRef<number[]>([]);
  const consecutiveGarbageRef = useRef<number>(0);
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

  const onReadableTraffic = useCallback(() => {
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

  const onRawChunkForBaud = useCallback((chunk: Uint8Array) => {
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
  }, []);

  const suppressForBinaryStream = useCallback(() => {
    // Binary pixel stream confirmed — suppress baud warning for this session
    baudDismissedRef.current = true;
    if (showBaudSuggestionRef.current) {
      setShowBaudSuggestion(false);
    }
  }, []);

  const onConnected = useCallback((connectedAtMs: number) => {
    connectedAtMsRef.current = connectedAtMs;
  }, []);

  const resetSessionState = useCallback(() => {
    baudSampleBufRef.current = [];
    garbledSampleRef.current = [];
    consecutiveGarbageRef.current = 0;
    baudDismissedRef.current = false;
    savedBaudForSessionRef.current = null;
    setBaudDirection('unknown');
    setShowBaudSuggestion(false);
  }, []);

  const onDisconnected = useCallback(() => {
    if (scanNoticeTimerRef.current) {
      clearTimeout(scanNoticeTimerRef.current);
      scanNoticeTimerRef.current = null;
    }
    setScanNotice(null);
  }, []);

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

  const shouldShowBaudBanner =
    isAutoScanning || Boolean(scanNotice) || (showBaudSuggestion && status === 'connected');

  const baudBanner = useMemo<AppBannersModel['baud']>(
    () => ({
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
    }),
    [
      activeDeviceDesc.chipLabel,
      autoScanProgress,
      baudDirection,
      baudRate,
      canAutoScanBaud,
      cancelAutoDetectBaud,
      handleAutoScanBaud,
      handleDismissBaud,
      handleSelectSuggestedBaud,
      isAutoScanning,
      rememberedBaud,
      scanNotice,
      shouldShowBaudBanner,
    ],
  );

  return {
    baudBanner,
    canAutoScanBaud,
    handleAutoScanBaud,
    onRawChunkForBaud,
    onReadableTraffic,
    suppressForBinaryStream,
    onConnected,
    resetSessionState,
    onDisconnected,
  };
}
