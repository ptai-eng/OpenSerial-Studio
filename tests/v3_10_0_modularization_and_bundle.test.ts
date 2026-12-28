import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  executeFlashJob,
  formatByteSize,
  resolveMicroPythonScript,
  resolvePrebuiltSelection,
  type FlashExecutorDeps,
} from '../src/features/flasher/flashExecutor.ts';
import type { FirmwareManifest, FirmwareTarget } from '../src/lib/firmwareManifest.ts';
import type { WebSerialPortLike } from '../src/lib/espFlasher.ts';

const MOCK_PORT = {} as WebSerialPortLike;
const noop = () => {};
const noopRelease = async () => ({ ok: true, reconnected: false, needsUserReconnect: false });

function makeTarget(overrides: Partial<FirmwareTarget>): FirmwareTarget {
  return {
    id: overrides.id ?? 'all-in-one-esp32s3-uart',
    family: overrides.family ?? 'all_in_one',
    usbVariant: overrides.usbVariant ?? 'uart',
    name: overrides.name ?? 'All-in-One ESP32-S3 (UART)',
    chip: overrides.chip ?? 'ESP32-S3',
    baudRate: 115200,
    flashMode: 'dio',
    flashFreq: '80m',
    flashSize: '8M',
    caps: ['telemetry'],
    notes: '',
    parts: [],
    ...overrides,
  } as FirmwareTarget;
}

function makeManifest(): FirmwareManifest {
  return {
    schemaVersion: 1,
    generatedAt: '2026-12-28T00:00:00.000Z',
    version: '3.9.3',
    targets: [
      makeTarget({ id: 'aio-s3-uart', family: 'all_in_one', chip: 'ESP32-S3', usbVariant: 'uart' }),
      makeTarget({
        id: 'aio-s3-native',
        family: 'all_in_one',
        chip: 'ESP32-S3',
        usbVariant: 'native_usb',
      }),
      makeTarget({ id: 'aio-c3-uart', family: 'all_in_one', chip: 'ESP32-C3', usbVariant: 'uart' }),
      makeTarget({ id: 'rf-s3-uart', family: 'rf_lab', chip: 'ESP32-S3', usbVariant: 'uart' }),
    ],
  } as FirmwareManifest;
}

describe('v3.10.0 Wave 1B: flashExecutor unit tests & structural invariants', () => {
  it('1. formatByteSize formats boundary byte sizes cleanly', () => {
    assert.equal(formatByteSize(0), '0 B');
    assert.equal(formatByteSize(1023), '1023 B');
    assert.equal(formatByteSize(1024), '1.0 KiB');
    assert.equal(formatByteSize(1024 * 1024), '1.00 MiB');
  });

  it('2. resolvePrebuiltSelection handles family filtering, AUTO vs explicit chip, and USB variant', () => {
    const manifest = makeManifest();

    const autoSel = resolvePrebuiltSelection(manifest, 'all_in_one', 'AUTO', 'uart');
    assert.equal(autoSel.familyTargets.length, 3);
    assert.deepEqual(autoSel.availableChipsForFamily, ['ESP32-S3', 'ESP32-C3']);
    assert.equal(autoSel.allInOneChipCount, 2);
    assert.equal(autoSel.hasNativeUsbForSelection, true);
    assert.equal(autoSel.activeTarget, null);
    assert.equal(autoSel.canFlashPrebuilt, true);

    const s3Native = resolvePrebuiltSelection(manifest, 'all_in_one', 'ESP32-S3', 'native_usb');
    assert.equal(s3Native.activeTarget?.id, 'aio-s3-native');
    assert.equal(s3Native.hasNativeUsbForSelection, true);
    assert.equal(s3Native.canFlashPrebuilt, true);

    const c3Fallback = resolvePrebuiltSelection(manifest, 'all_in_one', 'ESP32-C3', 'native_usb');
    assert.equal(c3Fallback.activeTarget?.id, 'aio-c3-uart');
    assert.equal(c3Fallback.hasNativeUsbForSelection, false);

    const emptySel = resolvePrebuiltSelection(manifest, 'virtual_shield', 'AUTO', 'uart');
    assert.equal(emptySel.familyTargets.length, 0);
    assert.equal(emptySel.canFlashPrebuilt, false);
  });

  it('3. resolveMicroPythonScript resolves presets and passes through custom source', () => {
    const aio = resolveMicroPythonScript('all_in_one', 'ignored');
    assert.ok(aio.includes('os_studio') && aio.includes('select.poll()'));

    const shield = resolveMicroPythonScript('virtual_shield', 'ignored');
    assert.ok(shield.includes('vs_in') || shield.includes('virtual_shield') || shield.length > 100);

    const telemetry = resolveMicroPythonScript('telemetry', 'ignored');
    assert.ok(telemetry.includes('Signal_V') && telemetry.includes('Temp_C'));

    const custom = resolveMicroPythonScript('custom', 'print("hello")');
    assert.equal(custom, 'print("hello")');
  });

  it('4. executeFlashJob handles cancelled port selection with idle progress and no toast', async () => {
    const calls: string[] = [];
    const progressMessages: string[] = [];
    const mockDeps: FlashExecutorDeps = {
      deployMicroPythonScript: async () => {
        calls.push('mpy');
        return { ok: true, needsUserReconnect: false };
      },
      flashAvrHexImage: async () => {
        calls.push('avr');
        return { ok: true, needsUserReconnect: false };
      },
      flashAutoDetectPrebuilt: async () => {
        calls.push('auto');
        return { ok: true, reconnected: false, needsUserReconnect: false };
      },
      flashPrebuiltTarget: async () => {
        calls.push('prebuilt');
        return { ok: true, reconnected: false, needsUserReconnect: false };
      },
      flashLocalBinaryFile: async () => {
        calls.push('local');
        return { ok: true, reconnected: false, needsUserReconnect: false };
      },
    };

    const outcome = await executeFlashJob(
      {
        sourceTab: 'prebuilt',
        manifest: makeManifest(),
        family: 'all_in_one',
        selectedChip: 'AUTO',
        usbVariant: 'uart',
        variantTouched: false,
        activeTarget: null,
        uploadBaud: 460800,
        eraseAll: false,
        reopenAfter: true,
        acquirePortForFlash: async () => null,
        releasePortFromFlash: noopRelease,
        onProgress: (p) => progressMessages.push(`${p.phase}:${p.message}`),
        onLog: noop,
      },
      mockDeps,
    );

    assert.equal(outcome.ok, false);
    assert.equal(outcome.cancelled, true);
    assert.equal(outcome.toast, undefined);
    assert.deepEqual(calls, []);
    assert.deepEqual(progressMessages, ['idle:Port selection cancelled.']);
  });

  it('5. executeFlashJob handles pre-write AbortController abort cleanly with no toast', async () => {
    const calls: string[] = [];
    const ac = new AbortController();
    ac.abort();

    const preAborted = await executeFlashJob(
      {
        sourceTab: 'local',
        localFileName: 'fw.bin',
        localFileBytes: new Uint8Array([0xe9]),
        localOffsetNum: 0x10000,
        localChipGuard: 'ANY',
        uploadBaud: 460800,
        eraseAll: false,
        reopenAfter: false,
        acquirePortForFlash: async () => {
          calls.push('acquire');
          return { port: MOCK_PORT };
        },
        releasePortFromFlash: noopRelease,
        onProgress: noop,
        onLog: noop,
        signal: ac.signal,
      },
      {
        flashLocalBinaryFile: async () => {
          calls.push('local');
          return { ok: true, reconnected: false, needsUserReconnect: false };
        },
      },
    );
    assert.equal(preAborted.ok, false);
    assert.equal(preAborted.aborted, true);
    assert.equal(preAborted.toast, undefined);
    assert.deepEqual(calls, []);

    const midCalls: string[] = [];
    const midAc = new AbortController();
    const midAborted = await executeFlashJob(
      {
        sourceTab: 'avr',
        avrHexText: ':00000001FF',
        avrBoardId: 'uno',
        avrVerifyAfterWrite: true,
        reopenAfter: false,
        acquirePortForFlash: async () => {
          midAc.abort();
          return { port: MOCK_PORT };
        },
        releasePortFromFlash: noopRelease,
        onProgress: noop,
        onLog: noop,
        signal: midAc.signal,
      },
      {
        flashAvrHexImage: async () => {
          midCalls.push('avr');
          return { ok: true, needsUserReconnect: false };
        },
      },
    );
    assert.equal(midAborted.ok, false);
    assert.equal(midAborted.aborted, true);
    assert.equal(midAborted.toast, undefined);
    assert.deepEqual(midCalls, []);
  });

  it('6. executeFlashJob dispatches all 4 protocols with chip badge, reconnect flag, and toast outcomes', async () => {
    const manifest = makeManifest();
    const s3Target = manifest.targets[0]!;
    const calls: string[] = [];

    const deps: FlashExecutorDeps = {
      deployMicroPythonScript: async () => {
        calls.push('micropython');
        return { ok: true, platformInfo: 'RP2040', needsUserReconnect: true };
      },
      flashAvrHexImage: async () => {
        calls.push('avr');
        return { ok: true, chipName: 'ATmega328P', needsUserReconnect: false };
      },
      flashAutoDetectPrebuilt: async () => {
        calls.push('auto');
        return { ok: true, reconnected: false, resolvedChip: 'ESP32-S3', needsUserReconnect: true };
      },
      flashPrebuiltTarget: async () => {
        calls.push('prebuilt');
        return {
          ok: false,
          reconnected: false,
          error: 'Stub write timeout',
          needsUserReconnect: true,
        };
      },
      flashLocalBinaryFile: async () => {
        calls.push('local');
        return { ok: true, reconnected: false, chipName: 'ESP32-C3', needsUserReconnect: false };
      },
    };

    const mpy = await executeFlashJob(
      {
        sourceTab: 'micropython',
        mpyScriptText: 'print(1)',
        mpyTargetFileName: 'main.py',
        mpyBaud: 115200,
        mpySoftReboot: true,
        mpyVerifyCrc: true,
        reopenAfter: true,
        acquirePortForFlash: async () => ({ port: MOCK_PORT }),
        releasePortFromFlash: noopRelease,
        onProgress: noop,
        onLog: noop,
      },
      deps,
    );
    assert.equal(mpy.ok, true);
    assert.equal(mpy.detectedChipBadge, 'RP2040');
    assert.equal(mpy.needsUserReconnect, true);
    assert.equal(mpy.toast?.variant, 'ok');
    assert.equal(mpy.toast?.title, 'MicroPython script deployed');

    const avr = await executeFlashJob(
      {
        sourceTab: 'avr',
        avrHexText: ':00000001FF',
        avrBoardId: 'uno',
        avrVerifyAfterWrite: true,
        reopenAfter: true,
        acquirePortForFlash: async () => ({ port: MOCK_PORT }),
        releasePortFromFlash: noopRelease,
        onProgress: noop,
        onLog: noop,
      },
      deps,
    );
    assert.equal(avr.ok, true);
    assert.equal(avr.detectedChipBadge, 'ATmega328P');
    assert.equal(avr.needsUserReconnect, false);
    assert.equal(avr.toast?.variant, 'ok');
    assert.equal(avr.toast?.title, 'AVR firmware flashed');

    const prebuiltAuto = await executeFlashJob(
      {
        sourceTab: 'prebuilt',
        manifest,
        family: 'all_in_one',
        selectedChip: 'AUTO',
        usbVariant: 'uart',
        variantTouched: false,
        activeTarget: null,
        uploadBaud: 460800,
        eraseAll: false,
        reopenAfter: true,
        acquirePortForFlash: async () => ({ port: MOCK_PORT }),
        releasePortFromFlash: noopRelease,
        onProgress: noop,
        onLog: noop,
      },
      deps,
    );
    assert.equal(prebuiltAuto.ok, true);
    assert.equal(prebuiltAuto.detectedChipBadge, 'ESP32-S3');
    assert.equal(prebuiltAuto.needsUserReconnect, true);
    assert.equal(prebuiltAuto.toast?.variant, 'ok');

    const prebuiltErr = await executeFlashJob(
      {
        sourceTab: 'prebuilt',
        manifest,
        family: 'all_in_one',
        selectedChip: 'ESP32-S3',
        usbVariant: 'uart',
        variantTouched: true,
        activeTarget: s3Target,
        uploadBaud: 460800,
        eraseAll: false,
        reopenAfter: true,
        acquirePortForFlash: async () => ({ port: MOCK_PORT }),
        releasePortFromFlash: noopRelease,
        onProgress: noop,
        onLog: noop,
      },
      deps,
    );
    assert.equal(prebuiltErr.ok, false);
    assert.equal(prebuiltErr.error, 'Stub write timeout');
    assert.equal(prebuiltErr.toast?.variant, 'error');
    assert.equal(prebuiltErr.toast?.title, 'ESP flash failed');

    const local = await executeFlashJob(
      {
        sourceTab: 'local',
        localFileName: 'fw.bin',
        localFileBytes: new Uint8Array([0xe9]),
        localOffsetNum: 0x10000,
        localChipGuard: 'ANY',
        uploadBaud: 460800,
        eraseAll: false,
        reopenAfter: false,
        acquirePortForFlash: async () => ({ port: MOCK_PORT }),
        releasePortFromFlash: noopRelease,
        onProgress: noop,
        onLog: noop,
      },
      deps,
    );
    assert.equal(local.ok, true);
    assert.equal(local.detectedChipBadge, 'ESP32-C3');
    assert.equal(local.toast?.variant, 'ok');
    assert.deepEqual(calls, ['micropython', 'avr', 'auto', 'prebuilt', 'local']);
  });

  it('7. Modularized UI roots stay strictly below the 800 LOC ceiling', () => {
    const targets = [
      'src/App.tsx',
      'src/features/flasher/WebFlasherPanel.tsx',
      'src/features/wireless/RfBenchPanel.tsx',
      'src/features/wireless/WirelessTab.tsx',
    ];
    for (const rel of targets) {
      const content = fs.readFileSync(path.resolve(rel), 'utf8');
      const lines = content.split(/\r?\n/).length;
      assert.ok(lines < 800, `${rel} must be < 800 LOC, got ${lines}`);
    }
  });

  it('8. Hook & session-effect ordering preserves watchdog-before-replay and callback-before-readLoop invariants', () => {
    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    const diagCallIdx = appSrc.indexOf('useSerialDiagnostics(');
    const pipeCallIdx = appSrc.indexOf('useSerialPipeline(');
    assert.ok(
      diagCallIdx > 0 && pipeCallIdx > diagCallIdx,
      'useSerialDiagnostics must be called BEFORE useSerialPipeline in App.tsx',
    );

    const pipeSrc = fs.readFileSync(path.resolve('src/app/useSerialPipeline.ts'), 'utf8');
    const regIdx = pipeSrc.indexOf('registerCallbacks(');
    const readIdx = pipeSrc.indexOf('readLoop(');
    assert.ok(
      regIdx > 0 && readIdx > regIdx,
      'registerCallbacks must precede readLoop in useSerialPipeline.ts',
    );

    const effectMarker = '// Session transition & disconnect reset effect';
    const markerIdx = pipeSrc.indexOf(effectMarker);
    assert.ok(markerIdx >= 0, 'Session transition effect marker must exist');
    const effectBodyStart = pipeSrc.indexOf('useEffect(() => {', markerIdx) + 'useEffect(() => {'.length;
    const firstStatement = pipeSrc.slice(effectBodyStart).trimStart();
    assert.ok(
      firstStatement.startsWith('sinkRef.current.resetSessionState();'),
      'sinkRef.current.resetSessionState() must be the unconditional first statement of the session useEffect',
    );
    const trackerIdx = pipeSrc.indexOf('stepSessionResetTracker(', effectBodyStart);
    const replayIdx = pipeSrc.indexOf('consumePendingReplayBytes()', effectBodyStart);
    const resetIdx = pipeSrc.indexOf('sinkRef.current.resetSessionState();', effectBodyStart);
    assert.ok(resetIdx > 0 && trackerIdx > resetIdx && replayIdx > trackerIdx);
  });

  it('9. Lazy-load seams keep modals, non-default tabs, ChartWidget, and RfBenchPanel out of static entry imports', () => {
    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    const forbiddenStaticInApp = [
      "from './components/widgets/CodeGeneratorModal'",
      "from './components/widgets/SettingsModal'",
      "from './features/wireless/WirelessTab'",
      "from './features/shield/VirtualShieldTab'",
      "from './features/framebuffer/FramebufferTab'",
      "from './features/console/ConsoleTab'",
      "from './features/controls/ControlsTab'",
    ];
    for (const stmt of forbiddenStaticInApp) {
      assert.ok(!appSrc.includes(stmt), `App.tsx must lazy-load instead of static ${stmt}`);
    }
    assert.ok(appSrc.includes('visitedTabsRef'));

    const telemetrySrc = fs.readFileSync(
      path.resolve('src/features/telemetry/TelemetryTab.tsx'),
      'utf8',
    );
    assert.ok(!telemetrySrc.includes("from '../../components/widgets/ChartWidget'"));
    assert.ok(telemetrySrc.includes("import('../../components/widgets/ChartWidget')"));

    const wirelessSrc = fs.readFileSync(
      path.resolve('src/features/wireless/WirelessTab.tsx'),
      'utf8',
    );
    assert.ok(!wirelessSrc.includes("from './RfBenchPanel'"));
    assert.ok(wirelessSrc.includes("import('./RfBenchPanel')"));

    const flashExecSrc = fs.readFileSync(
      path.resolve('src/features/flasher/flashExecutor.ts'),
      'utf8',
    );
    assert.ok(!flashExecSrc.includes('lib/codegen/index.ts'));
    assert.ok(flashExecSrc.includes('lib/codegen/micropythonAllInOne.ts'));
  });

  it('10. vite.config.ts configures Rolldown codeSplitting priority without forced codegen group and preserves PWA safety', () => {
    const viteCfg = fs.readFileSync(path.resolve('vite.config.ts'), 'utf8');
    assert.ok(viteCfg.includes('rolldownOptions'));
    assert.ok(viteCfg.includes('codeSplitting'));
    assert.ok(viteCfg.includes('groups:'));
    assert.ok(!viteCfg.includes("name: 'codegen'"));
    assert.ok(!viteCfg.includes('manualChunks'));

    const reactMatch = viteCfg.match(/name:\s*'vendor-react'[\s\S]*?priority:\s*(\d+)/);
    const rechartsMatch = viteCfg.match(/name:\s*'vendor-recharts'[\s\S]*?priority:\s*(\d+)/);
    assert.ok(reactMatch && rechartsMatch, 'vendor-react and vendor-recharts groups must define priorities');
    assert.ok(
      Number(reactMatch[1]) > Number(rechartsMatch[1]),
      'vendor-react priority must exceed vendor-recharts to prevent clsx leakage into entry',
    );

    assert.ok(viteCfg.includes("registerType: 'prompt'"));
    assert.ok(viteCfg.includes('injectRegister: false'));
    assert.ok(viteCfg.includes("globIgnores: ['**/firmware/**']"));
  });
});
