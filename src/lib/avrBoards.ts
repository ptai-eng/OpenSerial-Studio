import {
  packIntelHexToPages,
  parseIntelHex,
  type AvrFlashPage,
  type ParsedIntelHex,
} from './intelHex.ts';

export type AvrProtocolKind = 'stk500v1' | 'stk500v2';

export type AvrBoardId =
  | 'uno'
  | 'nano_optiboot'
  | 'nano_old'
  | 'promini_5v'
  | 'mega2560';

export interface AvrBoardProfile {
  id: AvrBoardId;
  name: string;
  shortLabel: string;
  mcuName: string;
  protocol: AvrProtocolKind;
  baudRate: number;
  pageSize: number;
  flashSize: number;
  usableFlashSize: number;
  signature: readonly [number, number, number];
  deviceCode: number;
  notes: string;
}

export const AVR_BOARD_PROFILES: readonly AvrBoardProfile[] = [
  {
    id: 'uno',
    name: 'Arduino Uno (ATmega328P · Optiboot)',
    shortLabel: 'Uno · 115200',
    mcuName: 'ATmega328P',
    protocol: 'stk500v1',
    baudRate: 115200,
    pageSize: 128,
    flashSize: 32_768,
    usableFlashSize: 32_256,
    signature: [0x1e, 0x95, 0x0f],
    deviceCode: 0x86,
    notes: 'Standard Optiboot STK500v1 @ 115200 bps (512 B bootloader)',
  },
  {
    id: 'nano_optiboot',
    name: 'Arduino Nano · New Bootloader (ATmega328P)',
    shortLabel: 'Nano New · 115200',
    mcuName: 'ATmega328P',
    protocol: 'stk500v1',
    baudRate: 115200,
    pageSize: 128,
    flashSize: 32_768,
    usableFlashSize: 30_720,
    signature: [0x1e, 0x95, 0x0f],
    deviceCode: 0x86,
    notes: 'Optiboot STK500v1 @ 115200 bps',
  },
  {
    id: 'nano_old',
    name: 'Arduino Nano · Old Bootloader (ATmega328P)',
    shortLabel: 'Nano Old · 57600',
    mcuName: 'ATmega328P',
    protocol: 'stk500v1',
    baudRate: 57600,
    pageSize: 128,
    flashSize: 32_768,
    usableFlashSize: 30_720,
    signature: [0x1e, 0x95, 0x0f],
    deviceCode: 0x86,
    notes: 'ATmegaBOOT STK500v1 @ 57600 bps (common on CH340 Nano clones)',
  },
  {
    id: 'promini_5v',
    name: 'Arduino Pro Mini 5V/16MHz (ATmega328P)',
    shortLabel: 'Pro Mini · 57600',
    mcuName: 'ATmega328P',
    protocol: 'stk500v1',
    baudRate: 57600,
    pageSize: 128,
    flashSize: 32_768,
    usableFlashSize: 30_720,
    signature: [0x1e, 0x95, 0x0f],
    deviceCode: 0x86,
    notes: 'Requires USB-UART adapter with DTR auto-reset (or manual Reset press)',
  },
  {
    id: 'mega2560',
    name: 'Arduino Mega 2560 (ATmega2560 · STK500v2)',
    shortLabel: 'Mega 2560 · STK500v2',
    mcuName: 'ATmega2560',
    protocol: 'stk500v2',
    baudRate: 115200,
    pageSize: 256,
    flashSize: 262_144,
    usableFlashSize: 253_952,
    signature: [0x1e, 0x98, 0x01],
    deviceCode: 0xb2,
    notes: 'Wiring STK500v2 @ 115200 bps with 32-bit extended flash addressing (>128 KiB)',
  },
] as const;

export function getAvrBoardProfile(boardId: AvrBoardId): AvrBoardProfile {
  return AVR_BOARD_PROFILES.find((b) => b.id === boardId) ?? AVR_BOARD_PROFILES[0];
}

export interface AvrHexInspection {
  valid: boolean;
  board: AvrBoardProfile;
  totalBytes: number;
  pageCount: number;
  usagePct: number;
  minAddress: number;
  maxAddressExclusive: number;
  warnings: string[];
  error: string | null;
  image?: ParsedIntelHex;
  pages?: AvrFlashPage[];
}

export function inspectAvrHexForBoard(
  hexText: string,
  boardId: AvrBoardId,
): AvrHexInspection {
  const board = getAvrBoardProfile(boardId);
  const parsed = parseIntelHex(hexText, { maxFlashBytes: board.flashSize });
  if (!parsed.ok) {
    return {
      valid: false,
      board,
      totalBytes: 0,
      pageCount: 0,
      usagePct: 0,
      minAddress: 0,
      maxAddressExclusive: 0,
      warnings: [],
      error: parsed.error,
    };
  }

  const warnings: string[] = [];
  if (parsed.image.maxAddressExclusive > board.usableFlashSize) {
    return {
      valid: false,
      board,
      totalBytes: parsed.image.totalBytes,
      pageCount: 0,
      usagePct: Math.round((parsed.image.maxAddressExclusive / board.usableFlashSize) * 100),
      minAddress: parsed.image.minAddress,
      maxAddressExclusive: parsed.image.maxAddressExclusive,
      warnings,
      error: `Image reaches 0x${parsed.image.maxAddressExclusive.toString(16)} which overlaps ${board.name}'s protected bootloader area (usable flash: ${board.usableFlashSize} B).`,
    };
  }

  if (parsed.image.minAddress !== 0) {
    warnings.push(
      `Image starts at 0x${parsed.image.minAddress.toString(16)} instead of reset vector 0x0000.`,
    );
  }

  const pages = packIntelHexToPages(parsed.image, board.pageSize);
  const usagePct = Math.min(
    100,
    Math.max(1, Math.round((parsed.image.totalBytes / board.usableFlashSize) * 100)),
  );

  return {
    valid: true,
    board,
    totalBytes: parsed.image.totalBytes,
    pageCount: pages.length,
    usagePct,
    minAddress: parsed.image.minAddress,
    maxAddressExclusive: parsed.image.maxAddressExclusive,
    warnings,
    error: null,
    image: parsed.image,
    pages,
  };
}

export interface AvrFlashTimingOptions {
  resetLowMs: number;
  resetHighMs: number;
  drainMs: number;
  syncAttempts: number;
  syncRetryDelayMs: number;
  commandTimeoutMs: number;
  bootDelayMs: number;
}

export const DEFAULT_AVR_FLASH_TIMING: AvrFlashTimingOptions = {
  resetLowMs: 250,
  resetHighMs: 50,
  drainMs: 20,
  syncAttempts: 8,
  syncRetryDelayMs: 80,
  commandTimeoutMs: 1200,
  bootDelayMs: 400,
};

export function formatAvrSignature(sig: readonly [number, number, number]): string {
  return sig.map((b) => `0x${b.toString(16).padStart(2, '0').toUpperCase()}`).join(' ');
}

export function identifyKnownAvrSignature(sig: readonly [number, number, number]): string {
  const key = sig.map((b) => b.toString(16).padStart(2, '0')).join('');
  switch (key) {
    case '1e950f':
      return 'ATmega328P';
    case '1e9516':
      return 'ATmega328PB';
    case '1e9406':
      return 'ATmega168';
    case '1e9801':
      return 'ATmega2560';
    case '1e9703':
      return 'ATmega1280';
    case '1e9587':
      return 'ATmega32U4';
    default:
      return `Unknown AVR (${formatAvrSignature(sig)})`;
  }
}

export function getAvrErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err || 'Unknown AVR STK500 flash error');
}
