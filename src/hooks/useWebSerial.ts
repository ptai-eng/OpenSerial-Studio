import { useState, useCallback, useRef, useEffect } from 'react';
import { parseHexInput, toHexString } from '../lib/parser';
import { StatefulBinaryDemuxer } from '../lib/framebuffer';
import {
  appendBridgeToken,
  describeBridgeConnectionError,
  resolveEffectiveBridgeWsUrl,
} from '../lib/bridgeUrl';
import { isDeviceLostError, isExpectedReaderReleaseError } from '../lib/serialErrors';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'released_for_flash' | 'error';
export type TransportMode = 'usb' | 'bridge';

export interface UsbPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

export interface SerialConnectionOptions {
  baudRate?: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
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

  // Stable mirrors of state for async callbacks without re-creating readLoop
  const transportModeRef = useRef<TransportMode>('usb');
  const statusRef = useRef<ConnectionStatus>('disconnected');
  const bridgeStatusRef = useRef<any | null>(null);

  statusRef.current = status;
  bridgeStatusRef.current = bridgeStatus;

  const setTransportMode = useCallback((mode: TransportMode) => {
    transportModeRef.current = mode;
    setTransportModeState(mode);
  }, []);

  // USB Web Serial references
  const portRef = useRef<any | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const writerRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const keepReadingRef = useRef<boolean>(false);
  const isReadingRef = useRef<boolean>(false);
  const readLoopPromiseRef = useRef<Promise<void> | null>(null);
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

  const stopUsbReaderAndClose = useCallback(async (portToClose?: any) => {
    keepReadingRef.current = false;

    if (readerRef.current) {
      await readerRef.current.cancel().catch(() => {});
    }

    if (readLoopPromiseRef.current) {
      await readLoopPromiseRef.current.catch(() => {});
    }

    if (readerRef.current) {
      try {
        readerRef.current.releaseLock();
      } catch {
        // Lock already released in readLoop finally
      }
      readerRef.current = null;
    }

    if (writerRef.current) {
      try {
        writerRef.current.releaseLock();
      } catch {
        // Lock already released
      }
      writerRef.current = null;
    }

    const targetPort = portToClose ?? portRef.current;
    if (targetPort) {
      await targetPort.close().catch(() => {});
    }
  }, []);

  const connectBridge = useCallback((customWsUrl?: string, wsToken?: string) => {
    setStatus('connecting');
    setError(null);

    const loc = typeof window !== 'undefined' ? window.location : null;
    const baseUrl = resolveEffectiveBridgeWsUrl(customWsUrl, loc);
    const fullUrl = appendBridgeToken(baseUrl, wsToken);
    const pageProtocol = loc?.protocol;
    const hasToken = Boolean(wsToken?.trim());

    let didOpen = false;
    try {
      const socket = new WebSocket(fullUrl);
      wsRef.current = socket;

      socket.onopen = () => {
        didOpen = true;
        setStatus('connected');
        setError(null);
        setSessionId((n) => n + 1);
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'rx_data' && typeof msg.line === 'string') {
            let rawBytes: Uint8Array | undefined;
            if (msg.rawHex) {
              rawBytes = parseHexInput(msg.rawHex) ?? undefined;
            }
            if (rawBytes && callbacksRef.current.onRawData) {
              callbacksRef.current.onRawData(rawBytes);
            }
            if (callbacksRef.current.onData) {
              callbacksRef.current.onData(msg.line, false, rawBytes);
            }
          } else if (msg.type === 'rx_raw' && typeof msg.rawHex === 'string') {
            const rawBytes = parseHexInput(msg.rawHex) ?? undefined;
            if (rawBytes && callbacksRef.current.onRawData) {
              callbacksRef.current.onRawData(rawBytes);
            }
          } else if (msg.type === 'tx_echo') {
            const isMcp = msg.origin === 'mcp';
            if (isMcp && callbacksRef.current.onData) {
              callbacksRef.current.onData(msg.text, true);
            }
          } else if (msg.type === 'ports_list' && Array.isArray(msg.ports)) {
            setBridgeStatus((prev: any) => ({ ...(prev ?? {}), availablePorts: msg.ports }));
          } else if (msg.type === 'status') {
            setBridgeStatus(msg.data);
            if (msg.data?.status === 'released_for_flash') {
              setStatus('released_for_flash');
            } else if (msg.data?.status === 'connected' || msg.data?.status === 'disconnected') {
              // Keep WS connected even while no physical/sim port is active (idle homelab mode)
              setStatus('connected');
            }
          }
        } catch (err) {
          console.error('[Bridge WS] Failed to parse message:', err);
        }
      };

      socket.onerror = () => {
        setStatus('error');
        setError(describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
      };

      socket.onclose = () => {
        if (!didOpen) {
          setStatus('error');
          setError(describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
        } else {
          setStatus((prev) => (prev === 'connected' || prev === 'released_for_flash' ? 'disconnected' : prev));
        }
        wsRef.current = null;
      };
    } catch (err: any) {
      setStatus('error');
      const rawMsg = err?.message || '';
      if (rawMsg.toLowerCase().includes('insecure') || rawMsg.toLowerCase().includes('security')) {
        setError(describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
      } else {
        setError(rawMsg || describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
      }
    }
  }, []);

  const connectUsb = useCallback(
    async (baudRate = 115200, options?: Omit<SerialConnectionOptions, 'baudRate'>) => {
      try {
        if (!('serial' in navigator)) {
          throw new Error('Web Serial API is not supported in this browser. Please use Chrome, Edge, or Opera.');
        }
        const serial = (navigator as any).serial;

        if (portRef.current) {
          await stopUsbReaderAndClose(portRef.current);
          portRef.current = null;
        }

        setStatus('connecting');
        setError(null);

        const port = await serial.requestPort();
        await port.open({
          baudRate,
          dataBits: options?.dataBits ?? 8,
          stopBits: options?.stopBits ?? 1,
          parity: options?.parity ?? 'none',
        });

        const rawInfo = typeof port.getInfo === 'function' ? port.getInfo() : null;
        setUsbPortInfo(
          rawInfo
            ? {
                usbVendorId: typeof rawInfo.usbVendorId === 'number' ? rawInfo.usbVendorId : undefined,
                usbProductId: typeof rawInfo.usbProductId === 'number' ? rawInfo.usbProductId : undefined,
              }
            : null
        );

        portRef.current = port;
        keepReadingRef.current = true;
        setStatus('connected');
        setSessionId((n) => n + 1);
      } catch (err: any) {
        if (err?.name === 'NotFoundError') {
          // User cancelled the browser port picker — return cleanly to idle
          setStatus('disconnected');
          setError(null);
          portRef.current = null;
          setUsbPortInfo(null);
          return;
        }
        console.error('Serial Connection Error:', err);
        setStatus('error');
        setError(err?.message || 'Failed to connect');
        portRef.current = null;
        setUsbPortInfo(null);
      }
    },
    [stopUsbReaderAndClose]
  );

  const connect = useCallback(
    async (baudRate = 115200, options?: SerialConnectionOptions) => {
      if (transportModeRef.current === 'bridge') {
        connectBridge(options?.wsUrl, options?.wsToken);
      } else {
        await connectUsb(baudRate, options);
      }
    },
    [connectBridge, connectUsb]
  );

  const disconnect = useCallback(async () => {
    if (transportModeRef.current === 'bridge') {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setStatus('disconnected');
      setError(null);
      return;
    }

    try {
      await stopUsbReaderAndClose(portRef.current);
      portRef.current = null;
      setUsbPortInfo(null);
      setStatus('disconnected');
      setError(null);
    } catch (err: any) {
      console.error('Serial Disconnect Error:', err);
      setError(err?.message || 'Failed to disconnect');
    }
  }, [stopUsbReaderAndClose]);

  const reconnectWithBaud = useCallback(
    async (newBaudRate: number, options?: Omit<SerialConnectionOptions, 'baudRate'>) => {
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
        setStatus('connecting');
        setError(null);
        await stopUsbReaderAndClose(existingPort);
        await existingPort.open({
          baudRate: newBaudRate,
          dataBits: options?.dataBits ?? 8,
          stopBits: options?.stopBits ?? 1,
          parity: options?.parity ?? 'none',
        });
        portRef.current = existingPort;
        keepReadingRef.current = true;
        setStatus('connected');
        setSessionId((n) => n + 1);
      } catch (err: any) {
        console.error('Serial Reconnect Error:', err);
        portRef.current = null;
        setUsbPortInfo(null);
        setStatus('error');
        setError(err?.message || `Failed to reopen port at ${newBaudRate} bps`);
      }
    },
    [connectUsb, stopUsbReaderAndClose]
  );

  useEffect(() => {
    const handlePhysicalDisconnect = (e: any) => {
      if (portRef.current && e.target === portRef.current) {
        console.warn('Device physically disconnected');
        keepReadingRef.current = false;
        isReadingRef.current = false;
        readerRef.current = null;
        writerRef.current = null;
        portRef.current = null;
        setUsbPortInfo(null);
        setStatus('disconnected');
        setError('Device was physically unplugged');
      }
    };

    if ('serial' in navigator) {
      (navigator as any).serial.addEventListener('disconnect', handlePhysicalDisconnect);
      return () => {
        (navigator as any).serial.removeEventListener('disconnect', handlePhysicalDisconnect);
      };
    }
  }, []);

  const writeBytes = useCallback(async (bytes: Uint8Array) => {
    if (statusRef.current !== 'connected') {
      console.warn('Cannot write: Port not connected');
      return;
    }

    if (transportModeRef.current === 'bridge') {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'tx_raw_hex', hex: toHexString(bytes) }));
      }
      return;
    }

    if (!portRef.current) return;

    try {
      if (!writerRef.current) {
        writerRef.current = portRef.current.writable!.getWriter();
      }
      await writerRef.current!.write(bytes);
    } catch (err: any) {
      console.error('Serial Write Error:', err);
      setError(err?.message || 'Failed to write data');
    }
  }, []);

  const selectBridgePort = useCallback((port: string, baudRate = 115200) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'connect', port, baudRate }));
      setSessionId((n) => n + 1);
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
    async (data: string) => {
      if (transportModeRef.current === 'bridge') {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'tx_command', payload: data }));
        }
        return;
      }

      const encoded = encoderRef.current.encode(data);
      await writeBytes(encoded);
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

      if (transportModeRef.current === 'bridge') {
        return;
      }

      const activePort = portRef.current;
      if (!activePort || !activePort.readable || statusRef.current !== 'connected') {
        return;
      }

      if (isReadingRef.current || activePort.readable.locked) {
        return;
      }

      isReadingRef.current = true;
      let deviceLost = false;

      const loopPromise = (async () => {
        try {
          const reader: ReadableStreamDefaultReader<Uint8Array> = activePort.readable.getReader();
          readerRef.current = reader;

          const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
          const usbDemuxer = new StatefulBinaryDemuxer();
          let buffer = '';

          while (keepReadingRef.current && portRef.current === activePort) {
            const { value, done } = await reader.read();

            if (done) break;
            if (value && value.length > 0) {
              // 1. Emit raw byte chunk before any UTF-8 decoding to preserve binary protocols
              const rawCb = callbacksRef.current.onRawData;
              if (rawCb) {
                try {
                  rawCb(value);
                } catch (rawErr) {
                  console.error('Error in onRawData callback:', rawErr);
                }
              }

              // 2. Strip 8-byte binary pixel packets so 0x0A coordinates do not cause fake line splits
              const { cleanTextBytes } = usbDemuxer.push(value);
              if (cleanTextBytes.length > 0) {
                buffer += decoder.decode(cleanTextBytes, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';

                const dataCb = callbacksRef.current.onData;
                if (dataCb) {
                  for (const line of lines) {
                    const trimmed = line.trim();
                    if (trimmed) dataCb(trimmed, false, value);
                  }
                }
              }
            }
          }
        } catch (err: any) {
          if (isExpectedReaderReleaseError(err, keepReadingRef.current)) {
            return;
          }
          if (isDeviceLostError(err)) {
            console.warn('Device unexpectedly disconnected');
            deviceLost = true;
            keepReadingRef.current = false;
          } else {
            console.error('Serial Read Error:', err);
            setError(String(err?.message || 'Error reading data'));
          }
        } finally {
          isReadingRef.current = false;
          if (readerRef.current) {
            try {
              readerRef.current.releaseLock();
            } catch {
              // Ignore if already unlocked
            }
            readerRef.current = null;
          }
          readLoopPromiseRef.current = null;

          if (deviceLost && portRef.current === activePort) {
            if (writerRef.current) {
              try {
                writerRef.current.releaseLock();
              } catch {
                // Ignore
              }
              writerRef.current = null;
            }
            await activePort.close().catch(() => {});
            portRef.current = null;
            setUsbPortInfo(null);
            setStatus('disconnected');
            setError('Device was physically unplugged');
          }
        }
      })();

      readLoopPromiseRef.current = loopPromise;
      await loopPromise;
    },
    []
  );

  return {
    status,
    transportMode,
    setTransportMode,
    bridgeStatus,
    usbPortInfo,
    sessionId,
    selectBridgePort,
    releaseBridgePort,
    refreshBridgePorts,
    error,
    clearError,
    connect,
    disconnect,
    reconnectWithBaud,
    write,
    writeBytes,
    registerCallbacks,
    readLoop,
  };
}
