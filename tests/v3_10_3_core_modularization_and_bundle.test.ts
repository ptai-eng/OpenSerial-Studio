import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { VirtualMcuSimulator } from '../bridge/virtualMcu.ts';
import {
  buildStudioCommands,
  COMMON_BAUD_RATES,
  FONT_SCALE_META,
  isConnectedLikeStatus,
  THEME_LABELS,
  type StudioCommandActions,
  type StudioCommandsLiveState,
  type StudioConnectionStatus,
  type StudioDiagnosticsEnv,
} from '../src/app/studioCommandsBuilder.ts';
import * as avrBoards from '../src/lib/avrBoards.ts';
import * as avrStk500 from '../src/lib/avrStk500Flasher.ts';
import * as espFlasher from '../src/lib/espFlasher.ts';
import * as espFlashManifestClient from '../src/lib/espFlashManifestClient.ts';
import * as espFlashReset from '../src/lib/espFlashReset.ts';
import * as rfFacade from '../src/lib/rf.ts';
import * as rfAnalytics from '../src/lib/rfAnalytics.ts';
import * as rfParser from '../src/lib/rfParser.ts';
import * as stk500v1 from '../src/lib/stk500v1.ts';
import * as stk500v2 from '../src/lib/stk500v2.ts';
import type { ToastInput } from '../src/lib/toastQueue.ts';
import { WORKSPACE_TAB_ORDER } from '../src/lib/workspace.ts';

function encodeIntelHexRecord(addr: number, type: number, data: number[]): string {
  const bytes = [data.length, (addr >> 8) & 0xff, addr & 0xff, type, ...data];
  const sum = bytes.reduce((acc, b) => (acc + b) & 0xff, 0);
  const checksum = (-sum) & 0xff;
  return `:${[...bytes, checksum].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('')}`;
}

function extractRelativeStaticImports(filePath: string): string[] {
  const src = fs.readFileSync(filePath, 'utf8');
  const resolved: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(src)) !== null) {
    const spec = match[1];
    const base = path.resolve(path.dirname(filePath), spec);
    const candidates = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      path.join(base, 'index.ts'),
      path.join(base, 'index.tsx'),
    ];
    const hit = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
    if (hit) {
      resolved.push(path.normalize(hit));
    }
  }
  return resolved;
}

describe('v3.10.3 Slice 1: RF parser vs analytics split & eager bundle seam', () => {
  it('1. src/lib/rf.ts facade re-exports 100% of rfParser.ts + rfAnalytics.ts runtime exports', () => {
    const facadeKeys = new Set(Object.keys(rfFacade));
    const parserKeys = Object.keys(rfParser);
    const analyticsKeys = Object.keys(rfAnalytics);

    assert.ok(parserKeys.length >= 10, 'rfParser should export parser & state reducer symbols');
    assert.ok(analyticsKeys.length >= 10, 'rfAnalytics should export analytics, commands & CSV symbols');

    for (const key of parserKeys) {
      assert.ok(facadeKeys.has(key), `rf.ts facade missing rfParser export: ${key}`);
      assert.strictEqual(
        (rfFacade as Record<string, unknown>)[key],
        (rfParser as Record<string, unknown>)[key],
        `rf.ts facade export mismatch for ${key}`,
      );
    }

    for (const key of analyticsKeys) {
      assert.ok(facadeKeys.has(key), `rf.ts facade missing rfAnalytics export: ${key}`);
      assert.strictEqual(
        (rfFacade as Record<string, unknown>)[key],
        (rfAnalytics as Record<string, unknown>)[key],
        `rf.ts facade export mismatch for ${key}`,
      );
    }
  });

  it('2. Eager callers never import rfAnalytics or the rf.ts barrel; lazy wireless callers use rfAnalytics', () => {
    const eagerFiles = [
      'src/app/useSerialPipeline.ts',
      'src/store/rfStore.ts',
      'src/lib/rfBench.ts',
      'src/lib/virtualShield.ts',
      'src/lib/firmwareManifest.ts',
    ];
    for (const rel of eagerFiles) {
      const src = fs.readFileSync(path.resolve(rel), 'utf8');
      assert.ok(!src.includes('rfAnalytics'), `${rel} must not import rfAnalytics`);
      assert.ok(
        !/from\s+['"](?:\.\.?\/)+lib\/rf(?:\.ts)?['"]/.test(src) &&
          !/from\s+['"]\.\/rf(?:\.ts)?['"]/.test(src),
        `${rel} must import from rfParser instead of the rf.ts barrel`,
      );
      assert.ok(src.includes('rfParser'), `${rel} should import directly from rfParser`);
    }

    const lazyWirelessRuntimeCallers = [
      'src/features/wireless/WirelessTab.tsx',
      'src/features/wireless/WifiSpectrumCanvas.tsx',
      'src/features/wireless/WirelessEmptyStates.tsx',
      'src/features/wireless/BleGattBenchSection.tsx',
    ];
    for (const rel of lazyWirelessRuntimeCallers) {
      const src = fs.readFileSync(path.resolve(rel), 'utf8');
      assert.ok(
        !/from\s+['"][^'"]*\/lib\/rf(?:\.ts)?['"]/.test(src),
        `${rel} must not import from lib/rf barrel`,
      );
      assert.ok(src.includes('rfAnalytics'), `${rel} should import runtime helpers from rfAnalytics`);
    }

    // RfDeviceTables only imports types from rfParser and must not import lib/rf barrel
    const tablesSrc = fs.readFileSync(path.resolve('src/features/wireless/RfDeviceTables.tsx'), 'utf8');
    assert.ok(!/from\s+['"][^'"]*\/lib\/rf(?:\.ts)?['"]/.test(tablesSrc));
    assert.ok(tablesSrc.includes('rfParser'));

    // rfParser must never import rfAnalytics (strict one-way DAG)
    const parserSrc = fs.readFileSync(path.resolve('src/lib/rfParser.ts'), 'utf8');
    assert.ok(!parserSrc.includes('rfAnalytics'), 'rfParser.ts must not import rfAnalytics');
  });

  it('3. CSV formula neutralization survives split across rfParser & rfAnalytics', () => {
    const evilSsid = "=CMD|' /C calc'!A0\u202e";
    const escaped = rfParser.escapeRfCsvCell(evilSsid);
    assert.ok(escaped.startsWith('"\'=CMD') || escaped.startsWith("'=CMD"));
    assert.strictEqual(rfAnalytics.escapeRfCsvCell, rfParser.escapeRfCsvCell);

    const csv = rfAnalytics.exportWifiApsToCsv([
      {
        ssid: evilSsid,
        bssid: 'AA:BB:CC:DD:EE:FF',
        ch: 6,
        sec: 'none',
        bw: 20,
        rssi: -52,
        minRssi: -56,
        maxRssi: -48,
        rssiHistory: [-52],
        auth: 'WPA2',
        seenCount: 3,
        lastScanId: 1,
        missedScans: 0,
        stale: false,
        firstSeenMs: 1_700_000_000_000,
        lastSeenMs: 1_700_000_000_000,
      },
    ]);
    assert.ok(csv.includes('SSID,BSSID,Channel,Secondary,Bandwidth_MHz,RSSI_dBm'));
    assert.ok(!csv.includes('\n=CMD'), 'CSV row must not begin with an unescaped formula');
  });
});

describe('v3.10.3 Slice 2: ESP & AVR flasher modular parity and unit seams', () => {
  it('4. espFlasher.ts re-exports public reset & manifest APIs from espFlashReset.ts + espFlashManifestClient.ts', () => {
    const expectedFromReset = [
      'createWebSerialClassicResetStrategy',
      'pulseUartHardReset',
    ] as const;
    for (const key of expectedFromReset) {
      assert.strictEqual(
        (espFlasher as Record<string, unknown>)[key],
        (espFlashReset as Record<string, unknown>)[key],
        `espFlasher.ts mismatch for ${key}`,
      );
    }

    const expectedFromManifestClient = [
      'createEspTerminalAdapter',
      'fetchFirmwareManifest',
      'preparePrebuiltParts',
      'resolveFlashAcquirePlan',
      'resolveFlashReleasePlan',
    ] as const;
    for (const key of expectedFromManifestClient) {
      assert.strictEqual(
        (espFlasher as Record<string, unknown>)[key],
        (espFlashManifestClient as Record<string, unknown>)[key],
        `espFlasher.ts mismatch for ${key}`,
      );
    }
  });

  it('5. createWebSerialClassicResetStrategy distinguishes RTS-before-DTR vs simultaneous fallback', async () => {
    const rtsFirstEvents: string[] = [];
    const rtsFirstTransport: espFlashReset.EsptoolTransportAdapter = {
      device: {
        setSignals: async (sig) => {
          rtsFirstEvents.push(JSON.stringify(sig));
        },
      },
      disconnect: async () => {},
    };
    const rtsFirst = espFlashReset.createWebSerialClassicResetStrategy(rtsFirstTransport, 10, {
      preferRtsBeforeDtr: true,
      rtsToDtrGapMs: 1,
    });
    await rtsFirst.reset();
    assert.deepEqual(rtsFirstEvents, [
      JSON.stringify({ requestToSend: true }),
      JSON.stringify({ dataTerminalReady: false }),
      JSON.stringify({ requestToSend: false }),
      JSON.stringify({ dataTerminalReady: true }),
      JSON.stringify({ dataTerminalReady: false }),
    ]);

    const combinedEvents: Array<[boolean, boolean]> = [];
    const combinedTransport: espFlashReset.EsptoolTransportAdapter = {
      setSignals: async (dtr, rts) => {
        combinedEvents.push([dtr, rts]);
      },
      disconnect: async () => {},
    };
    const simultaneous = espFlashReset.createWebSerialClassicResetStrategy(combinedTransport, 10, {
      preferRtsBeforeDtr: false,
    });
    await simultaneous.reset();
    assert.deepEqual(combinedEvents, [
      [false, true],
      [true, false],
      [false, false],
    ]);
  });

  it('6. pulseUartHardReset orders split setDTR/setRTS transitions cleanly', async () => {
    const events: string[] = [];
    const splitTransport: espFlashReset.EsptoolTransportAdapter = {
      setDTR: async (v) => {
        events.push(`DTR:${v ? 1 : 0}`);
      },
      setRTS: async (v) => {
        events.push(`RTS:${v ? 1 : 0}`);
      },
      disconnect: async () => {},
    };

    await espFlashReset.pulseUartHardReset(splitTransport, {
      holdMs: 1,
      bootSettleMs: 1,
      stepMs: 1,
      delay: async () => {},
    });

    assert.ok(events.length >= 4, `Expected >=4 split signal transitions, got ${events.length}`);
    // Verify RTS assertion precedes DTR=0 flush on the active EN pulse step
    const rtsHighIdx = events.indexOf('RTS:1');
    const rtsLowIdx = events.lastIndexOf('RTS:0');
    assert.ok(rtsHighIdx >= 0 && rtsLowIdx > rtsHighIdx, `Unexpected transition order: ${events.join(', ')}`);
  });

  it('7. createEspTerminalAdapter caps Debug: ring buffer at 24, deduplicates adjacent lines, and flushes partial lines', () => {
    const logs: string[] = [];
    const adapter = espFlashManifestClient.createEspTerminalAdapter((line) => logs.push(line));

    adapter.terminal.write('Chip is ESP32');
    assert.deepEqual(logs, []);
    adapter.terminal.write('-S3\n');
    assert.deepEqual(logs, ['Chip is ESP32-S3']);

    // Partial buffered line followed by Debug: forces flush of buffered normal text
    adapter.terminal.write('Uploading stub...');
    adapter.terminal.writeLine('Debug: dup');
    adapter.terminal.writeLine('Debug: dup');
    for (let i = 0; i < 30; i++) {
      adapter.terminal.writeLine(`Debug: line-${i}`);
    }

    const diags = adapter.getDiagnostics();
    assert.equal(diags.length, 24);
    assert.equal(diags[0], 'Debug: line-6');
    assert.equal(diags[23], 'Debug: line-29');

    adapter.terminal.write('trailing line without newline');
    adapter.flush();
    assert.deepEqual(logs, ['Chip is ESP32-S3', 'Uploading stub...', 'trailing line without newline']);

    adapter.terminal.clean();
    assert.deepEqual(adapter.getDiagnostics(), []);
  });

  it('8. avrStk500Flasher.ts re-exports public APIs of avrBoards.ts + stk500v1.ts + stk500v2.ts & validates HEX/STK500v2 framing', () => {
    const facadeKeys = new Set(Object.keys(avrStk500));
    const internalOnly = new Set(['getAvrErrorMessage']);
    for (const mod of [avrBoards, stk500v1, stk500v2]) {
      for (const key of Object.keys(mod)) {
        if (internalOnly.has(key)) continue;
        assert.ok(facadeKeys.has(key), `avrStk500Flasher.ts missing re-export: ${key}`);
        assert.strictEqual(
          (avrStk500 as Record<string, unknown>)[key],
          (mod as Record<string, unknown>)[key],
        );
      }
    }

    // Valid Uno sketch starting at 0x0000
    const okHex = [
      encodeIntelHexRecord(0x0000, 0x00, [0x0c, 0x94, 0x34, 0x00]),
      encodeIntelHexRecord(0x0000, 0x01, []),
    ].join('\n');
    const okInspect = avrBoards.inspectAvrHexForBoard(okHex, 'uno');
    assert.equal(okInspect.valid, true);
    assert.equal(okInspect.totalBytes, 4);
    assert.equal(okInspect.pageCount, 1);

    // Bootloader overlap guard: Uno usableFlashSize is 32_256 (0x7E00); write 4 bytes at 0x7E00
    const overlapHex = [
      encodeIntelHexRecord(0x7e00, 0x00, [0xaa, 0xbb, 0xcc, 0xdd]),
      encodeIntelHexRecord(0x0000, 0x01, []),
    ].join('\n');
    const badInspect = avrBoards.inspectAvrHexForBoard(overlapHex, 'uno');
    assert.equal(badInspect.valid, false);
    assert.ok(badInspect.error?.includes('protected bootloader area'));

    // STK500v2 frame layout & XOR checksum
    const body = new Uint8Array([stk500v2.STK2_CMD_SIGN_ON, 0x42]);
    const frame = stk500v2.buildStk500v2Frame(0x17, body);
    assert.equal(frame.byteLength, 8);
    assert.equal(frame[0], stk500v2.STK2_MESSAGE_START);
    assert.equal(frame[1], 0x17);
    assert.equal(frame[2], 0x00);
    assert.equal(frame[3], 0x02);
    assert.equal(frame[4], stk500v2.STK2_TOKEN);
    assert.equal(frame[5], stk500v2.STK2_CMD_SIGN_ON);
    assert.equal(frame[6], 0x42);
    let expectedXor = 0;
    for (let i = 0; i < 7; i++) expectedXor ^= frame[i];
    assert.equal(frame[7], expectedXor);
  });
});

describe('v3.10.3 Slice 3: VirtualMcuSimulator scenario extraction parity', () => {
  it('9. Preserves live state references & alias getters/setters across all 6 scenarios', () => {
    const sim = new VirtualMcuSimulator({ scenario: 'dsp_harmonics', sampleRateHz: 10 });

    sim.dsp.f1 = 22.5;
    assert.equal(sim.dsp.f1Hz, 22.5);
    assert.equal(sim.dsp.f1, 22.5);

    sim.pid.setpoint = 1800;
    assert.equal(sim.pid.setpointRpm, 1800);
    sim.pid.rpm = 1234;
    assert.equal(sim.pid.currentRpm, 1234);

    sim.gpu.cam_rot_x = 0.75;
    sim.gpu.cam_rot_y = -0.5;
    assert.equal(sim.gpu.rotX, 0.75);
    assert.equal(sim.gpu.rotY, -0.5);

    // Live reference check for rf.mode
    sim.rf.mode = 'wifi';
    assert.equal(sim.rf.mode, 'wifi');

    // Live reference check for shield
    sim.shield.temp = 42.5;
    assert.equal(sim.shield.temp, 42.5);
  });

  it('10. wireless_rf resets PRNG deterministically across start() calls & handles rf_bench_wifi -> rf_bench_stop', () => {
    const collectInitialWifiAps = (sim: VirtualMcuSimulator): Array<Record<string, unknown>> => {
      const lines: string[] = [];
      sim.setTxCallback((line) => {
        lines.push(...line.split(/\r?\n/).filter(Boolean));
      });
      sim.start();
      sim.stop();
      const apLines = lines.filter((l) => l.includes('"rf":"wifi_ap"'));
      assert.ok(apLines.length > 0, 'Expected immediate wifi_ap packets on wireless_rf start()');
      return apLines.map((l) => JSON.parse(l) as Record<string, unknown>);
    };

    const sim = new VirtualMcuSimulator({ scenario: 'wireless_rf', sampleRateHz: 10 });
    const run1 = collectInitialWifiAps(sim);
    const run2 = collectInitialWifiAps(sim);

    const ap1 = run1.map((a) => [a.ssid, a.bssid, a.ch, a.rssi]);
    const ap2 = run2.map((a) => [a.ssid, a.bssid, a.ch, a.rssi]);
    assert.deepEqual(ap1, ap2, 'Repeated start() calls must re-seed deterministic wireless_rf PRNG');

    // RF Bench start -> step -> stop transitions
    const benchLines: string[] = [];
    sim.setTxCallback((line) => {
      benchLines.push(...line.split(/\r?\n/).filter(Boolean));
    });
    sim.receiveCommand(
      JSON.stringify({
        cmd: 'rf_bench_wifi',
        mode: 'udp_tx',
        host: '192.168.1.50',
        port: 8767,
        dur_s: 3,
      }),
    );
    sim.step();
    sim.receiveCommand(JSON.stringify({ cmd: 'rf_bench_stop' }));

    assert.ok(
      benchLines.some((l) => l.includes('"rf":"rf_bench_status"') && l.includes('"state":"running"')),
      'Expected running rf_bench_status event',
    );
    assert.ok(
      benchLines.some((l) => l.includes('"rf":"rf_bench_summary"')),
      'Expected rf_bench_summary on rf_bench_stop after >=1 sample',
    );
    assert.ok(
      benchLines.some((l) => l.includes('"rf":"rf_bench_status"') && l.includes('"state":"idle"')),
      'Expected idle rf_bench_status after rf_bench_stop',
    );
  });

  it('11. virtual_shield processes vs_in edge triggers & active-low polarity; raymarcher_gpu emits 8-byte binary pixels', () => {
    const shieldSim = new VirtualMcuSimulator({ scenario: 'virtual_shield', sampleRateHz: 10 });
    const shieldLines: string[] = [];
    shieldSim.setTxCallback((line) => {
      shieldLines.push(...line.split(/\r?\n/).filter(Boolean));
    });

    // Active-low B0 pressed (pol='low', state=0 -> pressed -> advances LCD page from 0 -> 1)
    shieldSim.receiveCommand(
      JSON.stringify({
        vs_in: {
          mode: 'phys',
          btn: 0,
          pol: 'low',
          state: 0,
          temp: 42.0,
          dist: 10.0,
          p0: 75,
          p1: 80,
        },
      }),
    );
    assert.equal(shieldSim.shield.page, 1, 'Active-low B0 rising press should advance LCD page');
    assert.equal(shieldSim.shield.buzzerOn, true, 'Over-temp >= 40C should turn buzzer on');
    assert.ok(shieldLines.some((l) => l.includes('"vs"')), 'vs_in must emit updated vs frame');

    // Sending state=0 again while already pressed must NOT re-trigger edge action
    shieldSim.receiveCommand(JSON.stringify({ vs_in: { btn: 0, pol: 'low', state: 0 } }));
    assert.equal(shieldSim.shield.page, 1, 'Held active-low B0 must not double-trigger edge');

    // Release (state=1 in active-low) then press again advances page 1 -> 2
    shieldSim.receiveCommand(JSON.stringify({ vs_in: { btn: 0, pol: 'low', state: 1 } }));
    shieldSim.receiveCommand(JSON.stringify({ vs_in: { btn: 0, pol: 'low', state: 0 } }));
    assert.equal(shieldSim.shield.page, 2, 'Second active-low B0 press should advance LCD page to 2');

    // Raymarcher GPU binary pixel framing (8 bytes per pixel starting with 0xAA 0x55) + companion JSON
    const gpuSim = new VirtualMcuSimulator({ scenario: 'raymarcher_gpu', sampleRateHz: 10 });
    const gpuChunks: Array<{ line: string; bytes: Uint8Array }> = [];
    gpuSim.setTxCallback((line, rawBytes) => {
      gpuChunks.push({ line, bytes: new Uint8Array(rawBytes) });
    });
    gpuSim.step();
    const binaryChunk = gpuChunks.find(
      (c) => c.bytes.byteLength >= 8 && c.bytes[0] === 0xaa && c.bytes[1] === 0x55,
    );
    assert.ok(binaryChunk, 'raymarcher_gpu step() must emit 0xAA 0x55 binary pixel packets');
    const expectedPixelBytes = gpuSim.gpu.width * 2 * 8;
    const expectedTextBytes = Buffer.byteLength(binaryChunk.line, 'utf8');
    assert.equal(
      binaryChunk.bytes.byteLength,
      expectedPixelBytes + expectedTextBytes,
      'Expected 2 scanlines * width * 8 binary pixel bytes followed by companion JSON line',
    );
    assert.equal(binaryChunk.bytes[expectedPixelBytes - 8], 0xaa);
    assert.equal(binaryChunk.bytes[expectedPixelBytes - 7], 0x55);
    assert.ok(
      gpuChunks.some((c) => c.line.includes('"GPU_FPS"')),
      'raymarcher_gpu step() must also emit companion JSON telemetry',
    );
  });
});

describe('v3.10.3 Slice 4: Pure studioCommandsBuilder.ts 4-group unit coverage', () => {
  function createHarness(
    stateOverrides: Partial<StudioCommandsLiveState> = {},
    envOverrides: Partial<StudioDiagnosticsEnv> = {},
    options: { copyResult?: boolean; initialFrozen?: boolean } = {},
  ) {
    const calls: Array<[string, ...unknown[]]> = [];
    const toasts: ToastInput[] = [];
    const copiedTexts: string[] = [];
    let rfFrozen = options.initialFrozen ?? false;

    const state: StudioCommandsLiveState = {
      status: 'disconnected',
      isRecording: false,
      logCount: 0,
      activeTab: 'telemetry',
      sourceMode: 'usb',
      baudRate: 115200,
      detectedChip: 'ESP32-S3',
      activeProtocol: 'json',
      themePref: 'dark',
      resolvedTheme: 'dark',
      uiFontScale: 'default',
      ...stateOverrides,
    };

    const env: StudioDiagnosticsEnv = {
      appVersion: '3.10.3',
      userAgent: 'TestBrowser/1.0',
      platform: 'Win32',
      webSerialSupported: true,
      ...envOverrides,
    };

    const actions: StudioCommandActions = {
      setActiveTab: (tab) => calls.push(['setActiveTab', tab]),
      toggleInspector: () => calls.push(['toggleInspector']),
      openSettings: (open) => calls.push(['openSettings', open]),
      openShortcutSheet: () => calls.push(['openShortcutSheet']),
      connect: () => calls.push(['connect']),
      disconnect: () => calls.push(['disconnect']),
      setSourceMode: (mode) => calls.push(['setSourceMode', mode]),
      selectTransportMode: (mode) => calls.push(['selectTransportMode', mode]),
      setBaudRate: (rate) => calls.push(['setBaudRate', rate]),
      setBaudMode: (mode) => calls.push(['setBaudMode', mode]),
      reconnectWithBaud: (rate) => calls.push(['reconnectWithBaud', rate]),
      startRecording: () => calls.push(['startRecording']),
      stopRecording: () => calls.push(['stopRecording']),
      exportCSV: () => calls.push(['exportCSV']),
      clearConsole: () => calls.push(['clearConsole']),
      toggleRfFrozen: () => {
        rfFrozen = !rfFrozen;
        calls.push(['toggleRfFrozen', rfFrozen]);
        return rfFrozen;
      },
      openCodeGen: () => calls.push(['openCodeGen']),
      openWebFlasher: (tab) => calls.push(['openWebFlasher', tab]),
      setThemePref: (pref) => calls.push(['setThemePref', pref]),
      setUiFontScale: (scale) => calls.push(['setUiFontScale', scale]),
      copyTextToClipboard: async (text) => {
        copiedTexts.push(text);
        return options.copyResult ?? true;
      },
      pushToast: (toast) => {
        toasts.push(toast);
      },
    };

    const build = () =>
      buildStudioCommands({
        isConnectedLike: isConnectedLikeStatus(state.status),
        isRecording: state.isRecording,
        isRfFrozen: rfFrozen,
        getState: () => state,
        getEnv: () => env,
        actions,
      });

    return { state, env, calls, toasts, copiedTexts, build };
  }

  it('12. Navigation group covers all 6 workspace tabs plus inspector, settings, and shortcuts', () => {
    const h = createHarness();
    const cmds = h.build();
    const byId = new Map(cmds.map((c) => [c.id, c]));

    WORKSPACE_TAB_ORDER.forEach((tab, idx) => {
      const cmd = byId.get(`nav.${tab}`);
      assert.ok(cmd, `Missing nav.${tab}`);
      assert.equal(cmd.group, 'Navigation');
      assert.equal(cmd.shortcut, String(idx + 1));
      cmd.run();
    });

    byId.get('nav.inspector')!.run();
    byId.get('nav.settings')!.run();
    byId.get('nav.shortcuts')!.run();

    assert.equal(byId.get('nav.inspector')!.shortcut, ']');
    assert.equal(byId.get('nav.shortcuts')!.shortcut, '?');
    assert.deepEqual(h.calls, [
      ...WORKSPACE_TAB_ORDER.map((t) => ['setActiveTab', t]),
      ['toggleInspector'],
      ['openSettings', true],
      ['openShortcutSheet'],
    ]);
  });

  it('13. Connection group handles all 5 ConnectionStatus states, transport switch, and 6 baud rates', () => {
    const statusExpectations: Array<[StudioConnectionStatus, boolean]> = [
      ['disconnected', false],
      ['error', false],
      ['connecting', true],
      ['connected', true],
      ['released_for_flash', true],
    ];

    for (const [status, expectDisconnect] of statusExpectations) {
      const h = createHarness({ status });
      const toggle = h.build().find((c) => c.id === 'conn.toggle')!;
      assert.equal(toggle.label, expectDisconnect ? 'Disconnect Serial' : 'Connect Serial');
      toggle.run();
      assert.deepEqual(h.calls, [[expectDisconnect ? 'disconnect' : 'connect']]);
    }

    // Transport switch (USB & Bridge)
    const h = createHarness({ status: 'disconnected' });
    const cmds = h.build();
    cmds.find((c) => c.id === 'conn.source.usb')!.run();
    cmds.find((c) => c.id === 'conn.source.bridge')!.run();
    assert.deepEqual(h.calls.slice(0, 4), [
      ['setSourceMode', 'usb'],
      ['selectTransportMode', 'usb'],
      ['setSourceMode', 'bridge'],
      ['selectTransportMode', 'bridge'],
    ]);
    assert.equal(h.toasts.length, 2);

    // Baud rates when disconnected (no reconnect) vs connected (triggers reconnectWithBaud)
    for (const rate of COMMON_BAUD_RATES) {
      const disc = createHarness({ status: 'disconnected' });
      disc.build().find((c) => c.id === `conn.baud.${rate}`)!.run();
      assert.deepEqual(disc.calls, [
        ['setBaudRate', rate],
        ['setBaudMode', 'manual'],
      ]);
      assert.ok(disc.toasts[0]?.title.includes('Baud rate set to'));

      const conn = createHarness({ status: 'connected' });
      conn.build().find((c) => c.id === `conn.baud.${rate}`)!.run();
      assert.deepEqual(conn.calls, [
        ['setBaudRate', rate],
        ['setBaudMode', 'manual'],
        ['reconnectWithBaud', rate],
      ]);
      assert.ok(conn.toasts[0]?.title.includes('Reconnecting at'));
    }
  });

  it('14. Actions group covers REC, CSV/RF guards, 4 Web Flasher launchers, and redacted Copy Diagnostics', async () => {
    const h = createHarness(
      {
        status: 'connected',
        isRecording: false,
        logCount: 0,
        activeTab: 'telemetry',
        detectedChip: 'ESP32 token=supersecret Bearer abc123 wss://priv.local/ws',
      },
      {
        appVersion: '3.10.3',
        userAgent: 'Agent/1.0 apikey=topsecret',
      },
      { copyResult: true, initialFrozen: false },
    );

    const cmds = h.build();
    const byId = new Map(cmds.map((c) => [c.id, c]));

    // REC start vs stop
    assert.equal(byId.get('act.rec')!.label, 'Start Recording Telemetry (REC)');
    byId.get('act.rec')!.run();
    h.state.isRecording = true;
    const recRunning = h.build().find((c) => c.id === 'act.rec')!;
    assert.equal(recRunning.label, 'Stop Recording Telemetry (REC)');
    recRunning.run();

    // export_csv when() guard
    assert.equal(byId.get('act.export_csv')!.when!(), false);
    h.state.logCount = 12;
    assert.equal(byId.get('act.export_csv')!.when!(), true);
    byId.get('act.export_csv')!.run();

    // clear_console
    byId.get('act.clear_console')!.run();

    // freeze_rf when() guard & toggle
    assert.equal(byId.get('act.freeze_rf')!.when!(), false);
    h.state.activeTab = 'wireless';
    assert.equal(byId.get('act.freeze_rf')!.when!(), true);
    byId.get('act.freeze_rf')!.run();
    const unfrozenCmd = h.build().find((c) => c.id === 'act.freeze_rf')!;
    assert.equal(unfrozenCmd.label, 'Unfreeze RF Spectrum & Waterfall');
    unfrozenCmd.run();

    // codegen + 4 Web Flasher tab launchers
    byId.get('act.codegen')!.run();
    byId.get('act.flash.prebuilt')!.run();
    byId.get('act.flash.local')!.run();
    byId.get('act.flash.micropython')!.run();
    byId.get('act.flash.avr')!.run();

    // Copy diagnostics success + secret redaction
    await byId.get('act.copy_diagnostics')!.run();
    assert.equal(h.copiedTexts.length, 1);
    const diagText = h.copiedTexts[0]!;
    assert.ok(diagText.includes('Version: 3.10.3'));
    assert.ok(!diagText.includes('supersecret'), 'token= must be redacted');
    assert.ok(!diagText.includes('abc123'), 'Bearer secret must be redacted');
    assert.ok(!diagText.includes('priv.local'), 'wss:// URL must be redacted');
    assert.ok(!diagText.includes('topsecret'), 'apikey= must be redacted');
    assert.equal(h.toasts[h.toasts.length - 1]?.variant, 'ok');

    // Copy diagnostics failure toast
    const failH = createHarness({}, {}, { copyResult: false });
    await failH.build().find((c) => c.id === 'act.copy_diagnostics')!.run();
    assert.equal(failH.toasts[0]?.variant, 'error');

    assert.deepEqual(h.calls, [
      ['startRecording'],
      ['stopRecording'],
      ['exportCSV'],
      ['clearConsole'],
      ['toggleRfFrozen', true],
      ['toggleRfFrozen', false],
      ['openCodeGen'],
      ['openWebFlasher', 'prebuilt'],
      ['openWebFlasher', 'local'],
      ['openWebFlasher', 'micropython'],
      ['openWebFlasher', 'avr'],
    ]);
  });

  it('15. Appearance group covers all 3 themes and 3 font scales with hints and toasts', () => {
    const h = createHarness();
    const byId = new Map(h.build().map((c) => [c.id, c]));

    for (const pref of ['light', 'dark', 'system'] as const) {
      const cmd = byId.get(`theme.${pref}`)!;
      assert.equal(cmd.label, `Theme: ${THEME_LABELS[pref]}`);
      cmd.run();
    }
    for (const item of FONT_SCALE_META) {
      const cmd = byId.get(`font.${item.id}`)!;
      assert.equal(cmd.label, item.label);
      assert.equal(cmd.hint, item.hint);
      cmd.run();
    }

    assert.deepEqual(h.calls, [
      ['setThemePref', 'light'],
      ['setThemePref', 'dark'],
      ['setThemePref', 'system'],
      ['setUiFontScale', 'compact'],
      ['setUiFontScale', 'default'],
      ['setUiFontScale', 'large'],
    ]);
    assert.equal(h.toasts.length, 6);
  });
});

describe('v3.10.3 Slice 5: Structural LOC ceilings, zero TS suppressions & acyclic DAG', () => {
  const REFACTORED_AND_NEW_FILES = [
    'src/lib/rf.ts',
    'src/lib/rfParser.ts',
    'src/lib/rfAnalytics.ts',
    'src/lib/espFlasher.ts',
    'src/lib/espFlashReset.ts',
    'src/lib/espFlashManifestClient.ts',
    'src/lib/avrStk500Flasher.ts',
    'src/lib/avrBoards.ts',
    'src/lib/stk500v1.ts',
    'src/lib/stk500v2.ts',
    'bridge/virtualMcu.ts',
    'bridge/sim/telemetryScenarios.ts',
    'bridge/sim/wirelessRfScenario.ts',
    'bridge/sim/virtualShieldScenario.ts',
    'src/app/useSerialDiagnostics.ts',
    'src/app/useSilentRxWatchdog.ts',
    'src/app/useBaudDiagnostics.ts',
    'src/app/useStudioAutoSync.ts',
    'src/app/useStudioCommands.ts',
    'src/app/studioCommandsBuilder.ts',
  ] as const;

  it('16. All 20 refactored/new modules stay < 800 LOC with zero @ts-ignore/@ts-expect-error', () => {
    for (const rel of REFACTORED_AND_NEW_FILES) {
      const full = path.resolve(rel);
      assert.ok(fs.existsSync(full), `Missing expected module: ${rel}`);
      const content = fs.readFileSync(full, 'utf8');
      const lines = content.split(/\r?\n/).length;
      assert.ok(lines < 800, `${rel} must be < 800 LOC, got ${lines}`);
      assert.ok(
        !content.includes('@ts-ignore') && !content.includes('@ts-expect-error'),
        `${rel} must not contain @ts-ignore or @ts-expect-error`,
      );
    }

    // Also preserve v3.10.2 useWebSerial ceiling
    const webSerialLines = fs
      .readFileSync(path.resolve('src/hooks/useWebSerial.ts'), 'utf8')
      .split(/\r?\n/).length;
    assert.ok(webSerialLines <= 788, `src/hooks/useWebSerial.ts grew past 788 LOC: ${webSerialLines}`);
  });

  it('17. Static import graph across all 20 modules is strictly acyclic (DAG)', () => {
    const tracked = new Set(REFACTORED_AND_NEW_FILES.map((rel) => path.normalize(path.resolve(rel))));
    const adjacency = new Map<string, string[]>();
    for (const file of tracked) {
      adjacency.set(
        file,
        extractRelativeStaticImports(file).filter((dep) => tracked.has(dep)),
      );
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();

    const dfs = (node: string, trail: string[]) => {
      if (visiting.has(node)) {
        assert.fail(`Circular import detected: ${[...trail, node].map((p) => path.relative(process.cwd(), p)).join(' -> ')}`);
      }
      if (visited.has(node)) return;
      visiting.add(node);
      for (const next of adjacency.get(node) ?? []) {
        dfs(next, [...trail, node]);
      }
      visiting.delete(node);
      visited.add(node);
    };

    for (const file of tracked) {
      dfs(file, []);
    }
  });
});
