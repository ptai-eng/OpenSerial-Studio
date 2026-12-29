import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import { VirtualMcuSimulator, type SimulationScenario } from './virtualMcu.ts';
import {
  RF_BENCH_DEFAULT_HOST,
  RF_BENCH_DEFAULT_TCP_PORT,
  RF_BENCH_DEFAULT_UDP_PORT,
  RfBenchServer,
  type RfBenchServerStatus,
} from './rfBenchServer.ts';
import {
  ALLOWED_SIM_SCENARIOS,
  isValidBaudRate,
  sendJson,
  type HostTrustOptions,
} from './httpServer.ts';
import {
  attachPhysicalPortStreamHandlers,
  buildHostTrustOptions,
  createDefaultVirtualPorts,
  enumerateBridgePorts,
  handleBridgeHttpRequest,
  loadOptionalSerialPort,
  validateWsUpgradeRequest,
  verifyPhysicalSerialPortTarget,
  type OptionalSerialPortInstance,
  type SerialPortInfo,
} from './muxTransport.ts';
import {
  BridgeTelemetryState,
  type ConsoleLogEntry,
  type RfTelemetrySummary,
  type TelemetrySummaryResponse,
  type VirtualShieldTelemetrySummary,
} from './telemetryState.ts';
import { parseHexInput, toHexString } from '../src/lib/parser.ts';
import { StatefulBinaryDemuxer } from '../src/lib/framebuffer.ts';
import { redactSensitiveSerialText } from '../src/lib/firmwareManifest.ts';

export type {
  ConsoleLogEntry,
  RfTelemetrySummary,
  SerialPortInfo,
  TelemetrySummaryResponse,
  VirtualShieldTelemetrySummary,
};

export interface SerialMultiplexerOptions {
  wsPort?: number;
  wsHost?: string;
  staticDir?: string | null;
  authToken?: string | null;
  allowedOrigins?: string[];
  publicHosts?: string[];
  showAllPorts?: boolean;
  maxWsClients?: number;
  maxWsPayloadBytes?: number;
  rfBenchEnabled?: boolean;
  rfBenchHost?: string;
  rfBenchTcpPort?: number;
  rfBenchUdpPort?: number;
}

export interface MultiplexerStatus {
  activePort: string | null;
  baudRate: number;
  status: 'disconnected' | 'connecting' | 'connected' | 'released_for_flash' | 'error';
  isVirtual: boolean;
  clientCount: number;
  totalFramesReceived: number;
  totalCommandsSent: number;
  droppedFrames: number;
  availablePorts?: SerialPortInfo[];
  rfBench?: RfBenchServerStatus;
}

export class SerialMultiplexer {
  public status: MultiplexerStatus['status'] = 'disconnected';
  public activePort: string | null = null;
  public baudRate = 115200;
  public isVirtual = false;

  private httpServer: Server | null = null;
  private wss: WebSocketServer | null = null;
  private wsClients: Set<WebSocket> = new Set();
  private simulator: VirtualMcuSimulator | null = null;
  private physicalPort: OptionalSerialPortInstance | null = null;
  private demuxer: StatefulBinaryDemuxer = new StatefulBinaryDemuxer();
  private cachedPorts: SerialPortInfo[] = createDefaultVirtualPorts();
  private telemetry = new BridgeTelemetryState(256);

  private totalCommandsSent = 0;
  private connectSeq = 0;

  // Rate Limiting & DoS caps
  private lastCommandTimestamp = 0;
  private minCommandIntervalMs = 20; // max 50 commands/sec to prevent UART FIFO overrun
  private readonly maxWsClients: number;
  private readonly maxWsPayloadBytes: number;
  private static readonly MAX_TX_BYTES = 4096;
  private static readonly MAX_TX_ECHO_CHARS = 512;
  private static readonly MAX_CLIENT_BUFFERED_BYTES = 1024 * 1024;

  public wsPort: number;
  public wsHost: string;
  public staticDir: string | null;
  public authToken: string | null;
  public allowedOrigins: string[];
  public publicHosts: string[];
  public showAllPorts: boolean;
  public rfBenchEnabled: boolean;
  public rfBenchHost: string;
  public rfBenchTcpPort: number;
  public rfBenchUdpPort: number;
  private rfBenchServer: RfBenchServer | null = null;

  constructor(portOrOptions: number | SerialMultiplexerOptions = 8765) {
    if (typeof portOrOptions === 'number') {
      this.wsPort = portOrOptions;
      this.wsHost = '127.0.0.1';
      this.staticDir = null;
      this.authToken = null;
      this.allowedOrigins = [];
      this.publicHosts = [];
      this.showAllPorts = false;
      this.maxWsClients = 32;
      this.maxWsPayloadBytes = 64 * 1024;
      this.rfBenchEnabled = false;
      this.rfBenchHost = RF_BENCH_DEFAULT_HOST;
      this.rfBenchTcpPort = RF_BENCH_DEFAULT_TCP_PORT;
      this.rfBenchUdpPort = RF_BENCH_DEFAULT_UDP_PORT;
    } else {
      this.wsPort = portOrOptions.wsPort ?? 8765;
      this.wsHost = portOrOptions.wsHost ?? '127.0.0.1';
      this.staticDir = portOrOptions.staticDir ?? null;
      this.authToken = portOrOptions.authToken ?? null;
      this.allowedOrigins = [...(portOrOptions.allowedOrigins ?? [])];
      this.publicHosts = [...(portOrOptions.publicHosts ?? [])];
      this.showAllPorts = Boolean(portOrOptions.showAllPorts);
      this.maxWsClients = Math.max(1, portOrOptions.maxWsClients ?? 32);
      this.maxWsPayloadBytes = Math.max(1024, portOrOptions.maxWsPayloadBytes ?? 64 * 1024);
      this.rfBenchEnabled = Boolean(portOrOptions.rfBenchEnabled);
      this.rfBenchHost = portOrOptions.rfBenchHost?.trim() || RF_BENCH_DEFAULT_HOST;
      this.rfBenchTcpPort = portOrOptions.rfBenchTcpPort ?? RF_BENCH_DEFAULT_TCP_PORT;
      this.rfBenchUdpPort = portOrOptions.rfBenchUdpPort ?? RF_BENCH_DEFAULT_UDP_PORT;
    }
  }

  private getHostTrustOptions(): HostTrustOptions {
    return buildHostTrustOptions(this.wsHost, this.publicHosts, this.allowedOrigins);
  }

  /**
   * Starts unified HTTP + WebSocket server for Web UI clients and health checks.
   */
  public startServer(): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      try {
        this.wss = new WebSocketServer({
          noServer: true,
          maxPayload: this.maxWsPayloadBytes,
        });
        this.wss.on('error', () => {
          // Prevent unhandled WS server errors from terminating the bridge daemon
        });
        this.httpServer = createServer((req, res) => {
          handleBridgeHttpRequest(req, res, {
            authToken: this.authToken,
            staticDir: this.staticDir,
            status: this.status,
            activePort: this.activePort,
            clientCount: this.wsClients.size,
            hostTrustOptions: this.getHostTrustOptions(),
            getRfBenchStatus: () => this.getRfBenchStatus(),
          }).catch(() => {
            if (!res.headersSent) {
              sendJson(res, 500, { ok: false, error: 'Internal Server Error' });
            } else {
              res.destroy();
            }
          });
        });

        this.wss.on('connection', (ws) => {
          this.wsClients.add(ws);

          ws.on('error', () => {
            this.wsClients.delete(ws);
            try {
              ws.terminate();
            } catch {
              // Ignore socket teardown errors
            }
          });

          this.listPorts().then(() => {
            this.sendToClient(ws, {
              type: 'status',
              data: this.getStatus(),
            });
          });

          ws.on('message', (data) => {
            this.handleClientWsMessage(ws, data.toString());
          });

          ws.on('close', () => {
            this.wsClients.delete(ws);
          });
        });

        this.httpServer.on('upgrade', (req, socket, head) => {
          socket.on('error', () => {
            try {
              socket.destroy();
            } catch {
              // Ignore teardown errors
            }
          });

          const check = validateWsUpgradeRequest({
            url: req.url,
            hostHeader: req.headers.host,
            originHeader: req.headers.origin,
            authorizationHeader: req.headers.authorization,
            forwardedHostHeader: req.headers['x-forwarded-host'],
            remoteAddress: req.socket.remoteAddress,
            clientCount: this.wsClients.size,
            maxWsClients: this.maxWsClients,
            authToken: this.authToken,
            allowedOrigins: this.allowedOrigins,
            hostTrustOptions: this.getHostTrustOptions(),
          });

          if (!check.allowed) {
            socket.write(`HTTP/1.1 ${check.httpStatus} ${check.statusText}\r\nConnection: close\r\n\r\n`);
            socket.destroy();
            return;
          }

          this.wss?.handleUpgrade(req, socket, head, (ws) => {
            this.wss?.emit('connection', ws, req);
          });
        });

        this.httpServer.on('error', (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });

        this.httpServer.listen(this.wsPort, this.wsHost, () => {
          const addr = this.httpServer?.address();
          if (addr && typeof addr === 'object') {
            this.wsPort = (addr as AddressInfo).port;
          }
          if (!this.rfBenchEnabled) {
            if (!settled) {
              settled = true;
              resolve();
            }
            return;
          }
          const bench = new RfBenchServer({
            host: this.rfBenchHost,
            tcpPort: this.rfBenchTcpPort,
            udpPort: this.rfBenchUdpPort,
          });
          bench
            .start()
            .then(() => {
              this.rfBenchServer = bench;
              this.rfBenchTcpPort = bench.tcpPort;
              this.rfBenchUdpPort = bench.udpPort;
              if (!settled) {
                settled = true;
                resolve();
              }
            })
            .catch(async (err) => {
              await this.stopServer();
              if (!settled) {
                settled = true;
                reject(err);
              }
            });
        });
      } catch (err) {
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });
  }

  private handleClientWsMessage(ws: WebSocket, rawText: string): void {
    try {
      const msg = JSON.parse(rawText);
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'tx_command' && typeof msg.payload === 'string') {
        this.sendCommand(msg.payload, 'web');
      } else if (msg.type === 'tx_raw_hex' && typeof msg.hex === 'string') {
        if (msg.hex.length <= SerialMultiplexer.MAX_TX_BYTES * 3 + 64) {
          const rawBytes = parseHexInput(msg.hex);
          if (rawBytes) {
            this.sendRawBytes(rawBytes, 'web');
          }
        }
      } else if (msg.type === 'connect' && typeof msg.port === 'string') {
        const baud = typeof msg.baudRate === 'number' ? msg.baudRate : 115200;
        this.connectPort(msg.port, baud);
      } else if (msg.type === 'release_port') {
        this.releasePort();
      } else if (msg.type === 'list_ports') {
        this.listPorts().then((ports) => {
          this.sendToClient(ws, { type: 'ports_list', ports });
          this.broadcastStatus();
        });
      } else if (msg.type === 'disconnect') {
        this.disconnect();
      }
    } catch {
      // Ignore invalid client messages
    }
  }

  public stopServer(): Promise<void> {
    return new Promise((resolve) => {
      this.disconnect();
      for (const client of this.wsClients) {
        try {
          client.terminate();
        } catch {
          // Ignore close errors during shutdown
        }
      }
      this.wsClients.clear();

      const closeBench = () => {
        if (this.rfBenchServer) {
          const bench = this.rfBenchServer;
          this.rfBenchServer = null;
          bench.stop().finally(() => resolve());
        } else {
          resolve();
        }
      };

      const closeHttp = () => {
        if (this.httpServer) {
          const server = this.httpServer;
          this.httpServer = null;
          server.close(() => closeBench());
          server.closeAllConnections?.();
        } else {
          closeBench();
        }
      };

      if (this.wss) {
        const wss = this.wss;
        this.wss = null;
        wss.close(() => closeHttp());
      } else {
        closeHttp();
      }
    });
  }

  public async listPorts(): Promise<SerialPortInfo[]> {
    const mergedPorts = await enumerateBridgePorts(this.showAllPorts);
    this.cachedPorts = mergedPorts;
    return mergedPorts;
  }

  public async connect(portName: string, baudRate = 115200): Promise<boolean> {
    return this.connectPort(portName, baudRate);
  }

  public async connectPort(portName: string, baudRate = 115200): Promise<boolean> {
    const normalizedPort = typeof portName === 'string' ? portName.trim() : '';
    if (!normalizedPort || !isValidBaudRate(baudRate)) {
      this.status = 'error';
      this.broadcastStatus();
      return false;
    }

    this.disconnect();
    const seq = this.connectSeq;
    this.demuxer.reset();
    this.telemetry.resetSession();

    if (normalizedPort.startsWith('sim://')) {
      const scenario = normalizedPort.slice('sim://'.length);
      if (!ALLOWED_SIM_SCENARIOS.has(scenario)) {
        this.status = 'error';
        this.broadcastStatus();
        return false;
      }
      this.activePort = normalizedPort;
      this.baudRate = baudRate;
      this.status = 'connecting';
      await this.listPorts();
      if (seq !== this.connectSeq) return false;
      this.isVirtual = true;
      this.simulator = new VirtualMcuSimulator({
        scenario: scenario as SimulationScenario,
        onTxData: (line, rawBytes) => this.handleIncomingData(line, rawBytes),
      });
      this.simulator.start();
      this.status = 'connected';
      this.broadcastStatus();
      return true;
    }

    const ports = await this.listPorts();
    if (seq !== this.connectSeq) return false;

    const targetAllowed = await verifyPhysicalSerialPortTarget(normalizedPort, ports);
    if (seq !== this.connectSeq) return false;
    if (!targetAllowed) {
      this.status = 'error';
      this.broadcastStatus();
      return false;
    }

    this.activePort = normalizedPort;
    this.baudRate = baudRate;
    this.status = 'connecting';
    this.broadcastStatus();

    try {
      const SerialPort = await loadOptionalSerialPort();
      if (seq !== this.connectSeq) return false;
      if (!SerialPort) {
        throw new Error('serialport package not installed for physical COM ports');
      }

      this.isVirtual = false;
      const portInstance = new SerialPort({
        path: normalizedPort,
        baudRate,
        autoOpen: true,
      });
      this.physicalPort = portInstance;
      const isStale = () => seq !== this.connectSeq || this.physicalPort !== portInstance;

      attachPhysicalPortStreamHandlers(portInstance, this.demuxer, {
        onOpen: () => {
          if (isStale()) return;
          this.status = 'connected';
          this.broadcastStatus();
        },
        onRawPixelsOnly: (rawHex, timestamp) => {
          if (isStale()) return;
          this.broadcast({ type: 'rx_raw', rawHex, timestamp });
        },
        onLine: (frameLine, rawBytes) => {
          if (isStale()) return;
          this.handleIncomingData(frameLine, rawBytes);
        },
        onError: (err) => {
          if (isStale()) return;
          console.error('Physical Port Error:', err.message);
          this.status = 'error';
          this.broadcastStatus();
        },
      });
      return true;
    } catch (err: any) {
      if (seq !== this.connectSeq) return false;
      console.warn('Could not open physical serial port:', err?.message || err);
      this.status = 'error';
      this.broadcastStatus();
      return false;
    }
  }

  public async releasePortForFlash(): Promise<boolean> {
    return this.releasePort();
  }

  public async releasePort(): Promise<boolean> {
    this.connectSeq++;
    const port = this.physicalPort;
    this.physicalPort = null;
    if (port) {
      await new Promise<void>((resolve) => {
        port.close(() => resolve());
      });
    }
    if (this.simulator) {
      this.simulator.stop();
    }
    this.status = 'released_for_flash';
    this.broadcastStatus();
    return true;
  }

  public disconnect(): void {
    this.connectSeq++;
    if (this.simulator) {
      this.simulator.stop();
      this.simulator = null;
    }
    if (this.physicalPort) {
      try {
        this.physicalPort.close();
      } catch {
        // Ignore close error
      }
      this.physicalPort = null;
    }
    this.status = 'disconnected';
    this.activePort = null;
    this.broadcastStatus();
  }

  public sendCommand(commandText: string, origin: 'web' | 'mcp' = 'web'): boolean {
    const now = Date.now();
    if (now - this.lastCommandTimestamp < this.minCommandIntervalMs) {
      return false;
    }

    const cleanCommand = commandText.trim();
    if (!cleanCommand || Buffer.byteLength(cleanCommand, 'utf8') > SerialMultiplexer.MAX_TX_BYTES) {
      return false;
    }
    this.lastCommandTimestamp = now;
    this.totalCommandsSent++;

    if (this.isVirtual && this.simulator) {
      this.simulator.receiveCommand(cleanCommand);
    } else if (this.physicalPort && this.status === 'connected') {
      this.physicalPort.write(`${cleanCommand}\n`);
    }

    const redactedCommand = redactSensitiveSerialText(cleanCommand);
    const echoText =
      redactedCommand.length > SerialMultiplexer.MAX_TX_ECHO_CHARS
        ? `${redactedCommand.slice(0, SerialMultiplexer.MAX_TX_ECHO_CHARS)}…`
        : redactedCommand;

    this.telemetry.appendConsoleLog({
      timestamp: now,
      direction: 'tx',
      origin,
      text: echoText,
    });

    this.broadcast({
      type: 'tx_echo',
      origin,
      text: echoText,
      timestamp: now,
    });

    return true;
  }

  public sendRawBytes(bytes: Uint8Array, origin: 'web' | 'mcp' = 'web'): boolean {
    if (!bytes || bytes.length === 0 || bytes.length > SerialMultiplexer.MAX_TX_BYTES) {
      return false;
    }
    const now = Date.now();
    if (now - this.lastCommandTimestamp < this.minCommandIntervalMs) {
      return false;
    }
    this.lastCommandTimestamp = now;
    this.totalCommandsSent++;

    if (this.physicalPort && this.status === 'connected') {
      this.physicalPort.write(Buffer.from(bytes));
    }

    const previewBytes = bytes.length > 128 ? bytes.subarray(0, 128) : bytes;
    const hex = toHexString(previewBytes);
    const suffix = bytes.length > 128 ? ` … (+${bytes.length - 128}B)` : '';
    const hexText = `[HEX] ${hex}${suffix}`;

    this.telemetry.appendConsoleLog({
      timestamp: now,
      direction: 'tx',
      origin,
      text: hexText,
    });

    this.broadcast({
      type: 'tx_echo',
      origin,
      text: hexText,
      rawHex: hex,
      timestamp: now,
    });

    return true;
  }

  public ingestIncomingLine(data: string, rawBytes?: Uint8Array): void {
    this.handleIncomingData(data, rawBytes);
  }

  private handleIncomingData(data: string, rawBytes?: Uint8Array): void {
    const { safeLine, frame, timestamp } = this.telemetry.ingestLine(data, rawBytes);
    this.broadcast({
      type: 'rx_data',
      line: safeLine,
      rawHex: rawBytes ? toHexString(rawBytes) : undefined,
      frame,
      timestamp,
    });
  }

  public getTelemetry(detail: 'summary' | 'complete' = 'summary'): TelemetrySummaryResponse {
    return this.telemetry.getTelemetry(this.activePort, this.status, detail);
  }

  public getRfBenchStatus(): RfBenchServerStatus {
    if (this.rfBenchServer) {
      return this.rfBenchServer.getStatus();
    }
    return {
      enabled: false,
      host: this.rfBenchHost,
      tcpPort: this.rfBenchTcpPort,
      udpPort: this.rfBenchUdpPort,
      lanHosts: [],
    };
  }

  public getStatus(): MultiplexerStatus {
    return {
      activePort: this.activePort,
      baudRate: this.baudRate,
      status: this.status,
      isVirtual: this.isVirtual,
      clientCount: this.wsClients.size,
      totalFramesReceived: this.telemetry.getTotalFramesReceived(),
      totalCommandsSent: this.totalCommandsSent,
      droppedFrames: this.telemetry.getDroppedFrames(),
      availablePorts: this.cachedPorts,
      rfBench: this.getRfBenchStatus(),
    };
  }

  private broadcastStatus(): void {
    this.broadcast({
      type: 'status',
      data: this.getStatus(),
    });
  }

  private broadcast(obj: Record<string, unknown>): void {
    const payload = JSON.stringify(obj);
    for (const client of this.wsClients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (client.bufferedAmount > SerialMultiplexer.MAX_CLIENT_BUFFERED_BYTES) {
        this.wsClients.delete(client);
        try {
          client.terminate();
        } catch {
          // Ignore slow-client termination errors
        }
        continue;
      }
      client.send(payload);
    }
  }

  private sendToClient(ws: WebSocket, obj: Record<string, unknown>): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > SerialMultiplexer.MAX_CLIENT_BUFFERED_BYTES) {
      this.wsClients.delete(ws);
      try {
        ws.terminate();
      } catch {
        // Ignore slow-client termination errors
      }
      return;
    }
    ws.send(JSON.stringify(obj));
  }
}
