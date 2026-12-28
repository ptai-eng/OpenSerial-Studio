import { generateMicroPythonAllInOneCode } from '../../lib/codegen/micropythonAllInOne.ts';
import { generateMicroPythonCode } from '../../lib/codegen/telemetry.ts';
import { generateVirtualShieldMicroPythonCode } from '../../lib/codegen/virtualShield.ts';
import {
  deployMicroPythonScript,
  type DeployMicroPythonOptions,
  type MicroPythonPresetId,
} from '../../lib/microPythonDeployer.ts';
import {
  flashAvrHexImage,
  getAvrBoardProfile,
  type AvrBoardId,
  type FlashAvrHexOptions,
} from '../../lib/avrStk500Flasher.ts';
import {
  SUPPORTED_ESP_CHIPS,
  type ExpectedChipGuard,
  type FirmwareFamily,
  type FirmwareManifest,
  type FirmwareTarget,
  type FirmwareUsbVariant,
  type SupportedEspChip,
} from '../../lib/firmwareManifest.ts';
import {
  flashAutoDetectPrebuilt,
  flashLocalBinaryFile,
  flashPrebuiltTarget,
  type FlashAutoDetectOptions,
  type FlashExecutionResult,
  type FlashLocalBinaryOptions,
  type FlashPortReleaseOptions,
  type FlashPortReleaseResult,
  type FlashPrebuiltOptions,
  type FlashProgress,
  type WebSerialPortLike,
} from '../../lib/espFlasher.ts';
import type { ToastVariant } from '../../lib/toastQueue.ts';

export type FlashJobSourceTab = 'prebuilt' | 'local' | 'micropython' | 'avr';

export const INITIAL_PROGRESS: FlashProgress = {
  phase: 'idle',
  overallPct: 0,
  partIndex: 0,
  partCount: 0,
  partLabel: '',
  message: 'Select firmware & click Flash Firmware.',
};

export function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} B`;
}

export interface PrebuiltSelectionState {
  familyTargets: FirmwareTarget[];
  availableChipsForFamily: SupportedEspChip[];
  allInOneChipCount: number;
  hasNativeUsbForSelection: boolean;
  activeTarget: FirmwareTarget | null;
  canFlashPrebuilt: boolean;
}

export function resolvePrebuiltSelection(
  manifest: FirmwareManifest | null,
  family: FirmwareFamily,
  selectedChip: 'AUTO' | SupportedEspChip,
  usbVariant: FirmwareUsbVariant,
): PrebuiltSelectionState {
  const familyTargets = manifest
    ? manifest.targets.filter((t) => t.family === family)
    : [];

  const seen = new Set<SupportedEspChip>();
  for (const t of familyTargets) {
    seen.add(t.chip);
  }
  const availableChipsForFamily = SUPPORTED_ESP_CHIPS.filter((c) => seen.has(c));

  const allInOneChipCount = manifest
    ? new Set(manifest.targets.filter((t) => t.family === 'all_in_one').map((t) => t.chip)).size
    : 0;

  const hasNativeUsbForSelection =
    selectedChip === 'AUTO'
      ? familyTargets.some((t) => t.usbVariant === 'native_usb')
      : familyTargets.some(
          (t) => t.chip === selectedChip && t.usbVariant === 'native_usb',
        );

  const activeTarget: FirmwareTarget | null =
    !manifest || selectedChip === 'AUTO'
      ? null
      : (manifest.targets.find(
          (t) => t.family === family && t.chip === selectedChip && t.usbVariant === usbVariant,
        ) ??
        manifest.targets.find((t) => t.family === family && t.chip === selectedChip) ??
        null);

  const canFlashPrebuilt =
    Boolean(manifest && familyTargets.length > 0) &&
    (selectedChip === 'AUTO' || Boolean(activeTarget));

  return {
    familyTargets,
    availableChipsForFamily,
    allInOneChipCount,
    hasNativeUsbForSelection,
    activeTarget,
    canFlashPrebuilt,
  };
}

export function resolveMicroPythonScript(
  preset: MicroPythonPresetId,
  customText: string,
): string {
  if (preset === 'all_in_one') return generateMicroPythonAllInOneCode();
  if (preset === 'virtual_shield') return generateVirtualShieldMicroPythonCode();
  if (preset === 'telemetry') {
    return generateMicroPythonCode(
      ['Signal_V', 'Temp_C'],
      [
        { id: 'LED_1', type: 'button' },
        { id: 'PWM_1', type: 'slider' },
      ],
    );
  }
  return customText;
}

export interface FlashToastPayload {
  variant: ToastVariant;
  title: string;
  description?: string;
  key: 'flash-outcome';
}

export interface FlashJobOutcome {
  ok: boolean;
  cancelled?: boolean;
  aborted?: boolean;
  detectedChipBadge?: string;
  needsUserReconnect: boolean;
  error?: string;
  toast?: FlashToastPayload;
}

export interface FlashExecutorDeps {
  deployMicroPythonScript: (options: DeployMicroPythonOptions) => Promise<{
    ok: boolean;
    aborted?: boolean;
    chipName?: string;
    platformInfo?: string;
    needsUserReconnect: boolean;
    error?: string;
  }>;
  flashAvrHexImage: (options: FlashAvrHexOptions) => Promise<{
    ok: boolean;
    aborted?: boolean;
    chipName?: string;
    needsUserReconnect: boolean;
    error?: string;
  }>;
  flashAutoDetectPrebuilt: (options: FlashAutoDetectOptions) => Promise<FlashExecutionResult>;
  flashPrebuiltTarget: (options: FlashPrebuiltOptions) => Promise<FlashExecutionResult>;
  flashLocalBinaryFile: (options: FlashLocalBinaryOptions) => Promise<FlashExecutionResult>;
}

const DEFAULT_DEPS: FlashExecutorDeps = {
  deployMicroPythonScript,
  flashAvrHexImage,
  flashAutoDetectPrebuilt,
  flashPrebuiltTarget,
  flashLocalBinaryFile,
};

interface FlashJobCommon {
  reopenAfter: boolean;
  acquirePortForFlash: () => Promise<{ port: WebSerialPortLike } | null>;
  releasePortFromFlash: (options?: FlashPortReleaseOptions) => Promise<FlashPortReleaseResult>;
  onProgress: (progress: FlashProgress) => void;
  onLog: (line: string) => void;
  signal?: AbortSignal;
}

export type FlashJobInput = FlashJobCommon &
  (
    | {
        sourceTab: 'micropython';
        mpyScriptText: string;
        mpyTargetFileName: string;
        mpyBaud: number;
        mpySoftReboot: boolean;
        mpyVerifyCrc: boolean;
      }
    | {
        sourceTab: 'avr';
        avrHexText: string;
        avrHexFileName?: string;
        avrBoardId: AvrBoardId;
        avrVerifyAfterWrite: boolean;
      }
    | {
        sourceTab: 'prebuilt';
        manifest: FirmwareManifest | null;
        family: FirmwareFamily;
        selectedChip: 'AUTO' | SupportedEspChip;
        usbVariant: FirmwareUsbVariant;
        variantTouched: boolean;
        activeTarget: FirmwareTarget | null;
        uploadBaud: number;
        eraseAll: boolean;
      }
    | {
        sourceTab: 'local';
        localFileName: string;
        localFileBytes: Uint8Array;
        localOffsetNum: number;
        localChipGuard: ExpectedChipGuard;
        uploadBaud: number;
        eraseAll: boolean;
      }
  );

export async function executeFlashJob(
  input: FlashJobInput,
  deps: Partial<FlashExecutorDeps> = {},
): Promise<FlashJobOutcome> {
  if (input.signal?.aborted) {
    return { ok: false, aborted: true, needsUserReconnect: false };
  }

  const resolvedDeps: FlashExecutorDeps = { ...DEFAULT_DEPS, ...deps };
  const acquired = await input.acquirePortForFlash();
  if (!acquired) {
    input.onProgress({
      phase: 'idle',
      overallPct: 0,
      partIndex: 0,
      partCount: 0,
      partLabel: '',
      message: 'Port selection cancelled.',
    });
    return { ok: false, cancelled: true, needsUserReconnect: false };
  }

  if (input.signal?.aborted) {
    return { ok: false, aborted: true, needsUserReconnect: false };
  }

  if (input.sourceTab === 'micropython') {
    const result = await resolvedDeps.deployMicroPythonScript({
      scriptText: input.mpyScriptText,
      targetFileName: input.mpyTargetFileName,
      port: acquired.port,
      baudRate: input.mpyBaud,
      softReboot: input.mpySoftReboot,
      reopenAfter: input.reopenAfter,
      verifyCrc32: input.mpyVerifyCrc,
      releasePortFromFlash: input.releasePortFromFlash,
      onProgress: input.onProgress,
      onLog: input.onLog,
      signal: input.signal,
    });
    if (result.ok) {
      const targetLabel = result.platformInfo || result.chipName || 'MicroPython';
      return {
        ok: true,
        detectedChipBadge: targetLabel,
        needsUserReconnect: result.needsUserReconnect,
        toast: {
          variant: 'ok',
          title: 'MicroPython script deployed',
          description: `${input.mpyTargetFileName} written to ${targetLabel}.`,
          key: 'flash-outcome',
        },
      };
    }
    return {
      ok: false,
      aborted: result.aborted,
      needsUserReconnect: result.needsUserReconnect,
      error: result.error,
      toast: result.aborted
        ? undefined
        : {
            variant: 'error',
            title: 'MicroPython deploy failed',
            description: result.error || 'Could not deploy script over Raw REPL.',
            key: 'flash-outcome',
          },
    };
  }

  if (input.sourceTab === 'avr') {
    const result = await resolvedDeps.flashAvrHexImage({
      hexText: input.avrHexText,
      fileName: input.avrHexFileName || undefined,
      boardId: input.avrBoardId,
      port: acquired.port,
      verifyAfterWrite: input.avrVerifyAfterWrite,
      reopenAfter: input.reopenAfter,
      reconnectBaud: 115200,
      releasePortFromFlash: input.releasePortFromFlash,
      onProgress: input.onProgress,
      onLog: input.onLog,
      signal: input.signal,
    });
    if (result.ok) {
      const chipLabel = result.chipName || getAvrBoardProfile(input.avrBoardId).mcuName;
      return {
        ok: true,
        detectedChipBadge: chipLabel,
        needsUserReconnect: result.needsUserReconnect,
        toast: {
          variant: 'ok',
          title: 'AVR firmware flashed',
          description: `${chipLabel} programmed successfully.`,
          key: 'flash-outcome',
        },
      };
    }
    return {
      ok: false,
      aborted: result.aborted,
      needsUserReconnect: result.needsUserReconnect,
      error: result.error,
      toast: result.aborted
        ? undefined
        : {
            variant: 'error',
            title: 'AVR flash failed',
            description: result.error || 'STK500 flash error.',
            key: 'flash-outcome',
          },
    };
  }

  let result: FlashExecutionResult;
  if (input.sourceTab === 'prebuilt') {
    if (input.selectedChip === 'AUTO' && input.manifest) {
      result = await resolvedDeps.flashAutoDetectPrebuilt({
        manifest: input.manifest,
        family: input.family,
        preferredUsbVariant: input.variantTouched ? input.usbVariant : 'auto',
        port: acquired.port,
        uploadBaud: input.uploadBaud,
        eraseAll: input.eraseAll,
        reopenAfter: input.reopenAfter,
        releasePortFromFlash: input.releasePortFromFlash,
        onProgress: input.onProgress,
        onLog: input.onLog,
        signal: input.signal,
      });
    } else if (input.activeTarget) {
      result = await resolvedDeps.flashPrebuiltTarget({
        target: input.activeTarget,
        port: acquired.port,
        uploadBaud: input.uploadBaud,
        eraseAll: input.eraseAll,
        reopenAfter: input.reopenAfter,
        releasePortFromFlash: input.releasePortFromFlash,
        onProgress: input.onProgress,
        onLog: input.onLog,
        signal: input.signal,
      });
    } else {
      return {
        ok: false,
        needsUserReconnect: false,
        error: 'No matching prebuilt firmware target selected.',
      };
    }
  } else {
    result = await resolvedDeps.flashLocalBinaryFile({
      fileName: input.localFileName,
      bytes: input.localFileBytes,
      offset: input.localOffsetNum,
      expectedChip: input.localChipGuard,
      port: acquired.port,
      uploadBaud: input.uploadBaud,
      eraseAll: input.eraseAll,
      reopenAfter: input.reopenAfter,
      releasePortFromFlash: input.releasePortFromFlash,
      onProgress: input.onProgress,
      onLog: input.onLog,
      signal: input.signal,
    });
  }

  if (result.ok) {
    const chipLabel = result.resolvedChip ?? result.chipName ?? 'ESP board';
    return {
      ok: true,
      detectedChipBadge: result.resolvedChip ?? result.chipName,
      needsUserReconnect: result.needsUserReconnect,
      toast: {
        variant: 'ok',
        title: 'ESP firmware flashed',
        description: `${chipLabel} programmed successfully.`,
        key: 'flash-outcome',
      },
    };
  }

  return {
    ok: false,
    aborted: result.aborted,
    needsUserReconnect: result.needsUserReconnect,
    error: result.error,
    toast: result.aborted
      ? undefined
      : {
          variant: 'error',
          title: 'ESP flash failed',
          description: result.error || 'Unable to write firmware image.',
          key: 'flash-outcome',
        },
  };
}
