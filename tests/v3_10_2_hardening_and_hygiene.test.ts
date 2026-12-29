import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  runUsbAutoBaudScan,
  type AutoScanAbortState,
  type UsbSerialPortLike,
} from '../src/lib/usbAutoBaud.ts';
import {
  closeAndDetachBridgeSocket,
  openBridgeWebSocketSession,
  parseBridgeWsMessage,
  type BridgeWebSocketLike,
} from '../src/lib/bridgeWsMessages.ts';
import {
  executeFlashPortAcquire,
  executeFlashPortRelease,
  openUsbPortAndReleaseBoot,
  runManagedUsbPortRead,
} from '../src/lib/usbFlashPortSession.ts';
import { BridgeTelemetryState } from '../bridge/telemetryState.ts';
import {
  attachPhysicalPortStreamHandlers,
  buildHostTrustOptions,
  enumerateBridgePorts,
  handleBridgeHttpRequest,
  setSerialPortLoaderForTest,
  validateWsUpgradeRequest,
  verifyPhysicalSerialPortTarget,
  type OptionalSerialPortConstructor,
  type OptionalSerialPortInstance,
} from '../bridge/muxTransport.ts';
import { SerialMultiplexer } from '../bridge/serialMux.ts';
import { StatefulBinaryDemuxer } from '../src/lib/framebuffer.ts';
import {
  WebSerialByteSession,
  isAbortLikeError,
  sleepAbortable,
} from '../src/lib/webSerialStream.ts';
import { useRfBenchStore } from '../src/store/rfBenchStore.ts';
import {
  getWebBluetoothApi,
  writeGattCharacteristic,
  type WebBluetoothCharacteristicLike,
} from '../src/lib/bleGattTransport.ts';
import { BLE_DEFAULT_ATT_MTU, BLE_DEFAULT_MAX_PAYLOAD } from '../src/lib/rfBench.ts';

const enc = new TextEncoder();
const dec = new TextDecoder();
const noDelay = async () => {};

function makeChunkStream(chunks: Uint8Array[], errAfter?: Error): ReadableStream<Uint8Array> {
  let idx = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < chunks.length) {
        controller.enqueue(chunks[idx++]);
        return;
      }
      if (errAfter) {
        controller.error(errAfter);
        return;
      }
      controller.close();
    },
  });
}

function makeFakeUsbPort(
  streamFactory: (baud: number, openCount: number) => ReadableStream<Uint8Array> | null,
  hooks?: {
    onOpen?: (baud: number, openCount: number) => Promise<void> | void;
    onClose?: () => Promise<void> | void;
    info?: { usbVendorId?: number; usbProductId?: number } | null;
  },
): UsbSerialPortLike & { openedBauds: number[]; closeCount: number } {
  let openCount = 0;
  const port: UsbSerialPortLike & { openedBauds: number[]; closeCount: number } = {
    readable: null,
    openedBauds: [],
    closeCount: 0,
    async open(opts) {
      openCount += 1;
      port.openedBauds.push(opts.baudRate);
      await hooks?.onOpen?.(opts.baudRate, openCount);
      port.readable = streamFactory(opts.baudRate, openCount);
    },
    async close() {
      port.closeCount += 1;
      await hooks?.onClose?.();
      port.readable = null;
    },
    getInfo: () => (hooks?.info === undefined ? null : hooks.info),
  };
  return port;
}

function makeMockHttpRes(): {
  res: ServerResponse;
  getStatus: () => number;
  getHeaders: () => Record<string, string>;
  getBody: () => string;
} {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let body = '';
  const res = {
    setHeader(name: string, value: string | number | readonly string[]) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    },
    writeHead(code: number, hdrs?: Record<string, string | number | readonly string[]>) {
      statusCode = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
        }
      }
      return res;
    },
    end(chunk?: string | Uint8Array) {
      if (chunk !== undefined) {
        body += typeof chunk === 'string' ? chunk : dec.decode(chunk);
      }
      return res;
    },
  } as unknown as ServerResponse;
  return {
    res,
    getStatus: () => statusCode,
    getHeaders: () => headers,
    getBody: () => body,
  };
}

function makeMockReq(opts: {
  method?: string;
  url?: string;
  host?: string;
  authorization?: string;
}): IncomingMessage {
  return {
    method: opts.method ?? 'GET',
    url: opts.url ?? '/api/health',
    headers: {
      ...(opts.host !== undefined ? { host: opts.host } : {}),
      ...(opts.authorization !== undefined ? { authorization: opts.authorization } : {}),
    },
  } as unknown as IncomingMessage;
}

function makeMockPhysicalPortClass(
  listEntries: Array<{
    path: string;
    manufacturer?: string;
    serialNumber?: string;
    vendorId?: string;
    productId?: string;
    pnpId?: string;
  }>,
  instancesOut: Array<{
    options: { path: string; baudRate: number; autoOpen?: boolean };
    emit: (event: string, ...args: unknown[]) => void;
    closeCalls: number;
    written: Array<string | Uint8Array | Buffer>;
  }>,
): OptionalSerialPortConstructor {
  class MockSerialPort implements OptionalSerialPortInstance {
    static async list() {
      return listEntries;
    }

    private listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    public record: {
      options: { path: string; baudRate: number; autoOpen?: boolean };
      emit: (event: string, ...args: unknown[]) => void;
      closeCalls: number;
      written: Array<string | Uint8Array | Buffer>;
    };

    constructor(options: { path: string; baudRate: number; autoOpen?: boolean }) {
      this.record = {
        options,
        closeCalls: 0,
        written: [],
        emit: (event: string, ...args: unknown[]) => {
          for (const fn of this.listeners.get(event) ?? []) {
            fn(...args);
          }
        },
      };
      instancesOut.push(this.record);
    }

    on(event: string, listener: (...args: any[]) => void): void {
      const list = this.listeners.get(event) ?? [];
      list.push(listener);
      this.listeners.set(event, list);
    }

    write(data: string | Uint8Array | Buffer): boolean {
      this.record.written.push(data);
      return true;
    }

    close(cb?: (err?: Error | null) => void): void {
      this.record.closeCalls += 1;
      cb?.(null);
    }
  }
  return MockSerialPort;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function verifyStrictPng(filePath: string, expectedWidth: number, expectedHeight: number): void {
  const data = fs.readFileSync(filePath);
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(data.length >= 33, `${filePath} too small (${data.length} B)`);
  assert.deepEqual(data.subarray(0, 8), magic, `${filePath} invalid PNG signature`);

  let offset = 8;
  let sawIhdr = false;
  let sawIend = false;
  const idatParts: Buffer[] = [];

  while (offset < data.length) {
    assert.ok(offset + 12 <= data.length, `${filePath} truncated chunk header at ${offset}`);
    const len = data.readUInt32BE(offset);
    const type = data.subarray(offset + 4, offset + 8).toString('ascii');
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + len;
    const crcOffset = chunkEnd;
    assert.ok(crcOffset + 4 <= data.length, `${filePath} truncated chunk ${type} at ${offset}`);

    const actualCrc = data.readUInt32BE(crcOffset);
    const expectedCrc = crc32(data.subarray(offset + 4, chunkEnd));
    assert.equal(actualCrc, expectedCrc, `${filePath} CRC-32 mismatch in ${type} chunk`);

    const payload = data.subarray(chunkStart, chunkEnd);
    if (type === 'IHDR') {
      assert.equal(sawIhdr, false, `${filePath} duplicate IHDR`);
      sawIhdr = true;
      assert.equal(len, 13, `${filePath} IHDR length must be 13`);
      assert.equal(payload.readUInt32BE(0), expectedWidth, `${filePath} width mismatch`);
      assert.equal(payload.readUInt32BE(4), expectedHeight, `${filePath} height mismatch`);
    } else if (type === 'IDAT') {
      idatParts.push(payload);
    } else if (type === 'IEND') {
      assert.equal(len, 0, `${filePath} IEND length must be 0`);
      sawIend = true;
      offset = crcOffset + 4;
      break;
    }

    offset = crcOffset + 4;
  }

  assert.equal(sawIhdr, true, `${filePath} missing IHDR`);
  assert.equal(sawIend, true, `${filePath} missing IEND`);
  assert.equal(offset, data.length, `${filePath} has ${data.length - offset} trailing bytes after IEND`);
  assert.ok(idatParts.length > 0, `${filePath} missing IDAT chunks`);

  const inflated = zlib.inflateSync(Buffer.concat(idatParts));
  assert.ok(inflated.length > 0, `${filePath} inflated IDAT is empty`);
}

function collectCodeFiles(dir: string, exts: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectCodeFiles(full, exts));
    } else if (entry.isFile() && exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

describe('v3.10.2 Slice 1.1: usbAutoBaud stale-token & recovery regressions', () => {
  it('returns cancelled without onError, onScanFinished, or closing still-current port when stale token throws', async () => {
    let tokenValid = true;
    const errorCalls: string[] = [];
    let finishCalls = 0;
    const port = makeFakeUsbPort(() => makeChunkStream([]));

    const res = await runUsbAutoBaudScan({
      port,
      candidates: [115200],
      fallbackBaud: 115200,
      controlLinesMode: 'no-touch',
      abortState: { cancelled: false, cancelReader: null },
      isTokenValid: () => tokenValid,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {
        tokenValid = false;
        throw new Error('stale-stop-failure');
      },
      reopenAtBaud: async (baud) => {
        await port.open({ baudRate: baud });
      },
      onRecoverFromDownloadMode: async () => assert.fail('unexpected reset'),
      onScanFinished: () => {
        finishCalls += 1;
      },
      onMatched: () => assert.fail('unexpected match'),
      onFallbackRestored: () => assert.fail('unexpected fallback'),
      onDeviceLost: () => assert.fail('unexpected device lost'),
      onError: (msg) => errorCalls.push(msg),
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 200,
    });

    assert.equal(res.cancelled, true);
    assert.equal(res.matchedBaud, null);
    assert.deepEqual(errorCalls, []);
    assert.equal(finishCalls, 0);
    assert.equal(port.closeCount, 0);
  });

  it('aborts cleanly on mid-await stale token during open-reject, download-mode reset, fast-match, match reopen, and catch fallback', async () => {
    // 1. Open-reject flips token mid-open: must not close still-current port or call onScanFinished
    {
      let tokenValid = true;
      let finishCalls = 0;
      const port = makeFakeUsbPort(() => makeChunkStream([]));
      const res = await runUsbAutoBaudScan({
        port,
        candidates: [115200, 57600],
        fallbackBaud: 9600,
        controlLinesMode: 'no-touch',
        abortState: { cancelled: false, cancelReader: null },
        isTokenValid: () => tokenValid,
        isPortStillCurrent: () => true,
        stopExistingReader: async () => {},
        reopenAtBaud: async () => {
          tokenValid = false;
          throw new Error('driver rejected');
        },
        onRecoverFromDownloadMode: async () => {},
        onScanFinished: () => {
          finishCalls += 1;
        },
        onMatched: () => assert.fail('unexpected match'),
        onFallbackRestored: () => assert.fail('unexpected fallback'),
        onDeviceLost: () => assert.fail('unexpected device lost'),
        onError: (m) => assert.fail(`unexpected error: ${m}`),
        delay: noDelay,
        maxSilentWaitMsForIndex: () => 200,
      });
      assert.equal(res.cancelled, true);
      assert.equal(port.closeCount, 0);
      assert.equal(finishCalls, 0);
    }

    // 2. Post-download-mode reset flips token before port.close()
    {
      let tokenValid = true;
      let finishCalls = 0;
      const port = makeFakeUsbPort(() =>
        makeChunkStream([enc.encode('ESP-ROM:esp32s3\r\nwaiting for download\r\n')]),
      );
      const res = await runUsbAutoBaudScan({
        port,
        candidates: [115200],
        fallbackBaud: 115200,
        controlLinesMode: 'auto',
        abortState: { cancelled: false, cancelReader: null },
        isTokenValid: () => tokenValid,
        isPortStillCurrent: () => true,
        stopExistingReader: async () => {},
        reopenAtBaud: async (baud) => {
          await port.open({ baudRate: baud });
        },
        onRecoverFromDownloadMode: async () => {
          tokenValid = false;
        },
        onScanFinished: () => {
          finishCalls += 1;
        },
        onMatched: () => assert.fail('unexpected match'),
        onFallbackRestored: () => assert.fail('unexpected fallback'),
        onDeviceLost: () => assert.fail('unexpected device lost'),
        onError: (m) => assert.fail(`unexpected error: ${m}`),
        delay: noDelay,
        maxSilentWaitMsForIndex: () => 200,
      });
      assert.equal(res.cancelled, true);
      assert.equal(port.closeCount, 0);
      assert.equal(finishCalls, 0);
    }

    // 3. Fast-match path flips token at the post-unlock readable check (before onMatched)
    {
      let tokenValid = true;
      let matchedCalls = 0;
      let finishCalls = 0;
      let readerReleased = false;
      const jsonLine = '{"temp":25.4,"hum":60.2}\n{"temp":25.5,"hum":60.1}\n{"temp":25.6,"hum":60.0}\n';
      const innerStream = makeChunkStream([enc.encode(jsonLine)]);
      const origGetReader = innerStream.getReader.bind(innerStream);
      innerStream.getReader = (() => {
        const reader = origGetReader();
        const origRelease = reader.releaseLock.bind(reader);
        reader.releaseLock = () => {
          readerReleased = true;
          origRelease();
        };
        return reader;
      }) as typeof innerStream.getReader;

      let activeStream: ReadableStream<Uint8Array> | null = null;
      const port: UsbSerialPortLike = {
        get readable() {
          if (readerReleased && activeStream !== null) {
            tokenValid = false;
          }
          return activeStream;
        },
        set readable(v) {
          activeStream = v;
        },
        async open() {
          readerReleased = false;
          activeStream = innerStream;
        },
        async close() {
          activeStream = null;
        },
        getInfo: () => null,
      };
      const res = await runUsbAutoBaudScan({
        port,
        candidates: [115200],
        fallbackBaud: 115200,
        controlLinesMode: 'no-touch',
        abortState: { cancelled: false, cancelReader: null },
        isTokenValid: () => tokenValid,
        isPortStillCurrent: () => true,
        stopExistingReader: async () => {},
        reopenAtBaud: async (baud) => {
          await port.open({ baudRate: baud });
        },
        onRecoverFromDownloadMode: async () => {},
        onScanFinished: () => {
          finishCalls += 1;
        },
        onMatched: () => {
          matchedCalls += 1;
        },
        onFallbackRestored: () => assert.fail('unexpected fallback'),
        onDeviceLost: () => assert.fail('unexpected device lost'),
        onError: (m) => assert.fail(`unexpected error: ${m}`),
        delay: noDelay,
        maxSilentWaitMsForIndex: () => 200,
      });
      assert.equal(res.cancelled, true);
      assert.equal(matchedCalls, 0);
      assert.equal(finishCalls, 0);
    }

    // 4. Match reopen path flips token during delay(120) when port.readable drops after match
    {
      let tokenValid = true;
      let matchedCalls = 0;
      let reopenCount = 0;
      let finishCalls = 0;
      let activeStream: ReadableStream<Uint8Array> | null = null;
      const jsonLine = '{"temp":25.4,"hum":60.2}\n{"temp":25.5,"hum":60.1}\n{"temp":25.6,"hum":60.0}\n';
      const port: UsbSerialPortLike = {
        get readable() {
          return activeStream;
        },
        set readable(v) {
          activeStream = v;
        },
        async open() {
          const stream = makeChunkStream([enc.encode(jsonLine)]);
          const origGetReader = stream.getReader.bind(stream);
          stream.getReader = (() => {
            const reader = origGetReader();
            const origRelease = reader.releaseLock.bind(reader);
            reader.releaseLock = () => {
              activeStream = null;
              origRelease();
            };
            return reader;
          }) as typeof stream.getReader;
          activeStream = stream;
        },
        async close() {
          activeStream = null;
        },
        getInfo: () => null,
      };
      const res = await runUsbAutoBaudScan({
        port,
        candidates: [115200],
        fallbackBaud: 115200,
        controlLinesMode: 'no-touch',
        abortState: { cancelled: false, cancelReader: null },
        isTokenValid: () => tokenValid,
        isPortStillCurrent: () => true,
        stopExistingReader: async () => {},
        reopenAtBaud: async (baud) => {
          reopenCount += 1;
          await port.open({ baudRate: baud });
        },
        onRecoverFromDownloadMode: async () => {},
        onScanFinished: () => {
          finishCalls += 1;
        },
        onMatched: () => {
          matchedCalls += 1;
        },
        onFallbackRestored: () => assert.fail('unexpected fallback'),
        onDeviceLost: () => assert.fail('unexpected device lost'),
        onError: (m) => assert.fail(`unexpected error: ${m}`),
        delay: async (ms) => {
          if (ms === 120) {
            tokenValid = false;
          }
        },
        maxSilentWaitMsForIndex: () => 200,
      });
      assert.equal(res.cancelled, true);
      assert.equal(matchedCalls, 0);
      assert.equal(finishCalls, 0);
      assert.equal(reopenCount, 1);
    }

    // 5. Catch fallback recovery flips token during fallback delay/reopen: must NOT call onError
    {
      let tokenValid = true;
      let reopenCount = 0;
      const errorCalls: string[] = [];
      const port = makeFakeUsbPort(() => makeChunkStream([]));
      const res = await runUsbAutoBaudScan({
        port,
        candidates: [115200],
        fallbackBaud: 9600,
        controlLinesMode: 'no-touch',
        abortState: { cancelled: false, cancelReader: null },
        isTokenValid: () => tokenValid,
        isPortStillCurrent: () => true,
        stopExistingReader: async () => {},
        reopenAtBaud: async (baud) => {
          reopenCount += 1;
          if (reopenCount === 1) {
            await port.open({ baudRate: baud });
            return;
          }
          // Throw on fallback reopen to enter catch block
          if (reopenCount === 2) {
            throw new Error('fallback boom');
          }
          tokenValid = false;
          await port.open({ baudRate: baud });
        },
        onRecoverFromDownloadMode: async () => {},
        onScanFinished: () => {},
        onMatched: () => assert.fail('unexpected match'),
        onFallbackRestored: () => assert.fail('unexpected fallback'),
        onDeviceLost: () => assert.fail('unexpected device lost'),
        onError: (msg) => errorCalls.push(msg),
        delay: noDelay,
        maxSilentWaitMsForIndex: () => 200,
      });
      assert.equal(res.cancelled, true);
      assert.equal(res.matchedBaud, null);
      assert.deepEqual(errorCalls, []);
    }
  });

  it('supports AutoScanAbortState.settlePromise and records it in useWebSerial before closing port', () => {
    const state: AutoScanAbortState = {
      cancelled: false,
      cancelReader: null,
      settlePromise: Promise.resolve(),
    };
    assert.ok(state.settlePromise instanceof Promise);

    const hookSrc = fs.readFileSync(path.resolve('src/hooks/useWebSerial.ts'), 'utf8');
    assert.match(hookSrc, /settlePromise/);
  });

  it('skips rejected baud, tolerates recoverable read errors, auto-resets on 0 bytes, and falls back to weakBootMatch', async () => {
    // Rejection skip + recoverable read error tolerance
    const jsonLine = '{"x":1.2,"y":3.4}\n{"x":1.3,"y":3.5}\n{"x":1.4,"y":3.6}\n';
    let openCalls = 0;
    let emittedFramingError = false;
    let streamState: ReadableStream<Uint8Array> | null = null;
    const tolerantPort: UsbSerialPortLike = {
      get readable() {
        return streamState;
      },
      set readable(v) {
        streamState = v;
      },
      async open(opts) {
        openCalls += 1;
        if (opts.baudRate === 921600) throw new Error('unsupported baud');
        if (opts.baudRate === 57600) {
          emittedFramingError = false;
          const errStream = new ReadableStream<Uint8Array>({
            pull(controller) {
              emittedFramingError = true;
              const framingErr = new Error('framing error');
              framingErr.name = 'FramingError';
              controller.error(framingErr);
            },
          });
          const origGetReader = errStream.getReader.bind(errStream);
          errStream.getReader = (() => {
            const reader = origGetReader();
            const origRelease = reader.releaseLock.bind(reader);
            reader.releaseLock = () => {
              origRelease();
              if (emittedFramingError) {
                streamState = makeChunkStream([enc.encode(jsonLine)]);
              }
            };
            return reader;
          }) as typeof errStream.getReader;
          streamState = errStream;
        }
      },
      async close() {
        streamState = null;
      },
      getInfo: () => null,
    };

    const skipRes = await runUsbAutoBaudScan({
      port: tolerantPort,
      candidates: [921600, 57600],
      fallbackBaud: 115200,
      controlLinesMode: 'no-touch',
      abortState: { cancelled: false, cancelReader: null },
      isTokenValid: () => true,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {},
      reopenAtBaud: async (b) => {
        await tolerantPort.open({ baudRate: b });
      },
      onRecoverFromDownloadMode: async () => assert.fail('unexpected reset'),
      onScanFinished: () => {},
      onMatched: () => {},
      onFallbackRestored: () => assert.fail('should match 57600'),
      onDeviceLost: () => assert.fail('unexpected device lost'),
      onError: (m) => assert.fail(m),
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 300,
    });
    assert.equal(skipRes.matchedBaud, 57600);
    assert.ok(openCalls >= 2);

    // 0-byte auto-reset trigger on candidate index 0
    let zeroByteResets = 0;
    const zeroPort = makeFakeUsbPort((_baud, count) =>
      count === 1 ? makeChunkStream([]) : makeChunkStream([enc.encode(jsonLine)]),
    );
    const zeroRes = await runUsbAutoBaudScan({
      port: zeroPort,
      candidates: [115200],
      fallbackBaud: 115200,
      controlLinesMode: 'auto',
      abortState: { cancelled: false, cancelReader: null },
      isTokenValid: () => true,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {},
      reopenAtBaud: async (b) => {
        await zeroPort.open({ baudRate: b });
      },
      onRecoverFromDownloadMode: async () => {
        zeroByteResets += 1;
      },
      onScanFinished: () => {},
      onMatched: () => {},
      onFallbackRestored: () => assert.fail('should match after auto-reset'),
      onDeviceLost: () => assert.fail('unexpected device lost'),
      onError: (m) => assert.fail(m),
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 200,
    });
    assert.equal(zeroByteResets, 1);
    assert.equal(zeroRes.matchedBaud, 115200);

    // weakBootMatch fallback when boot banner appears without download mode or full telemetry
    let weakMatchedBaud: number | null = null;
    const bootBanner = 'ESP-ROM:esp32s3\r\nrst:0x1 (POWERON)\r\nboot:0x8 (SPI_FAST_FLASH_BOOT)\r\n';
    const weakPort = makeFakeUsbPort((baud) =>
      baud === 115200 ? makeChunkStream([enc.encode(bootBanner)]) : makeChunkStream([]),
    );
    const weakRes = await runUsbAutoBaudScan({
      port: weakPort,
      candidates: [115200, 9600],
      fallbackBaud: 9600,
      controlLinesMode: 'no-touch',
      abortState: { cancelled: false, cancelReader: null },
      isTokenValid: () => true,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {},
      reopenAtBaud: async (b) => {
        await weakPort.open({ baudRate: b });
      },
      onRecoverFromDownloadMode: async () => {},
      onScanFinished: () => {},
      onMatched: (b) => {
        weakMatchedBaud = b;
      },
      onFallbackRestored: () => assert.fail('should choose weakBootMatch'),
      onDeviceLost: () => assert.fail('unexpected device lost'),
      onError: (m) => assert.fail(m),
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 200,
    });
    assert.equal(weakRes.matchedBaud, 115200);
    assert.equal(weakMatchedBaud, 115200);
  });

  it('reports onError restored=true when fallback reopen succeeds and restored=false when it fails', async () => {
    for (const fallbackShouldFail of [false, true]) {
      const errorEvents: Array<{ msg: string; restored: boolean }> = [];
      let reopenCount = 0;
      const port = makeFakeUsbPort(() => makeChunkStream([]));
      const res = await runUsbAutoBaudScan({
        port,
        candidates: [115200],
        fallbackBaud: 9600,
        controlLinesMode: 'no-touch',
        abortState: { cancelled: false, cancelReader: null },
        isTokenValid: () => true,
        isPortStillCurrent: () => true,
        stopExistingReader: async () => {},
        reopenAtBaud: async (baud) => {
          reopenCount += 1;
          if (reopenCount === 1) {
            await port.open({ baudRate: baud });
            return;
          }
          if (reopenCount === 2) {
            throw new Error('initial fallback exploded');
          }
          if (fallbackShouldFail) {
            throw new Error('recovery reopen failed');
          }
          await port.open({ baudRate: baud });
        },
        onRecoverFromDownloadMode: async () => {},
        onScanFinished: () => {},
        onMatched: () => assert.fail('unexpected match'),
        onFallbackRestored: () => assert.fail('unexpected fallback restored'),
        onDeviceLost: () => assert.fail('unexpected device lost'),
        onError: (msg, restored) => errorEvents.push({ msg, restored }),
        delay: noDelay,
        maxSilentWaitMsForIndex: () => 200,
      });

      assert.equal(res.error, 'initial fallback exploded');
      assert.equal(errorEvents.length, 1);
      assert.equal(errorEvents[0].restored, !fallbackShouldFail);
    }
  });
});

describe('v3.10.2 Slice 1.2: bridgeWsMessages ownership, rapid reconnect & handlers', () => {
  it('detaches and closes prior socket on rapid reconnect and ignores late callbacks on stale socket', () => {
    const socketRef: { current: BridgeWebSocketLike | null } = { current: null };
    const created: Array<
      BridgeWebSocketLike & {
        closed: number;
        saved: {
          onopen?: ((ev: unknown) => unknown) | null;
          onmessage?: ((ev: unknown) => unknown) | null;
          onerror?: ((ev: unknown) => unknown) | null;
          onclose?: ((ev: unknown) => unknown) | null;
        };
      }
    > = [];
    const errors: string[] = [];
    const effects: string[] = [];
    let openCount = 0;
    let closeAfterOpenCount = 0;

    const makeSock = () => {
      const sock = {
        onopen: null as ((ev: any) => any) | null,
        onmessage: null as ((ev: any) => any) | null,
        onerror: null as ((ev: any) => any) | null,
        onclose: null as ((ev: any) => any) | null,
        closed: 0,
        saved: {},
        close() {
          sock.closed += 1;
        },
      };
      created.push(sock);
      return sock;
    };

    const baseParams = {
      socketRef,
      customWsUrl: 'ws://127.0.0.1:8765',
      location: { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' },
      createSocket: makeSock,
      onConnecting: () => {},
      onOpen: () => {
        openCount += 1;
      },
      onMessageEffect: (eff: { type: string }) => {
        effects.push(eff.type);
      },
      onError: (m: string) => {
        errors.push(m);
      },
      onCloseAfterOpen: () => {
        closeAfterOpenCount += 1;
      },
    };

    openBridgeWebSocketSession(baseParams);
    const first = created[0];
    assert.equal(socketRef.current, first);
    first.saved = {
      onopen: first.onopen,
      onmessage: first.onmessage,
      onerror: first.onerror,
      onclose: first.onclose,
    };

    // Rapid reconnect replaces first socket
    openBridgeWebSocketSession(baseParams);
    const second = created[1];
    assert.equal(socketRef.current, second);
    assert.equal(first.closed, 1);
    assert.equal(first.onopen, null);
    assert.equal(first.onmessage, null);
    assert.equal(first.onerror, null);
    assert.equal(first.onclose, null);

    // Even saved handler references from oldSocket must be ignored as stale
    first.saved.onopen?.({});
    first.saved.onmessage?.({ data: JSON.stringify({ type: 'rx_raw', rawHex: 'AA 55' }) });
    first.saved.onerror?.({});
    first.saved.onclose?.({});
    assert.equal(openCount, 0);
    assert.deepEqual(effects, []);
    assert.deepEqual(errors, []);
    assert.equal(closeAfterOpenCount, 0);
    assert.equal(socketRef.current, second);

    // Active socket handles open -> rx_raw -> close cleanly
    second.onopen?.({});
    second.onmessage?.({ data: JSON.stringify({ type: 'rx_raw', rawHex: 'AA 55' }) });
    second.onclose?.({});
    assert.equal(openCount, 1);
    assert.deepEqual(effects, ['rx_raw']);
    assert.equal(closeAfterOpenCount, 1);
    assert.equal(socketRef.current, null);
  });

  it('handles synchronous close fired inside onclose setter and leaves socketRef.current === null', () => {
    const socketRef: { current: BridgeWebSocketLike | null } = { current: null };
    const errors: string[] = [];

    openBridgeWebSocketSession({
      socketRef,
      customWsUrl: 'ws://127.0.0.1:8765',
      location: { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' },
      createSocket: () => {
        let oncloseHandler: ((ev: any) => any) | null = null;
        return {
          onopen: null,
          onmessage: null,
          onerror: null,
          get onclose() {
            return oncloseHandler;
          },
          set onclose(fn: ((ev: any) => any) | null) {
            oncloseHandler = fn;
            if (fn) {
              fn({});
            }
          },
        };
      },
      onConnecting: () => {},
      onOpen: () => assert.fail('unexpected open'),
      onMessageEffect: () => assert.fail('unexpected msg'),
      onError: (m) => errors.push(m),
      onCloseAfterOpen: () => assert.fail('pre-open sync close must not trigger onCloseAfterOpen'),
    });

    assert.equal(socketRef.current, null);
    assert.equal(errors.length, 1);
  });

  it('closeAndDetachBridgeSocket nulls all 4 handlers and tolerates throwing close()', () => {
    closeAndDetachBridgeSocket(null);
    let closed = false;
    const sock: BridgeWebSocketLike = {
      onopen: () => {},
      onmessage: () => {},
      onerror: () => {},
      onclose: () => {},
      close() {
        closed = true;
        throw new Error('already closed');
      },
    };
    closeAndDetachBridgeSocket(sock);
    assert.equal(closed, true);
    assert.equal(sock.onopen, null);
    assert.equal(sock.onmessage, null);
    assert.equal(sock.onerror, null);
    assert.equal(sock.onclose, null);
  });

  it('parses rx_raw, ports_list, released_for_flash, and handles onerror, onParseError, and SecurityError ctor throw', () => {
    const rawMsg = parseBridgeWsMessage(JSON.stringify({ type: 'rx_raw', rawHex: 'DE AD BE EF' }));
    assert.equal(rawMsg.type, 'rx_raw');
    if (rawMsg.type === 'rx_raw') {
      assert.deepEqual(Array.from(rawMsg.rawBytes), [0xde, 0xad, 0xbe, 0xef]);
    }

    const portsMsg = parseBridgeWsMessage(
      JSON.stringify({
        type: 'ports_list',
        ports: [{ path: 'COM4', manufacturer: 'Espressif' }, null, { noPath: true }],
      }),
    );
    assert.equal(portsMsg.type, 'ports_list');
    if (portsMsg.type === 'ports_list') {
      assert.equal(portsMsg.ports.length, 1);
      assert.equal(portsMsg.ports[0].path, 'COM4');
    }

    const releasedMsg = parseBridgeWsMessage(
      JSON.stringify({
        type: 'status',
        data: { activePort: 'COM4', baudRate: 115200, status: 'released_for_flash' },
      }),
    );
    assert.equal(releasedMsg.type, 'status');
    if (releasedMsg.type === 'status') {
      assert.equal(releasedMsg.nextConnectionStatus, 'released_for_flash');
    }

    const parseErrors: unknown[] = [];
    const errors: string[] = [];
    let sock: BridgeWebSocketLike | null = null;
    openBridgeWebSocketSession({
      customWsUrl: 'ws://127.0.0.1:8765',
      location: { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' },
      createSocket: () => {
        sock = { onopen: null, onmessage: null, onerror: null, onclose: null };
        return sock;
      },
      onConnecting: () => {},
      onOpen: () => {},
      onMessageEffect: () => {},
      onParseError: (err) => parseErrors.push(err),
      onError: (m) => errors.push(m),
      onCloseAfterOpen: () => {},
    });
    sock!.onmessage?.({ data: '{invalid-json' });
    sock!.onerror?.({});
    assert.equal(parseErrors.length, 1);
    assert.equal(errors.length, 1);

    const secErrors: string[] = [];
    const secResult = openBridgeWebSocketSession({
      customWsUrl: 'ws://127.0.0.1:8765',
      location: { protocol: 'https:', host: 'openserial-studio.pages.dev', hostname: 'openserial-studio.pages.dev' },
      createSocket: () => {
        const err = new Error('The operation is insecure.');
        err.name = 'SecurityError';
        throw err;
      },
      onConnecting: () => {},
      onOpen: () => {},
      onMessageEffect: () => {},
      onError: (m) => secErrors.push(m),
      onCloseAfterOpen: () => {},
    });
    assert.equal(secResult, null);
    assert.equal(secErrors.length, 1);
    assert.ok(secErrors[0].length > 0);
  });
});

describe('v3.10.2 Slice 1.3: usbFlashPortSession acquire, release & managed read', () => {
  it('supports reuseExistingUsbPort happy path and detached-port teardown without calling onSetUsbPort', async () => {
    const fakePort = { getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }) };
    const events: string[] = [];
    const ok = await executeFlashPortAcquire({
      reuseExistingUsbPort: true,
      shouldSendBridgeRelease: false,
      transportMode: 'usb',
      previousStatus: 'connected',
      existingPort: fakePort,
      stopPort: async () => {
        events.push('stop');
      },
      sendBridgeRelease: () => assert.fail('unexpected bridge release'),
      requestPort: async () => assert.fail('unexpected picker'),
      onStatusChange: (s) => events.push(`status:${s}`),
      onSetFlashPort: (p) => events.push(`flash:${p ? 'set' : 'null'}`),
      onSetUsbPort: (p) => events.push(`usb:${p ? 'set' : 'null'}`),
      onClearFlashing: () => events.push('clearFlashing'),
      isPortDetached: () => false,
    });
    assert.deepEqual(ok?.portInfo, { usbVendorId: 0x303a, usbProductId: 0x1001 });
    assert.deepEqual(events, ['flash:set', 'status:released_for_flash', 'stop', 'usb:set']);

    const detachEvents: string[] = [];
    await assert.rejects(
      () =>
        executeFlashPortAcquire({
          reuseExistingUsbPort: true,
          shouldSendBridgeRelease: false,
          transportMode: 'usb',
          previousStatus: 'connected',
          existingPort: fakePort,
          stopPort: async () => {
            detachEvents.push('stop');
          },
          sendBridgeRelease: () => {},
          requestPort: async () => assert.fail('unexpected picker'),
          onStatusChange: (s) => detachEvents.push(`status:${s}`),
          onSetFlashPort: (p) => detachEvents.push(`flash:${p ? 'set' : 'null'}`),
          onSetUsbPort: () => assert.fail('onSetUsbPort must NOT be called when detached'),
          onClearFlashing: () => detachEvents.push('clearFlashing'),
          isPortDetached: () => true,
        }),
      /disconnected while preparing port for flash/i,
    );
    assert.deepEqual(detachEvents, [
      'flash:set',
      'status:released_for_flash',
      'stop',
      'status:disconnected',
      'flash:null',
      'clearFlashing',
    ]);
  });

  it('rethrows non-NotFoundError on acquire and handles close_and_clear & reopen_usb release paths', async () => {
    let statusAfterThrow = '';
    let cleared = false;
    const customErr = new Error('permission denied');
    customErr.name = 'SecurityError';
    await assert.rejects(
      () =>
        executeFlashPortAcquire({
          reuseExistingUsbPort: false,
          shouldSendBridgeRelease: false,
          transportMode: 'usb',
          previousStatus: 'connected',
          existingPort: null,
          stopPort: async () => {},
          sendBridgeRelease: () => {},
          requestPort: async () => {
            throw customErr;
          },
          onStatusChange: (s) => {
            statusAfterThrow = s;
          },
          onSetFlashPort: () => {},
          onSetUsbPort: () => {},
          onClearFlashing: () => {
            cleared = true;
          },
        }),
      (err) => err === customErr,
    );
    assert.equal(cleared, true);
    assert.equal(statusAfterThrow, 'disconnected');

    // close_and_clear
    let stoppedPort: unknown = null;
    let disconnected = false;
    const portToClose = { id: 'p1' };
    const closeRes = await executeFlashPortRelease({
      action: 'close_and_clear',
      needsUserReconnect: true,
      targetPort: null,
      activeFlashPort: portToClose,
      reconnectBaud: 115200,
      controlLinesMode: 'no-touch',
      stopPort: async (p) => {
        stoppedPort = p;
      },
      onFinishBridge: () => {},
      onDisconnected: () => {
        disconnected = true;
      },
      onReconnected: () => assert.fail('unexpected reconnect'),
      delay: noDelay,
    });
    assert.equal(stoppedPort, portToClose);
    assert.equal(disconnected, true);
    assert.deepEqual(closeRes, { reconnected: false, needsUserReconnect: true });

    // reopen_usb success
    let reconnectedInfo: unknown = null;
    const okPort = {
      async open() {},
      async close() {},
      getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x55d3 }),
    };
    const okRel = await executeFlashPortRelease({
      action: 'reopen_usb',
      needsUserReconnect: false,
      targetPort: okPort,
      activeFlashPort: okPort,
      reconnectBaud: 115200,
      controlLinesMode: 'no-touch',
      stopPort: async () => {},
      onFinishBridge: () => {},
      onDisconnected: () => assert.fail('unexpected disconnect'),
      onReconnected: (info) => {
        reconnectedInfo = info;
      },
      delay: noDelay,
    });
    assert.deepEqual(okRel, { reconnected: true, needsUserReconnect: false });
    assert.deepEqual(reconnectedInfo, { usbVendorId: 0x1a86, usbProductId: 0x55d3 });

    // reopen_usb persistent InvalidStateError fails to disconnect
    let failDisconnected = false;
    let closeCalls = 0;
    const badPort = {
      async open() {
        const err = new Error('still open');
        err.name = 'InvalidStateError';
        throw err;
      },
      async close() {
        closeCalls += 1;
      },
    };
    const failRel = await executeFlashPortRelease({
      action: 'reopen_usb',
      needsUserReconnect: false,
      targetPort: badPort,
      activeFlashPort: badPort,
      reconnectBaud: 115200,
      controlLinesMode: 'no-touch',
      stopPort: async () => {},
      onFinishBridge: () => {},
      onDisconnected: () => {
        failDisconnected = true;
      },
      onReconnected: () => assert.fail('unexpected reconnect'),
      delay: noDelay,
    });
    assert.equal(failDisconnected, true);
    assert.ok(closeCalls >= 2);
    assert.deepEqual(failRel, { reconnected: false, needsUserReconnect: true });
  });

  it('covers runManagedUsbPortRead normal, device-lost vs flashing suppression, unexpected error, and openUsbPortAndReleaseBoot', async () => {
    // Normal run (graceful stop after frame received)
    const normalFrames: string[] = [];
    let finished = 0;
    let released = 0;
    let keepReading = true;
    await runManagedUsbPortRead({
      activePort: {
        readable: makeChunkStream([enc.encode('v:1.2\n')]),
        async close() {},
      },
      shouldContinue: () => keepReading,
      isPortStillCurrent: () => true,
      isFlashing: () => false,
      isAutoScanning: () => false,
      getKeepReading: () => keepReading,
      stopReading: () => {
        keepReading = false;
      },
      setReader: () => {},
      releaseCurrentReader: () => {
        released += 1;
      },
      releaseWriter: () => assert.fail('unexpected writer release'),
      stopAndClosePort: async () => assert.fail('unexpected stopAndClose'),
      onRawData: () => {},
      onData: (frame) => {
        normalFrames.push(frame);
        keepReading = false;
      },
      onRecoverableErrorCount: () => {},
      onTransientError: () => {},
      onFatalError: (m) => assert.fail(m),
      onDeviceLostLog: () => assert.fail('unexpected device lost'),
      onDeviceDisconnected: () => assert.fail('unexpected disconnect'),
      onUnexpectedError: (m) => assert.fail(m),
      onFinished: () => {
        finished += 1;
      },
    });
    assert.deepEqual(normalFrames, ['v:1.2']);
    assert.equal(released, 1);
    assert.equal(finished, 1);

    // Device lost teardown when not flashing vs suppressed when flashing
    for (const flashing of [false, true]) {
      const lostErr = new Error('The device has been lost.');
      lostErr.name = 'NetworkError';
      let writerReleased = 0;
      let portClosed = 0;
      let deviceDisconnected = 0;
      await runManagedUsbPortRead({
        activePort: {
          readable: makeChunkStream([], lostErr),
          async close() {
            portClosed += 1;
          },
        },
        shouldContinue: () => true,
        isPortStillCurrent: () => true,
        isFlashing: () => flashing,
        isAutoScanning: () => false,
        getKeepReading: () => false,
        stopReading: () => {},
        setReader: () => {},
        releaseCurrentReader: () => {},
        releaseWriter: () => {
          writerReleased += 1;
        },
        stopAndClosePort: async () => {},
        onRawData: () => {},
        onData: () => {},
        onRecoverableErrorCount: () => {},
        onTransientError: () => {},
        onFatalError: () => {},
        onDeviceLostLog: () => {},
        onDeviceDisconnected: () => {
          deviceDisconnected += 1;
        },
        onUnexpectedError: () => {},
        onFinished: () => {},
      });
      assert.equal(writerReleased, flashing ? 0 : 1);
      assert.equal(portClosed, flashing ? 0 : 1);
      assert.equal(deviceDisconnected, flashing ? 0 : 1);
    }

    // Unexpected close error while getKeepReading() is true
    let unexpectedMsg = '';
    let stopCloseCalled = false;
    await runManagedUsbPortRead({
      activePort: {
        readable: makeChunkStream([]),
        async close() {},
      },
      shouldContinue: () => true,
      isPortStillCurrent: () => true,
      isFlashing: () => false,
      isAutoScanning: () => false,
      getKeepReading: () => true,
      stopReading: () => {},
      setReader: () => {},
      releaseCurrentReader: () => {},
      releaseWriter: () => {},
      stopAndClosePort: async () => {
        stopCloseCalled = true;
      },
      onRawData: () => {},
      onData: () => {},
      onRecoverableErrorCount: () => {},
      onTransientError: () => {},
      onFatalError: () => {},
      onDeviceLostLog: () => {},
      onDeviceDisconnected: () => {},
      onUnexpectedError: (m) => {
        unexpectedMsg = m;
      },
      onFinished: () => {},
    });
    assert.equal(stopCloseCalled, true);
    assert.match(unexpectedMsg, /closed unexpectedly/i);

    // openUsbPortAndReleaseBoot (UART bridge under esp-auto-reset performs RTS-first release)
    let openedOpts: unknown = null;
    const signalsSeen: unknown[] = [];
    await openUsbPortAndReleaseBoot(
      {
        async open(opts) {
          openedOpts = opts;
        },
        async close() {},
        async setSignals(sig) {
          signalsSeen.push(sig);
        },
        getInfo: () => ({ usbVendorId: 0x10c4, usbProductId: 0xea60 }),
      },
      921600,
      { dataBits: 8, stopBits: 1, parity: 'none', controlLinesMode: 'esp-auto-reset' },
    );
    assert.deepEqual(openedOpts, { baudRate: 921600, dataBits: 8, stopBits: 1, parity: 'none' });
    assert.deepEqual(signalsSeen, [
      { requestToSend: false },
      { dataTerminalReady: false, requestToSend: false },
    ]);
  });
});

describe('v3.10.2 Slice 1.4: BridgeTelemetryState floor clamp & muxTransport/serialMux', () => {
  it('clamps constructor floor to 16 and preserves exact frame conservation at 17, 25, and 240 frames', () => {
    const clamped = new BridgeTelemetryState(1);
    for (let i = 0; i < 16; i++) {
      clamped.ingestLine(`{"v":${i}}`, undefined, 1000 + i);
    }
    const at16 = clamped.getTelemetry('COM3', 'connected', 'summary');
    assert.equal(at16.coverage.bufferedFrames, 16);
    assert.equal(at16.coverage.droppedFrames, 0);

    for (const total of [17, 25, 240]) {
      const state = new BridgeTelemetryState(1);
      for (let i = 0; i < total; i++) {
        state.ingestLine(`{"v":${i}}`, undefined, 1000 + i);
      }
      const summary = state.getTelemetry('COM3', 'connected', 'summary');
      assert.equal(
        summary.coverage.bufferedFrames + summary.coverage.droppedFrames,
        total,
        `Frame conservation failed at total=${total}`,
      );
      assert.ok(summary.coverage.bufferedFrames <= 16);
    }
  });

  it('covers handleBridgeHttpRequest (403, 405, unauth vs auth /api/health, 404)', async () => {
    const ctx = {
      authToken: 'top-secret',
      staticDir: null,
      status: 'connected',
      activePort: 'sim://iot_env',
      clientCount: 2,
      hostTrustOptions: buildHostTrustOptions('127.0.0.1', [], []),
      getRfBenchStatus: () => ({
        enabled: false,
        host: '127.0.0.1',
        tcpPort: 8766,
        udpPort: 8767,
        lanHosts: [],
      }),
    };

    const badHost = makeMockHttpRes();
    await handleBridgeHttpRequest(makeMockReq({ host: 'evil.example' }), badHost.res, ctx);
    assert.equal(badHost.getStatus(), 403);
    assert.match(badHost.getBody(), /Forbidden Host/);

    const badMethod = makeMockHttpRes();
    await handleBridgeHttpRequest(makeMockReq({ method: 'POST', host: '127.0.0.1:8765' }), badMethod.res, ctx);
    assert.equal(badMethod.getStatus(), 405);
    assert.equal(badMethod.getHeaders().allow, 'GET, HEAD');

    const unauth = makeMockHttpRes();
    await handleBridgeHttpRequest(makeMockReq({ host: '127.0.0.1:8765' }), unauth.res, ctx);
    assert.equal(unauth.getStatus(), 200);
    assert.deepEqual(JSON.parse(unauth.getBody()), { ok: true });

    const authed = makeMockHttpRes();
    await handleBridgeHttpRequest(
      makeMockReq({ host: '127.0.0.1:8765', authorization: 'Bearer top-secret' }),
      authed.res,
      ctx,
    );
    assert.equal(authed.getStatus(), 200);
    const authedJson = JSON.parse(authed.getBody());
    assert.equal(authedJson.ok, true);
    assert.equal(authedJson.activePort, 'sim://iot_env');
    assert.equal(authedJson.clients, 2);

    const notFound = makeMockHttpRes();
    await handleBridgeHttpRequest(
      makeMockReq({ url: '/missing', host: '127.0.0.1:8765' }),
      notFound.res,
      ctx,
    );
    assert.equal(notFound.getStatus(), 404);
  });

  it('covers validateWsUpgradeRequest bad Host, loopback vs spoofed x-forwarded-host, Origin: null, and ?token=', () => {
    const trust = buildHostTrustOptions('127.0.0.1', ['proxy.example'], []);
    const base = {
      url: '/ws',
      hostHeader: '127.0.0.1:8765',
      originHeader: 'http://127.0.0.1:8765',
      authorizationHeader: undefined,
      forwardedHostHeader: undefined,
      remoteAddress: '127.0.0.1',
      clientCount: 0,
      maxWsClients: 4,
      authToken: 'tok123',
      allowedOrigins: [],
      hostTrustOptions: trust,
      nodeEnv: 'production',
    };

    assert.deepEqual(
      validateWsUpgradeRequest({ ...base, hostHeader: 'attacker.example' }),
      { allowed: false, httpStatus: 403, statusText: 'Forbidden' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({
        ...base,
        originHeader: 'https://proxy.example',
        forwardedHostHeader: 'proxy.example',
        remoteAddress: '127.0.0.1',
        url: '/ws?token=tok123',
      }),
      { allowed: true },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({
        ...base,
        originHeader: 'https://proxy.example',
        forwardedHostHeader: 'proxy.example',
        remoteAddress: '203.0.113.9',
        url: '/ws?token=tok123',
      }),
      { allowed: false, httpStatus: 403, statusText: 'Forbidden' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({ ...base, originHeader: 'null', url: '/ws?token=tok123' }),
      { allowed: false, httpStatus: 403, statusText: 'Forbidden' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({ ...base, url: '/ws?token=wrong' }),
      { allowed: false, httpStatus: 401, statusText: 'Unauthorized' },
    );
  });

  it('enumerates mocked physical ports, verifies targets, and routes demuxed stream handlers', async () => {
    const instances: Array<{
      options: { path: string; baudRate: number; autoOpen?: boolean };
      emit: (event: string, ...args: unknown[]) => void;
      closeCalls: number;
      written: Array<string | Uint8Array | Buffer>;
    }> = [];
    const MockCtor = makeMockPhysicalPortClass(
      [
        {
          path: 'COM91',
          manufacturer: 'MockMCU',
          serialNumber: 'SN001',
          vendorId: '303A',
          productId: '1001',
          pnpId: 'PNP91',
        },
      ],
      instances,
    );
    setSerialPortLoaderForTest(async () => MockCtor);
    try {
      const ports = await enumerateBridgePorts(true);
      const mockPort = ports.find((p) => p.path === 'COM91');
      assert.ok(mockPort, 'Mocked physical port COM91 must appear');
      assert.equal(mockPort.isVirtual, false);
      assert.equal(mockPort.manufacturer, 'MockMCU');
      assert.equal(mockPort.vendorId, '303A');

      assert.equal(await verifyPhysicalSerialPortTarget('COM999', ports), false);
      assert.equal(await verifyPhysicalSerialPortTarget('sim://iot_env', ports), false);
      if (process.platform !== 'linux') {
        assert.equal(await verifyPhysicalSerialPortTarget('COM91', ports), true);
      }
    } finally {
      setSerialPortLoaderForTest(null);
    }

    // attachPhysicalPortStreamHandlers: raw pixel-only, split lines, unframed flush, error
    const listeners = new Map<string, Array<(...args: any[]) => void>>();
    const portEmitter = {
      on(ev: string, fn: (...args: any[]) => void) {
        const list = listeners.get(ev) ?? [];
        list.push(fn);
        listeners.set(ev, list);
      },
    };
    const emit = (ev: string, ...args: unknown[]) => {
      for (const fn of listeners.get(ev) ?? []) fn(...args);
    };

    let opens = 0;
    const rawPixels: string[] = [];
    const lines: string[] = [];
    const errs: string[] = [];
    attachPhysicalPortStreamHandlers(portEmitter, new StatefulBinaryDemuxer(), {
      onOpen: () => {
        opens += 1;
      },
      onRawPixelsOnly: (hex) => rawPixels.push(hex),
      onLine: (line) => lines.push(line),
      onError: (err) => errs.push(err.message),
    });

    emit('open');
    // 8-byte framebuffer pixel packet
    emit('data', Buffer.from([0xaa, 0x55, 1, 2, 0xff, 0x00, 0x80, 0x03]));
    // Split text lines across two chunks
    emit('data', Buffer.from('{"a":1}\n{"b":', 'utf8'));
    emit('data', Buffer.from('2}\n', 'utf8'));
    // Unframed non-JSON buffer >= 512 bytes forces flush
    emit('data', Buffer.from('U'.repeat(520), 'utf8'));
    emit('error', new Error('port boom'));

    assert.equal(opens, 1);
    assert.equal(rawPixels.length, 1);
    assert.equal(lines.length, 3);
    assert.equal(lines[0], '{"a":1}');
    assert.equal(lines[1], '{"b":2}');
    assert.equal(lines[2].length, 520);
    assert.deepEqual(errs, ['port boom']);
  });

  it('guards SerialMultiplexer connectPort stale-seq rejection, stale listeners, and releasePort invalidation', async () => {
    const instances: Array<{
      options: { path: string; baudRate: number; autoOpen?: boolean };
      emit: (event: string, ...args: unknown[]) => void;
      closeCalls: number;
      written: Array<string | Uint8Array | Buffer>;
    }> = [];
    const MockCtor = makeMockPhysicalPortClass(
      [{ path: 'COM77', manufacturer: 'MockBench' }],
      instances,
    );

    // 1. Stale-seq race on rejected physical port
    {
      const mux = new SerialMultiplexer({ wsPort: 0 });
      let resolveList!: (v: Array<{ path: string; isVirtual?: boolean }>) => void;
      mux.listPorts = () =>
        new Promise((resolve) => {
          resolveList = resolve;
        });
      const pending = mux.connectPort('COM_MISSING', 115200);
      mux.disconnect();
      resolveList([]);
      assert.equal(await pending, false);
      assert.equal(mux.status, 'disconnected');
    }

    if (process.platform !== 'linux') {
      // 2. Stale physical listener callbacks suppressed after connectSeq increments
      setSerialPortLoaderForTest(async () => MockCtor);
      try {
        const mux = new SerialMultiplexer({ wsPort: 0 });
        const connected = await mux.connectPort('COM77', 115200);
        assert.equal(connected, true);
        assert.equal(instances.length, 1);
        const first = instances[0];

        first.emit('open');
        assert.equal(mux.status, 'connected');

        mux.disconnect();
        assert.equal(mux.status, 'disconnected');
        const beforeFrames = mux.getTelemetry('summary').coverage.bufferedFrames;

        first.emit('open');
        first.emit('data', Buffer.from('{"stale":1}\n', 'utf8'));
        first.emit('error', new Error('late boom'));
        assert.equal(mux.status, 'disconnected');
        assert.equal(mux.getTelemetry('summary').coverage.bufferedFrames, beforeFrames);
      } finally {
        setSerialPortLoaderForTest(null);
      }

      // 3. releasePort() invalidates in-flight connectPort()
      let resolveLoader!: (ctor: OptionalSerialPortConstructor | null) => void;
      const deferredInstances: typeof instances = [];
      const DeferredCtor = makeMockPhysicalPortClass(
        [{ path: 'COM78', manufacturer: 'MockBench' }],
        deferredInstances,
      );
      setSerialPortLoaderForTest(() => {
        return new Promise((resolve) => {
          resolveLoader = resolve;
        });
      });
      try {
        const mux = new SerialMultiplexer({ wsPort: 0 });
        mux.listPorts = async () => [{ path: 'COM78', manufacturer: 'MockBench', isVirtual: false }];
        const connectPromise = mux.connectPort('COM78', 115200);
        // Yield so connectPort awaits loadOptionalSerialPort()
        await new Promise((r) => setImmediate(r));
        await mux.releasePort();
        assert.equal(mux.status, 'released_for_flash');
        resolveLoader(DeferredCtor);
        assert.equal(await connectPromise, false);
        assert.equal(deferredInstances.length, 0);
        assert.equal(mux.status, 'released_for_flash');
      } finally {
        setSerialPortLoaderForTest(null);
      }
    }
  });
});

describe('v3.10.2 Slice 4.2: zero-coverage core seams', () => {
  it('WebSerialByteSession buffers reads across timeouts, matches readUntil, handles AbortSignal, and releases locks', async () => {
    let pullController: ReadableStreamDefaultController<Uint8Array> | null = null;
    let closeCount = 0;
    let readerReleased = false;
    let writerReleased = false;

    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        pullController = controller;
      },
    });
    const writable = new WritableStream<Uint8Array>({
      write() {},
    });

    const origGetReader = readable.getReader.bind(readable);
    readable.getReader = (() => {
      const r = origGetReader();
      const origRelease = r.releaseLock.bind(r);
      r.releaseLock = () => {
        readerReleased = true;
        origRelease();
      };
      return r;
    }) as typeof readable.getReader;

    const origGetWriter = writable.getWriter.bind(writable);
    writable.getWriter = () => {
      const w = origGetWriter();
      const origRelease = w.releaseLock.bind(w);
      w.releaseLock = () => {
        writerReleased = true;
        origRelease();
      };
      return w;
    };

    const port = {
      readable,
      writable,
      async open() {},
      async close() {
        closeCount += 1;
      },
    };

    const session = await WebSerialByteSession.open(port, 115200);
    // Enqueue partial bytes, verify timeout retains them for the next readExact
    pullController!.enqueue(enc.encode('AB'));
    await assert.rejects(() => session.readExact(4, 25), /timeout/i);
    pullController!.enqueue(enc.encode('CD'));
    const exact = await session.readExact(4, 200);
    assert.equal(dec.decode(exact), 'ABCD');

    // readUntil across split chunks
    pullController!.enqueue(enc.encode('hello>w'));
    pullController!.enqueue(enc.encode('orld\x04OK'));
    const until = await session.readUntil(enc.encode('\x04OK'), 200);
    assert.equal(dec.decode(until), 'hello>world\x04OK');

    // AbortSignal cancellation
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(() => session.readExact(1, 200, ac.signal), (err) => isAbortLikeError(err));
    await assert.rejects(() => sleepAbortable(50, ac.signal), (err) => isAbortLikeError(err));

    // close() releases reader/writer locks and closes port once
    await session.close();
    await session.close();
    assert.equal(readerReleased, true);
    assert.equal(writerReleased, true);
    assert.equal(closeCount, 1);
  });

  it('rfBenchStore handles Wi-Fi events/clear semantics and BLE connection/MTU/sample/summary transitions', () => {
    const store = useRfBenchStore.getState();
    store.clearWifiAll();
    store.clearBleBench();
    store.setBleConnection({ connectionState: 'disconnected', deviceName: '', deviceId: '', err: '' });

    store.ingestWifiEvents(
      [
        {
          type: 'rf_bench_status',
          state: 'running',
          proto: 'tcp_tx',
          host: '192.168.1.10',
          port: 8766,
          wifiIp: '192.168.1.42',
          rssi: -48,
          coex: false,
          err: '',
        },
        {
          type: 'rf_bench_sample',
          proto: 'tcp_tx',
          seq: 1,
          mbps: 14.5,
          rssi: -48,
          rttMs: null,
          rttMinMs: null,
          rttP95Ms: null,
          jitterMs: null,
          lossPct: 0,
          bytes: 18000,
          coex: false,
        },
        {
          type: 'rf_bench_summary',
          proto: 'tcp_tx',
          durationMs: 1000,
          avgMbps: 14.5,
          peakMbps: 14.5,
          avgRssi: -48,
          rttMinMs: null,
          rttAvgMs: null,
          rttP95Ms: null,
          jitterMs: null,
          lossPct: 0,
          totalBytes: 18000,
          coex: false,
        },
      ],
      1000,
    );

    let state = useRfBenchStore.getState();
    assert.equal(state.wifi.state, 'done');
    assert.equal(state.wifi.samples.length, 1);
    assert.equal(state.wifi.scatterHistory.length, 1);
    assert.ok(state.wifi.summary);

    store.clearWifiRun();
    state = useRfBenchStore.getState();
    assert.equal(state.wifi.state, 'idle');
    assert.equal(state.wifi.samples.length, 0);
    assert.equal(state.wifi.scatterHistory.length, 1);

    store.clearWifiAll();
    state = useRfBenchStore.getState();
    assert.equal(state.wifi.scatterHistory.length, 0);

    // BLE transitions
    store.setBleConnection({
      connectionState: 'connected',
      deviceName: 'ESP32-NUS',
      deviceId: 'dev-1',
    });
    store.setBleMtu(247, 244);
    store.setBleRunState({ mode: 'echo', running: true, resetSamples: true });
    store.pushBleSample({
      seq: 1,
      mode: 'echo',
      kbps: 12.3,
      rttMs: 18.5,
      rttMinMs: 18.5,
      rttP95Ms: 18.5,
      jitterMs: 0.4,
      lossPct: 0,
      bytes: 128,
      chunkBytes: 64,
      mtu: 247,
      timestampMs: 2000,
    });
    store.setBleSummary({
      mode: 'echo',
      durationMs: 1000,
      avgKbps: 12.3,
      peakKbps: 12.3,
      rttMinMs: 18.5,
      rttAvgMs: 18.5,
      rttP95Ms: 18.5,
      rttMaxMs: 18.5,
      jitterMs: 0.4,
      lossPct: 0,
      rxPkts: 1,
      lostPkts: 0,
      totalBytes: 128,
      chunkBytes: 64,
      mtu: 247,
      completedAtMs: 2500,
    });

    state = useRfBenchStore.getState();
    assert.equal(state.ble.connectionState, 'connected');
    assert.equal(state.ble.mtu, 247);
    assert.equal(state.ble.maxPayload, 244);
    assert.equal(state.ble.mtuConfirmed, true);
    assert.equal(state.ble.samples.length, 1);
    assert.equal(state.ble.summary?.avgKbps, 12.3);

    store.setBleConnection({ connectionState: 'disconnected' });
    state = useRfBenchStore.getState();
    assert.equal(state.ble.mtu, BLE_DEFAULT_ATT_MTU);
    assert.equal(state.ble.maxPayload, BLE_DEFAULT_MAX_PAYLOAD);
    assert.equal(state.ble.mtuConfirmed, false);
    assert.equal(state.ble.running, false);

    store.clearBleBench();
    assert.equal(useRfBenchStore.getState().ble.samples.length, 0);
  });

  it('bleGattTransport getWebBluetoothApi uses injected nav and writeGattCharacteristic honors fallback order', async () => {
    assert.equal(getWebBluetoothApi(null), null);
    assert.equal(getWebBluetoothApi({}), null);
    assert.equal(getWebBluetoothApi({ bluetooth: {} }), null);
    const fakeBt = { requestDevice: async () => ({} as any) };
    assert.equal(getWebBluetoothApi({ bluetooth: fakeBt }), fakeBt);

    const payload = new Uint8Array([1, 2, 3, 4]);
    const calls: string[] = [];

    const makeChar = (opts: {
      without?: boolean;
      withResp?: boolean;
      legacy?: boolean;
      propWithout?: boolean;
    }): WebBluetoothCharacteristicLike => {
      const target = new EventTarget() as WebBluetoothCharacteristicLike;
      target.properties =
        opts.propWithout === undefined ? undefined : { writeWithoutResponse: opts.propWithout };
      target.startNotifications = async () => target;
      target.stopNotifications = async () => target;
      if (opts.without) {
        target.writeValueWithoutResponse = async () => {
          calls.push('without');
        };
      }
      if (opts.withResp) {
        target.writeValueWithResponse = async () => {
          calls.push('with');
        };
      }
      if (opts.legacy) {
        target.writeValue = async () => {
          calls.push('legacy');
        };
      }
      return target;
    };

    await writeGattCharacteristic(makeChar({ without: true, withResp: true, legacy: true }), payload, true);
    await writeGattCharacteristic(
      makeChar({ without: true, withResp: true, legacy: true, propWithout: false }),
      payload,
      true,
    );
    await writeGattCharacteristic(makeChar({ withResp: true, legacy: true }), payload, true);
    await writeGattCharacteristic(makeChar({ without: true, withResp: true, legacy: true }), payload, false);
    await writeGattCharacteristic(makeChar({ legacy: true }), payload, true);
    assert.deepEqual(calls, ['without', 'with', 'with', 'with', 'legacy']);

    await assert.rejects(
      () => writeGattCharacteristic(makeChar({}), payload, true),
      /does not support writes/i,
    );
  });
});

describe('v3.10.2 Slice 3 & 4.3: PWA PNGs, manifest, dead assets/components & static hygiene', () => {
  it('validates all 4 PWA PNGs strictly (magic, IHDR dims, CRC-32, zlib IDAT, 0 trailing bytes)', () => {
    verifyStrictPng(path.resolve('public/pwa-192x192.png'), 192, 192);
    verifyStrictPng(path.resolve('public/pwa-512x512.png'), 512, 512);
    verifyStrictPng(path.resolve('public/pwa-maskable-512x512.png'), 512, 512);
    verifyStrictPng(path.resolve('public/apple-touch-icon.png'), 180, 180);
  });

  it('enforces split manifest icon purposes, clean includeAssets, and apple-touch-icon link in index.html', () => {
    const viteCfg = fs.readFileSync(path.resolve('vite.config.ts'), 'utf8');
    assert.equal(viteCfg.includes('any maskable'), false, 'Manifest must not combine any maskable');
    assert.match(viteCfg, /purpose:\s*'any'/);
    assert.match(viteCfg, /purpose:\s*'maskable'/);
    assert.match(viteCfg, /pwa-maskable-512x512\.png/);

    const includeMatch = viteCfg.match(/includeAssets\s*:\s*\[([^\]]*)\]/);
    assert.ok(includeMatch, 'vite.config.ts must define includeAssets');
    assert.equal(includeMatch[1].includes('favicon.svg'), false);
    assert.equal(includeMatch[1].includes('theme-init.js'), false);

    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    assert.match(html, /<link\s+[^>]*rel="apple-touch-icon"[^>]*href="\/apple-touch-icon\.png"/);
  });

  it('keeps dead assets/components deleted, zero ts-ignore/ts-expect-error, isActive wired, and useWebSerial <= 788 LOC', () => {
    const removedPaths = [
      'public/screenshot.png',
      'public/icons.svg',
      'public/favicon.svg',
      'src/components/widgets/TerminalLog.tsx',
      'src/components/widgets/CanvasWidget.tsx',
      'src/components/layout/DashboardLayout.tsx',
    ];
    for (const rel of removedPaths) {
      assert.equal(fs.existsSync(path.resolve(rel)), false, `Expected dead file removed: ${rel}`);
    }

    const codeExts = new Set(['.ts', '.tsx', '.mts', '.cts']);
    const files = [
      ...collectCodeFiles(path.resolve('src'), codeExts),
      ...collectCodeFiles(path.resolve('bridge'), codeExts),
    ];
    const tsSuppressRe = /@ts-(?:ignore|expect-error)\b/;
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(
        tsSuppressRe.test(content),
        false,
        `Forbidden @ts-ignore/@ts-expect-error in ${path.relative(process.cwd(), file)}`,
      );
    }

    const telemetrySrc = fs.readFileSync(path.resolve('src/features/telemetry/TelemetryTab.tsx'), 'utf8');
    const chartSrc = fs.readFileSync(path.resolve('src/components/widgets/ChartWidget.tsx'), 'utf8');
    assert.equal(telemetrySrc.includes('isActive: _isActive'), false);
    assert.match(telemetrySrc, /isActive=\{isActive\}/);
    assert.match(chartSrc, /isActive\?:\s*boolean/);

    const useWebSerialLines = fs
      .readFileSync(path.resolve('src/hooks/useWebSerial.ts'), 'utf8')
      .split(/\r?\n/).length;
    assert.ok(useWebSerialLines <= 788, `useWebSerial.ts exceeded 788 LOC (${useWebSerialLines})`);
    assert.ok(useWebSerialLines < 800, `useWebSerial.ts exceeded 800 LOC (${useWebSerialLines})`);
  });
});
