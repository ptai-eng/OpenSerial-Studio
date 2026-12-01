import {
  DEFAULT_BUFFER_SIZE,
  VALID_BUFFER_SIZES,
  type ValidBufferSize,
} from './workspace.ts';

export interface UsbDeviceInput {
  usbVendorId?: number | string | null;
  usbProductId?: number | string | null;
  vendorId?: number | string | null;
  productId?: number | string | null;
}

export interface UsbDeviceDescription {
  vendorId?: number;
  productId?: number;
  chipLabel: string | null;
  isNativeUsbCdc: boolean;
  suggestedBaud: number;
}

export interface BaudSampleScore {
  printableRatio: number;
  verdict: 'ok' | 'garbage' | 'binary' | 'insufficient';
  byteCount: number;
}

export interface AutoBufferTracker {
  activeN: ValidBufferSize;
  pendingN: ValidBufferSize | null;
  pendingSinceMs: number | null;
}

/** Upper Fs boundaries separating [64, 128, 256, 512, 1024] */
const AUTO_N_BOUNDARIES = [24, 55, 120, 260] as const;
const AUTO_N_HYSTERESIS = 0.15;

export const BAUD_SUGGESTION_ORDER = [9600, 57600, 230400, 460800, 921600, 74880] as const;
export const BAUD_GRACE_WINDOW_MS = 1500;
export const BAUD_MIN_SAMPLE_BYTES = 64;
export const BAUD_GARBAGE_RATIO_THRESHOLD = 0.6;
export const AUTO_N_DEBOUNCE_MS = 3000;

export function parseUsbHexOrNumber(value: number | string | null | undefined): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 && value <= 0xffff ? Math.floor(value) : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const hex = trimmed.toLowerCase().startsWith('0x') ? trimmed.slice(2) : trimmed;
    if (!/^[0-9a-f]{1,4}$/i.test(hex)) return undefined;
    return parseInt(hex, 16);
  }
  return undefined;
}

/**
 * Identifies common USB-UART bridges and native USB CDC microcontrollers from
 * either Web Serial `port.getInfo()` (numeric) or Node `serialport` (hex strings).
 * Used as a hardware hint label and to suppress meaningless baud suggestions on
 * native USB CDC endpoints (e.g. Espressif 0x303A) that ignore line baud rates.
 */
export function describeUsbDevice(info?: UsbDeviceInput | null): UsbDeviceDescription {
  const vendorId = parseUsbHexOrNumber(info?.usbVendorId ?? info?.vendorId);
  const productId = parseUsbHexOrNumber(info?.usbProductId ?? info?.productId);

  if (vendorId === undefined) {
    return {
      vendorId: undefined,
      productId,
      chipLabel: null,
      isNativeUsbCdc: false,
      suggestedBaud: 115200,
    };
  }

  switch (vendorId) {
    case 0x303a:
      return {
        vendorId,
        productId,
        chipLabel: 'Espressif Native USB',
        isNativeUsbCdc: true,
        suggestedBaud: 115200,
      };
    case 0x1a86: {
      const chipLabel =
        productId === 0x55d3
          ? 'WCH CH343'
          : productId === 0x55d4
            ? 'WCH CH9102'
            : 'WCH CH34x';
      return {
        vendorId,
        productId,
        chipLabel,
        isNativeUsbCdc: false,
        suggestedBaud: 115200,
      };
    }
    case 0x10c4:
      return {
        vendorId,
        productId,
        chipLabel: 'Silicon Labs CP210x',
        isNativeUsbCdc: false,
        suggestedBaud: 115200,
      };
    case 0x0403:
      return {
        vendorId,
        productId,
        chipLabel: 'FTDI UART',
        isNativeUsbCdc: false,
        suggestedBaud: 115200,
      };
    case 0x0483:
      return {
        vendorId,
        productId,
        chipLabel: 'STMicroelectronics ST-Link',
        isNativeUsbCdc: false,
        suggestedBaud: 115200,
      };
    case 0x2e8a:
      return {
        vendorId,
        productId,
        chipLabel: 'Raspberry Pi RP2040',
        isNativeUsbCdc: false,
        suggestedBaud: 115200,
      };
    case 0x2341:
    case 0x2a03:
      return {
        vendorId,
        productId,
        chipLabel: 'Arduino USB Serial',
        isNativeUsbCdc: false,
        suggestedBaud: 115200,
      };
    default: {
      const vidHex = vendorId.toString(16).toUpperCase().padStart(4, '0');
      return {
        vendorId,
        productId,
        chipLabel: `USB ${vidHex}`,
        isNativeUsbCdc: false,
        suggestedBaud: 115200,
      };
    }
  }
}

/**
 * Evaluates a raw UART byte sample to detect likely baud-rate framing garbage
 * without misclassifying binary framebuffer frames (`0xAA 0x55` sync header)
 * or valid UTF-8 text logs.
 */
export function scoreBaudSample(bytes: Uint8Array): BaudSampleScore {
  const byteCount = bytes.length;

  // Binary 8-byte pixel protocol header [0xAA, 0x55] must never trigger a baud warning
  for (let i = 0; i + 1 < byteCount; i++) {
    if (bytes[i] === 0xaa && bytes[i + 1] === 0x55) {
      return { printableRatio: 0, verdict: 'binary', byteCount };
    }
  }

  if (byteCount < BAUD_MIN_SAMPLE_BYTES) {
    return { printableRatio: 1, verdict: 'insufficient', byteCount };
  }

  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  let total = 0;
  let printable = 0;

  for (const ch of decoded) {
    total++;
    const code = ch.codePointAt(0) ?? 0;
    if (code === 0xfffd) continue; // UTF-8 replacement character -> framing/encoding corruption
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      printable++;
    } else if (code >= 0x20 && code !== 0x7f && (code < 0x80 || code > 0x9f)) {
      printable++;
    }
  }

  const printableRatio = total > 0 ? printable / total : 1;
  return {
    printableRatio,
    verdict: printableRatio < BAUD_GARBAGE_RATIO_THRESHOLD ? 'garbage' : 'ok',
    byteCount,
  };
}

/**
 * Returns candidate baud rates to suggest when framing garbage is detected,
 * excluding the currently configured baud rate.
 */
export function getSuggestedBaudCandidates(currentBaud: number): number[] {
  const candidates: number[] = [];
  if (currentBaud !== 115200) {
    candidates.push(115200);
  }
  for (const baud of BAUD_SUGGESTION_ORDER) {
    if (baud !== currentBaud && !candidates.includes(baud)) {
      candidates.push(baud);
    }
  }
  return candidates;
}

/**
 * Selects an FFT / telemetry ring-buffer window size N in {64, 128, 256, 512, 1024}
 * from the measured sample rate Fs (Hz). When `currentN` is supplied, applies
 * ±15% hysteresis around bucket boundaries so jittery Fs never oscillates N.
 */
export function resolveAutoBufferSize(
  sampleRateHz: number,
  currentN?: ValidBufferSize
): ValidBufferSize {
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return currentN ?? DEFAULT_BUFFER_SIZE;
  }

  if (currentN === undefined) {
    for (let i = 0; i < AUTO_N_BOUNDARIES.length; i++) {
      if (sampleRateHz <= AUTO_N_BOUNDARIES[i]) {
        return VALID_BUFFER_SIZES[i];
      }
    }
    return VALID_BUFFER_SIZES[VALID_BUFFER_SIZES.length - 1];
  }

  let idx = VALID_BUFFER_SIZES.indexOf(currentN);
  if (idx < 0) {
    idx = VALID_BUFFER_SIZES.indexOf(DEFAULT_BUFFER_SIZE);
  }

  while (idx < AUTO_N_BOUNDARIES.length && sampleRateHz > AUTO_N_BOUNDARIES[idx] * (1 + AUTO_N_HYSTERESIS)) {
    idx++;
  }
  while (idx > 0 && sampleRateHz < AUTO_N_BOUNDARIES[idx - 1] * (1 - AUTO_N_HYSTERESIS)) {
    idx--;
  }

  return VALID_BUFFER_SIZES[idx];
}

/**
 * Pure state-transition helper adding a stability debounce window (default 3s)
 * on top of hysteresis-filtered `resolveAutoBufferSize`.
 */
export function stepAutoBufferTracker(
  tracker: AutoBufferTracker,
  sampleRateHz: number,
  nowMs: number,
  debounceMs = AUTO_N_DEBOUNCE_MS
): AutoBufferTracker {
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return { activeN: tracker.activeN, pendingN: null, pendingSinceMs: null };
  }

  const targetN = resolveAutoBufferSize(sampleRateHz, tracker.activeN);
  if (targetN === tracker.activeN) {
    return { activeN: tracker.activeN, pendingN: null, pendingSinceMs: null };
  }

  if (tracker.pendingN === targetN && tracker.pendingSinceMs !== null) {
    if (nowMs - tracker.pendingSinceMs >= debounceMs) {
      return { activeN: targetN, pendingN: null, pendingSinceMs: null };
    }
    return tracker;
  }

  return {
    activeN: tracker.activeN,
    pendingN: targetN,
    pendingSinceMs: nowMs,
  };
}
