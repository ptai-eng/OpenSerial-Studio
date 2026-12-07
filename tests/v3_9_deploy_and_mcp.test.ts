import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
  computeCrc32,
  deployMicroPythonScript,
  MICROPYTHON_MAX_SCRIPT_BYTES,
  normalizeMicroPythonScript,
  validateMicroPythonTargetPath,
} from '../src/lib/microPythonDeployer.ts';
import {
  encodeIntelHex,
  packIntelHexToPages,
  parseIntelHex,
} from '../src/lib/intelHex.ts';
import {
  AVR_BOARD_PROFILES,
  buildStk500v2Frame,
  CRC_EOP,
  flashAvrHexImage,
  inspectAvrHexForBoard,
  STK2_CMD_ENTER_PROGMODE_ISP,
  STK2_CMD_LEAVE_PROGMODE_ISP,
  STK2_CMD_LOAD_ADDRESS,
  STK2_CMD_PROGRAM_FLASH_ISP,
  STK2_CMD_READ_FLASH_ISP,
  STK2_CMD_SIGN_ON,
  STK2_CMD_SPI_MULTI,
  STK2_MESSAGE_START,
  STK2_STATUS_CMD_OK,
  STK2_TOKEN,
  STK_ENTER_PROGMODE,
  STK_GET_PARAMETER,
  STK_GET_SYNC,
  STK_INSYNC,
  STK_LEAVE_PROGMODE,
  STK_LOAD_ADDRESS,
  STK_OK,
  STK_PROG_PAGE,
  STK_READ_PAGE,
  STK_READ_SIGN,
  STK_SET_DEVICE,
} from '../src/lib/avrStk500Flasher.ts';
import type { WebSerialPortLike } from '../src/lib/espFlasher.ts';
import { SerialMultiplexer } from '../bridge/serialMux.ts';
import {
  MCP_CODEGEN_PLATFORMS,
  MCP_TOOL_DEFINITIONS,
  OpenSerialMcpServer,
} from '../bridge/mcpServer.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * In-memory Web Serial mock port allowing deterministic byte-level protocol simulation.
 */
class MockSerialPort implements WebSerialPortLike {
  public openedBaud: number | null = null;
  public isOpen = false;
  public closedCount = 0;
  public signalsHistory: Array<{ dataTerminalReady?: boolean; requestToSend?: boolean }> = [];
  public readable: ReadableStream<Uint8Array> | null = null;
  public writable: WritableStream<Uint8Array> | null = null;

  private rxController: ReadableStreamDefaultController<Uint8Array> | null = null;
  private onHostWrite: (chunk: Uint8Array, port: MockSerialPort) => void;
  private onOpenHook?: (port: MockSerialPort) => void;

  constructor(
    onHostWrite: (chunk: Uint8Array, port: MockSerialPort) => void,
    onOpenHook?: (port: MockSerialPort) => void,
  ) {
    this.onHostWrite = onHostWrite;
    this.onOpenHook = onOpenHook;
  }

  public pushRx(bytes: Uint8Array | string): void {
    if (!this.rxController) return;
    const chunk = typeof bytes === 'string' ? encoder.encode(bytes) : bytes;
    if (chunk.byteLength > 0) {
      this.rxController.enqueue(chunk);
    }
  }

  public async open(options: { baudRate: number }): Promise<void> {
    this.openedBaud = options.baudRate;
    this.isOpen = true;
    this.readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.rxController = controller;
      },
      cancel: () => {
        this.rxController = null;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        this.onHostWrite(new Uint8Array(chunk), this);
      },
    });
    this.onOpenHook?.(this);
  }

  public async close(): Promise<void> {
    this.isOpen = false;
    this.closedCount++;
    try {
      this.rxController?.close();
    } catch {
      // Ignore already closed stream
    }
    this.rxController = null;
  }

  public async setSignals(signals: {
    dataTerminalReady?: boolean;
    requestToSend?: boolean;
  }): Promise<void> {
    this.signalsHistory.push({ ...signals });
  }
}

function createVirtualMicroPythonPort(options?: {
  initialMainPy?: string;
  corruptStagedByte?: boolean;
  failWriteStderr?: string;
  platformBanner?: string;
}) {
  const files = new Map<string, Uint8Array>();
  if (options?.initialMainPy !== undefined) {
    files.set('main.py', encoder.encode(options.initialMainPy));
  }

  let mode: 'running' | 'friendly' | 'raw' = 'running';
  let rawCmdBuf = '';
  let openFileName: string | null = null;
  let openFileChunks: Uint8Array[] = [];
  let ctrlBCount = 0;
  let ctrlDCount = 0;

  const execSimulatedPython = (code: string): { stdout: string; stderr: string } => {
    if (code.includes('sys.platform')) {
      return { stdout: `${options?.platformBanner ?? 'rp2 3.4.0; MicroPython v1.24.0'}\r\n`, stderr: '' };
    }

    const openMatch = code.match(/_f = open\('([^']+)', 'wb'\)/);
    if (openMatch) {
      openFileName = openMatch[1];
      openFileChunks = [];
      return { stdout: '', stderr: '' };
    }

    const writeMatch = code.match(/_f\.write\(bytes\.fromhex\('([0-9a-fA-F]*)'\)\)/);
    if (writeMatch) {
      if (options?.failWriteStderr) {
        return { stdout: '', stderr: options.failWriteStderr };
      }
      const hex = writeMatch[1];
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) {
        out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      }
      openFileChunks.push(out);
      return { stdout: '', stderr: '' };
    }

    if (code.trim() === '_f.close()') {
      if (openFileName) {
        const total = openFileChunks.reduce((acc, c) => acc + c.byteLength, 0);
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of openFileChunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        if (options?.corruptStagedByte && merged.byteLength > 0) {
          merged[0] ^= 0xff;
        }
        files.set(openFileName, merged);
        openFileName = null;
        openFileChunks = [];
      }
      return { stdout: '', stderr: '' };
    }

    if (code.includes('binascii as _ba') && code.includes('print(_n, _c & 0xFFFFFFFF)')) {
      const m = code.match(/open\('([^']+)', 'rb'\)/);
      const fname = m?.[1] ?? '_os_tmp.py';
      const data = files.get(fname);
      if (!data) {
        return { stdout: '', stderr: `OSError: [Errno 2] ENOENT: ${fname}\r\n` };
      }
      const crc = computeCrc32(data);
      return { stdout: `${data.byteLength} ${crc}\r\n`, stderr: '' };
    }

    const renameMatch = code.match(/os\.rename\('([^']+)', '([^']+)'\)/);
    if (renameMatch) {
      const [, src, dst] = renameMatch;
      const data = files.get(src);
      if (!data) {
        return { stdout: '', stderr: `OSError: [Errno 2] ENOENT: ${src}\r\n` };
      }
      files.set(dst, data);
      files.delete(src);
      return { stdout: '', stderr: '' };
    }

    const removeMatch = code.match(/os\.remove\('([^']+)'\)/);
    if (removeMatch) {
      if (code.includes('_f.close()')) {
        openFileName = null;
        openFileChunks = [];
      }
      files.delete(removeMatch[1]);
      return { stdout: '', stderr: '' };
    }

    return { stdout: '', stderr: '' };
  };

  const port = new MockSerialPort(
    (chunk, p) => {
      for (const byte of chunk) {
        if (mode === 'raw') {
          if (byte === 0x02) {
            ctrlBCount++;
            mode = 'friendly';
            rawCmdBuf = '';
            p.pushRx('\r\nMicroPython v1.24.0\r\n>>> ');
          } else if (byte === 0x04) {
            const res = execSimulatedPython(rawCmdBuf);
            rawCmdBuf = '';
            p.pushRx(`OK${res.stdout}\x04${res.stderr}\x04>`);
          } else {
            rawCmdBuf += String.fromCharCode(byte);
          }
          continue;
        }

        if (byte === 0x03) {
          mode = 'friendly';
          p.pushRx('\r\nKeyboardInterrupt\r\n>>> ');
        } else if (byte === 0x01) {
          mode = 'raw';
          rawCmdBuf = '';
          p.pushRx('raw REPL; CTRL-B to exit\r\n>');
        } else if (byte === 0x04 && mode === 'friendly') {
          ctrlDCount++;
          mode = 'running';
          p.pushRx('MPY: soft reboot\r\n');
        }
      }
    },
    (p) => {
      // Simulate active noisy telemetry stream before Ctrl+C interrupt
      p.pushRx('{"Signal_V":1.23,"Temp_C":24.8}\r\n{"Signal_V":1.25,"Temp_C":24.9}\r\n');
    },
  );

  return {
    port,
    files,
    getCounts: () => ({ ctrlBCount, ctrlDCount }),
  };
}

function createVirtualStk500v1Port(options?: {
  signature?: [number, number, number];
  dropFirstSync?: boolean;
  corruptReadAtOffset?: number;
}) {
  const flash = new Uint8Array(32_768).fill(0xff);
  const sig = options?.signature ?? [0x1e, 0x95, 0x0f];
  let rxQueue: number[] = [];
  let currentByteAddr = 0;
  let syncAttemptsSeen = 0;
  let pagesProgrammed = 0;
  let leftProgMode = false;

  const processQueue = (p: MockSerialPort) => {
    while (rxQueue.length > 0) {
      const cmd = rxQueue[0];

      if (cmd === STK_GET_SYNC) {
        if (rxQueue.length < 2) return;
        const eop = rxQueue[1];
        rxQueue = rxQueue.slice(2);
        syncAttemptsSeen++;
        if (eop === CRC_EOP && (!options?.dropFirstSync || syncAttemptsSeen > 1)) {
          p.pushRx(new Uint8Array([STK_INSYNC, STK_OK]));
        }
        continue;
      }

      if (cmd === STK_GET_PARAMETER) {
        if (rxQueue.length < 3) return;
        const param = rxQueue[1];
        rxQueue = rxQueue.slice(3);
        const val = param === 0x81 ? 4 : 4;
        p.pushRx(new Uint8Array([STK_INSYNC, val, STK_OK]));
        continue;
      }

      if (cmd === STK_READ_SIGN) {
        if (rxQueue.length < 2) return;
        rxQueue = rxQueue.slice(2);
        p.pushRx(new Uint8Array([STK_INSYNC, sig[0], sig[1], sig[2], STK_OK]));
        continue;
      }

      if (cmd === STK_SET_DEVICE) {
        if (rxQueue.length < 22) return;
        rxQueue = rxQueue.slice(22);
        p.pushRx(new Uint8Array([STK_INSYNC, STK_OK]));
        continue;
      }

      if (cmd === STK_ENTER_PROGMODE) {
        if (rxQueue.length < 2) return;
        rxQueue = rxQueue.slice(2);
        p.pushRx(new Uint8Array([STK_INSYNC, STK_OK]));
        continue;
      }

      if (cmd === STK_LOAD_ADDRESS) {
        if (rxQueue.length < 4) return;
        const wordAddr = rxQueue[1] | (rxQueue[2] << 8);
        currentByteAddr = wordAddr * 2;
        rxQueue = rxQueue.slice(4);
        p.pushRx(new Uint8Array([STK_INSYNC, STK_OK]));
        continue;
      }

      if (cmd === STK_PROG_PAGE) {
        if (rxQueue.length < 4) return;
        const len = (rxQueue[1] << 8) | rxQueue[2];
        const total = 5 + len;
        if (rxQueue.length < total) return;
        const pageBytes = rxQueue.slice(4, 4 + len);
        for (let i = 0; i < len; i++) {
          flash[currentByteAddr + i] = pageBytes[i];
        }
        pagesProgrammed++;
        rxQueue = rxQueue.slice(total);
        p.pushRx(new Uint8Array([STK_INSYNC, STK_OK]));
        continue;
      }

      if (cmd === STK_READ_PAGE) {
        if (rxQueue.length < 5) return;
        const len = (rxQueue[1] << 8) | rxQueue[2];
        rxQueue = rxQueue.slice(5);
        const resp = new Uint8Array(len + 2);
        resp[0] = STK_INSYNC;
        for (let i = 0; i < len; i++) {
          const addr = currentByteAddr + i;
          const b = flash[addr];
          resp[1 + i] = options?.corruptReadAtOffset === addr ? b ^ 0x55 : b;
        }
        resp[len + 1] = STK_OK;
        p.pushRx(resp);
        continue;
      }

      if (cmd === STK_LEAVE_PROGMODE) {
        if (rxQueue.length < 2) return;
        rxQueue = rxQueue.slice(2);
        leftProgMode = true;
        p.pushRx(new Uint8Array([STK_INSYNC, STK_OK]));
        continue;
      }

      // Drop unknown byte
      rxQueue = rxQueue.slice(1);
    }
  };

  const port = new MockSerialPort((chunk, p) => {
    for (const b of chunk) rxQueue.push(b);
    processQueue(p);
  });

  return {
    port,
    flash,
    getStats: () => ({ syncAttemptsSeen, pagesProgrammed, leftProgMode }),
  };
}

function createVirtualStk500v2Port(options?: {
  signature?: [number, number, number];
  corruptResponseChecksum?: boolean;
}) {
  const flash = new Uint8Array(262_144).fill(0xff);
  const sig = options?.signature ?? [0x1e, 0x98, 0x01];
  let rxQueue: number[] = [];
  let currentByteAddr = 0;
  const loadedWords: number[] = [];
  let pagesProgrammed = 0;

  const sendResp = (p: MockSerialPort, seq: number, body: Uint8Array) => {
    const frame = buildStk500v2Frame(seq, body);
    if (options?.corruptResponseChecksum) {
      frame[frame.byteLength - 1] ^= 0xff;
    }
    p.pushRx(frame);
  };

  const processQueue = (p: MockSerialPort) => {
    while (rxQueue.length >= 6) {
      const startIdx = rxQueue.indexOf(STK2_MESSAGE_START);
      if (startIdx < 0) {
        rxQueue = [];
        return;
      }
      if (startIdx > 0) {
        rxQueue = rxQueue.slice(startIdx);
      }
      if (rxQueue.length < 6) return;

      const seq = rxQueue[1];
      const len = (rxQueue[2] << 8) | rxQueue[3];
      const token = rxQueue[4];
      const frameLen = 6 + len;
      if (rxQueue.length < frameLen) return;

      const frame = rxQueue.slice(0, frameLen);
      rxQueue = rxQueue.slice(frameLen);

      assert.strictEqual(token, STK2_TOKEN, 'STK500v2 host token must be 0x0E');
      let xor = 0;
      for (let i = 0; i < frameLen - 1; i++) xor ^= frame[i];
      assert.strictEqual(xor, frame[frameLen - 1], 'STK500v2 host XOR checksum must match');

      const body = frame.slice(5, 5 + len);
      const cmd = body[0];

      if (cmd === STK2_CMD_SIGN_ON) {
        const sigAscii = encoder.encode('STK500_2');
        const out = new Uint8Array(3 + sigAscii.byteLength);
        out[0] = STK2_CMD_SIGN_ON;
        out[1] = STK2_STATUS_CMD_OK;
        out[2] = sigAscii.byteLength;
        out.set(sigAscii, 3);
        sendResp(p, seq, out);
      } else if (cmd === STK2_CMD_ENTER_PROGMODE_ISP || cmd === STK2_CMD_LEAVE_PROGMODE_ISP) {
        sendResp(p, seq, new Uint8Array([cmd, STK2_STATUS_CMD_OK]));
      } else if (cmd === STK2_CMD_SPI_MULTI) {
        const idx = body[6] ?? 0;
        const sigByte = sig[idx] ?? 0xff;
        sendResp(
          p,
          seq,
          new Uint8Array([STK2_CMD_SPI_MULTI, STK2_STATUS_CMD_OK, 0x00, 0x30, 0x00, sigByte, STK2_STATUS_CMD_OK]),
        );
      } else if (cmd === STK2_CMD_LOAD_ADDRESS) {
        const rawWord =
          ((body[1] << 24) | (body[2] << 16) | (body[3] << 8) | body[4]) >>> 0;
        loadedWords.push(rawWord);
        currentByteAddr = (rawWord & 0x7fffffff) * 2;
        sendResp(p, seq, new Uint8Array([STK2_CMD_LOAD_ADDRESS, STK2_STATUS_CMD_OK]));
      } else if (cmd === STK2_CMD_PROGRAM_FLASH_ISP) {
        const pageLen = (body[1] << 8) | body[2];
        for (let i = 0; i < pageLen; i++) {
          flash[currentByteAddr + i] = body[10 + i];
        }
        pagesProgrammed++;
        sendResp(p, seq, new Uint8Array([STK2_CMD_PROGRAM_FLASH_ISP, STK2_STATUS_CMD_OK]));
      } else if (cmd === STK2_CMD_READ_FLASH_ISP) {
        const pageLen = (body[1] << 8) | body[2];
        const out = new Uint8Array(pageLen + 3);
        out[0] = STK2_CMD_READ_FLASH_ISP;
        out[1] = STK2_STATUS_CMD_OK;
        for (let i = 0; i < pageLen; i++) {
          out[2 + i] = flash[currentByteAddr + i];
        }
        out[pageLen + 2] = STK2_STATUS_CMD_OK;
        sendResp(p, seq, out);
      }
    }
  };

  const port = new MockSerialPort((chunk, p) => {
    for (const b of chunk) rxQueue.push(b);
    processQueue(p);
  });

  return {
    port,
    flash,
    loadedWords,
    getPagesProgrammed: () => pagesProgrammed,
  };
}

const FAST_MPY_TIMING = {
  drainMs: 5,
  interruptDelayMs: 5,
  enterRawTimeoutMs: 500,
  execTimeoutMs: 1000,
  exitDelayMs: 5,
  bootDelayMs: 5,
  enterAttempts: 2,
};

const FAST_AVR_TIMING = {
  resetLowMs: 5,
  resetHighMs: 5,
  drainMs: 5,
  syncAttempts: 4,
  syncRetryDelayMs: 5,
  commandTimeoutMs: 500,
  bootDelayMs: 5,
};

describe('OpenSerial Studio v3.9 — MicroPython Raw REPL Deployer', () => {
  test('validateMicroPythonTargetPath enforces safe single-segment .py allowlist', () => {
    assert.deepStrictEqual(validateMicroPythonTargetPath('main.py'), {
      valid: true,
      fileName: 'main.py',
    });
    assert.deepStrictEqual(validateMicroPythonTargetPath('  boot_v2.py '), {
      valid: true,
      fileName: 'boot_v2.py',
    });

    const invalidCases = [
      '',
      '../evil.py',
      'dir/main.py',
      'dir\\main.py',
      '_os_tmp.py',
      '.hidden.py',
      "bad'quote.py",
      'main.txt',
      `${'a'.repeat(63)}.py`,
    ];
    for (const bad of invalidCases) {
      const res = validateMicroPythonTargetPath(bad);
      assert.strictEqual(res.valid, false, `Expected "${bad}" to be rejected`);
    }
  });

  test('computeCrc32 matches IEEE 802.3 standard test vector and normalizeMicroPythonScript enforces bounds', () => {
    assert.strictEqual(computeCrc32(encoder.encode('123456789')), 0xcbf43926);
    assert.strictEqual(computeCrc32(new Uint8Array(0)), 0x00000000);

    const norm = normalizeMicroPythonScript('import sys\r\nprint("ok")\r\n');
    assert.strictEqual(norm.valid, true);
    if (norm.valid) {
      assert.strictEqual(norm.normalizedText, 'import sys\nprint("ok")\n');
      assert.strictEqual(norm.lineCount, 3);
      assert.strictEqual(norm.crc32, computeCrc32(encoder.encode('import sys\nprint("ok")\n')));
    }

    assert.strictEqual(normalizeMicroPythonScript('   \r\n  ').valid, false);
    const oversized = 'x'.repeat(MICROPYTHON_MAX_SCRIPT_BYTES + 1);
    assert.strictEqual(normalizeMicroPythonScript(oversized).valid, false);
  });

  test('deployMicroPythonScript deploys multi-chunk script atomically with CRC-32 verify and soft reboot', async () => {
    const mock = createVirtualMicroPythonPort({
      initialMainPy: 'old_script = True\n',
      platformBanner: 'rp2 3.4.0; MicroPython v1.24.0',
    });
    const script =
      '# OpenSerial Studio All-in-One test\r\n' +
      Array.from({ length: 18 }, (_, i) => `val_${i} = ${i * 3.14}\r\n`).join('') +
      'print("booted")\r\n';
    const expectedNormalized = script.replace(/\r\n/g, '\n');

    const logs: string[] = [];
    const phases: string[] = [];
    let releaseOpts: unknown = null;

    const result = await deployMicroPythonScript({
      scriptText: script,
      targetFileName: 'main.py',
      port: mock.port,
      baudRate: 115200,
      chunkSize: 64,
      verifyCrc32: true,
      softReboot: true,
      reopenAfter: true,
      timing: FAST_MPY_TIMING,
      releasePortFromFlash: async (opts) => {
        releaseOpts = opts;
        return { reconnected: true, needsUserReconnect: false };
      },
      onProgress: (p) => phases.push(p.phase),
      onLog: (line) => logs.push(line),
    });

    assert.strictEqual(result.ok, true, result.error);
    assert.strictEqual(result.targetFileName, 'main.py');
    assert.strictEqual(result.reconnected, true);
    assert.strictEqual(result.bytesWritten, encoder.encode(expectedNormalized).byteLength);
    assert.strictEqual(
      result.crc32Hex,
      computeCrc32(encoder.encode(expectedNormalized)).toString(16).padStart(8, '0'),
    );
    assert.ok(result.platformInfo?.includes('rp2'), `Unexpected platformInfo: ${result.platformInfo}`);
    assert.strictEqual(decoder.decode(mock.files.get('main.py')), expectedNormalized);
    assert.strictEqual(mock.files.has('_os_tmp.py'), false, 'Staging file must be atomically renamed');
    assert.strictEqual(mock.port.signalsHistory[0]?.dataTerminalReady, true);
    assert.deepStrictEqual(mock.getCounts(), { ctrlBCount: 1, ctrlDCount: 1 });
    assert.deepStrictEqual(releaseOpts, { reopen: true, reconnectBaud: 115200 });
    assert.strictEqual(mock.port.isOpen, false);
    assert.ok(phases.includes('done'));
    assert.ok(logs.some((l) => l.includes('CRC-32')));
  });

  test('deployMicroPythonScript aborts swap, cleans _os_tmp.py, and preserves main.py on CRC-32 mismatch', async () => {
    const mock = createVirtualMicroPythonPort({
      initialMainPy: 'good_existing_main = 42\n',
      corruptStagedByte: true,
    });
    const logs: string[] = [];
    let released = false;

    const result = await deployMicroPythonScript({
      scriptText: 'print("new firmware")\n',
      targetFileName: 'main.py',
      port: mock.port,
      verifyCrc32: true,
      timing: FAST_MPY_TIMING,
      releasePortFromFlash: async () => {
        released = true;
        return { reconnected: false, needsUserReconnect: false };
      },
      onProgress: () => {},
      onLog: (l) => logs.push(l),
    });

    assert.strictEqual(result.ok, false);
    assert.ok(result.error?.includes('Integrity check failed'), `Unexpected error: ${result.error}`);
    assert.strictEqual(decoder.decode(mock.files.get('main.py')), 'good_existing_main = 42\n');
    assert.strictEqual(mock.files.has('_os_tmp.py'), false, 'Corrupt temp file should be cleaned up');
    assert.strictEqual(released, true);
    assert.strictEqual(mock.port.isOpen, false);
  });

  test('deployMicroPythonScript surfaces stderr traceback and respects pre-write AbortSignal', async () => {
    const mockErr = createVirtualMicroPythonPort({
      initialMainPy: 'safe = 1\n',
      failWriteStderr: 'OSError: [Errno 28] ENOSPC\r\n',
    });

    const failRes = await deployMicroPythonScript({
      scriptText: 'print("hello")\n',
      targetFileName: 'main.py',
      port: mockErr.port,
      timing: FAST_MPY_TIMING,
      releasePortFromFlash: async () => ({ reconnected: false, needsUserReconnect: false }),
      onProgress: () => {},
      onLog: () => {},
    });

    assert.strictEqual(failRes.ok, false);
    assert.ok(failRes.error?.includes('ENOSPC'), `Unexpected error: ${failRes.error}`);
    assert.strictEqual(decoder.decode(mockErr.files.get('main.py')), 'safe = 1\n');

    const mockAbort = createVirtualMicroPythonPort();
    const ac = new AbortController();
    ac.abort();
    const abortRes = await deployMicroPythonScript({
      scriptText: 'print("abort")\n',
      port: mockAbort.port,
      signal: ac.signal,
      timing: FAST_MPY_TIMING,
      releasePortFromFlash: async () => ({ reconnected: false, needsUserReconnect: false }),
      onProgress: () => {},
      onLog: () => {},
    });
    assert.strictEqual(abortRes.ok, false);
    assert.strictEqual(abortRes.aborted, true);
    assert.strictEqual(mockAbort.port.isOpen, false);
  });
});

describe('OpenSerial Studio v3.9 — Intel HEX Parser & Page Packer', () => {
  test('encodeIntelHex / parseIntelHex round-trips 16-bit and >64 KiB Extended Linear Address (04) records', () => {
    const lowData = new Uint8Array(200);
    for (let i = 0; i < lowData.length; i++) lowData[i] = (i * 7 + 3) & 0xff;
    const highData = new Uint8Array(300);
    for (let i = 0; i < highData.length; i++) highData[i] = (0xa0 + i) & 0xff;

    const hexText =
      '\uFEFF' +
      encodeIntelHex([
        { address: 0x0000, data: lowData },
        { address: 0x20100, data: highData },
      ]);

    const parsed = parseIntelHex(hexText, { maxFlashBytes: 262_144 });
    assert.strictEqual(parsed.ok, true);
    if (parsed.ok) {
      assert.strictEqual(parsed.image.totalBytes, 500);
      assert.strictEqual(parsed.image.minAddress, 0x0000);
      assert.strictEqual(parsed.image.maxAddressExclusive, 0x20100 + 300);
      const lowSeg = parsed.image.segments.find((s) => s.address === 0x0000);
      const highSeg = parsed.image.segments.find((s) => s.address <= 0x20100 + 299 && s.address + s.data.byteLength > 0x20100 + 299);
      assert.ok(lowSeg && lowSeg.data[0] === lowData[0]);
      assert.ok(highSeg && highSeg.data[0x20100 + 299 - highSeg.address] === highData[299]);

      const pages = packIntelHexToPages(parsed.image, 256);
      assert.strictEqual(pages.length, 3);
      assert.deepStrictEqual(
        pages.map((p) => p.address),
        [0x0000, 0x20100, 0x20200],
      );
      assert.strictEqual(pages[0].data[200], 0xff, 'Unwritten page gap must be padded with 0xFF');
      assert.strictEqual(pages[2].data[43], highData[299]);
      assert.strictEqual(pages[2].data[44], 0xff);
    }
  });

  test('parseIntelHex handles Type 02 Extended Segment Address and catches corruptions / bootloader overlap', () => {
    // :02 0000 02 1000 EC -> base = 0x10000; data 0xAB 0xCD at 0x10004
    const segHex = [
      ':020000021000EC',
      ':02000400ABCD82',
      ':00000001FF',
    ].join('\n');
    const segParsed = parseIntelHex(segHex, { maxFlashBytes: 131_072 });
    assert.strictEqual(segParsed.ok, true);
    if (segParsed.ok) {
      assert.strictEqual(segParsed.image.segments.length, 1);
      assert.strictEqual(segParsed.image.segments[0].address, 0x10004);
      assert.deepStrictEqual(Array.from(segParsed.image.segments[0].data), [0xab, 0xcd]);
    }

    // Bad checksum on line 2
    const badCsum = parseIntelHex(':020000001122CB\n:02000200334400\n:00000001FF');
    assert.strictEqual(badCsum.ok, false);
    if (!badCsum.ok) {
      assert.ok(badCsum.error.includes('line 2'), `Expected line 2 in error: ${badCsum.error}`);
      assert.ok(badCsum.error.toLowerCase().includes('checksum'));
    }

    // Missing EOF
    const noEof = parseIntelHex(':020000001122CB');
    assert.strictEqual(noEof.ok, false);
    if (!noEof.ok) assert.ok(noEof.error.includes('EOF'));

    // Data after EOF
    const afterEof = parseIntelHex(':020000001122CB\n:00000001FF\n:02000200334485');
    assert.strictEqual(afterEof.ok, false);

    // Uno bootloader boundary check: usableFlashSize = 32256 (0x7E00)
    const overlapsBootloader = encodeIntelHex([{ address: 0x7df0, data: new Uint8Array(32).fill(0xaa) }]);
    const badUno = inspectAvrHexForBoard(overlapsBootloader, 'uno');
    assert.strictEqual(badUno.valid, false);
    assert.ok(badUno.error?.includes('bootloader'), `Unexpected error: ${badUno.error}`);

    // Valid non-zero start emits warning
    const shiftedHex = encodeIntelHex([{ address: 0x0100, data: new Uint8Array(16).fill(0x55) }]);
    const shifted = inspectAvrHexForBoard(shiftedHex, 'uno');
    assert.strictEqual(shifted.valid, true);
    assert.ok(shifted.warnings.some((w) => w.includes('0x100')));
  });
});

describe('OpenSerial Studio v3.9 — Arduino AVR STK500v1 & STK500v2 Flasher', () => {
  test('flashes and verifies Uno (115200) and Nano Old Bootloader (57600) via STK500v1 with sync retry', async () => {
    assert.strictEqual(AVR_BOARD_PROFILES.length, 5);
    const program = new Uint8Array(300);
    for (let i = 0; i < program.length; i++) program[i] = (i * 13 + 5) & 0xff;
    const hexText = encodeIntelHex([{ address: 0x0000, data: program }]);

    const mock = createVirtualStk500v1Port({ dropFirstSync: true });
    let reconnectArgs: unknown = null;

    const result = await flashAvrHexImage({
      hexText,
      fileName: 'blink_nano_old.hex',
      boardId: 'nano_old',
      port: mock.port,
      verifyAfterWrite: true,
      reopenAfter: true,
      reconnectBaud: 115200,
      timing: FAST_AVR_TIMING,
      releasePortFromFlash: async (opts) => {
        reconnectArgs = opts;
        return { reconnected: true, needsUserReconnect: false };
      },
      onProgress: () => {},
      onLog: () => {},
    });

    assert.strictEqual(result.ok, true, result.error);
    assert.strictEqual(mock.port.openedBaud, 57600, 'Nano Old must open bootloader at 57600 bps');
    assert.strictEqual(result.pagesWritten, 3);
    assert.strictEqual(result.bytesWritten, 300);
    assert.strictEqual(result.signatureHex, '0x1E 0x95 0x0F');
    assert.strictEqual(result.bootloaderVersion, 'STK500v1 v4.4');
    assert.strictEqual(result.verified, true);
    assert.deepStrictEqual(reconnectArgs, { reopen: true, reconnectBaud: 115200 });
    assert.ok(mock.port.signalsHistory.length >= 2, 'Expected DTR/RTS reset pulse');
    assert.strictEqual(mock.port.signalsHistory[0].dataTerminalReady, false);
    assert.strictEqual(mock.port.signalsHistory[1].dataTerminalReady, true);
    assert.strictEqual(mock.getStats().syncAttemptsSeen, 2);
    assert.strictEqual(mock.getStats().leftProgMode, true);
    for (let i = 0; i < program.length; i++) {
      assert.strictEqual(mock.flash[i], program[i], `Flash mismatch at byte ${i}`);
    }
  });

  test('STK500v1 rejects wrong MCU signature before writing and catches verification byte mismatch', async () => {
    const program = new Uint8Array(160).fill(0x42);
    const hexText = encodeIntelHex([{ address: 0x0000, data: program }]);

    // Wrong signature (ATmega168 instead of ATmega328P)
    const wrongSigMock = createVirtualStk500v1Port({ signature: [0x1e, 0x94, 0x06] });
    const sigRes = await flashAvrHexImage({
      hexText,
      boardId: 'uno',
      port: wrongSigMock.port,
      timing: FAST_AVR_TIMING,
      releasePortFromFlash: async () => ({ reconnected: false, needsUserReconnect: false }),
      onProgress: () => {},
      onLog: () => {},
    });
    assert.strictEqual(sigRes.ok, false);
    assert.ok(sigRes.error?.includes('signature mismatch'));
    assert.strictEqual(wrongSigMock.getStats().pagesProgrammed, 0);

    // Verification byte mismatch at 0x0085
    const badReadMock = createVirtualStk500v1Port({ corruptReadAtOffset: 0x85 });
    const verifyRes = await flashAvrHexImage({
      hexText,
      boardId: 'uno',
      port: badReadMock.port,
      verifyAfterWrite: true,
      timing: FAST_AVR_TIMING,
      releasePortFromFlash: async () => ({ reconnected: false, needsUserReconnect: false }),
      onProgress: () => {},
      onLog: () => {},
    });
    assert.strictEqual(verifyRes.ok, false);
    assert.ok(verifyRes.error?.includes('0x85'), `Expected 0x85 in error: ${verifyRes.error}`);
  });

  test('STK500v2 flashes Mega 2560 across >128 KiB boundary with 0x80000000 extended addressing and detects XOR error', async () => {
    const lowChunk = new Uint8Array(256).map((_, i) => i & 0xff);
    const highChunk = new Uint8Array(256).map((_, i) => (255 - i) & 0xff);
    const hexText = encodeIntelHex([
      { address: 0x0000, data: lowChunk },
      { address: 0x20100, data: highChunk },
    ]);

    const mock = createVirtualStk500v2Port();
    const res = await flashAvrHexImage({
      hexText,
      fileName: 'mega_large.hex',
      boardId: 'mega2560',
      port: mock.port,
      verifyAfterWrite: true,
      reopenAfter: true,
      timing: FAST_AVR_TIMING,
      releasePortFromFlash: async () => ({ reconnected: true, needsUserReconnect: false }),
      onProgress: () => {},
      onLog: () => {},
    });

    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.signatureHex, '0x1E 0x98 0x01');
    assert.strictEqual(res.bootloaderVersion, 'STK500_2');
    assert.strictEqual(res.pagesWritten, 2);
    assert.strictEqual(mock.getPagesProgrammed(), 2);
    assert.ok(
      mock.loadedWords.includes(((0x20100 >>> 1) | 0x80000000) >>> 0),
      'Mega 2560 LOAD_ADDRESS must set extended bit 31 (0x80000000)',
    );
    assert.strictEqual(mock.flash[0x20100 + 10], highChunk[10]);

    // Corrupted response checksum rejection
    const badCsumMock = createVirtualStk500v2Port({ corruptResponseChecksum: true });
    const badRes = await flashAvrHexImage({
      hexText,
      boardId: 'mega2560',
      port: badCsumMock.port,
      timing: { ...FAST_AVR_TIMING, syncAttempts: 2 },
      releasePortFromFlash: async () => ({ reconnected: false, needsUserReconnect: false }),
      onProgress: () => {},
      onLog: () => {},
    });
    assert.strictEqual(badRes.ok, false);
    assert.ok(badRes.error?.toLowerCase().includes('checksum'), `Unexpected error: ${badRes.error}`);
  });
});

describe('OpenSerial Studio v3.9 — MCP Server Refresh & Bridge Telemetry', () => {
  test('supports all 13 codegen platforms while preserving 6 MCP tools and rejecting unknown platforms', async () => {
    assert.strictEqual(MCP_TOOL_DEFINITIONS.length, 6);
    assert.strictEqual(MCP_CODEGEN_PLATFORMS.length, 13);

    const mux = new SerialMultiplexer(0);
    const mcp = new OpenSerialMcpServer(mux);

    for (const platform of MCP_CODEGEN_PLATFORMS) {
      const res = await mcp.handleToolCall('serial_generate_firmware', {
        platform,
        channels: ['Signal_V'],
        controls: [
          { id: 'LED_1', type: 'toggle' },
          { id: 'KP', type: 'numeric' },
        ],
      });
      assert.strictEqual(res.isError, false, `Platform ${platform} failed`);
      assert.ok(res.content[0].text.length > 100, `Platform ${platform} returned too little code`);
    }

    // Verify new standalone templates specifically
    const rfCode = await mcp.handleToolCall('serial_generate_firmware', { platform: 'esp32_rf' });
    assert.ok(rfCode.content[0].text.includes('WiFi'));

    const shieldStm = await mcp.handleToolCall('serial_generate_firmware', { platform: 'shield_stm32' });
    assert.ok(shieldStm.content[0].text.includes('vs_in'));

    const invalidRes = await mcp.handleToolCall('serial_generate_firmware', { platform: 'nonexistent_mcu' });
    assert.strictEqual(invalidRes.isError, true);
    assert.ok(invalidRes.content[0].text.includes('Unsupported firmware platform'));
  });

  test('serial_read_telemetry exposes os_studio, virtualShield, RF (with summary/complete bounds), and redacted console logs', async () => {
    const mux = new SerialMultiplexer(0);
    const mcp = new OpenSerialMcpServer(mux);

    try {
      // Connect virtual shield simulator so status === 'connected'
      await mux.connect('sim://virtual_shield', 115200);

      // Inject os_studio announcement + virtual shield event + 14 Wi-Fi APs + sensitive credential log
      mux.ingestIncomingLine(
        JSON.stringify({
          os_studio: {
            proto: 1,
            board: 'ESP32-S3',
            version: '3.9.0',
            caps: ['telemetry', 'rf_wifi', 'rf_ble', 'shield'],
            mode: 'shield',
          },
        }),
      );
      mux.ingestIncomingLine(
        JSON.stringify({
          vs: {
            lcd: ['OpenSerial v3.9', 'Shield Active   '],
            seg7: '3900',
            servo: 135,
            rgb: [0, 220, 255],
          },
        }),
      );
      for (let i = 0; i < 14; i++) {
        mux.ingestIncomingLine(
          JSON.stringify({
            rf: 'wifi_ap',
            ssid: `LabAP_${i}`,
            bssid: `AA:BB:CC:DD:EE:${i.toString(16).padStart(2, '0').toUpperCase()}`,
            ch: (i % 11) + 1,
            bw: 20,
            rssi: -40 - i * 3,
            auth: 'WPA2',
          }),
        );
      }
      mux.ingestIncomingLine('{"cmd":"wifi_set","ssid":"SecretLab","pass":"SuperSecretPass123"}');

      const summaryRes = await mcp.handleToolCall('serial_read_telemetry', { detail: 'summary' });
      const summary = JSON.parse(summaryRes.content[0].text);

      assert.strictEqual(summary.studioDevice?.board, 'ESP32-S3');
      assert.strictEqual(summary.studioDevice?.mode, 'shield');
      assert.strictEqual(summary.coverage.hasStudioDevice, true);
      assert.strictEqual(summary.coverage.hasVirtualShield, true);
      assert.strictEqual(summary.coverage.hasRfState, true);
      assert.strictEqual(summary.virtualShield.servoDeg, 135);
      assert.strictEqual(summary.virtualShield.seg7, '3900');
      assert.strictEqual(summary.rf.wifiApCount, 14);
      assert.strictEqual(summary.rf.topWifiAps.length, 10);
      assert.strictEqual(summary.rf.wifiApsTruncated, true);
      assert.strictEqual(summary.rf.topWifiAps[0].ssid, 'LabAP_0');
      assert.strictEqual(summary.recentLogs.length, 10);
      assert.ok(
        summary.recentLogs.some((l: { text: string }) => l.text.includes('"pass":"***"')),
        'Sensitive Wi-Fi password must be redacted in recentLogs',
      );
      assert.ok(
        !summary.recentLogs.some((l: { text: string }) => l.text.includes('SuperSecretPass123')),
        'Raw password must never leak in recentLogs',
      );
      assert.ok(
        summary.residual_unknowns.some((u: string) => u.includes('RF AP/BLE tables truncated')),
      );

      const completeRes = await mcp.handleToolCall('serial_read_telemetry', { detail: 'complete' });
      const complete = JSON.parse(completeRes.content[0].text);
      assert.strictEqual(complete.rf.topWifiAps.length, 14);
      assert.strictEqual(complete.rf.wifiApsTruncated, false);
      assert.ok(complete.recentLogs.length > 10);

      // Switching port resets session domain state cleanly
      await mux.connect('sim://iot_env', 115200);
      const resetRes = JSON.parse(
        (await mcp.handleToolCall('serial_read_telemetry', { detail: 'summary' })).content[0].text,
      );
      assert.strictEqual(resetRes.studioDevice, null);
      assert.strictEqual(resetRes.virtualShield, null);
      assert.strictEqual(resetRes.rf, null);
    } finally {
      mux.disconnect();
    }
  });

  test('serial_send_command supports HEX raw bytes, redacts text echo, and sets isError on failures', async () => {
    const mux = new SerialMultiplexer(0);
    const mcp = new OpenSerialMcpServer(mux);

    const sentRaw: Uint8Array[] = [];
    const origSendRaw = mux.sendRawBytes.bind(mux);
    mux.sendRawBytes = (bytes: Uint8Array, origin?: 'web' | 'mcp') => {
      sentRaw.push(bytes);
      return origSendRaw(bytes, origin);
    };

    // Malformed HEX -> isError: true
    const badHex = await mcp.handleToolCall('serial_send_command', {
      command: 'ZZ 1',
      format: 'hex',
    });
    assert.strictEqual(badHex.isError, true);

    // Valid HEX -> calls sendRawBytes
    const okHex = await mcp.handleToolCall('serial_send_command', {
      command: 'AA 55 01 FF',
      format: 'hex',
    });
    assert.strictEqual(okHex.isError, false);
    const hexBody = JSON.parse(okHex.content[0].text);
    assert.strictEqual(hexBody.success, true);
    assert.strictEqual(hexBody.bytesSent, 4);
    assert.strictEqual(hexBody.command, 'AA 55 01 FF');
    assert.strictEqual(sentRaw.length, 1);
    assert.deepStrictEqual(Array.from(sentRaw[0]), [0xaa, 0x55, 0x01, 0xff]);

    // Wait >25ms to pass rate limiter, then send text with Wi-Fi password
    await new Promise((r) => setTimeout(r, 30));
    const secretText = await mcp.handleToolCall('serial_send_command', {
      command: '{"cmd":"wifi_set","ssid":"Home","pass":"MyPass999"}',
      format: 'text',
    });
    assert.strictEqual(secretText.isError, false);
    const secretBody = JSON.parse(secretText.content[0].text);
    assert.ok(secretBody.command.includes('"pass":"***"'));
    assert.ok(!secretText.content[0].text.includes('MyPass999'));

    // Immediate back-to-back text triggers 20ms rate limiter -> isError: true
    const throttled = await mcp.handleToolCall('serial_send_command', {
      command: 'PING',
      format: 'text',
    });
    assert.strictEqual(throttled.isError, true);
    const throttledBody = JSON.parse(throttled.content[0].text);
    assert.strictEqual(throttledBody.success, false);
  });

  test('JSON-RPC 2.0 handles ping, -32601/-32600, silent notifications, and strict FIFO stdin queue', async () => {
    const mux = new SerialMultiplexer(0);
    const mcp = new OpenSerialMcpServer(mux);

    const pingRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 10, method: 'ping' });
    assert.deepStrictEqual(pingRes, { jsonrpc: '2.0', id: 10, result: {} });

    const unknownRes = await mcp.handleJsonRpc({
      jsonrpc: '2.0',
      id: 11,
      method: 'resources/unknown',
    });
    assert.strictEqual(unknownRes?.error?.code, -32601);

    const invalidRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 12 });
    assert.strictEqual(invalidRes?.error?.code, -32600);

    const notifRes = await mcp.handleJsonRpc({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    assert.strictEqual(notifRes, null);

    // Verify FIFO ordering under concurrent chunk arrival (slow request 1 followed by fast ping 2 & 3)
    const origHandleTool = mcp.handleToolCall.bind(mcp);
    mcp.handleToolCall = async (name, args) => {
      if (name === 'serial_list_ports') {
        await new Promise((r) => setTimeout(r, 35));
      }
      return origHandleTool(name, args);
    };

    const emitted: Array<Record<string, any>> = [];
    const proc = mcp.createStreamProcessor((line) => emitted.push(JSON.parse(line)));

    proc.pushChunk(
      [
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'serial_list_ports', arguments: {} },
        }),
        'not valid json {',
        JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
        JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      ].join('\n') + '\n',
    );
    await proc.flush();

    assert.strictEqual(emitted.length, 4);
    assert.strictEqual(emitted[0].id, 1, 'Slow request #1 must complete before fast request #2');
    assert.strictEqual(emitted[1].error?.code, -32700, 'Malformed JSON emits Parse Error');
    assert.strictEqual(emitted[2].id, 2);
    assert.strictEqual(emitted[3].id, 3);
  });
});
