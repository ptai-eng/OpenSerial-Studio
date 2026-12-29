import type { IncomingMessage, ServerResponse } from 'node:http';
import { realpath } from 'node:fs/promises';
import { BRIDGE_VERSION } from './version.ts';
import type { RfBenchServerStatus } from './rfBenchServer.ts';
import {
  filterPhysicalLinuxPorts,
  isAllowedLinuxRealDevicePath,
  isHostAllowed,
  isOriginAllowed,
  isTokenValid,
  mergeLinuxByIdPorts,
  probeLinuxTtySRealDriverSet,
  readLinuxSerialById,
  sendJson,
  serveStatic,
  type HostTrustOptions,
} from './httpServer.ts';
import { shouldFlushUnframedBuffer, splitSerialFrames, toHexString } from '../src/lib/parser.ts';
import type { StatefulBinaryDemuxer } from '../src/lib/framebuffer.ts';

export interface SerialPortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  vendorId?: string;
  productId?: string;
  pnpId?: string;
  isVirtual?: boolean;
  byIdPath?: string;
  label?: string;
}

export function createDefaultVirtualPorts(): SerialPortInfo[] {
  return [
    { path: 'sim://dsp_harmonics', manufacturer: 'OpenSerial Simulation', isVirtual: true },
    { path: 'sim://pid_motor', manufacturer: 'OpenSerial Simulation', isVirtual: true },
    { path: 'sim://iot_env', manufacturer: 'OpenSerial Simulation', isVirtual: true },
    { path: 'sim://raymarcher_gpu', manufacturer: 'OpenSerial Simulation', isVirtual: true },
    { path: 'sim://wireless_rf', manufacturer: 'OpenSerial Simulation', isVirtual: true },
    { path: 'sim://virtual_shield', manufacturer: 'OpenSerial Simulation', isVirtual: true },
  ];
}

export function buildHostTrustOptions(
  wsHost: string,
  publicHosts: string[],
  allowedOrigins: string[],
): HostTrustOptions {
  const trustedHosts = [...publicHosts];
  for (const origin of allowedOrigins) {
    try {
      trustedHosts.push(new URL(origin).hostname);
    } catch {
      // Ignore malformed configured origins
    }
  }
  if (wsHost && wsHost !== '0.0.0.0' && wsHost !== '::') {
    trustedHosts.push(wsHost);
  }
  return {
    trustedHosts,
    allowPrivateIpHosts: wsHost === '0.0.0.0' || wsHost === '::',
  };
}

export function isLoopbackRemoteAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

export interface BridgeHttpContext {
  authToken: string | null;
  staticDir: string | null;
  status: string;
  activePort: string | null;
  clientCount: number;
  hostTrustOptions: HostTrustOptions;
  getRfBenchStatus: () => RfBenchServerStatus;
}

export async function handleBridgeHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: BridgeHttpContext,
): Promise<void> {
  if (!isHostAllowed(req.headers.host, ctx.hostTrustOptions)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden Host' }, req.method === 'HEAD');
    return;
  }

  const rawPath = (req.url ?? '/').split('?')[0] || '/';

  if (rawPath === '/api/health') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }
    const isAuthed = !ctx.authToken || isTokenValid(ctx.authToken, null, req.headers.authorization);
    if (!isAuthed) {
      sendJson(res, 200, { ok: true }, req.method === 'HEAD');
      return;
    }
    sendJson(
      res,
      200,
      {
        ok: true,
        version: BRIDGE_VERSION,
        status: ctx.status,
        activePort: ctx.activePort,
        clients: ctx.clientCount,
        rfBench: ctx.getRfBenchStatus(),
      },
      req.method === 'HEAD',
    );
    return;
  }

  if (ctx.staticDir) {
    await serveStatic(req, res, ctx.staticDir, rawPath);
    return;
  }

  sendJson(
    res,
    404,
    {
      ok: false,
      error: 'Not Found',
      hint: 'Pass --static-dir dist to serve the Web UI on this port, or connect via WebSocket on /ws.',
    },
    req.method === 'HEAD',
  );
}

export interface WsUpgradeValidationInput {
  url: string | undefined;
  hostHeader: string | undefined;
  originHeader: string | undefined;
  authorizationHeader: string | undefined;
  forwardedHostHeader: string | string[] | undefined;
  remoteAddress: string | undefined;
  clientCount: number;
  maxWsClients: number;
  authToken: string | null;
  allowedOrigins: string[];
  hostTrustOptions: HostTrustOptions;
  nodeEnv?: string;
}

export type WsUpgradeValidationResult =
  | { allowed: true }
  | { allowed: false; httpStatus: 400 | 401 | 403 | 404 | 503; statusText: string };

/**
 * Validates WebSocket upgrade requests against connection caps, path allowlist,
 * Host header policy, CSWSH Origin checks (limiting `x-forwarded-host` trust
 * strictly to loopback proxies), and optional bearer/query token auth.
 */
export function validateWsUpgradeRequest(
  input: WsUpgradeValidationInput,
): WsUpgradeValidationResult {
  if (input.clientCount >= input.maxWsClients) {
    return { allowed: false, httpStatus: 503, statusText: 'Service Unavailable' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(input.url ?? '/', 'http://localhost');
  } catch {
    return { allowed: false, httpStatus: 400, statusText: 'Bad Request' };
  }

  if (parsedUrl.pathname !== '/ws' && parsedUrl.pathname !== '/') {
    return { allowed: false, httpStatus: 404, statusText: 'Not Found' };
  }

  if (!isHostAllowed(input.hostHeader, input.hostTrustOptions)) {
    return { allowed: false, httpStatus: 403, statusText: 'Forbidden' };
  }

  const rawForwardedHost = isLoopbackRemoteAddress(input.remoteAddress)
    ? input.forwardedHostHeader
    : undefined;
  const forwardedHost = Array.isArray(rawForwardedHost)
    ? rawForwardedHost.join(',')
    : rawForwardedHost;

  const allowLoopbackOrigins =
    (input.nodeEnv ?? process.env.NODE_ENV) !== 'production' && !forwardedHost;

  if (
    !isOriginAllowed(
      input.originHeader,
      [input.hostHeader, forwardedHost],
      input.allowedOrigins,
      { ...input.hostTrustOptions, allowLoopbackOrigins },
    )
  ) {
    return { allowed: false, httpStatus: 403, statusText: 'Forbidden' };
  }

  if (!isTokenValid(input.authToken, parsedUrl.searchParams.get('token'), input.authorizationHeader)) {
    return { allowed: false, httpStatus: 401, statusText: 'Unauthorized' };
  }

  return { allowed: true };
}

export interface OptionalSerialPortInstance {
  on(event: string, listener: (...args: any[]) => void): void;
  write(data: string | Uint8Array | Buffer): unknown;
  close(cb?: (err?: Error | null) => void): void;
}

export type OptionalSerialPortConstructor = {
  new (options: {
    path: string;
    baudRate: number;
    autoOpen?: boolean;
  }): OptionalSerialPortInstance;
  list?: () => Promise<
    Array<{
      path: string;
      manufacturer?: string;
      serialNumber?: string;
      vendorId?: string;
      productId?: string;
      pnpId?: string;
    }>
  >;
};

let serialPortLoaderOverride: (() => Promise<OptionalSerialPortConstructor | null>) | null = null;

export function setSerialPortLoaderForTest(
  loader: (() => Promise<OptionalSerialPortConstructor | null>) | null,
): void {
  serialPortLoaderOverride = loader;
}

export async function loadOptionalSerialPort(): Promise<OptionalSerialPortConstructor | null> {
  if (serialPortLoaderOverride) {
    return await serialPortLoaderOverride();
  }
  try {
    const moduleName: string = 'serialport';
    const mod = (await import(moduleName)) as { SerialPort?: OptionalSerialPortConstructor };
    return mod.SerialPort ?? null;
  } catch {
    return null;
  }
}

export async function enumerateBridgePorts(showAllPorts: boolean): Promise<SerialPortInfo[]> {
  const ports = createDefaultVirtualPorts();

  try {
    const SerialPort = await loadOptionalSerialPort();
    if (SerialPort && typeof SerialPort.list === 'function') {
      const physical = await SerialPort.list();
      for (const p of physical) {
        ports.push({
          path: p.path,
          manufacturer: p.manufacturer,
          serialNumber: p.serialNumber,
          vendorId: p.vendorId,
          productId: p.productId,
          pnpId: p.pnpId,
          isVirtual: false,
        });
      }
    }
  } catch {
    // serialport not available; virtual ports always available
  }

  const byIdMap = await readLinuxSerialById();
  const realTtyS = showAllPorts ? new Set<string>() : await probeLinuxTtySRealDriverSet(ports);
  const filteredPorts = filterPhysicalLinuxPorts(ports, byIdMap, {
    showAll: showAllPorts,
    hasRealDriver: (portPath) => realTtyS.has(portPath),
  });
  return mergeLinuxByIdPorts(filteredPorts, byIdMap);
}

export async function verifyPhysicalSerialPortTarget(
  normalizedPort: string,
  enumeratedPorts: SerialPortInfo[],
): Promise<boolean> {
  const matchedPort = enumeratedPorts.find(
    (p) => !p.isVirtual && (p.path === normalizedPort || p.byIdPath === normalizedPort),
  );
  if (!matchedPort) {
    console.warn('[OpenSerial Bridge] Rejected unenumerated serial port path:', normalizedPort);
    return false;
  }

  if (process.platform === 'linux') {
    try {
      const realDev = await realpath(normalizedPort);
      if (!isAllowedLinuxRealDevicePath(realDev)) {
        console.warn('[OpenSerial Bridge] Rejected disallowed Linux device target:', realDev);
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

export function attachPhysicalPortStreamHandlers(
  physicalPort: { on: (event: string, listener: (...args: any[]) => void) => void },
  demuxer: StatefulBinaryDemuxer,
  callbacks: {
    onOpen: () => void;
    onRawPixelsOnly: (rawHex: string, timestamp: number) => void;
    onLine: (line: string, rawBytes: Uint8Array) => void;
    onError: (err: Error) => void;
  },
): void {
  physicalPort.on('open', callbacks.onOpen);

  let lineBuffer = '';
  const textDecoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

  physicalPort.on('data', (chunk: Buffer) => {
    const rawBytes = new Uint8Array(chunk);
    const { pixels, cleanTextBytes } = demuxer.push(rawBytes);

    if (pixels.length > 0 && cleanTextBytes.length === 0) {
      callbacks.onRawPixelsOnly(toHexString(rawBytes), Date.now());
    }

    if (cleanTextBytes.length > 0) {
      lineBuffer += textDecoder.decode(cleanTextBytes, { stream: true });
      const { frames, remainder } = splitSerialFrames(lineBuffer);
      lineBuffer = remainder;

      for (const frameLine of frames) {
        callbacks.onLine(frameLine, rawBytes);
      }

      if (lineBuffer.length > 0 && shouldFlushUnframedBuffer(lineBuffer)) {
        const flushed = lineBuffer;
        lineBuffer = '';
        callbacks.onLine(flushed, rawBytes);
      }
    }
  });

  physicalPort.on('error', callbacks.onError);
}
