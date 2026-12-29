import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  openBridgeWebSocketSession,
  parseBridgeWsMessage,
  type BridgeWebSocketLike,
} from '../src/lib/bridgeWsMessages.ts';
import {
  runUsbAutoBaudScan,
  type AutoScanAbortState,
  type UsbSerialPortLike,
} from '../src/lib/usbAutoBaud.ts';
import {
  executeFlashPortAcquire,
  executeFlashPortRelease,
  extractUsbPortInfo,
  reopenUsbPortAfterFlash,
  replayCapturedSerialBytes,
} from '../src/lib/usbFlashPortSession.ts';
import { BridgeTelemetryState } from '../bridge/telemetryState.ts';
import { buildHostTrustOptions, validateWsUpgradeRequest } from '../bridge/muxTransport.ts';
import { MAX_PARSE_LINE_LEN } from '../src/lib/parser.ts';

const enc = new TextEncoder();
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
  info?: { usbVendorId?: number; usbProductId?: number },
): UsbSerialPortLike & { openedBauds: number[]; closeCount: number } {
  let openCount = 0;
  const port: UsbSerialPortLike & { openedBauds: number[]; closeCount: number } = {
    readable: null,
    openedBauds: [],
    closeCount: 0,
    async open(opts) {
      openCount += 1;
      port.openedBauds.push(opts.baudRate);
      port.readable = streamFactory(opts.baudRate, openCount);
    },
    async close() {
      port.closeCount += 1;
      port.readable = null;
    },
    getInfo: () => info ?? null,
  };
  return port;
}

describe('v3.10.1: runUsbAutoBaudScan with fake ReadableStream', () => {
  it('locks onto valid JSON telemetry stream and forwards replay bytes', async () => {
    const jsonLine = '{"temp":25.4,"hum":60.2}\n{"temp":25.5,"hum":60.1}\n{"temp":25.6,"hum":60.0}\n';
    const port = makeFakeUsbPort((baud) =>
      baud === 115200 ? makeChunkStream([enc.encode(jsonLine)]) : makeChunkStream([]),
    );
    const abortState: AutoScanAbortState = { cancelled: false, cancelReader: null };
    let matchedBaud: number | null = null;
    let replayed: Uint8Array | null = null;
    let finishedCount = 0;
    const progressCalls: number[] = [];

    const result = await runUsbAutoBaudScan({
      port,
      candidates: [115200, 9600],
      fallbackBaud: 9600,
      controlLinesMode: 'auto',
      abortState,
      isTokenValid: () => true,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {},
      reopenAtBaud: async (baud) => {
        await port.open({ baudRate: baud });
      },
      onRecoverFromDownloadMode: async () => {},
      onProgress: (p) => progressCalls.push(p.currentBaud),
      onScanFinished: () => {
        finishedCount += 1;
      },
      onMatched: (baud, bytes) => {
        matchedBaud = baud;
        replayed = bytes;
      },
      onFallbackRestored: () => {
        assert.fail('Should not restore fallback when matched');
      },
      onDeviceLost: () => {
        assert.fail('Should not report device lost');
      },
      onError: (msg) => {
        assert.fail(`Unexpected error: ${msg}`);
      },
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 250,
    });

    assert.equal(result.matchedBaud, 115200);
    assert.equal(result.cancelled, false);
    assert.equal(matchedBaud, 115200);
    assert.equal(finishedCount, 1);
    assert.deepEqual(progressCalls, [115200]);
    assert.ok(replayed && (replayed as Uint8Array).length > 0);
  });

  it('recovers once from ESP download mode in auto mode and suppresses reset in no-touch mode', async () => {
    const downloadBanner = 'ESP-ROM:esp32s3\r\nwaiting for download\r\n';
    const goodFrame = '{"v":3.3,"i":0.4}\n{"v":3.3,"i":0.5}\n{"v":3.3,"i":0.6}\n';

    const autoPort = makeFakeUsbPort((_baud, openCount) =>
      openCount === 1
        ? makeChunkStream([enc.encode(downloadBanner)])
        : makeChunkStream([enc.encode(goodFrame)]),
    );
    let autoResetCalls = 0;
    const autoResult = await runUsbAutoBaudScan({
      port: autoPort,
      candidates: [115200],
      fallbackBaud: 115200,
      controlLinesMode: 'auto',
      abortState: { cancelled: false, cancelReader: null },
      isTokenValid: () => true,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {},
      reopenAtBaud: async (baud) => {
        await autoPort.open({ baudRate: baud });
      },
      onRecoverFromDownloadMode: async () => {
        autoResetCalls += 1;
      },
      onScanFinished: () => {},
      onMatched: () => {},
      onFallbackRestored: () => {},
      onDeviceLost: () => {},
      onError: (msg) => assert.fail(msg),
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 250,
    });
    assert.equal(autoResetCalls, 1);
    assert.equal(autoResult.matchedBaud, 115200);

    const noTouchPort = makeFakeUsbPort(() => makeChunkStream([enc.encode(downloadBanner)]));
    let noTouchResetCalls = 0;
    let fallbackCalled = false;
    const noTouchResult = await runUsbAutoBaudScan({
      port: noTouchPort,
      candidates: [115200],
      fallbackBaud: 9600,
      controlLinesMode: 'no-touch',
      abortState: { cancelled: false, cancelReader: null },
      isTokenValid: () => true,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {},
      reopenAtBaud: async (baud) => {
        await noTouchPort.open({ baudRate: baud });
      },
      onRecoverFromDownloadMode: async () => {
        noTouchResetCalls += 1;
      },
      onScanFinished: () => {},
      onMatched: () => assert.fail('Should not match download banner'),
      onFallbackRestored: () => {
        fallbackCalled = true;
      },
      onDeviceLost: () => {},
      onError: (msg) => assert.fail(msg),
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 200,
    });
    assert.equal(noTouchResetCalls, 0);
    assert.equal(fallbackCalled, true);
    assert.equal(noTouchResult.matchedBaud, null);
    assert.equal(noTouchPort.openedBauds[noTouchPort.openedBauds.length - 1], 9600);
  });

  it('handles cancellation and physical device loss cleanly without hanging', async () => {
    const abortState: AutoScanAbortState = { cancelled: false, cancelReader: null };
    const cancelPort = makeFakeUsbPort(() => {
      return new ReadableStream<Uint8Array>({
        pull() {
          abortState.cancelled = true;
          abortState.cancelReader?.();
        },
      });
    });
    let fallbackWasCancelled = false;
    const cancelResult = await runUsbAutoBaudScan({
      port: cancelPort,
      candidates: [115200, 57600],
      fallbackBaud: 115200,
      controlLinesMode: 'no-touch',
      abortState,
      isTokenValid: () => true,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {},
      reopenAtBaud: async (baud) => {
        await cancelPort.open({ baudRate: baud });
      },
      onRecoverFromDownloadMode: async () => {},
      onScanFinished: () => {},
      onMatched: () => {},
      onFallbackRestored: (cancelled) => {
        fallbackWasCancelled = cancelled;
      },
      onDeviceLost: () => {},
      onError: (msg) => assert.fail(msg),
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 200,
    });
    assert.equal(cancelResult.cancelled, true);
    assert.equal(fallbackWasCancelled, true);

    const lostErr = new Error('The device has been lost.');
    lostErr.name = 'NetworkError';
    const lostPort = makeFakeUsbPort(() => makeChunkStream([], lostErr));
    let deviceLostCalls = 0;
    const lostResult = await runUsbAutoBaudScan({
      port: lostPort,
      candidates: [115200],
      fallbackBaud: 115200,
      controlLinesMode: 'no-touch',
      abortState: { cancelled: false, cancelReader: null },
      isTokenValid: () => true,
      isPortStillCurrent: () => true,
      stopExistingReader: async () => {},
      reopenAtBaud: async (baud) => {
        await lostPort.open({ baudRate: baud });
      },
      onRecoverFromDownloadMode: async () => {},
      onScanFinished: () => {},
      onMatched: () => {},
      onFallbackRestored: () => {},
      onDeviceLost: () => {
        deviceLostCalls += 1;
      },
      onError: () => {},
      delay: noDelay,
      maxSilentWaitMsForIndex: () => 200,
    });
    assert.equal(deviceLostCalls, 1);
    assert.equal(lostResult.error, 'Device was physically unplugged');
  });
});

describe('v3.10.1: bridgeWsMessages & usbFlashPortSession', () => {
  it('bounds-validates Bridge WS messages and guards pre-open close races', () => {
    assert.deepEqual(parseBridgeWsMessage(123), { type: 'ignore' });
    assert.throws(() => parseBridgeWsMessage('{bad-json'));

    const overLine = 'x'.repeat(MAX_PARSE_LINE_LEN + 200);
    const rx = parseBridgeWsMessage(JSON.stringify({ type: 'rx_data', line: overLine, rawHex: 'AA 55' }));
    assert.equal(rx.type, 'rx_data');
    if (rx.type === 'rx_data') {
      assert.equal(rx.line.length, MAX_PARSE_LINE_LEN);
      assert.deepEqual(Array.from(rx.rawBytes ?? []), [0xaa, 0x55]);
    }

    const oversizedRaw = parseBridgeWsMessage(
      JSON.stringify({ type: 'rx_raw', rawHex: 'AA'.repeat(MAX_PARSE_LINE_LEN * 2) }),
    );
    assert.deepEqual(oversizedRaw, { type: 'ignore' });

    const mcpEcho = parseBridgeWsMessage(JSON.stringify({ type: 'tx_echo', origin: 'mcp', text: 'ping' }));
    assert.deepEqual(mcpEcho, { type: 'tx_echo', text: 'ping', isMcp: true });

    const webEcho = parseBridgeWsMessage(JSON.stringify({ type: 'tx_echo', origin: 'web', text: 'ping' }));
    assert.deepEqual(webEcho, { type: 'tx_echo', text: 'ping', isMcp: false });

    const statusMsg = parseBridgeWsMessage(
      JSON.stringify({
        type: 'status',
        data: {
          activePort: 'sim://iot_env',
          baudRate: Number.NaN,
          status: 'disconnected',
          availablePorts: [{ path: 'COM3' }, { bad: true }],
          rfBench: {
            enabled: true,
            host: '127.0.0.1',
            tcpPort: 8766,
            udpPort: 8767,
            lanHosts: Array.from({ length: 12 }, (_, i) => `192.168.1.${i}`),
          },
        },
      }),
    );
    assert.equal(statusMsg.type, 'status');
    if (statusMsg.type === 'status') {
      assert.equal(statusMsg.data.baudRate, 115200);
      assert.equal(statusMsg.data.availablePorts?.length, 1);
      assert.equal(statusMsg.data.rfBench?.lanHosts.length, 8);
      assert.equal(statusMsg.nextConnectionStatus, 'connected');
    }

    let socketCreated = false;
    const errors: string[] = [];
    const rejected = openBridgeWebSocketSession({
      customWsUrl: 'http://invalid.example',
      location: { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' },
      createSocket: () => {
        socketCreated = true;
        return { onopen: null, onmessage: null, onerror: null, onclose: null };
      },
      onConnecting: () => {},
      onOpen: () => {},
      onMessageEffect: () => {},
      onError: (m) => errors.push(m),
      onCloseAfterOpen: () => assert.fail('Should not fire'),
      onSocketCleared: () => {},
    });
    assert.equal(rejected, null);
    assert.equal(socketCreated, false);
    assert.equal(errors.length, 1);

    let fakeSock: BridgeWebSocketLike | null = null;
    let cleared = false;
    openBridgeWebSocketSession({
      customWsUrl: 'ws://127.0.0.1:8765',
      location: { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' },
      createSocket: () => {
        fakeSock = { onopen: null, onmessage: null, onerror: null, onclose: null };
        return fakeSock;
      },
      onConnecting: () => {},
      onOpen: () => {},
      onMessageEffect: () => {},
      onError: (m) => errors.push(m),
      onCloseAfterOpen: () => assert.fail('Pre-open close must report error'),
      onSocketCleared: () => {
        cleared = true;
      },
    });
    fakeSock!.onclose?.({});
    assert.equal(cleared, true);
    assert.equal(errors.length, 2);
  });

  it('replays captured bytes, retries InvalidStateError on reopen, and clears state on flash cancel', async () => {
    assert.deepEqual(extractUsbPortInfo({ getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 'x' }) }), {
      usbVendorId: 0x303a,
      usbProductId: undefined,
    });

    const frames: string[] = [];
    const rawSeen: number[] = [];
    const replayedLen = replayCapturedSerialBytes(enc.encode('a:1\nb:2\n'), {
      onRawData: (c) => rawSeen.push(c.length),
      onData: (f) => frames.push(f),
    });
    assert.equal(replayedLen, 8);
    assert.deepEqual(rawSeen, [8]);
    assert.deepEqual(frames, ['a:1', 'b:2']);

    let openAttempts = 0;
    let closes = 0;
    const portInfo = await reopenUsbPortAfterFlash(
      {
        async open() {
          openAttempts += 1;
          if (openAttempts === 1) {
            const err = new Error('busy');
            err.name = 'InvalidStateError';
            throw err;
          }
        },
        async close() {
          closes += 1;
        },
        getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x55d3 }),
      },
      115200,
      'no-touch',
      noDelay,
    );
    assert.equal(openAttempts, 2);
    assert.equal(closes, 1);
    assert.deepEqual(portInfo, { usbVendorId: 0x1a86, usbProductId: 0x55d3 });

    let flashingCleared = false;
    let restoredStatus = '';
    const cancelled = await executeFlashPortAcquire({
      reuseExistingUsbPort: false,
      shouldSendBridgeRelease: false,
      transportMode: 'usb',
      previousStatus: 'connected',
      existingPort: null,
      stopPort: async () => {},
      sendBridgeRelease: () => {},
      requestPort: async () => {
        const err = new Error('cancelled');
        err.name = 'NotFoundError';
        throw err;
      },
      onStatusChange: (s) => {
        restoredStatus = s;
      },
      onSetFlashPort: () => {},
      onSetUsbPort: () => {},
      onClearFlashing: () => {
        flashingCleared = true;
      },
    });
    assert.equal(cancelled, null);
    assert.equal(flashingCleared, true);
    assert.equal(restoredStatus, 'disconnected');

    let bridgeDone = false;
    const bridgeRel = await executeFlashPortRelease({
      action: 'bridge_cleanup',
      needsUserReconnect: false,
      targetPort: null,
      activeFlashPort: null,
      reconnectBaud: 115200,
      controlLinesMode: 'auto',
      stopPort: async () => {},
      onFinishBridge: () => {
        bridgeDone = true;
      },
      onDisconnected: () => assert.fail('unexpected disconnect'),
      onReconnected: () => assert.fail('unexpected reconnect'),
      delay: noDelay,
    });
    assert.equal(bridgeDone, true);
    assert.deepEqual(bridgeRel, { reconnected: false, needsUserReconnect: false });
  });
});

describe('v3.10.1: BridgeTelemetryState & validateWsUpgradeRequest security', () => {
  it('redacts secrets, tracks eviction coverage, and marks provenance untrusted', () => {
    const state = new BridgeTelemetryState(16);
    state.appendConsoleLog({
      timestamp: 1000,
      direction: 'tx',
      origin: 'web',
      text: '{"cmd":"wifi_set","ssid":"Lab","pass":"TopSecretPass"}',
    });

    for (let i = 0; i < 240; i++) {
      state.ingestLine(`{"temp":${20 + (i % 5)}}`, undefined, 2000 + i);
    }

    const summary = state.getTelemetry('sim://iot_env', 'connected', 'summary');
    assert.equal(summary._meta.provenance.untrusted_content, true);
    assert.equal(summary._meta.provenance.source, 'uart_hardware_stream');
    assert.equal(summary.recentLogs.length, 10);
    assert.equal(
      summary.coverage.bufferedFrames + summary.coverage.droppedFrames,
      240,
      'bufferedFrames + droppedFrames must equal total parsed frames (240)',
    );
    assert.equal(
      summary.coverage.bufferedLogs + summary.coverage.droppedLogs,
      241,
      'bufferedLogs + droppedLogs must equal total appended logs (241)',
    );
    assert.ok(summary.coverage.droppedFrames > 0);
    assert.ok(summary.coverage.droppedLogs > 0);
    assert.ok(
      summary.residual_unknowns.some((r) => r.includes('telemetry frames evicted')),
      'residual_unknowns must report telemetry frames evicted',
    );
    assert.ok(
      summary.residual_unknowns.some((r) => r.includes('Console logs truncated')),
      'residual_unknowns must report Console logs truncated',
    );

    const complete = state.getTelemetry('sim://iot_env', 'connected', 'complete');
    assert.equal(complete.recentLogs.length, 50);

    const secretState = new BridgeTelemetryState(16);
    secretState.appendConsoleLog({
      timestamp: 1000,
      direction: 'tx',
      origin: 'web',
      text: '{"cmd":"wifi_set","ssid":"Lab","pass":"TopSecretPass"}',
    });
    const secretLog = secretState.getTelemetry('COM3', 'connected', 'summary').recentLogs[0].text;
    assert.ok(!secretLog.includes('TopSecretPass'));
    assert.ok(secretLog.includes('***'));
  });

  it('enforces client cap, path allowlist, CSWSH Origin, spoofed forwarded-host, and token checks', () => {
    const trust = buildHostTrustOptions('127.0.0.1', [], ['https://openserial-studio.pages.dev']);
    const base = {
      url: '/ws',
      hostHeader: '127.0.0.1:8765',
      originHeader: 'https://openserial-studio.pages.dev',
      authorizationHeader: undefined,
      forwardedHostHeader: undefined,
      remoteAddress: '127.0.0.1',
      clientCount: 0,
      maxWsClients: 4,
      authToken: 'secret-tok',
      allowedOrigins: ['https://openserial-studio.pages.dev'],
      hostTrustOptions: trust,
      nodeEnv: 'production',
    };

    assert.deepEqual(
      validateWsUpgradeRequest({ ...base, clientCount: 4 }),
      { allowed: false, httpStatus: 503, statusText: 'Service Unavailable' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({ ...base, url: 'http://[bad' }),
      { allowed: false, httpStatus: 400, statusText: 'Bad Request' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({ ...base, url: '/api/health' }),
      { allowed: false, httpStatus: 404, statusText: 'Not Found' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({ ...base, originHeader: 'https://evil.example' }),
      { allowed: false, httpStatus: 403, statusText: 'Forbidden' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({
        ...base,
        originHeader: 'https://spoofed.example',
        forwardedHostHeader: 'spoofed.example',
        remoteAddress: '203.0.113.5',
      }),
      { allowed: false, httpStatus: 403, statusText: 'Forbidden' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest(base),
      { allowed: false, httpStatus: 401, statusText: 'Unauthorized' },
    );
    assert.deepEqual(
      validateWsUpgradeRequest({ ...base, authorizationHeader: 'Bearer secret-tok' }),
      { allowed: true },
    );
  });
});

describe('v3.10.1: Structural LOC ceiling & unused root prop removal', () => {
  it('keeps all refactored transport and mux modules under 800 LOC', () => {
    const targets = [
      'src/hooks/useWebSerial.ts',
      'src/lib/bridgeWsMessages.ts',
      'src/lib/usbAutoBaud.ts',
      'src/lib/usbFlashPortSession.ts',
      'bridge/serialMux.ts',
      'bridge/telemetryState.ts',
      'bridge/muxTransport.ts',
    ];
    for (const rel of targets) {
      const lines = fs.readFileSync(path.resolve(rel), 'utf8').split(/\r?\n/).length;
      assert.ok(lines < 800, `${rel} exceeded 800 LOC ceiling (${lines})`);
    }
  });

  it('removes dead 20 FPS logs and incomingPixelsBatch root props from App and pipeline', () => {
    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    const pipeSrc = fs.readFileSync(path.resolve('src/app/useSerialPipeline.ts'), 'utf8');
    const fbSrc = fs.readFileSync(path.resolve('src/features/framebuffer/FramebufferTab.tsx'), 'utf8');
    const conSrc = fs.readFileSync(path.resolve('src/features/console/ConsoleTab.tsx'), 'utf8');

    const fbPropsMatch = fbSrc.match(/interface\s+FramebufferTabProps\s*\{([\s\S]*?)\}/);
    const conPropsMatch = conSrc.match(/interface\s+ConsoleTabProps\s*\{([\s\S]*?)\}/);
    assert.ok(fbPropsMatch, 'Expected interface FramebufferTabProps block');
    assert.ok(conPropsMatch, 'Expected interface ConsoleTabProps block');

    assert.ok(!appSrc.includes('incomingPixels='));
    assert.ok(!appSrc.includes('logs={pipeline.logs}'));
    assert.ok(!pipeSrc.includes('incomingPixelsBatch'));
    assert.ok(!pipeSrc.includes('logsBuffer'));
    assert.doesNotMatch(fbPropsMatch[1], /\bincomingPixels\??\s*:/);
    assert.doesNotMatch(conPropsMatch[1], /\blogs\??\s*:/);
  });
});
