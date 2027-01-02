import { useEffect, useMemo } from 'react';
import type {
  AutoScanProgress,
  AutoScanResult,
  ConnectionStatus,
  SerialConnectionOptions,
  TransportMode,
  UsbPortInfo,
} from '../hooks/useWebSerial';
import {
  describeUsbDevice,
  type UsbDeviceDescription,
  type UsbDeviceInput,
} from '../lib/autoSerial';
import type { SerialControlLinesMode } from '../lib/serialSignals';
import { useRfBenchStore } from '../store/rfBenchStore';
import { useStudioStore, type SourceMode } from '../store/useStudioStore';
import type {
  AppBannersModel,
  SerialPipelineDiagnosticsSink,
} from './serialTypes';
import { useBaudDiagnostics } from './useBaudDiagnostics';
import { useSilentRxWatchdog } from './useSilentRxWatchdog';
import { useStudioAutoSync } from './useStudioAutoSync';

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
  const setUsbDeviceLabel = useStudioStore((s) => s.setUsbDeviceLabel);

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

  // Sub-hooks preserve exact effect ordering before useSerialPipeline runs in App.tsx
  const {
    brownoutBanner,
    studioSupport,
    radioBrownoutTripped,
    onBinaryStreamConfirmed: onAutoSyncBinaryStreamConfirmed,
    onBrownoutLine,
    resetSessionState: resetAutoSyncSessionState,
    resetStudioSyncCursor,
    onDisconnected: onAutoSyncDisconnected,
  } = useStudioAutoSync({
    status,
    sessionId,
    sendCommand,
  });

  const {
    state: watchdogState,
    onRxBytes,
    onSafeReset: onWatchdogSafeReset,
    onDismiss: onWatchdogDismiss,
  } = useSilentRxWatchdog({
    status,
    sessionId,
    sourceMode,
    transportMode,
    isAutoScanning,
    controlLinesMode,
    activeDeviceInput,
    safeResetBoard,
  });

  const {
    baudBanner,
    canAutoScanBaud,
    handleAutoScanBaud,
    onRawChunkForBaud,
    onReadableTraffic,
    suppressForBinaryStream,
    onConnected,
    resetSessionState: resetBaudSessionState,
    onDisconnected: onBaudDisconnected,
  } = useBaudDiagnostics({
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
  });

  const sink = useMemo<SerialPipelineDiagnosticsSink>(
    () => ({
      onRxBytes,
      onRawChunkForBaud,
      onBinaryStreamConfirmed: (pixelCount: number) => {
        suppressForBinaryStream();
        onAutoSyncBinaryStreamConfirmed(pixelCount);
      },
      onReadableTraffic,
      onBrownoutLine,
      onConnected,
      resetSessionState: () => {
        resetBaudSessionState();
        resetAutoSyncSessionState();
      },
      resetStudioSyncCursor,
      onDisconnected: () => {
        onBaudDisconnected();
        onAutoSyncDisconnected();
      },
    }),
    [
      onAutoSyncBinaryStreamConfirmed,
      onAutoSyncDisconnected,
      onBaudDisconnected,
      onBrownoutLine,
      onConnected,
      onRawChunkForBaud,
      onReadableTraffic,
      onRxBytes,
      resetAutoSyncSessionState,
      resetBaudSessionState,
      resetStudioSyncCursor,
      suppressForBinaryStream,
    ],
  );

  const bannerModel = useMemo<AppBannersModel>(
    () => ({
      brownout: brownoutBanner,
      baud: baudBanner,
      watchdog: {
        state: watchdogState,
        currentBaudRate: baudRate,
        chipLabel: activeDeviceDesc.chipLabel,
        controlLinesMode,
        canAutoScan: canAutoScanBaud,
        onSafeReset: onWatchdogSafeReset,
        onAutoScan: handleAutoScanBaud,
        onDismiss: onWatchdogDismiss,
      },
      studioSupport,
    }),
    [
      activeDeviceDesc.chipLabel,
      baudBanner,
      baudRate,
      brownoutBanner,
      canAutoScanBaud,
      controlLinesMode,
      handleAutoScanBaud,
      onWatchdogDismiss,
      onWatchdogSafeReset,
      studioSupport,
      watchdogState,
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
