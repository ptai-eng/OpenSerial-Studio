import { SerialMultiplexer } from './serialMux.ts';
import { BRIDGE_VERSION } from './version.ts';
import {
  generateArduinoCode,
  generateArduinoPlotterCode,
  generateSTM32Code,
  generateMicroPythonCode,
  generateEsp32AllInOneCode,
  generateEsp8266AllInOneCode,
  generateArduinoAvrAllInOneCode,
  generateStm32AllInOneCode,
  generateMicroPythonAllInOneCode,
  generateEsp32WirelessRfCode,
  generateVirtualShieldSTM32Code,
  generateVirtualShieldArduinoCode,
  generateVirtualShieldMicroPythonCode,
  type CodegenPlatform,
  type ControlSpec,
} from '../src/lib/codegen/index.ts';
import { parseHexInput, toHexString } from '../src/lib/parser.ts';
import { redactSensitiveSerialText } from '../src/lib/firmwareManifest.ts';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const MCP_CODEGEN_PLATFORMS: readonly CodegenPlatform[] = [
  'esp32_all',
  'esp8266_all',
  'avr_all',
  'stm32_all',
  'micropython_all',
  'arduino',
  'plotter',
  'stm32',
  'micropython',
  'esp32_rf',
  'shield_stm32',
  'shield_arduino',
  'shield_micropython',
] as const;

const VALID_CODEGEN_PLATFORM_SET = new Set<string>(MCP_CODEGEN_PLATFORMS);
const MAX_STDIO_LINE_BYTES = 256 * 1024;
const MAX_HEX_ECHO_PREVIEW_BYTES = 128;

export const MCP_TOOL_DEFINITIONS: McpToolDefinition[] = [
  {
    name: 'serial_list_ports',
    description:
      'Lists available physical COM/TTY serial ports (with VID/PID) and virtual simulation channels (sim://dsp_harmonics, sim://pid_motor, sim://iot_env, sim://raymarcher_gpu, sim://wireless_rf, sim://virtual_shield).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'serial_connect',
    description: 'Connects to a physical COM port or virtual simulation channel with the specified baud rate.',
    inputSchema: {
      type: 'object',
      properties: {
        port: {
          type: 'string',
          description:
            'Port name (e.g. "COM3", "/dev/ttyUSB0", or virtual "sim://dsp_harmonics", "sim://pid_motor", "sim://iot_env", "sim://raymarcher_gpu", "sim://wireless_rf", "sim://virtual_shield")',
        },
        baudRate: {
          type: 'number',
          description: 'Baud rate (default 115200)',
        },
      },
      required: ['port'],
    },
  },
  {
    name: 'serial_release_port',
    description: 'Temporarily releases the COM port lock so external flashers (arduino-cli, esptool, STM32_Programmer_CLI) can flash firmware without "Port busy" errors.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'serial_read_telemetry',
    description:
      'Reads real-time telemetry channels, laboratory DSP metrology (SNR, THD, SINAD, ENOB, IEEE-1057 Sine Fit), All-in-One os_studio device state, Virtual Shield (vs) state, Wireless & RF (Wi-Fi/BLE) tables, and redacted console logs with strict provenance and coverage tracking.',
    inputSchema: {
      type: 'object',
      properties: {
        detail: {
          type: 'string',
          enum: ['summary', 'complete'],
          description: 'Detail level ("summary" default saves tokens; "complete" includes wider frame, RF, and console log slices)',
        },
      },
    },
  },
  {
    name: 'serial_send_command',
    description:
      'Transmits a command (JSON/ASCII text, or raw binary bytes when format="hex") to the hardware/simulator, redacts sensitive credentials from echoes, and broadcasts [MCP TX] to connected Web UI dashboards.',
    inputSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Command payload to send (e.g. \'{"Kp":0.5}\', "LED_1:1", or "AA 55 01 FF" with format="hex")',
        },
        format: {
          type: 'string',
          enum: ['text', 'hex'],
          description: 'Transmission encoding: "text" (default UTF-8 line) or "hex" (raw binary bytes via sendRawBytes)',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'serial_generate_firmware',
    description:
      'Generates zero-heap, memory-safe firmware code across all 13 OpenSerial Studio targets (All-in-One ESP32/ESP8266/AVR/STM32/MicroPython, standalone Telemetry/Plotter/STM32/MicroPython, ESP32 Wireless RF Lab, and Virtual Shield HAL Shims).',
    inputSchema: {
      type: 'object',
      properties: {
        platform: {
          type: 'string',
          enum: [...MCP_CODEGEN_PLATFORMS],
          description: 'Target firmware platform',
        },
        channels: {
          type: 'array',
          items: { type: 'string' },
          description: 'Telemetry sensor channel names to transmit',
        },
        controls: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              type: { type: 'string', enum: ['button', 'slider', 'toggle', 'numeric'] },
            },
            required: ['id', 'type'],
          },
          description: 'Control actuators to receive commands',
        },
      },
      required: ['platform'],
    },
  },
];

export interface StdinLineProcessor {
  pushChunk: (chunk: string | Buffer) => void;
  flush: () => Promise<void>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export class OpenSerialMcpServer {
  public mux: SerialMultiplexer;

  constructor(mux: SerialMultiplexer) {
    this.mux = mux;
  }

  /**
   * Executes an MCP tool call programmatically.
   */
  public async handleToolCall(name: string, args: Record<string, any> = {}): Promise<any> {
    switch (name) {
      case 'serial_list_ports': {
        const ports = await this.mux.listPorts();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ ports, count: ports.length }, null, 2),
            },
          ],
          isError: false,
        };
      }

      case 'serial_connect': {
        const port = String(args.port || '');
        const baudRate = typeof args.baudRate === 'number' ? args.baudRate : 115200;
        const ok = await this.mux.connectPort(port, baudRate);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  success: ok,
                  activePort: this.mux.activePort,
                  baudRate: this.mux.baudRate,
                  status: this.mux.status,
                  ...(ok
                    ? {}
                    : {
                        error:
                          'Connection rejected: port must be a valid sim:// scenario or enumerated physical serial device with a valid baud rate (300..4000000).',
                      }),
                },
                null,
                2
              ),
            },
          ],
          isError: !ok,
        };
      }

      case 'serial_release_port': {
        const ok = await this.mux.releasePort();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  success: ok,
                  status: this.mux.status,
                  message: ok
                    ? 'Port released. External flashing tools (arduino-cli, esptool) can now access the COM port.'
                    : 'Failed to release serial port.',
                },
                null,
                2
              ),
            },
          ],
          isError: !ok,
        };
      }

      case 'serial_read_telemetry': {
        const detail = args.detail === 'complete' ? 'complete' : 'summary';
        const telemetry = this.mux.getTelemetry(detail);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(telemetry, null, 2),
            },
          ],
          isError: false,
        };
      }

      case 'serial_send_command': {
        const command = typeof args.command === 'string' ? args.command : String(args.command ?? '');
        const format = args.format === 'hex' ? 'hex' : args.format === undefined || args.format === 'text' ? 'text' : null;

        if (!format) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    success: false,
                    origin: 'mcp',
                    error: `Unsupported command format "${String(args.format)}". Expected "text" or "hex".`,
                    timestamp: Date.now(),
                  },
                  null,
                  2
                ),
              },
            ],
            isError: true,
          };
        }

        if (format === 'hex') {
          const rawBytes = parseHexInput(command);
          if (!rawBytes || rawBytes.length === 0) {
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      success: false,
                      format: 'hex',
                      origin: 'mcp',
                      error: 'Invalid HEX payload: expected space- or comma-separated hex bytes (e.g. "AA 55 01 FF").',
                      timestamp: Date.now(),
                    },
                    null,
                    2
                  ),
                },
              ],
              isError: true,
            };
          }

          const ok = this.mux.sendRawBytes(rawBytes, 'mcp');
          const preview = toHexString(rawBytes.subarray(0, MAX_HEX_ECHO_PREVIEW_BYTES));
          const suffix =
            rawBytes.length > MAX_HEX_ECHO_PREVIEW_BYTES
              ? ` … (+${rawBytes.length - MAX_HEX_ECHO_PREVIEW_BYTES}B)`
              : '';
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    success: ok,
                    format: 'hex',
                    command: `${preview}${suffix}`,
                    bytesSent: ok ? rawBytes.length : 0,
                    origin: 'mcp',
                    timestamp: Date.now(),
                    ...(ok
                      ? {}
                      : {
                          error:
                            'Raw HEX transmission rejected (rate-limited < 20 ms or exceeds 4096-byte TX cap).',
                        }),
                  },
                  null,
                  2
                ),
              },
            ],
            isError: !ok,
          };
        }

        const ok = this.mux.sendCommand(command, 'mcp');
        const redactedEcho = redactSensitiveSerialText(command);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  success: ok,
                  format: 'text',
                  command: redactedEcho,
                  origin: 'mcp',
                  timestamp: Date.now(),
                  ...(ok
                    ? {}
                    : {
                        error:
                          'Command rejected (empty payload, exceeds 4096 bytes, or rate-limited < 20 ms).',
                      }),
                },
                null,
                2
              ),
            },
          ],
          isError: !ok,
        };
      }

      case 'serial_generate_firmware': {
        const rawPlatform = typeof args.platform === 'string' ? args.platform.trim() : '';
        if (!VALID_CODEGEN_PLATFORM_SET.has(rawPlatform)) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    success: false,
                    error: `Unsupported firmware platform "${rawPlatform}". Valid platforms: ${MCP_CODEGEN_PLATFORMS.join(', ')}.`,
                  },
                  null,
                  2
                ),
              },
            ],
            isError: true,
          };
        }

        const platform = rawPlatform as CodegenPlatform;
        const channels = Array.isArray(args.channels) ? args.channels : ['Signal_V', 'Vibration_g'];
        const controls: ControlSpec[] = Array.isArray(args.controls)
          ? args.controls
          : [
              { id: 'LED_1', type: 'button' },
              { id: 'PWM_1', type: 'slider' },
            ];

        let code = '';
        switch (platform) {
          case 'esp32_all':
            code = generateEsp32AllInOneCode();
            break;
          case 'esp8266_all':
            code = generateEsp8266AllInOneCode();
            break;
          case 'avr_all':
            code = generateArduinoAvrAllInOneCode();
            break;
          case 'stm32_all':
            code = generateStm32AllInOneCode();
            break;
          case 'micropython_all':
            code = generateMicroPythonAllInOneCode();
            break;
          case 'arduino':
            code = generateArduinoCode(channels, controls);
            break;
          case 'plotter':
            code = generateArduinoPlotterCode(channels, controls);
            break;
          case 'stm32':
            code = generateSTM32Code(channels, controls);
            break;
          case 'micropython':
            code = generateMicroPythonCode(channels, controls);
            break;
          case 'esp32_rf':
            code = generateEsp32WirelessRfCode();
            break;
          case 'shield_stm32':
            code = generateVirtualShieldSTM32Code();
            break;
          case 'shield_arduino':
            code = generateVirtualShieldArduinoCode();
            break;
          case 'shield_micropython':
            code = generateVirtualShieldMicroPythonCode();
            break;
        }

        return {
          content: [
            {
              type: 'text',
              text: code,
            },
          ],
          isError: false,
        };
      }

      default:
        throw new Error(`Unknown MCP Tool: ${name}`);
    }
  }

  /**
   * Creates a strict FIFO sequential line processor for newline-delimited JSON-RPC 2.0
   * streams, preventing interleaved stdout writes and concurrent request races.
   */
  public createStreamProcessor(writeLine: (jsonLine: string) => void): StdinLineProcessor {
    let buffer = '';
    let queue: Promise<void> = Promise.resolve();

    const enqueueLine = (trimmed: string) => {
      queue = queue.then(async () => {
        if (Buffer.byteLength(trimmed, 'utf8') > MAX_STDIO_LINE_BYTES) {
          writeLine(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: {
                code: -32600,
                message: `JSON-RPC message exceeds ${MAX_STDIO_LINE_BYTES}-byte limit`,
              },
            }),
          );
          return;
        }

        let req: unknown;
        try {
          req = JSON.parse(trimmed);
        } catch (err: any) {
          writeLine(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: {
                code: -32700,
                message: err?.message || 'Parse error',
              },
            }),
          );
          return;
        }

        const res = await this.handleJsonRpc(req);
        if (res) {
          writeLine(JSON.stringify(res));
        }
      });
    };

    return {
      pushChunk: (chunk: string | Buffer) => {
        buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf-8');
        if (Buffer.byteLength(buffer, 'utf8') > MAX_STDIO_LINE_BYTES * 2 && !buffer.includes('\n')) {
          buffer = '';
          enqueueLine('{"__oversized__":true}');
          return;
        }
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed) {
            enqueueLine(trimmed);
          }
        }
      },
      flush: () => queue,
    };
  }

  /**
   * Starts listening for MCP JSON-RPC messages on stdio with strict sequential FIFO ordering.
   */
  public listenStdio(): void {
    const processor = this.createStreamProcessor((line) => {
      process.stdout.write(`${line}\n`);
    });

    process.stdin.on('data', (chunk) => {
      processor.pushChunk(chunk);
    });
  }

  public async handleJsonRpc(req: any): Promise<JsonRpcResponse | null> {
    if (!req || typeof req !== 'object' || Array.isArray(req)) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: 'Invalid Request',
        },
      };
    }

    const hasId = Object.prototype.hasOwnProperty.call(req, 'id');
    const id = hasId ? req.id : undefined;

    if (typeof req.method !== 'string' || !req.method.trim()) {
      if (!hasId) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32600,
          message: 'Invalid Request: missing method',
        },
      };
    }

    // JSON-RPC 2.0 notifications (no id) must not receive a response
    if (!hasId || req.method.startsWith('notifications/')) {
      return null;
    }

    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: 'openserial-mcp',
            version: BRIDGE_VERSION,
          },
        },
      };
    }

    if (req.method === 'ping') {
      return {
        jsonrpc: '2.0',
        id,
        result: {},
      };
    }

    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOL_DEFINITIONS,
        },
      };
    }

    if (req.method === 'tools/call') {
      const toolName = req.params?.name;
      const toolArgs = req.params?.arguments && typeof req.params.arguments === 'object' ? req.params.arguments : {};
      if (typeof toolName !== 'string' || !toolName.trim()) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: 'Invalid params: missing tool name',
          },
        };
      }
      try {
        const result = await this.handleToolCall(toolName, toolArgs);
        return {
          jsonrpc: '2.0',
          id,
          result,
        };
      } catch (err: any) {
        const msg = err?.message || 'Internal tool execution error';
        const isUnknownTool = typeof msg === 'string' && msg.startsWith('Unknown MCP Tool:');
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: isUnknownTool ? -32602 : -32603,
            message: msg,
          },
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${req.method}`,
      },
    };
  }
}
