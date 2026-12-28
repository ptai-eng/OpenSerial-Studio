import type { BaudScanNotice } from '../components/widgets/BaudSuggestionBanner';
import type { AutoScanProgress } from '../hooks/useWebSerial';
import type { BaudDirection } from '../lib/autoSerial';
import type { SerialControlLinesMode, SilentRxWatchdogState } from '../lib/serialSignals';

export interface StudioSupportNotice {
  board: string;
  supported: boolean;
  reason?: string;
  partial: string | null;
  hasTelemetry: boolean;
}

export interface SerialPipelineDiagnosticsSink {
  onRxBytes: (byteCount: number) => void;
  onRawChunkForBaud: (chunk: Uint8Array) => void;
  onBinaryStreamConfirmed: (pixelCount: number) => void;
  onReadableTraffic: () => void;
  onBrownoutLine: () => void;
  onConnected: (connectedAtMs: number) => void;
  resetSessionState: () => void;
  resetStudioSyncCursor: () => void;
  onDisconnected: () => void;
}

export interface AppBannersModel {
  brownout: {
    count: number;
    dismissed: boolean;
    radioTripped: boolean;
    onRetryRadio: () => void;
    onDismiss: () => void;
  };
  baud: {
    shouldShow: boolean;
    currentBaudRate: number;
    chipLabel: string | null;
    direction: BaudDirection;
    rememberedBaud: number | null;
    canAutoScan: boolean;
    isScanning: boolean;
    scanProgress: AutoScanProgress | null;
    scanNotice: BaudScanNotice | null;
    onAutoScan: () => void;
    onCancelScan: () => void;
    onSelectBaud: (nextBaud: number) => void;
    onDismiss: () => void;
  };
  watchdog: {
    state: SilentRxWatchdogState;
    currentBaudRate: number;
    chipLabel: string | null;
    controlLinesMode: SerialControlLinesMode;
    canAutoScan: boolean;
    onSafeReset: () => void;
    onAutoScan: () => void;
    onDismiss: () => void;
  };
  studioSupport: StudioSupportNotice | null;
}
