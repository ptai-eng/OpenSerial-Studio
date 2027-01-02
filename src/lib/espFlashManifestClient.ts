import type { IEspLoaderTerminal } from 'esptool-js';
import {
  validateFirmwareManifest,
  verifyFirmwarePartSha256,
  type FirmwareManifest,
  type FirmwareTarget,
  type SupportedEspChip,
} from './firmwareManifest.ts';

export type FlashPhase =
  | 'idle'
  | 'fetching'
  | 'connecting'
  | 'erasing'
  | 'writing'
  | 'resetting'
  | 'reconnecting'
  | 'done'
  | 'error';

export type ManifestLoadResult =
  | { status: 'ready'; manifest: FirmwareManifest }
  | { status: 'unavailable'; reason: string };

export interface FlashProgress {
  phase: FlashPhase;
  overallPct: number;
  partIndex: number;
  partCount: number;
  partLabel: string;
  message: string;
}

export interface FlashPortReleaseOptions {
  reopen?: boolean;
  reconnectBaud?: number;
}

export interface FlashPortReleaseResult {
  reconnected: boolean;
  needsUserReconnect: boolean;
}

export interface FlashExecutionResult {
  ok: boolean;
  aborted?: boolean;
  chipName?: string;
  resolvedChip?: SupportedEspChip;
  resolvedTargetId?: string;
  reconnected: boolean;
  needsUserReconnect: boolean;
  error?: string;
}

export interface PreparedPart {
  offset: number;
  data: Uint8Array;
  label: string;
}

export interface FlashAcquireDecisionInput {
  transportMode: 'usb' | 'bridge';
  status: 'disconnected' | 'connecting' | 'connected' | 'released_for_flash' | 'error';
  hasExistingPort: boolean;
  hasActiveBridgePort: boolean;
}

export function resolveFlashAcquirePlan(input: FlashAcquireDecisionInput): {
  reuseExistingUsbPort: boolean;
  shouldSendBridgeRelease: boolean;
} {
  return {
    reuseExistingUsbPort:
      input.transportMode === 'usb' &&
      input.status === 'connected' &&
      input.hasExistingPort,
    shouldSendBridgeRelease:
      input.transportMode === 'bridge' && input.hasActiveBridgePort,
  };
}

export interface FlashReleaseDecisionInput {
  transportMode: 'usb' | 'bridge';
  hasTargetPort: boolean;
  didReenumerate: boolean;
  reopenRequested: boolean;
}

export function resolveFlashReleasePlan(input: FlashReleaseDecisionInput): {
  action: 'bridge_cleanup' | 'close_and_clear' | 'reopen_usb';
  clearPortRef: boolean;
  needsUserReconnect: boolean;
} {
  if (input.transportMode !== 'usb') {
    return {
      action: 'bridge_cleanup',
      clearPortRef: true,
      needsUserReconnect: false,
    };
  }
  if (!input.reopenRequested || !input.hasTargetPort || input.didReenumerate) {
    return {
      action: 'close_and_clear',
      clearPortRef: true,
      needsUserReconnect: input.reopenRequested,
    };
  }
  return {
    action: 'reopen_usb',
    clearPortRef: false,
    needsUserReconnect: false,
  };
}

export function formatHexOffset(offset: number): string {
  return `0x${offset.toString(16)}`;
}

export function getFlashErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err || 'Unknown flasher error');
}

export function createFlashAbortError(): DOMException {
  return new DOMException('Flash aborted by user before modifying device flash.', 'AbortError');
}

export function isFlashAbortError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'name' in err &&
      (err as { name?: unknown }).name === 'AbortError',
  );
}

export function throwIfFlashAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createFlashAbortError();
  }
}

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchFirmwareManifest(signal?: AbortSignal): Promise<ManifestLoadResult> {
  try {
    const res = await fetch('/firmware/manifest.json', {
      cache: 'no-cache',
      signal,
    });
    if (!res.ok) {
      return {
        status: 'unavailable',
        reason: `Prebuilt manifest unavailable (HTTP ${res.status}). Build locally via \`npm run firmware:build\` or use Local .bin File Picker.`,
      };
    }

    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();
    const trimmed = text.trimStart();
    if (contentType.includes('text/html') || trimmed.startsWith('<!') || trimmed.startsWith('<html')) {
      return {
        status: 'unavailable',
        reason:
          'Prebuilt ESP32-S3 reference binaries are not published on this host yet. Run `npm run firmware:build` locally or flash a local .bin file.',
      };
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(text);
    } catch {
      return {
        status: 'unavailable',
        reason: 'Invalid JSON in /firmware/manifest.json.',
      };
    }

    const parsed = validateFirmwareManifest(rawJson);
    if (!parsed.ok) {
      return {
        status: 'unavailable',
        reason: `Firmware manifest rejected by security validator: ${parsed.error}`,
      };
    }

    return { status: 'ready', manifest: parsed.manifest };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'unavailable', reason: 'Manifest load aborted.' };
    }
    return {
      status: 'unavailable',
      reason: `Unable to load /firmware/manifest.json (${getFlashErrorMessage(err)}).`,
    };
  }
}

export async function preparePrebuiltParts(
  target: FirmwareTarget,
  onProgress: (progress: FlashProgress) => void,
  onLog: (line: string) => void,
  signal?: AbortSignal,
): Promise<PreparedPart[]> {
  const parts: PreparedPart[] = [];
  const totalParts = target.parts.length;

  for (let i = 0; i < totalParts; i++) {
    throwIfFlashAborted(signal);
    const part = target.parts[i];
    const label = `${formatHexOffset(part.offset)} (${part.url.split('/').pop() ?? 'part.bin'})`;
    onProgress({
      phase: 'fetching',
      overallPct: Math.round((i / totalParts) * 100),
      partIndex: i + 1,
      partCount: totalParts,
      partLabel: label,
      message: `Downloading ${label}...`,
    });
    onLog(`[fetch] GET ${part.url} @ ${formatHexOffset(part.offset)} (${part.size} bytes)`);

    const res = await fetch(part.url, { cache: 'default', signal });
    if (!res.ok) {
      throw new Error(`Failed to fetch ${part.url}: HTTP ${res.status}`);
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/html')) {
      throw new Error(`Unexpected HTML response instead of binary for ${part.url}`);
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength !== part.size) {
      throw new Error(
        `Size mismatch for ${part.url}: expected ${part.size} bytes, got ${bytes.byteLength} bytes`,
      );
    }

    const shaCheck = await verifyFirmwarePartSha256(bytes, part.sha256);
    if (!shaCheck.valid) {
      throw new Error(
        `SHA-256 integrity verification failed for ${part.url} (got ${shaCheck.actualSha256.slice(0, 12)}...) — aborting before touching device flash`,
      );
    }
    onLog(`[sha256] Verified ${part.sha256.slice(0, 12)}... (${bytes.byteLength} B)`);

    parts.push({
      offset: part.offset,
      data: bytes,
      label,
    });
  }

  return parts;
}

export function createEspTerminalAdapter(onLog: (line: string) => void): {
  terminal: IEspLoaderTerminal;
  flush: () => void;
  getDiagnostics: () => string[];
} {
  let lineBuffer = '';
  const diagnostics: string[] = [];
  const pushDiag = (line: string) => {
    if (diagnostics[diagnostics.length - 1] === line) {
      return;
    }
    diagnostics.push(line);
    if (diagnostics.length > 24) {
      diagnostics.shift();
    }
  };
  const flushLine = (raw: string) => {
    const clean = raw.trim();
    if (!clean) {
      return;
    }
    if (clean.startsWith('Debug:')) {
      pushDiag(clean);
      return;
    }
    onLog(clean);
  };
  return {
    terminal: {
      clean: () => {
        lineBuffer = '';
        diagnostics.length = 0;
      },
      writeLine: (data: string) => {
        if (data.trimStart().startsWith('Debug:') && lineBuffer.trim()) {
          flushLine(lineBuffer);
          lineBuffer = '';
        }
        const combined = lineBuffer + data;
        lineBuffer = '';
        for (const seg of combined.split(/\r?\n|\r/)) {
          flushLine(seg);
        }
      },
      write: (data: string) => {
        if (data.trimStart().startsWith('Debug:') && lineBuffer.trim()) {
          flushLine(lineBuffer);
          lineBuffer = '';
        }
        lineBuffer += data;
        if (lineBuffer.includes('\n') || lineBuffer.includes('\r')) {
          const lines = lineBuffer.split(/\r?\n|\r/);
          lineBuffer = lines.pop() ?? '';
          for (const seg of lines) {
            flushLine(seg);
          }
        }
      },
    },
    flush: () => {
      if (lineBuffer.trim()) {
        flushLine(lineBuffer);
      }
      lineBuffer = '';
    },
    getDiagnostics: () => [...diagnostics],
  };
}
