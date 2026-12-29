import { useState, useCallback, useRef, useEffect } from 'react';
import { toHexString } from '../lib/parser';
import { closeAndDetachBridgeSocket, openBridgeWebSocketSession, type BridgeWebSocketLike } from '../lib/bridgeWsMessages';
import {
  runUsbAutoBaudScan,
  type AutoScanAbortState,
  type AutoScanProgress,
  type AutoScanResult,
} from '../lib/usbAutoBaud';
import {
  executeFlashPortAcquire,
  executeFlashPortRelease,
  extractUsbPortInfo,
  openUsbPortAndReleaseBoot,
  replayCapturedSerialBytes,
  runManagedUsbPortRead,
  type UsbPortInfo,
} from '../lib/usbFlashPortSession';
import {
  resolveFlashAcquirePlan,
  resolveFlashReleasePlan,
  type FlashPortReleaseOptions,
  type FlashPortReleaseResult,
} from '../lib/espFlasher';
import {
  parseControlLinesMode,
  pulseHardwareResetSignals,
  resolveEffectiveControlLinesBehavior,
  type SerialControlLinesMode,
} from '../lib/serialSignals';

export type {
  AutoScanProgress,
  AutoScanResult,
  FlashPortReleaseOptions,
  FlashPortReleaseResult,
  UsbPortInfo,
};

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'released_for_flash' | 'error';
export type TransportMode = 'usb' | 'bridge';

export interface AcquiredFlashPort {
  port: any;
  portInfo: UsbPortInfo | null;
}

export interface SerialConnectionOptions {
  baudRate?: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  controlLinesMode?: SerialControlLinesMode;
  wsUrl?: string;
  wsToken?: string;
}

export type SerialDataCallback = (data: string, isMcpTx?: boolean, rawBytes?: Uint8Array) => void;
export type SerialRawCallback = (chunk: Uint8Array) => void;

export function useWebSerial() {
  const [transportMode, setTransportModeState] = useState<TransportMode>('usb');
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const [error, setError] = useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<any | null>(null);
  const [usbPortInfo, setUsbPortInfo] = useState<UsbPortInfo | null>(null);
  const [sessionId, setSessionId] = useState<number>(0);
  const [isAutoScanning, setIsAutoScanning] = useState<boolean>(false);
  const [autoScanProgress, setAutoScanProgress] = useState<AutoScanProgress | null>(null);
  const [rxFramingErrorCount, setRxFramingErrorCount] = useState<number>(0);

  // Stable mirrors of state for async callbacks without re-creating readLoop
  const transportModeRef = useRef<TransportMode>('usb');
  const controlLinesModeRef = useRef<SerialControlLinesMode>('auto');
  const isSafeResettingRef = useRef<boolean>(false);
  const statusRef = useRef<ConnectionStatus>('disconnected');
  const bridgeStatusRef = useRef<any | null>(null);
  const isAutoScanningRef = useRef<boolean>(false);
  const scanTokenRef = useRef<number>(0);
  const autoScanAbortRef = useRef<AutoScanAbortState>({ cancelled: false, cancelReader: null, settlePromise: null });

  statusRef.current = status;
  bridgeStatusRef.current = bridgeStatus;

  const setTransportMode = useCallback((mode: TransportMode) => {
    transportModeRef.current = mode;
    setTransportModeState(mode);
  }, []);

  const setControlLinesMode = useCallback((mode: SerialControlLinesMode) => {
    controlLinesModeRef.current = parseControlLinesMode(mode);
  }, []);

  // USB Web Serial references
  const portRef = useRef<any | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const writerRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const keepReadingRef = useRef<boolean>(false);
  const isReadingRef = useRef<boolean>(false);
  const isFlashingRef = useRef<boolean>(false);
  const usbReenumeratedDuringFlashRef = useRef<boolean>(false);
  const flashPortRef = useRef<any | null>(null);
  const readLoopPromiseRef = useRef<Promise<void> | null>(null);
  const pendingReplayBytesRef = useRef<Uint8Array | null>(null);
  const encoderRef = useRef<TextEncoder>(new TextEncoder());

  // Bridge WebSocket & unified data callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const callbacksRef = useRef<{
    onData?: SerialDataCallback;
    onRawData?: SerialRawCallback;
  }>({});

  const registerCallbacks = useCallback((onData?: SerialDataCallback, onRawData?: SerialRawCallback) => {
    callbacksRef.current = { onData, onRawData };
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const releaseLockRef = <T extends { releaseLock: () => void }>(ref: { current: T | null }) => {
    if (!ref.current) return;
    try { ref.current.releaseLock(); } catch { /* Already released */ }
    ref.current = null;
  };
  const stopAutoScan = () => {
    scanTokenRef.current += 1;
    autoScanAbortRef.current.cancelled = true;
    autoScanAbortRef.current.cancelReader?.();
    isAutoScanningRef.current = false;
    setIsAutoScanning(false);
    setAutoScanProgress(null);
  };
  const setUsbDisconnectedState = (errMsg: string | null) => {
    portRef.current = null;
    setUsbPortInfo(null);
    statusRef.current = 'disconnected';
    setStatus('disconnected');
    setError(errMsg);
  };

  const stopUsbReaderAndClose = useCallback(async (portToClose?: any) => {
    keepReadingRef.current = false;
    if (readerRef.current) await readerRef.current.cancel().catch(() => {});
    if (readLoopPromiseRef.current) await readLoopPromiseRef.current.catch(() => {});
    if (autoScanAbortRef.current.settlePromise) await autoScanAbortRef.current.settlePromise.catch(() => {});
    releaseLockRef(readerRef);
    releaseLockRef(writerRef);
    const targetPort = portToClose ?? portRef.current;
    if (targetPort) await targetPort.close().catch(() => {});
  }, []);

  const connectBridge = useCallback((customWsUrl?: string, wsToken?: string) => {
    openBridgeWebSocketSession({
      customWsUrl,
      wsToken,
      location: typeof window !== 'undefined' ? window.location : null,
      socketRef: wsRef as { current: BridgeWebSocketLike | null },
      onConnecting: () => { statusRef.current = 'connecting'; setStatus('connecting'); setError(null); },
      onOpen: () => { statusRef.current = 'connected'; setStatus('connected'); setError(null); setSessionId((n) => n + 1); },
      onMessageEffect: (effect) => {
        if (effect.type === 'rx_data') {
          if (effect.rawBytes && callbacksRef.current.onRawData) callbacksRef.current.onRawData(effect.rawBytes);
          if (callbacksRef.current.onData) callbacksRef.current.onData(effect.line, false, effect.rawBytes);
        } else if (effect.type === 'rx_raw') {
          callbacksRef.current.onRawData?.(effect.rawBytes);
        } else if (effect.type === 'tx_echo') {
          if (effect.isMcp && callbacksRef.current.onData) callbacksRef.current.onData(effect.text, true);
        } else if (effect.type === 'ports_list') {
          setBridgeStatus((prev: any) => ({ ...(prev ?? {}), availablePorts: effect.ports }));
        } else if (effect.type === 'status') {
          setBridgeStatus(effect.data);
          if (effect.nextConnectionStatus) { statusRef.current = effect.nextConnectionStatus; setStatus(effect.nextConnectionStatus); }
        }
      },
      onParseError: (err) => console.error('[Bridge WS] Failed to parse message:', err),
      onError: (msg) => { statusRef.current = 'error'; setStatus('error'); setError(msg); },
      onCloseAfterOpen: () => {
        if (statusRef.current === 'connected' || statusRef.current === 'released_for_flash') statusRef.current = 'disconnected';
        setStatus((prev) => (prev === 'connected' || prev === 'released_for_flash' ? 'disconnected' : prev));
      },
    });
  }, []);

  const connectUsb = useCallback(
    async (baudRate = 115200, options?: Omit<SerialConnectionOptions, 'baudRate'>): Promise<boolean> => {
      try {
        if (!('serial' in navigator)) {
          throw new Error('Web Serial API is not supported in this browser. Please use Chrome, Edge, or Opera.');
        }
        const serial = (navigator as any).serial;

        if (portRef.current) {
          await stopUsbReaderAndClose(portRef.current);
          portRef.current = null;
        }

        statusRef.current = 'connecting';
        setStatus('connecting');
        setError(null);

        const port = await serial.requestPort();
        await openUsbPortAndReleaseBoot(port, baudRate, {
          dataBits: options?.dataBits,
          stopBits: options?.stopBits,
          parity: options?.parity,
          controlLinesMode: options?.controlLinesMode ?? controlLinesModeRef.current,
        });

        setUsbPortInfo(extractUsbPortInfo(port));
        portRef.current = port;
        usbReenumeratedDuringFlashRef.current = false;
        keepReadingRef.current = true;
        statusRef.current = 'connected';
        setStatus('connected');
        setSessionId((n) => n + 1);
        return true;
      } catch (err: any) {
        if (err?.name === 'NotFoundError') {
          statusRef.current = 'disconnected';
          setStatus('disconnected');
          setError(null);
          portRef.current = null;
          setUsbPortInfo(null);
          return false;
        }
        console.error('Serial Connection Error:', err);
        statusRef.current = 'error';
        setStatus('error');
        setError(err?.message || 'Failed to connect');
        portRef.current = null;
        setUsbPortInfo(null);
        return false;
      }
    },
    [stopUsbReaderAndClose]
  );

  const connect = useCallback(
    async (baudRate = 115200, options?: SerialConnectionOptions): Promise<boolean> => {
      if (transportModeRef.current === 'bridge') {
        connectBridge(options?.wsUrl, options?.wsToken);
        return true;
      }
      return await connectUsb(baudRate, options);
    },
    [connectBridge, connectUsb]
  );

  const cancelAutoDetectBaud = useCallback(() => {
    autoScanAbortRef.current.cancelled = true;
    autoScanAbortRef.current.cancelReader?.();
  }, []);

  const consumePendingReplayBytes = useCallback((): number => {
    const pending = pendingReplayBytesRef.current;
    if (!pending || pending.length === 0) return 0;
    pendingReplayBytesRef.current = null;
    return replayCapturedSerialBytes(pending, callbacksRef.current, (err) => {
      console.error('Error replaying raw baud-scan chunk:', err);
    });
  }, []);

  const disconnect = useCallback(async () => {
    pendingReplayBytesRef.current = null;
    if (isAutoScanningRef.current) stopAutoScan();
    else scanTokenRef.current += 1;

    if (transportModeRef.current === 'bridge') {
      closeAndDetachBridgeSocket(wsRef.current);
      wsRef.current = null;
      isFlashingRef.current = false;
      statusRef.current = 'disconnected';
      setStatus('disconnected');
      setRxFramingErrorCount(0);
      setError(null);
      return;
    }

    try {
      isFlashingRef.current = false;
      await stopUsbReaderAndClose(portRef.current);
      setRxFramingErrorCount(0);
      setUsbDisconnectedState(null);
    } catch (err: any) {
      console.error('Serial Disconnect Error:', err);
      setError(err?.message || 'Failed to disconnect');
    }
  }, [stopUsbReaderAndClose]);

  const acquirePortForFlash = useCallback(async (): Promise<AcquiredFlashPort | null> => {
    if (!('serial' in navigator)) {
      throw new Error('Web Serial API is not supported in this browser. Please use Chrome, Edge, or Opera.');
    }
    pendingReplayBytesRef.current = null;
    if (isAutoScanningRef.current) stopAutoScan();
    else scanTokenRef.current += 1;

    const previousStatus = statusRef.current;
    const existingPort = portRef.current;
    const acquirePlan = resolveFlashAcquirePlan({
      transportMode: transportModeRef.current,
      status: previousStatus,
      hasExistingPort: Boolean(existingPort),
      hasActiveBridgePort: Boolean(bridgeStatusRef.current?.activePort),
    });

    isFlashingRef.current = true;
    usbReenumeratedDuringFlashRef.current = false;
    setError(null);

    return await executeFlashPortAcquire({
      reuseExistingUsbPort: acquirePlan.reuseExistingUsbPort,
      shouldSendBridgeRelease: acquirePlan.shouldSendBridgeRelease,
      transportMode: transportModeRef.current,
      previousStatus,
      existingPort,
      stopPort: stopUsbReaderAndClose,
      isPortDetached: () => usbReenumeratedDuringFlashRef.current || portRef.current !== existingPort,
      sendBridgeRelease: () => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'release_port' }));
        }
      },
      requestPort: () => (navigator as any).serial.requestPort(),
      onStatusChange: (next) => {
        statusRef.current = next;
        setStatus(next);
      },
      onSetFlashPort: (p) => {
        flashPortRef.current = p;
      },
      onSetUsbPort: (p, info) => {
        portRef.current = p;
        setUsbPortInfo(info);
      },
      onClearFlashing: () => {
        isFlashingRef.current = false;
        usbReenumeratedDuringFlashRef.current = false;
      },
    });
  }, [stopUsbReaderAndClose]);

  const releasePortFromFlash = useCallback(
    async (options?: FlashPortReleaseOptions): Promise<FlashPortReleaseResult> => {
      const targetPort = portRef.current;
      const activeFlashPort = flashPortRef.current;
      const releasePlan = resolveFlashReleasePlan({
        transportMode: transportModeRef.current,
        hasTargetPort: Boolean(targetPort),
        didReenumerate: usbReenumeratedDuringFlashRef.current,
        reopenRequested: Boolean(options?.reopen),
      });

      flashPortRef.current = null;
      usbReenumeratedDuringFlashRef.current = false;

      return await executeFlashPortRelease({
        action: releasePlan.action,
        needsUserReconnect: releasePlan.needsUserReconnect,
        targetPort,
        activeFlashPort,
        reconnectBaud: options?.reconnectBaud ?? 115200,
        controlLinesMode: controlLinesModeRef.current,
        stopPort: stopUsbReaderAndClose,
        onFinishBridge: () => {
          isFlashingRef.current = false;
        },
        onDisconnected: () => {
          isFlashingRef.current = false;
          setUsbDisconnectedState(null);
        },
        onReconnected: (info) => {
          setUsbPortInfo(info);
          keepReadingRef.current = true;
          isFlashingRef.current = false;
          statusRef.current = 'connected';
          setStatus('connected');
          setError(null);
          setSessionId((n) => n + 1);
        },
      });
    },
    [stopUsbReaderAndClose]
  );

  const autoDetectBaud = useCallback(
    async (
      candidates: number[],
      fallbackBaud: number,
      onProgress?: (progress: AutoScanProgress) => void,
      options?: Omit<SerialConnectionOptions, 'baudRate'>
    ): Promise<AutoScanResult> => {
      if (transportModeRef.current !== 'usb') {
        return { matchedBaud: null, cancelled: false, error: 'Auto-scan is only available in USB mode' };
      }
      const existingPort = portRef.current;
      if (!existingPort) {
        return { matchedBaud: null, cancelled: false, error: 'No active USB serial port' };
      }
      if (isAutoScanningRef.current || candidates.length === 0) {
        return { matchedBaud: null, cancelled: false };
      }

      const myScanToken = ++scanTokenRef.current;
      isAutoScanningRef.current = true;
      setIsAutoScanning(true);
      setAutoScanProgress(null);
      setError(null);
      pendingReplayBytesRef.current = null;
      setRxFramingErrorCount(0);
      autoScanAbortRef.current = { cancelled: false, cancelReader: null, settlePromise: null };

      const reopenAtBaud = (baud: number) =>
        openUsbPortAndReleaseBoot(existingPort, baud, {
          dataBits: options?.dataBits,
          stopBits: options?.stopBits,
          parity: options?.parity,
          controlLinesMode: options?.controlLinesMode ?? controlLinesModeRef.current,
        });

      const finishScan = () => {
        isAutoScanningRef.current = false;
        setIsAutoScanning(false);
        setAutoScanProgress(null);
      };

      return await runUsbAutoBaudScan({
        port: existingPort,
        candidates,
        fallbackBaud,
        controlLinesMode: options?.controlLinesMode ?? controlLinesModeRef.current,
        abortState: autoScanAbortRef.current,
        isTokenValid: () => scanTokenRef.current === myScanToken,
        isPortStillCurrent: () => portRef.current === existingPort,
        stopExistingReader: () => stopUsbReaderAndClose(existingPort),
        reopenAtBaud,
        onRecoverFromDownloadMode: async () => {
          await pulseHardwareResetSignals(existingPort);
        },
        onProgress: (progress) => {
          setAutoScanProgress(progress);
          onProgress?.(progress);
        },
        onScanFinished: finishScan,
        onMatched: (_baud, replayBytes) => {
          pendingReplayBytesRef.current = replayBytes;
          portRef.current = existingPort;
          keepReadingRef.current = true;
          setRxFramingErrorCount(0);
          statusRef.current = 'connected';
          setStatus('connected');
          setSessionId((n) => n + 1);
        },
        onFallbackRestored: () => {
          keepReadingRef.current = true;
          setRxFramingErrorCount(0);
          statusRef.current = 'connected';
          setStatus('connected');
          setSessionId((n) => n + 1);
        },
        onDeviceLost: () => setUsbDisconnectedState('Device was physically unplugged'),
        onError: (msg, restored) => {
          console.error('Baud Auto-Scan Error:', msg);
          setError(msg);
          if (restored) {
            keepReadingRef.current = true;
            statusRef.current = 'connected';
            setStatus('connected');
            setSessionId((n) => n + 1);
          } else {
            portRef.current = null;
            setUsbPortInfo(null);
            statusRef.current = 'error';
            setStatus('error');
          }
        },
      });
    },
    [stopUsbReaderAndClose]
  );

  const reconnectWithBaud = useCallback(
    async (newBaudRate: number, options?: Omit<SerialConnectionOptions, 'baudRate'>) => {
      if (isAutoScanningRef.current) {
        scanTokenRef.current += 1;
        cancelAutoDetectBaud();
        isAutoScanningRef.current = false;
        setIsAutoScanning(false);
        setAutoScanProgress(null);
      }

      if (transportModeRef.current === 'bridge') {
        const activePort = bridgeStatusRef.current?.activePort;
        if (activePort && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'connect', port: activePort, baudRate: newBaudRate }));
          setSessionId((n) => n + 1);
        }
        return;
      }

      const existingPort = portRef.current;
      if (!existingPort) {
        await connectUsb(newBaudRate, options);
        return;
      }

      try {
        statusRef.current = 'connecting';
        setStatus('connecting');
        setError(null);
        await stopUsbReaderAndClose(existingPort);
        await openUsbPortAndReleaseBoot(existingPort, newBaudRate, {
          dataBits: options?.dataBits,
          stopBits: options?.stopBits,
          parity: options?.parity,
          controlLinesMode: options?.controlLinesMode ?? controlLinesModeRef.current,
        });
        portRef.current = existingPort;
        keepReadingRef.current = true;
        statusRef.current = 'connected';
        setStatus('connected');
        setSessionId((n) => n + 1);
      } catch (err: any) {
        console.error('Serial Reconnect Error:', err);
        portRef.current = null;
        setUsbPortInfo(null);
        statusRef.current = 'error';
        setStatus('error');
        setError(err?.message || `Failed to reopen port at ${newBaudRate} bps`);
      }
    },
    [cancelAutoDetectBaud, connectUsb, stopUsbReaderAndClose]
  );

  const safeResetBoard = useCallback(async (overrideMode?: SerialControlLinesMode): Promise<boolean> => {
    if (
      transportModeRef.current !== 'usb' ||
      statusRef.current !== 'connected' ||
      isFlashingRef.current ||
      isAutoScanningRef.current ||
      isSafeResettingRef.current
    ) {
      return false;
    }
    const activePort = portRef.current;
    if (!activePort || typeof activePort.setSignals !== 'function') {
      return false;
    }

    const effectiveMode = parseControlLinesMode(overrideMode ?? controlLinesModeRef.current);
    const behavior = resolveEffectiveControlLinesBehavior(effectiveMode, extractUsbPortInfo(activePort));

    isSafeResettingRef.current = true;
    try {
      await pulseHardwareResetSignals(activePort, {
        restoreDtrTrueAfterReset: behavior.isNativeUsbCdc || effectiveMode === 'native-cdc',
      });
      return true;
    } finally {
      isSafeResettingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const handlePhysicalDisconnect = (e: any) => {
      const matchedActivePort = portRef.current && e.target === portRef.current;
      const matchedFlashPort = flashPortRef.current && e.target === flashPortRef.current;
      if (!matchedActivePort && !matchedFlashPort) return;
      if (isFlashingRef.current) {
        console.info('[WebSerial] USB port re-enumerated during firmware flash/reset');
        usbReenumeratedDuringFlashRef.current = true;
        flashPortRef.current = null;
        keepReadingRef.current = false;
        isReadingRef.current = false;
        readerRef.current = null;
        writerRef.current = null;
        portRef.current = null;
        setUsbPortInfo(null);
        return;
      }
      if (!matchedActivePort) return;
      console.warn('Device physically disconnected');
      stopAutoScan();
      keepReadingRef.current = false;
      isReadingRef.current = false;
      readerRef.current = null;
      writerRef.current = null;
      setUsbDisconnectedState('Device was physically unplugged');
    };

    if ('serial' in navigator) {
      (navigator as any).serial.addEventListener('disconnect', handlePhysicalDisconnect);
      return () => {
        (navigator as any).serial.removeEventListener('disconnect', handlePhysicalDisconnect);
      };
    }
  }, []);

  const writeBytes = useCallback(async (bytes: Uint8Array): Promise<boolean> => {
    if (statusRef.current !== 'connected') {
      console.warn('Cannot write: Port not connected');
      return false;
    }

    if (transportModeRef.current === 'bridge') {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'tx_raw_hex', hex: toHexString(bytes) }));
        return true;
      }
      return false;
    }

    if (!portRef.current) return false;

    try {
      if (!writerRef.current) {
        writerRef.current = portRef.current.writable!.getWriter();
      }
      await writerRef.current!.write(bytes);
      return true;
    } catch (err: any) {
      console.error('Serial Write Error:', err);
      setError(err?.message || 'Failed to write data');
      return false;
    }
  }, []);

  const selectBridgePort = useCallback((port: string, baudRate = 115200) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'connect', port, baudRate }));
      if (port === bridgeStatusRef.current?.activePort) {
        setSessionId((n) => n + 1);
      }
    }
  }, []);

  const releaseBridgePort = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'release_port' }));
    }
  }, []);

  const refreshBridgePorts = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'list_ports' }));
    }
  }, []);

  const write = useCallback(
    async (data: string): Promise<boolean> => {
      if (transportModeRef.current === 'bridge') {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'tx_command', payload: data }));
          return true;
        }
        return false;
      }
      return await writeBytes(encoderRef.current.encode(data));
    },
    [writeBytes]
  );

  const readLoop = useCallback(
    async (onDataReceived?: SerialDataCallback, onRawData?: SerialRawCallback) => {
      if (onDataReceived || onRawData) {
        callbacksRef.current = {
          onData: onDataReceived ?? callbacksRef.current.onData,
          onRawData: onRawData ?? callbacksRef.current.onRawData,
        };
      }

      if (transportModeRef.current === 'bridge') return;

      const activePort = portRef.current;
      if (!activePort || !activePort.readable || statusRef.current !== 'connected' || isFlashingRef.current) {
        return;
      }
      if (isAutoScanningRef.current || isReadingRef.current || activePort.readable.locked) {
        return;
      }

      isReadingRef.current = true;
      setRxFramingErrorCount(0);

      const loopPromise = runManagedUsbPortRead({
        activePort,
        shouldContinue: () => keepReadingRef.current && portRef.current === activePort,
        isPortStillCurrent: () => portRef.current === activePort,
        isFlashing: () => isFlashingRef.current,
        isAutoScanning: () => isAutoScanningRef.current,
        getKeepReading: () => keepReadingRef.current,
        stopReading: () => {
          keepReadingRef.current = false;
        },
        setReader: (reader) => {
          readerRef.current = reader;
        },
        releaseCurrentReader: () => {
          isReadingRef.current = false;
          releaseLockRef(readerRef);
        },
        releaseWriter: () => releaseLockRef(writerRef),
        stopAndClosePort: stopUsbReaderAndClose,
        onRawData: (chunk) => callbacksRef.current.onRawData?.(chunk),
        onData: (frame, isMcpTx, rawBytes) => callbacksRef.current.onData?.(frame, isMcpTx, rawBytes),
        onRecoverableErrorCount: (count) => setRxFramingErrorCount(count),
        onTransientError: (msg) => setError(msg),
        onFatalError: (msg) => {
          console.error('Serial Read Error:', msg);
          setError(msg);
        },
        onDeviceLostLog: () => console.warn('Device unexpectedly disconnected'),
        onDeviceDisconnected: () => setUsbDisconnectedState('Device was physically unplugged'),
        onUnexpectedError: (errMsg) => {
          portRef.current = null;
          setUsbPortInfo(null);
          statusRef.current = 'error';
          setStatus('error');
          setError(errMsg);
        },
        onFinished: () => {
          readLoopPromiseRef.current = null;
        },
      });

      readLoopPromiseRef.current = loopPromise;
      await loopPromise;
    },
    [stopUsbReaderAndClose]
  );

  return {
    status,
    transportMode,
    setTransportMode,
    setControlLinesMode,
    safeResetBoard,
    bridgeStatus,
    usbPortInfo,
    sessionId,
    isAutoScanning,
    autoScanProgress,
    rxFramingErrorCount,
    consumePendingReplayBytes,
    selectBridgePort,
    releaseBridgePort,
    refreshBridgePorts,
    error,
    clearError,
    connect,
    disconnect,
    acquirePortForFlash,
    releasePortFromFlash,
    isFlashingRef,
    reconnectWithBaud,
    autoDetectBaud,
    cancelAutoDetectBaud,
    write,
    writeBytes,
    registerCallbacks,
    readLoop,
  };
}
