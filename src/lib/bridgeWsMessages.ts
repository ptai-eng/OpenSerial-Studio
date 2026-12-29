import { MAX_PARSE_LINE_LEN, parseHexInput } from './parser.ts';
import {
  appendBridgeToken,
  describeBridgeConnectionError,
  isValidBridgeWsUrl,
  resolveEffectiveBridgeWsUrl,
  type LocationLike,
} from './bridgeUrl.ts';

export interface BridgeRfBenchInfo {
  enabled: boolean;
  host: string;
  tcpPort: number;
  udpPort: number;
  lanHosts: string[];
}

export interface BridgePortListItem {
  path: string;
  [key: string]: unknown;
}

export interface BridgeStatusPayload {
  activePort: string | null;
  baudRate: number;
  status: string;
  availablePorts?: BridgePortListItem[];
  rfBench?: BridgeRfBenchInfo;
  [key: string]: unknown;
}

export type BridgeWsMessageEffect =
  | { type: 'ignore' }
  | { type: 'rx_data'; line: string; rawBytes?: Uint8Array }
  | { type: 'rx_raw'; rawBytes: Uint8Array }
  | { type: 'tx_echo'; text: string; isMcp: boolean }
  | { type: 'ports_list'; ports: BridgePortListItem[] }
  | {
      type: 'status';
      data: BridgeStatusPayload;
      nextConnectionStatus: 'connected' | 'released_for_flash' | null;
    };

function filterSafePorts(value: unknown): BridgePortListItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((p: unknown): p is BridgePortListItem =>
    Boolean(p && typeof p === 'object' && typeof (p as { path?: unknown }).path === 'string'),
  );
}

/**
 * Parses and bounds-validates an incoming JSON message from the local Bridge WebSocket.
 * Treats all fields as untrusted input.
 */
export function parseBridgeWsMessage(rawData: unknown): BridgeWsMessageEffect {
  if (typeof rawData !== 'string') return { type: 'ignore' };
  const msg = JSON.parse(rawData);
  if (!msg || typeof msg !== 'object') return { type: 'ignore' };

  if (msg.type === 'rx_data' && typeof msg.line === 'string') {
    const safeLine =
      msg.line.length > MAX_PARSE_LINE_LEN ? msg.line.slice(0, MAX_PARSE_LINE_LEN) : msg.line;
    let rawBytes: Uint8Array | undefined;
    if (typeof msg.rawHex === 'string' && msg.rawHex.length <= MAX_PARSE_LINE_LEN * 3) {
      rawBytes = parseHexInput(msg.rawHex) ?? undefined;
    }
    return { type: 'rx_data', line: safeLine, rawBytes };
  }

  if (
    msg.type === 'rx_raw' &&
    typeof msg.rawHex === 'string' &&
    msg.rawHex.length <= MAX_PARSE_LINE_LEN * 3
  ) {
    const rawBytes = parseHexInput(msg.rawHex) ?? undefined;
    return rawBytes ? { type: 'rx_raw', rawBytes } : { type: 'ignore' };
  }

  if (msg.type === 'tx_echo' && typeof msg.text === 'string') {
    return {
      type: 'tx_echo',
      text: msg.text.slice(0, MAX_PARSE_LINE_LEN),
      isMcp: msg.origin === 'mcp',
    };
  }

  if (msg.type === 'ports_list' && Array.isArray(msg.ports)) {
    return {
      type: 'ports_list',
      ports: filterSafePorts(msg.ports) ?? [],
    };
  }

  if (msg.type === 'status' && msg.data && typeof msg.data === 'object') {
    const raw = msg.data as Record<string, unknown>;
    const rawRfBench =
      raw.rfBench && typeof raw.rfBench === 'object'
        ? (raw.rfBench as Record<string, unknown>)
        : null;
    const safeRfBench: BridgeRfBenchInfo | undefined = rawRfBench
      ? {
          enabled: Boolean(rawRfBench.enabled),
          host: typeof rawRfBench.host === 'string' ? rawRfBench.host.slice(0, 63) : '127.0.0.1',
          tcpPort:
            typeof rawRfBench.tcpPort === 'number' && Number.isFinite(rawRfBench.tcpPort)
              ? rawRfBench.tcpPort
              : 8766,
          udpPort:
            typeof rawRfBench.udpPort === 'number' && Number.isFinite(rawRfBench.udpPort)
              ? rawRfBench.udpPort
              : 8767,
          lanHosts: Array.isArray(rawRfBench.lanHosts)
            ? rawRfBench.lanHosts
                .filter((h): h is string => typeof h === 'string' && h.length <= 63)
                .slice(0, 8)
            : [],
        }
      : undefined;

    const statusStr = typeof raw.status === 'string' ? raw.status : 'disconnected';
    const safeStatus: BridgeStatusPayload = {
      ...raw,
      activePort: typeof raw.activePort === 'string' ? raw.activePort : null,
      baudRate:
        typeof raw.baudRate === 'number' && Number.isFinite(raw.baudRate) ? raw.baudRate : 115200,
      status: statusStr,
      availablePorts: filterSafePorts(raw.availablePorts),
      rfBench: safeRfBench,
    };

    const nextConnectionStatus =
      statusStr === 'released_for_flash'
        ? 'released_for_flash'
        : statusStr === 'connected' || statusStr === 'disconnected'
          ? 'connected'
          : null;

    return { type: 'status', data: safeStatus, nextConnectionStatus };
  }

  return { type: 'ignore' };
}

export interface BridgeWebSocketLike {
  onopen: ((ev: any) => any) | null;
  onmessage: ((event: any) => any) | null;
  onerror: ((ev: any) => any) | null;
  onclose: ((ev: any) => any) | null;
  close?: () => void;
}

/**
 * Detaches all event handlers from a bridge WebSocket and closes it safely
 * so late close/error callbacks cannot clobber a newer session.
 */
export function closeAndDetachBridgeSocket(socket: BridgeWebSocketLike | null): void {
  if (!socket) return;
  socket.onopen = null;
  socket.onmessage = null;
  socket.onerror = null;
  socket.onclose = null;
  try {
    socket.close?.();
  } catch {
    // Ignore close errors during socket teardown
  }
}

export interface OpenBridgeWebSocketParams {
  customWsUrl?: string;
  wsToken?: string;
  location: LocationLike | null;
  socketRef?: { current: BridgeWebSocketLike | null };
  createSocket?: (url: string) => BridgeWebSocketLike;
  onConnecting: () => void;
  onOpen: () => void;
  onMessageEffect: (effect: BridgeWsMessageEffect) => void;
  onParseError?: (err: unknown) => void;
  onError: (message: string) => void;
  onCloseAfterOpen: () => void;
  onSocketCleared?: () => void;
}

/**
 * Validates the target Bridge URL, opens a WebSocket session, routes parsed
 * messages through `parseBridgeWsMessage`, and guards against pre-open close races
 * and stale socket callbacks when `socketRef` is supplied.
 */
export function openBridgeWebSocketSession(
  params: OpenBridgeWebSocketParams,
): BridgeWebSocketLike | null {
  if (params.socketRef?.current) {
    const prevSocket = params.socketRef.current;
    params.socketRef.current = null;
    closeAndDetachBridgeSocket(prevSocket);
  }

  params.onConnecting();

  const baseUrl = resolveEffectiveBridgeWsUrl(params.customWsUrl, params.location);
  const pageProtocol = params.location?.protocol;
  const hasToken = Boolean(params.wsToken?.trim());

  if (!isValidBridgeWsUrl(baseUrl)) {
    params.onError(describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
    return null;
  }

  const fullUrl = appendBridgeToken(baseUrl, params.wsToken);
  const factory: (url: string) => BridgeWebSocketLike =
    params.createSocket ?? ((url: string) => new WebSocket(url));
  let didOpen = false;

  try {
    const socket = factory(fullUrl);
    if (params.socketRef) {
      params.socketRef.current = socket;
    }
    const isStale = () => Boolean(params.socketRef && params.socketRef.current !== socket);

    socket.onopen = () => {
      if (isStale()) return;
      didOpen = true;
      params.onOpen();
    };

    socket.onmessage = (event: { data: unknown }) => {
      if (isStale()) return;
      try {
        params.onMessageEffect(parseBridgeWsMessage(event.data));
      } catch (err) {
        params.onParseError?.(err);
      }
    };

    socket.onerror = () => {
      if (isStale()) return;
      params.onError(describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
    };

    socket.onclose = () => {
      if (isStale()) return;
      if (!didOpen) {
        params.onError(describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
      } else {
        params.onCloseAfterOpen();
      }
      if (params.socketRef) {
        params.socketRef.current = null;
      }
      params.onSocketCleared?.();
    };

    return socket;
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : '';
    if (rawMsg.toLowerCase().includes('insecure') || rawMsg.toLowerCase().includes('security')) {
      params.onError(describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
    } else {
      params.onError(rawMsg || describeBridgeConnectionError(baseUrl, pageProtocol, hasToken));
    }
    return null;
  }
}
