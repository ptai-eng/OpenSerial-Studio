import {
  ESP32_S3_VID,
  inspectLocalFirmwareBinary,
  isExpectedEsp32Chip,
  resolvePrebuiltTargetForChip,
  type ExpectedChipGuard,
  type FirmwareFamily,
  type FirmwareManifest,
  type FirmwareTarget,
  type FirmwareUsbVariant,
  type SupportedEspChip,
} from './firmwareManifest.ts';
import {
  createEspTerminalAdapter,
  fetchFirmwareManifest,
  formatHexOffset,
  getFlashErrorMessage,
  isFlashAbortError,
  preparePrebuiltParts,
  resolveFlashAcquirePlan,
  resolveFlashReleasePlan,
  sleepMs,
  throwIfFlashAborted,
  type FlashAcquireDecisionInput,
  type FlashExecutionResult,
  type FlashPhase,
  type FlashPortReleaseOptions,
  type FlashPortReleaseResult,
  type FlashProgress,
  type FlashReleaseDecisionInput,
  type ManifestLoadResult,
  type PreparedPart,
} from './espFlashManifestClient.ts';
import {
  createWebSerialClassicResetStrategy,
  pulseUartHardReset,
  type EsptoolLoaderAdapter,
  type EsptoolModuleFactory,
  type EsptoolTransportAdapter,
  type WebSerialPortLike,
  type WebSerialResetStrategyOptions,
} from './espFlashReset.ts';

export {
  createEspTerminalAdapter,
  createWebSerialClassicResetStrategy,
  fetchFirmwareManifest,
  preparePrebuiltParts,
  pulseUartHardReset,
  resolveFlashAcquirePlan,
  resolveFlashReleasePlan,
};

export type {
  EsptoolLoaderAdapter,
  EsptoolModuleFactory,
  EsptoolTransportAdapter,
  FlashAcquireDecisionInput,
  FlashExecutionResult,
  FlashPhase,
  FlashPortReleaseOptions,
  FlashPortReleaseResult,
  FlashProgress,
  FlashReleaseDecisionInput,
  ManifestLoadResult,
  PreparedPart,
  WebSerialPortLike,
  WebSerialResetStrategyOptions,
};

export interface FlashPrebuiltOptions {
  target: FirmwareTarget;
  port: WebSerialPortLike;
  uploadBaud?: number;
  eraseAll: boolean;
  reopenAfter: boolean;
  releasePortFromFlash: (options?: FlashPortReleaseOptions) => Promise<FlashPortReleaseResult>;
  onProgress: (progress: FlashProgress) => void;
  onLog: (line: string) => void;
  signal?: AbortSignal;
  loadEsptool?: EsptoolModuleFactory;
}

export interface FlashAutoDetectOptions {
  manifest: FirmwareManifest;
  family: FirmwareFamily;
  preferredUsbVariant?: FirmwareUsbVariant | 'auto';
  port: WebSerialPortLike;
  uploadBaud?: number;
  eraseAll: boolean;
  reopenAfter: boolean;
  releasePortFromFlash: (options?: FlashPortReleaseOptions) => Promise<FlashPortReleaseResult>;
  onProgress: (progress: FlashProgress) => void;
  onLog: (line: string) => void;
  signal?: AbortSignal;
  loadEsptool?: EsptoolModuleFactory;
}

export interface FlashLocalBinaryOptions {
  fileName: string;
  bytes: Uint8Array;
  offset: number;
  expectedChip?: ExpectedChipGuard;
  port: WebSerialPortLike;
  uploadBaud?: number;
  eraseAll: boolean;
  reopenAfter: boolean;
  releasePortFromFlash: (options?: FlashPortReleaseOptions) => Promise<FlashPortReleaseResult>;
  onProgress: (progress: FlashProgress) => void;
  onLog: (line: string) => void;
  signal?: AbortSignal;
  loadEsptool?: EsptoolModuleFactory;
}

const BOOT_READINESS_DELAY_MS = 1200;

const defaultLoadEsptool: EsptoolModuleFactory = () => import('esptool-js');

async function runEsptoolFlashCore(params: {
  parts?: PreparedPart[];
  resolvePartsAfterDetect?: (detectedChip: string) => Promise<{
    parts: PreparedPart[];
    target?: FirmwareTarget;
    resolvedChip?: SupportedEspChip;
  }>;
  expectedChip?: ExpectedChipGuard;
  port: WebSerialPortLike;
  uploadBaud?: number;
  eraseAll: boolean;
  reopenAfter: boolean;
  releasePortFromFlash: (options?: FlashPortReleaseOptions) => Promise<FlashPortReleaseResult>;
  onProgress: (progress: FlashProgress) => void;
  onLog: (line: string) => void;
  signal?: AbortSignal;
  loadEsptool?: EsptoolModuleFactory;
}): Promise<FlashExecutionResult> {
  const {
    expectedChip = 'ANY',
    port,
    uploadBaud = 921600,
    eraseAll,
    reopenAfter,
    releasePortFromFlash,
    onProgress,
    onLog,
    signal,
    loadEsptool = defaultLoadEsptool,
  } = params;

  let activeParts = params.parts ?? [];
  let totalParts = Math.max(1, activeParts.length);

  const rawInfo = typeof port.getInfo === 'function' ? port.getInfo() : undefined;
  const isNativeUsb = rawInfo?.usbVendorId === ESP32_S3_VID;
  // On Native USB-Serial/JTAG (0x303A), keep romBaudrate === baudrate to avoid port reopen disturbance.
  const effectiveUploadBaud = isNativeUsb ? 115200 : uploadBaud;

  let transport: EsptoolTransportAdapter | null = null;
  let released = false;
  let abortListener: (() => void) | null = null;
  const terminalHandle = createEspTerminalAdapter(onLog);

  const detachAbortListener = () => {
    if (signal && abortListener) {
      signal.removeEventListener('abort', abortListener);
      abortListener = null;
    }
  };

  try {
    throwIfFlashAborted(signal);

    onProgress({
      phase: 'connecting',
      overallPct: 5,
      partIndex: 0,
      partCount: totalParts,
      partLabel:
        expectedChip === 'ANY'
          ? params.resolvePartsAfterDetect
            ? 'Auto-Detect ESP ROM'
            : 'ESP ROM'
          : `${expectedChip} ROM`,
      message:
        expectedChip === 'ANY'
          ? 'Loading Web Flasher engine & auto-detecting ESP chip...'
          : `Loading Web Flasher engine & syncing ${expectedChip} ROM bootloader...`,
    });

    const { ESPLoader, Transport } = await loadEsptool();
    throwIfFlashAborted(signal);

    if (port.readable || port.writable) {
      await port.close?.().catch(() => {});
    }

    transport = new Transport(port, false);
    if (signal) {
      const activeTransport = transport;
      abortListener = () => {
        void activeTransport.disconnect().catch(() => {});
      };
      signal.addEventListener('abort', abortListener, { once: true });
    }

    const loader = new ESPLoader({
      transport,
      baudrate: effectiveUploadBaud,
      romBaudrate: 115200,
      terminal: terminalHandle.terminal,
      debugLogging: true,
      resetConstructors: {
        classicReset: (activeTransport, resetDelay) =>
          createWebSerialClassicResetStrategy(activeTransport, resetDelay),
      },
    });

    onLog(
      `[connect] Syncing chip (USB=${isNativeUsb ? 'Native 0x303A' : 'UART'}, baud=${effectiveUploadBaud})...`,
    );
    const detectedChip = await loader.main('default_reset');
    // Stop allowing signal-triggered transport disconnects before chip checks / flash mutation
    detachAbortListener();
    throwIfFlashAborted(signal);
    onLog(`[chip] Detected target: ${detectedChip}`);

    if (!isExpectedEsp32Chip(detectedChip, expectedChip)) {
      const expectedLabel =
        expectedChip === 'ANY' ? 'an Espressif ESP32 / ESP8266 device' : expectedChip;
      throw new Error(
        `Chip safety check failed: expected ${expectedLabel}, detected "${detectedChip || 'unknown'}". Flash aborted without modifying device.`,
      );
    }

    let resolvedChip: SupportedEspChip | undefined;
    let resolvedTargetId: string | undefined;
    if (params.resolvePartsAfterDetect) {
      const resolved = await params.resolvePartsAfterDetect(detectedChip);
      activeParts = resolved.parts;
      resolvedChip = resolved.resolvedChip;
      resolvedTargetId = resolved.target?.id;
      totalParts = Math.max(1, activeParts.length);
      throwIfFlashAborted(signal);
    }

    if (activeParts.length === 0) {
      throw new Error('No firmware segments prepared to flash.');
    }

    const totalBytesAllParts = Math.max(
      1,
      activeParts.reduce((acc, p) => acc + p.data.byteLength, 0),
    );
    const cumulativeOffsets: number[] = [];
    let runningTotal = 0;
    for (const p of activeParts) {
      cumulativeOffsets.push(runningTotal);
      runningTotal += p.data.byteLength;
    }

    if (eraseAll) {
      throwIfFlashAborted(signal);
      onProgress({
        phase: 'erasing',
        overallPct: 10,
        partIndex: 0,
        partCount: totalParts,
        partLabel: 'Full Flash Erase',
        message: 'Erasing entire SPI flash (including NVS at 0x9000)...',
      });
      onLog('[erase] Clean install requested: erasing flash before writing...');
      if (loader.IS_STUB) {
        await loader.eraseFlash();
      }
    } else {
      throwIfFlashAborted(signal);
    }

    onProgress({
      phase: 'writing',
      overallPct: 12,
      partIndex: 1,
      partCount: totalParts,
      partLabel: activeParts[0].label,
      message: `Writing ${totalParts} image segment${totalParts > 1 ? 's' : ''} to flash...`,
    });

    await loader.writeFlash({
      fileArray: activeParts.map((p) => ({
        data: p.data,
        address: p.offset,
      })),
      flashSize: 'keep',
      flashMode: 'keep',
      flashFreq: 'keep',
      // Full chip erase already executed above so erasing progress remains visible
      eraseAll: false,
      compress: true,
      reportProgress: (fileIndex, written, total) => {
        const part = activeParts[fileIndex];
        const partBase = cumulativeOffsets[fileIndex] ?? 0;
        const partSpan = part?.data.byteLength ?? total;
        const ratio = total > 0 ? Math.min(1, written / total) : 1;
        const overallRatio = Math.min(1, (partBase + ratio * partSpan) / totalBytesAllParts);
        const pct = Math.min(97, Math.max(12, Math.round(12 + overallRatio * 85)));
        onProgress({
          phase: 'writing',
          overallPct: pct,
          partIndex: fileIndex + 1,
          partCount: totalParts,
          partLabel: part?.label ?? `Part ${fileIndex + 1}`,
          message: `Flashing ${part?.label ?? `part ${fileIndex + 1}`} (${Math.round(ratio * 100)}%)...`,
        });
      },
    });

    onProgress({
      phase: 'resetting',
      overallPct: 98,
      partIndex: totalParts,
      partCount: totalParts,
      partLabel: 'RTS Reset',
      message: 'Resetting ESP device out of bootloader & waiting for app boot...',
    });
    onLog('[reset] Triggering hard reset (RTS/EN) to boot flashed firmware...');
    await loader.after('hard_reset').catch(() => {});
    if (!isNativeUsb) {
      await pulseUartHardReset(transport).catch(() => {});
    }
    await transport.disconnect().catch(() => {});
    transport = null;

    await sleepMs(BOOT_READINESS_DELAY_MS);

    let reconnected = false;
    let needsUserReconnect = false;
    if (reopenAfter) {
      onProgress({
        phase: 'reconnecting',
        overallPct: 99,
        partIndex: totalParts,
        partCount: totalParts,
        partLabel: 'Web Serial',
        message: 'Re-acquiring Web Serial port at 115200 bps...',
      });
      const releaseResult = await releasePortFromFlash({
        reopen: true,
        reconnectBaud: 115200,
      });
      released = true;
      reconnected = releaseResult.reconnected;
      needsUserReconnect = releaseResult.needsUserReconnect;
    } else {
      await releasePortFromFlash({ reopen: false });
      released = true;
    }

    terminalHandle.flush();
    onLog(
      reconnected
        ? '[ready] Firmware flashed and Web Serial reconnected at 115200 bps.'
        : needsUserReconnect
          ? '[ready] Firmware flashed! Click "Reconnect & Provision Wi-Fi" to re-open the USB CDC port.'
          : '[ready] Firmware flashed successfully.',
    );
    onProgress({
      phase: 'done',
      overallPct: 100,
      partIndex: totalParts,
      partCount: totalParts,
      partLabel: 'Complete',
      message: reconnected
        ? 'Flashed & reconnected at 115200 bps.'
        : 'Flashed successfully.',
    });

    return {
      ok: true,
      chipName: detectedChip,
      resolvedChip,
      resolvedTargetId,
      reconnected,
      needsUserReconnect,
    };
  } catch (err) {
    detachAbortListener();
    terminalHandle.flush();
    if (signal?.aborted || isFlashAbortError(err)) {
      const abortMessage = 'Flash cancelled before writing to flash.';
      onLog(`[warn] ${abortMessage}`);
      onProgress({
        phase: 'idle',
        overallPct: 0,
        partIndex: 0,
        partCount: totalParts,
        partLabel: 'Cancelled',
        message: abortMessage,
      });
      return {
        ok: false,
        aborted: true,
        reconnected: false,
        needsUserReconnect: false,
        error: abortMessage,
      };
    }

    const message = getFlashErrorMessage(err);
    const diagnostics = terminalHandle.getDiagnostics();
    for (const diagLine of diagnostics.slice(-12)) {
      onLog(`[diag] ${diagLine}`);
    }
    onLog(`[error] ${message}`);
    if (/Failed to connect/i.test(message)) {
      onLog(
        '[hint] If auto-reset did not trigger download mode, hold BOOT, press & release RST once (keeping BOOT held), release BOOT, then click Flash again (or lower Baud to 460800 / 115200).',
      );
    }
    onProgress({
      phase: 'error',
      overallPct: 0,
      partIndex: 0,
      partCount: totalParts,
      partLabel: 'Failed',
      message,
    });
    return {
      ok: false,
      reconnected: false,
      needsUserReconnect: false,
      error: message,
    };
  } finally {
    detachAbortListener();
    if (transport) {
      await transport.disconnect().catch(() => {});
    }
    if (!released) {
      await releasePortFromFlash({ reopen: false }).catch(() => {});
    }
  }
}

export async function flashPrebuiltTarget(
  options: FlashPrebuiltOptions,
): Promise<FlashExecutionResult> {
  const {
    target,
    port,
    uploadBaud,
    eraseAll,
    reopenAfter,
    releasePortFromFlash,
    onProgress,
    onLog,
    signal,
    loadEsptool,
  } = options;

  try {
    throwIfFlashAborted(signal);
    const parts = await preparePrebuiltParts(target, onProgress, onLog, signal);
    const result = await runEsptoolFlashCore({
      parts,
      expectedChip: target.chip,
      port,
      uploadBaud,
      eraseAll,
      reopenAfter,
      releasePortFromFlash,
      onProgress,
      onLog,
      signal,
      loadEsptool,
    });
    return result.ok ? { ...result, resolvedChip: target.chip, resolvedTargetId: target.id } : result;
  } catch (err) {
    if (signal?.aborted || isFlashAbortError(err)) {
      const abortMessage = 'Flash cancelled before writing to flash.';
      onLog(`[warn] ${abortMessage}`);
      onProgress({
        phase: 'idle',
        overallPct: 0,
        partIndex: 0,
        partCount: target.parts.length,
        partLabel: 'Cancelled',
        message: abortMessage,
      });
      await releasePortFromFlash({ reopen: false }).catch(() => {});
      return {
        ok: false,
        aborted: true,
        reconnected: false,
        needsUserReconnect: false,
        error: abortMessage,
      };
    }

    const message = getFlashErrorMessage(err);
    onLog(`[error] ${message}`);
    onProgress({
      phase: 'error',
      overallPct: 0,
      partIndex: 0,
      partCount: target.parts.length,
      partLabel: 'Verification Failed',
      message,
    });
    await releasePortFromFlash({ reopen: false }).catch(() => {});
    return {
      ok: false,
      reconnected: false,
      needsUserReconnect: false,
      error: message,
    };
  }
}

export async function flashAutoDetectPrebuilt(
  options: FlashAutoDetectOptions,
): Promise<FlashExecutionResult> {
  const {
    manifest,
    family,
    preferredUsbVariant = 'auto',
    port,
    uploadBaud,
    eraseAll,
    reopenAfter,
    releasePortFromFlash,
    onProgress,
    onLog,
    signal,
    loadEsptool,
  } = options;

  const rawInfo = typeof port.getInfo === 'function' ? port.getInfo() : undefined;
  const effectivePreferredUsb: FirmwareUsbVariant =
    preferredUsbVariant === 'auto'
      ? rawInfo?.usbVendorId === ESP32_S3_VID
        ? 'native_usb'
        : 'uart'
      : preferredUsbVariant;

  return await runEsptoolFlashCore({
    expectedChip: 'ANY',
    port,
    uploadBaud,
    eraseAll,
    reopenAfter,
    releasePortFromFlash,
    onProgress,
    onLog,
    signal,
    loadEsptool,
    resolvePartsAfterDetect: async (detectedChip) => {
      const match = resolvePrebuiltTargetForChip(
        manifest,
        family,
        detectedChip,
        effectivePreferredUsb,
      );
      if (!match.ok || !match.target) {
        throw new Error(
          match.error ||
            `No prebuilt firmware matched detected chip "${detectedChip || 'unknown'}".`,
        );
      }
      onLog(
        `[auto-detect] Matched ${match.detectedChip} -> "${match.target.id}" (${match.target.usbVariant}${match.usedFallbackUsbVariant ? ', UART fallback' : ''})`,
      );
      const parts = await preparePrebuiltParts(match.target, onProgress, onLog, signal);
      return {
        parts,
        target: match.target,
        resolvedChip: match.detectedChip ?? undefined,
      };
    },
  });
}

export async function flashLocalBinaryFile(
  options: FlashLocalBinaryOptions,
): Promise<FlashExecutionResult> {
  const {
    fileName,
    bytes,
    offset,
    expectedChip = 'ANY',
    port,
    uploadBaud,
    eraseAll,
    reopenAfter,
    releasePortFromFlash,
    onProgress,
    onLog,
    signal,
    loadEsptool,
  } = options;

  const inspection = inspectLocalFirmwareBinary(bytes, fileName, offset, expectedChip);
  if (!inspection.valid) {
    const message = inspection.error || 'Invalid local ESP firmware binary.';
    onLog(`[error] ${message}`);
    onProgress({
      phase: 'error',
      overallPct: 0,
      partIndex: 0,
      partCount: 1,
      partLabel: fileName,
      message,
    });
    await releasePortFromFlash({ reopen: false }).catch(() => {});
    return {
      ok: false,
      reconnected: false,
      needsUserReconnect: false,
      error: message,
    };
  }

  for (const warn of inspection.warnings) {
    onLog(`[warn] ${warn}`);
  }

  return await runEsptoolFlashCore({
    parts: [
      {
        offset,
        data: bytes,
        label: `${formatHexOffset(offset)} (${fileName})`,
      },
    ],
    expectedChip,
    port,
    uploadBaud,
    eraseAll,
    reopenAfter,
    releasePortFromFlash,
    onProgress,
    onLog,
    signal,
    loadEsptool,
  });
}
