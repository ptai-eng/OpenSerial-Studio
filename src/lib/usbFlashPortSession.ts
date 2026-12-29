import { StatefulBinaryDemuxer } from './framebuffer.ts';
import { splitSerialFrames } from './parser.ts';
import { releaseBootControlSignals, type SerialControlLinesMode } from './serialSignals.ts';
import { runUsbSerialReadLoop } from './usbReadLoop.ts';
import type { FlashPortReleaseResult } from './espFlasher.ts';

export interface UsbPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface UsbReopenPortLike {
  open: (options: {
    baudRate: number;
    dataBits: 7 | 8;
    stopBits: 1 | 2;
    parity: 'none' | 'even' | 'odd';
  }) => Promise<void>;
  close: () => Promise<void>;
  setSignals?: (signals: { dataTerminalReady?: boolean; requestToSend?: boolean }) => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number } | null;
}

export function extractUsbPortInfo(port: { getInfo?: () => unknown } | null | undefined): UsbPortInfo | null {
  if (!port || typeof port.getInfo !== 'function') return null;
  const rawInfo = port.getInfo() as { usbVendorId?: unknown; usbProductId?: unknown } | null;
  if (!rawInfo) return null;
  return {
    usbVendorId: typeof rawInfo.usbVendorId === 'number' ? rawInfo.usbVendorId : undefined,
    usbProductId: typeof rawInfo.usbProductId === 'number' ? rawInfo.usbProductId : undefined,
  };
}

/**
 * Replays raw bytes captured during baud auto-detection through the binary
 * demuxer and line framer so early boot/telemetry frames are not lost.
 */
export function replayCapturedSerialBytes(
  bytes: Uint8Array,
  callbacks: {
    onRawData?: (chunk: Uint8Array) => void;
    onData?: (data: string, isMcpTx?: boolean, rawBytes?: Uint8Array) => void;
  },
  onRawError?: (err: unknown) => void,
): number {
  if (!bytes || bytes.length === 0) return 0;

  if (callbacks.onRawData) {
    try {
      callbacks.onRawData(bytes);
    } catch (err) {
      onRawError?.(err);
    }
  }

  const demuxer = new StatefulBinaryDemuxer();
  const { cleanTextBytes } = demuxer.push(bytes);
  if (cleanTextBytes.length === 0) return bytes.length;

  const decoded = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(cleanTextBytes);
  const { frames } = splitSerialFrames(decoded);
  if (callbacks.onData) {
    for (const frame of frames) {
      callbacks.onData(frame, false, bytes);
    }
  }
  return bytes.length;
}

const defaultDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Reopens a USB serial port after flashing, retrying once on `InvalidStateError`
 * when Chromium has not yet finished releasing the port handle.
 */
export async function reopenUsbPortAfterFlash(
  port: UsbReopenPortLike,
  baudRate: number,
  controlLinesMode: SerialControlLinesMode,
  delay: (ms: number) => Promise<void> = defaultDelay,
): Promise<UsbPortInfo | null> {
  await delay(120);
  try {
    await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none' });
  } catch (openErr: unknown) {
    const errName = openErr && typeof openErr === 'object' ? (openErr as { name?: string }).name : undefined;
    if (errName === 'InvalidStateError') {
      await port.close().catch(() => {});
      await delay(250);
      await port.open({ baudRate, dataBits: 8, stopBits: 1, parity: 'none' });
    } else {
      throw openErr;
    }
  }

  await releaseBootControlSignals(port, true, {
    mode: controlLinesMode,
    delay,
  });
  return extractUsbPortInfo(port);
}

export async function openUsbPortAndReleaseBoot(
  port: UsbReopenPortLike,
  baudRate: number,
  options?: {
    dataBits?: 7 | 8;
    stopBits?: 1 | 2;
    parity?: 'none' | 'even' | 'odd';
    controlLinesMode?: SerialControlLinesMode;
  },
): Promise<void> {
  await port.open({
    baudRate,
    dataBits: options?.dataBits ?? 8,
    stopBits: options?.stopBits ?? 1,
    parity: options?.parity ?? 'none',
  });
  await releaseBootControlSignals(port, true, {
    mode: options?.controlLinesMode ?? 'auto',
  });
}

export interface ExecuteFlashAcquireParams {
  reuseExistingUsbPort: boolean;
  shouldSendBridgeRelease: boolean;
  transportMode: 'usb' | 'bridge';
  previousStatus: 'disconnected' | 'connecting' | 'connected' | 'released_for_flash' | 'error';
  existingPort: any | null;
  stopPort: (port: any) => Promise<void>;
  isPortDetached?: () => boolean;
  sendBridgeRelease: () => void;
  requestPort: () => Promise<any>;
  onStatusChange: (status: 'disconnected' | 'connecting' | 'connected' | 'released_for_flash' | 'error') => void;
  onSetFlashPort: (port: any | null) => void;
  onSetUsbPort: (port: any | null, info: UsbPortInfo | null) => void;
  onClearFlashing: () => void;
}

export async function executeFlashPortAcquire(
  params: ExecuteFlashAcquireParams,
): Promise<{ port: any; portInfo: UsbPortInfo | null } | null> {
  if (params.reuseExistingUsbPort && params.existingPort) {
    params.onSetFlashPort(params.existingPort);
    params.onStatusChange('released_for_flash');
    await params.stopPort(params.existingPort);
    if (params.isPortDetached?.()) {
      params.onStatusChange('disconnected');
      params.onSetFlashPort(null);
      params.onClearFlashing();
      throw new Error('USB device disconnected while preparing port for flash');
    }
    const portInfo = extractUsbPortInfo(params.existingPort);
    params.onSetUsbPort(params.existingPort, portInfo);
    return { port: params.existingPort, portInfo };
  }

  if (params.existingPort && params.transportMode === 'usb') {
    await params.stopPort(params.existingPort).catch(() => {});
    params.onSetUsbPort(null, null);
  }

  if (params.shouldSendBridgeRelease) {
    params.sendBridgeRelease();
  }
  if (params.transportMode === 'usb') {
    params.onStatusChange('released_for_flash');
  }

  try {
    const selectedPort = await params.requestPort();
    await params.stopPort(selectedPort);
    const portInfo = extractUsbPortInfo(selectedPort);
    params.onSetFlashPort(selectedPort);
    if (params.transportMode === 'usb') {
      params.onSetUsbPort(selectedPort, portInfo);
    }
    return { port: selectedPort, portInfo };
  } catch (err: unknown) {
    params.onClearFlashing();
    params.onSetFlashPort(null);
    if (params.transportMode === 'usb') {
      params.onStatusChange(
        params.previousStatus === 'connected' ? 'disconnected' : params.previousStatus,
      );
    }
    const errName = err && typeof err === 'object' ? (err as { name?: string }).name : undefined;
    if (errName === 'NotFoundError') {
      return null;
    }
    throw err;
  }
}

export interface ExecuteFlashReleaseParams {
  action: 'bridge_cleanup' | 'close_and_clear' | 'reopen_usb';
  needsUserReconnect: boolean;
  targetPort: any | null;
  activeFlashPort: any | null;
  reconnectBaud: number;
  controlLinesMode: SerialControlLinesMode;
  stopPort: (port: any) => Promise<void>;
  onFinishBridge: () => void;
  onDisconnected: () => void;
  onReconnected: (info: UsbPortInfo | null) => void;
  delay?: (ms: number) => Promise<void>;
}

export async function executeFlashPortRelease(
  params: ExecuteFlashReleaseParams,
): Promise<FlashPortReleaseResult> {
  if (params.action === 'bridge_cleanup') {
    if (params.activeFlashPort) {
      await params.stopPort(params.activeFlashPort).catch(() => {});
    }
    params.onFinishBridge();
    return { reconnected: false, needsUserReconnect: false };
  }

  if (params.action === 'close_and_clear') {
    const portToClose = params.targetPort ?? params.activeFlashPort;
    if (portToClose) {
      await params.stopPort(portToClose).catch(() => {});
    }
    params.onDisconnected();
    return { reconnected: false, needsUserReconnect: params.needsUserReconnect };
  }

  if (!params.targetPort) {
    params.onDisconnected();
    return { reconnected: false, needsUserReconnect: true };
  }

  try {
    await params.stopPort(params.targetPort).catch(() => {});
    const portInfo = await reopenUsbPortAfterFlash(
      params.targetPort,
      params.reconnectBaud,
      params.controlLinesMode,
      params.delay,
    );
    params.onReconnected(portInfo);
    return { reconnected: true, needsUserReconnect: false };
  } catch {
    await params.targetPort.close().catch(() => {});
    params.onDisconnected();
    return { reconnected: false, needsUserReconnect: true };
  }
}

export interface RunManagedUsbPortReadParams {
  activePort: any;
  shouldContinue: () => boolean;
  isPortStillCurrent: () => boolean;
  isFlashing: () => boolean;
  isAutoScanning: () => boolean;
  getKeepReading: () => boolean;
  stopReading: () => void;
  setReader: (reader: ReadableStreamDefaultReader<Uint8Array> | null) => void;
  releaseCurrentReader: () => void;
  releaseWriter: () => void;
  stopAndClosePort: (port: any) => Promise<void>;
  onRawData: (chunk: Uint8Array) => void;
  onData: (frame: string, isMcpTx?: boolean, rawBytes?: Uint8Array) => void;
  onRecoverableErrorCount: (count: number) => void;
  onTransientError: (msg: string | null) => void;
  onFatalError: (msg: string) => void;
  onDeviceLostLog: () => void;
  onDeviceDisconnected: () => void;
  onUnexpectedError: (errMsg: string) => void;
  onFinished: () => void;
}

/**
 * Wraps `runUsbSerialReadLoop` with reader/writer cleanup, physical disconnect
 * teardown, and unexpected-close state transitions.
 */
export async function runManagedUsbPortRead(
  params: RunManagedUsbPortReadParams,
): Promise<void> {
  let deviceLost = false;
  let fatalErrorMessage: string | null = null;
  try {
    await runUsbSerialReadLoop({
      port: params.activePort,
      shouldContinue: params.shouldContinue,
      stopReading: params.stopReading,
      onReaderChanged: params.setReader,
      onRawData: params.onRawData,
      onData: params.onData,
      onRecoverableErrorCount: params.onRecoverableErrorCount,
      onTransientError: params.onTransientError,
      onFatalError: (msg) => {
        fatalErrorMessage = msg;
        params.onFatalError(msg);
      },
      onDeviceLost: () => {
        deviceLost = true;
        params.onDeviceLostLog();
      },
    });
  } finally {
    params.releaseCurrentReader();
    params.onFinished();

    if (deviceLost && params.isPortStillCurrent() && !params.isFlashing()) {
      params.releaseWriter();
      await params.activePort.close().catch(() => {});
      params.onDeviceDisconnected();
    } else if (
      params.isPortStillCurrent() &&
      !params.isFlashing() &&
      !params.isAutoScanning() &&
      (fatalErrorMessage !== null || params.getKeepReading())
    ) {
      const errMsg = fatalErrorMessage ?? 'USB serial stream closed unexpectedly';
      await params.stopAndClosePort(params.activePort).catch(() => {});
      params.onUnexpectedError(errMsg);
    }
  }
}
