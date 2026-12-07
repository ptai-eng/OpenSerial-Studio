import type {
  FlashExecutionResult,
  FlashPortReleaseOptions,
  FlashPortReleaseResult,
  FlashProgress,
  WebSerialPortLike,
} from './espFlasher.ts';
import {
  packIntelHexToPages,
  parseIntelHex,
  type AvrFlashPage,
  type ParsedIntelHex,
} from './intelHex.ts';
import {
  WebSerialByteSession,
  isAbortLikeError,
  sleepAbortable,
  throwIfAborted,
} from './webSerialStream.ts';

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

// --- STK500v1 constants (Atmel AVR061) ---
export const STK_OK = 0x10;
export const STK_INSYNC = 0x14;
export const CRC_EOP = 0x20;
export const STK_GET_SYNC = 0x30;
export const STK_GET_PARAMETER = 0x41;
export const STK_SET_DEVICE = 0x42;
export const STK_ENTER_PROGMODE = 0x50;
export const STK_LEAVE_PROGMODE = 0x51;
export const STK_LOAD_ADDRESS = 0x55;
export const STK_PROG_PAGE = 0x64;
export const STK_READ_PAGE = 0x74;
export const STK_READ_SIGN = 0x75;
const STK_SW_MAJOR = 0x81;
const STK_SW_MINOR = 0x82;
const STK_FLASH_MEMTYPE = 0x46; // 'F'

// --- STK500v2 constants (Atmel AVR068) ---
export const STK2_MESSAGE_START = 0x1b;
export const STK2_TOKEN = 0x0e;
export const STK2_STATUS_CMD_OK = 0x00;
export const STK2_CMD_SIGN_ON = 0x01;
export const STK2_CMD_LOAD_ADDRESS = 0x06;
export const STK2_CMD_ENTER_PROGMODE_ISP = 0x10;
export const STK2_CMD_LEAVE_PROGMODE_ISP = 0x11;
export const STK2_CMD_PROGRAM_FLASH_ISP = 0x13;
export const STK2_CMD_READ_FLASH_ISP = 0x14;
export const STK2_CMD_SPI_MULTI = 0x1d;

export interface AvrFlashTimingOptions {
  resetLowMs: number;
  resetHighMs: number;
  drainMs: number;
  syncAttempts: number;
  syncRetryDelayMs: number;
  commandTimeoutMs: number;
  bootDelayMs: number;
}

const DEFAULT_TIMING: AvrFlashTimingOptions = {
  resetLowMs: 250,
  resetHighMs: 50,
  drainMs: 20,
  syncAttempts: 8,
  syncRetryDelayMs: 80,
  commandTimeoutMs: 1200,
  bootDelayMs: 400,
};

export interface FlashAvrHexOptions {
  hexText: string;
  fileName?: string;
  boardId: AvrBoardId;
  port: WebSerialPortLike;
  verifyAfterWrite?: boolean;
  skipSignatureCheck?: boolean;
  reopenAfter?: boolean;
  reconnectBaud?: number;
  timing?: Partial<AvrFlashTimingOptions>;
  releasePortFromFlash: (options?: FlashPortReleaseOptions) => Promise<FlashPortReleaseResult>;
  onProgress: (progress: FlashProgress) => void;
  onLog: (line: string) => void;
  signal?: AbortSignal;
}

export interface AvrFlashResult extends FlashExecutionResult {
  boardId?: AvrBoardId;
  signatureHex?: string;
  bootloaderVersion?: string;
  pagesWritten?: number;
  bytesWritten?: number;
  verified?: boolean;
}

function formatSignature(sig: readonly [number, number, number]): string {
  return sig.map((b) => `0x${b.toString(16).padStart(2, '0').toUpperCase()}`).join(' ');
}

function identifyKnownAvrSignature(sig: readonly [number, number, number]): string {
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
      return `Unknown AVR (${formatSignature(sig)})`;
  }
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err || 'Unknown AVR STK500 flash error');
}

async function pulseAvrBootloaderReset(
  session: WebSerialByteSession,
  timing: AvrFlashTimingOptions,
  signal?: AbortSignal,
): Promise<void> {
  // Capacitive auto-reset (100nF on DTR/RTS -> RESET):
  // Idle HIGH (deasserted false) -> assert LOW (true) drives RESET pulse into bootloader.
  await session.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => {});
  await sleepAbortable(timing.resetLowMs, signal);
  await session.setSignals({ dataTerminalReady: true, requestToSend: true }).catch(() => {});
  await sleepAbortable(timing.resetHighMs, signal);
  await session.drain(timing.drainMs, signal);
}

// ============================================================================
// STK500v1 Engine (Arduino Uno / Nano / Pro Mini)
// ============================================================================

async function stk1ExpectInsyncOk(
  session: WebSerialByteSession,
  timeoutMs: number,
  label: string,
  signal?: AbortSignal,
): Promise<void> {
  const resp = await session.readExact(2, timeoutMs, signal);
  if (resp[0] !== STK_INSYNC || resp[1] !== STK_OK) {
    throw new Error(
      `STK500v1 ${label} failed: expected [0x14, 0x10], got [0x${resp[0].toString(16).padStart(2, '0')}, 0x${resp[1].toString(16).padStart(2, '0')}].`,
    );
  }
}

function buildStk1SetDevicePacket(board: AvrBoardProfile): Uint8Array {
  const pageSize = board.pageSize;
  const flashSize = board.flashSize;
  return new Uint8Array([
    STK_SET_DEVICE,
    board.deviceCode, // devicecode
    0x00, // revision
    0x00, // progtype (parallel/serial)
    0x01, // parmode (full)
    0x01, // polling
    0x01, // selftimed
    0x01, // lockbytes
    0x03, // fusebytes
    0xff, // flashpollval1
    0xff, // flashpollval2
    0xff, // eeprompollval1
    0xff, // eeprompollval2
    (pageSize >>> 8) & 0xff,
    pageSize & 0xff,
    0x04, // eepromsize high (1024 B)
    0x00, // eepromsize low
    (flashSize >>> 24) & 0xff,
    (flashSize >>> 16) & 0xff,
    (flashSize >>> 8) & 0xff,
    flashSize & 0xff,
    CRC_EOP,
  ]);
}

async function flashViaStk500v1(
  session: WebSerialByteSession,
  board: AvrBoardProfile,
  pages: AvrFlashPage[],
  verifyAfterWrite: boolean,
  skipSignatureCheck: boolean,
  timing: AvrFlashTimingOptions,
  onProgress: (progress: FlashProgress) => void,
  onLog: (line: string) => void,
  signal?: AbortSignal,
): Promise<{ signature: [number, number, number]; bootloaderVersion: string }> {
  let synced = false;
  let lastSyncErr: unknown = null;

  for (let attempt = 1; attempt <= timing.syncAttempts; attempt++) {
    throwIfAborted(signal, 'AVR flash aborted before syncing bootloader.');
    try {
      await session.write(new Uint8Array([STK_GET_SYNC, CRC_EOP]));
      await stk1ExpectInsyncOk(session, Math.min(400, timing.commandTimeoutMs), 'GET_SYNC', signal);
      synced = true;
      break;
    } catch (err) {
      if (isAbortLikeError(err)) throw err;
      lastSyncErr = err;
      await session.drain(15, signal);
      await sleepAbortable(timing.syncRetryDelayMs, signal);
    }
  }

  if (!synced) {
    throw new Error(
      `Failed to sync with STK500v1 bootloader on ${board.name} @ ${board.baudRate} bps (${getErrorMessage(lastSyncErr)}). Try switching Nano New (115200) vs Old (57600) Bootloader or press Reset just before clicking Flash.`,
    );
  }
  onLog(`[avr] STK500v1 bootloader synchronized @ ${board.baudRate} bps.`);

  // Read bootloader SW version (best-effort)
  let bootloaderVersion = 'STK500v1';
  try {
    await session.write(new Uint8Array([STK_GET_PARAMETER, STK_SW_MAJOR, CRC_EOP]));
    const maj = await session.readExact(3, timing.commandTimeoutMs, signal);
    await session.write(new Uint8Array([STK_GET_PARAMETER, STK_SW_MINOR, CRC_EOP]));
    const min = await session.readExact(3, timing.commandTimeoutMs, signal);
    if (maj[0] === STK_INSYNC && maj[2] === STK_OK && min[0] === STK_INSYNC && min[2] === STK_OK) {
      bootloaderVersion = `STK500v1 v${maj[1]}.${min[1]}`;
      onLog(`[avr] Bootloader firmware: ${bootloaderVersion}`);
    }
  } catch (err) {
    if (isAbortLikeError(err)) throw err;
  }

  // Verify 3-byte AVR signature before modifying flash
  await session.write(new Uint8Array([STK_READ_SIGN, CRC_EOP]));
  const sigResp = await session.readExact(5, timing.commandTimeoutMs, signal);
  if (sigResp[0] !== STK_INSYNC || sigResp[4] !== STK_OK) {
    throw new Error('STK500v1 READ_SIGN failed to return a valid 3-byte AVR device signature.');
  }
  const signature: [number, number, number] = [sigResp[1], sigResp[2], sigResp[3]];
  const detectedMcu = identifyKnownAvrSignature(signature);
  onLog(`[avr] Detected MCU signature: ${formatSignature(signature)} (${detectedMcu})`);

  if (
    !skipSignatureCheck &&
    (signature[0] !== board.signature[0] ||
      signature[1] !== board.signature[1] ||
      signature[2] !== board.signature[2])
  ) {
    throw new Error(
      `AVR signature mismatch: expected ${board.mcuName} (${formatSignature(board.signature)}), detected ${detectedMcu} (${formatSignature(signature)}). Select the matching board profile before flashing.`,
    );
  }

  throwIfAborted(signal, 'AVR flash aborted before entering programming mode.');

  // Configure device parameters & enter programming mode
  await session.write(buildStk1SetDevicePacket(board));
  await stk1ExpectInsyncOk(session, timing.commandTimeoutMs, 'SET_DEVICE', signal);

  await session.write(new Uint8Array([STK_ENTER_PROGMODE, CRC_EOP]));
  await stk1ExpectInsyncOk(session, timing.commandTimeoutMs, 'ENTER_PROGMODE', signal);

  const writeEndPct = verifyAfterWrite ? 62 : 95;
  for (let idx = 0; idx < pages.length; idx++) {
    const page = pages[idx];
    const wordAddr = page.address >>> 1;
    await session.write(
      new Uint8Array([STK_LOAD_ADDRESS, wordAddr & 0xff, (wordAddr >>> 8) & 0xff, CRC_EOP]),
    );
    await stk1ExpectInsyncOk(session, timing.commandTimeoutMs, 'LOAD_ADDRESS', signal);

    const len = page.data.byteLength;
    const cmd = new Uint8Array(5 + len);
    cmd[0] = STK_PROG_PAGE;
    cmd[1] = (len >>> 8) & 0xff;
    cmd[2] = len & 0xff;
    cmd[3] = STK_FLASH_MEMTYPE;
    cmd.set(page.data, 4);
    cmd[4 + len] = CRC_EOP;

    await session.write(cmd);
    await stk1ExpectInsyncOk(session, timing.commandTimeoutMs, `PROG_PAGE @ 0x${page.address.toString(16)}`, signal);

    const ratio = (idx + 1) / pages.length;
    const pct = Math.min(writeEndPct, Math.max(14, Math.round(14 + ratio * (writeEndPct - 14))));
    onProgress({
      phase: 'writing',
      overallPct: pct,
      partIndex: idx + 1,
      partCount: pages.length,
      partLabel: `Page 0x${page.address.toString(16)}`,
      message: `Writing flash page ${idx + 1}/${pages.length} (${Math.round(ratio * 100)}%)...`,
    });
  }

  if (verifyAfterWrite) {
    onLog(`[avr] Verifying ${pages.length} flash pages via STK500v1 read-back...`);
    for (let idx = 0; idx < pages.length; idx++) {
      const page = pages[idx];
      const wordAddr = page.address >>> 1;
      await session.write(
        new Uint8Array([STK_LOAD_ADDRESS, wordAddr & 0xff, (wordAddr >>> 8) & 0xff, CRC_EOP]),
      );
      await stk1ExpectInsyncOk(session, timing.commandTimeoutMs, 'VERIFY LOAD_ADDRESS', signal);

      const len = page.data.byteLength;
      await session.write(
        new Uint8Array([STK_READ_PAGE, (len >>> 8) & 0xff, len & 0xff, STK_FLASH_MEMTYPE, CRC_EOP]),
      );
      const readResp = await session.readExact(len + 2, timing.commandTimeoutMs, signal);
      if (readResp[0] !== STK_INSYNC || readResp[len + 1] !== STK_OK) {
        throw new Error(`STK500v1 READ_PAGE framing error at 0x${page.address.toString(16)}.`);
      }

      for (let b = 0; b < len; b++) {
        if (readResp[1 + b] !== page.data[b]) {
          const badAddr = page.address + b;
          throw new Error(
            `Flash verification mismatch at 0x${badAddr.toString(16)}: expected 0x${page.data[b].toString(16).padStart(2, '0')}, read 0x${readResp[1 + b].toString(16).padStart(2, '0')}.`,
          );
        }
      }

      const ratio = (idx + 1) / pages.length;
      const pct = Math.min(95, Math.max(63, Math.round(62 + ratio * 33)));
      onProgress({
        phase: 'writing',
        overallPct: pct,
        partIndex: idx + 1,
        partCount: pages.length,
        partLabel: `Verify 0x${page.address.toString(16)}`,
        message: `Verifying flash page ${idx + 1}/${pages.length} (${Math.round(ratio * 100)}%)...`,
      });
    }
    onLog(`[sha256] Verified ${pages.length} pages (${pages.length * board.pageSize} B) byte-for-byte.`);
  }

  await session.write(new Uint8Array([STK_LEAVE_PROGMODE, CRC_EOP]));
  await stk1ExpectInsyncOk(session, timing.commandTimeoutMs, 'LEAVE_PROGMODE', signal);

  return { signature, bootloaderVersion };
}

// ============================================================================
// STK500v2 Engine (Arduino Mega 2560 — AVR068 Wiring Bootloader)
// ============================================================================

export function buildStk500v2Frame(seq: number, body: Uint8Array): Uint8Array {
  const len = body.byteLength;
  const frame = new Uint8Array(6 + len);
  frame[0] = STK2_MESSAGE_START;
  frame[1] = seq & 0xff;
  frame[2] = (len >>> 8) & 0xff;
  frame[3] = len & 0xff;
  frame[4] = STK2_TOKEN;
  frame.set(body, 5);

  let xor = 0;
  for (let i = 0; i < 5 + len; i++) {
    xor ^= frame[i];
  }
  frame[5 + len] = xor;
  return frame;
}

async function sendStk500v2Command(
  session: WebSerialByteSession,
  seq: number,
  body: Uint8Array,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const frame = buildStk500v2Frame(seq, body);
  await session.write(frame);

  // Scan up to 64 stray bytes to align on MESSAGE_START (0x1B)
  const deadline = Date.now() + timeoutMs;
  let headerStart = 0;
  for (let skipped = 0; skipped < 64; skipped++) {
    const b = await session.readExact(1, Math.max(1, deadline - Date.now()), signal);
    if (b[0] === STK2_MESSAGE_START) {
      headerStart = b[0];
      break;
    }
  }
  if (headerStart !== STK2_MESSAGE_START) {
    throw new Error('STK500v2 frame start byte (0x1B) not found.');
  }

  const meta = await session.readExact(4, Math.max(1, deadline - Date.now()), signal);
  const respSeq = meta[0];
  const respLen = (meta[1] << 8) | meta[2];
  const token = meta[3];

  if (respSeq !== (seq & 0xff)) {
    throw new Error(`STK500v2 sequence mismatch: expected ${seq & 0xff}, got ${respSeq}.`);
  }
  if (token !== STK2_TOKEN) {
    throw new Error(`STK500v2 invalid token byte 0x${token.toString(16)} (expected 0x0E).`);
  }
  if (respLen < 2 || respLen > 4096) {
    throw new Error(`STK500v2 invalid response body length: ${respLen}.`);
  }

  const tail = await session.readExact(respLen + 1, Math.max(1, deadline - Date.now()), signal);
  const respBody = tail.subarray(0, respLen);
  const checksum = tail[respLen];

  let xor = STK2_MESSAGE_START ^ meta[0] ^ meta[1] ^ meta[2] ^ meta[3];
  for (let i = 0; i < respLen; i++) {
    xor ^= respBody[i];
  }
  if (xor !== checksum) {
    throw new Error(
      `STK500v2 XOR checksum mismatch: expected 0x${xor.toString(16).padStart(2, '0')}, got 0x${checksum.toString(16).padStart(2, '0')}.`,
    );
  }
  if (respBody[0] !== body[0]) {
    throw new Error(
      `STK500v2 command echo mismatch: expected 0x${body[0].toString(16)}, got 0x${respBody[0].toString(16)}.`,
    );
  }
  if (respBody[1] !== STK2_STATUS_CMD_OK) {
    throw new Error(
      `STK500v2 command 0x${body[0].toString(16)} returned error status 0x${respBody[1].toString(16).padStart(2, '0')}.`,
    );
  }

  return respBody;
}

async function flashViaStk500v2(
  session: WebSerialByteSession,
  board: AvrBoardProfile,
  pages: AvrFlashPage[],
  verifyAfterWrite: boolean,
  skipSignatureCheck: boolean,
  timing: AvrFlashTimingOptions,
  onProgress: (progress: FlashProgress) => void,
  onLog: (line: string) => void,
  signal?: AbortSignal,
): Promise<{ signature: [number, number, number]; bootloaderVersion: string }> {
  let seq = 1;
  const nextSeq = () => {
    const cur = seq;
    seq = (seq + 1) & 0xff;
    return cur;
  };

  let bootloaderVersion = 'STK500v2';
  let signedOn = false;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= timing.syncAttempts; attempt++) {
    throwIfAborted(signal, 'AVR STK500v2 flash aborted before sign-on.');
    try {
      const resp = await sendStk500v2Command(
        session,
        nextSeq(),
        new Uint8Array([STK2_CMD_SIGN_ON]),
        Math.min(500, timing.commandTimeoutMs),
        signal,
      );
      const sigLen = resp[2] ?? 0;
      const asciiSig = new TextDecoder().decode(resp.subarray(3, 3 + sigLen)).trim();
      if (asciiSig) bootloaderVersion = asciiSig;
      signedOn = true;
      break;
    } catch (err) {
      if (isAbortLikeError(err)) throw err;
      lastErr = err;
      await session.drain(15, signal);
      await sleepAbortable(timing.syncRetryDelayMs, signal);
    }
  }

  if (!signedOn) {
    throw new Error(
      `Failed to sign on to STK500v2 bootloader on ${board.name} @ ${board.baudRate} bps (${getErrorMessage(lastErr)}).`,
    );
  }
  onLog(`[avr] STK500v2 bootloader signed on: "${bootloaderVersion}" @ ${board.baudRate} bps.`);

  // Enter ISP programming mode (standard AVR068 wiring parameters)
  await sendStk500v2Command(
    session,
    nextSeq(),
    new Uint8Array([
      STK2_CMD_ENTER_PROGMODE_ISP,
      0xc8,
      0x64,
      0x19,
      0x20,
      0x00,
      0x53,
      0x03,
      0xac,
      0x53,
      0x00,
      0x00,
    ]),
    timing.commandTimeoutMs,
    signal,
  );

  // Read 3-byte device signature via CMD_SPI_MULTI (SPI opcode 0x30 0x00 <idx> 0x00)
  const sigBytes: number[] = [];
  for (let idx = 0; idx < 3; idx++) {
    const resp = await sendStk500v2Command(
      session,
      nextSeq(),
      new Uint8Array([STK2_CMD_SPI_MULTI, 0x04, 0x04, 0x00, 0x30, 0x00, idx, 0x00]),
      timing.commandTimeoutMs,
      signal,
    );
    if (resp.byteLength < 6) {
      throw new Error('STK500v2 CMD_SPI_MULTI returned truncated signature response.');
    }
    sigBytes.push(resp[5]);
  }
  const signature: [number, number, number] = [sigBytes[0], sigBytes[1], sigBytes[2]];
  const detectedMcu = identifyKnownAvrSignature(signature);
  onLog(`[avr] Detected MCU signature: ${formatSignature(signature)} (${detectedMcu})`);

  if (
    !skipSignatureCheck &&
    (signature[0] !== board.signature[0] ||
      signature[1] !== board.signature[1] ||
      signature[2] !== board.signature[2])
  ) {
    await sendStk500v2Command(
      session,
      nextSeq(),
      new Uint8Array([STK2_CMD_LEAVE_PROGMODE_ISP, 0x01, 0x01]),
      timing.commandTimeoutMs,
    ).catch(() => {});
    throw new Error(
      `AVR signature mismatch: expected ${board.mcuName} (${formatSignature(board.signature)}), detected ${detectedMcu} (${formatSignature(signature)}).`,
    );
  }

  throwIfAborted(signal, 'AVR STK500v2 flash aborted before writing pages.');

  const loadAddressV2 = async (byteAddr: number) => {
    // Bit 31 (0x80000000) enables extended flash addressing (>128 KiB on ATmega2560)
    const wordAddr = ((byteAddr >>> 1) | 0x80000000) >>> 0;
    await sendStk500v2Command(
      session,
      nextSeq(),
      new Uint8Array([
        STK2_CMD_LOAD_ADDRESS,
        (wordAddr >>> 24) & 0xff,
        (wordAddr >>> 16) & 0xff,
        (wordAddr >>> 8) & 0xff,
        wordAddr & 0xff,
      ]),
      timing.commandTimeoutMs,
      signal,
    );
  };

  const writeEndPct = verifyAfterWrite ? 62 : 95;
  for (let idx = 0; idx < pages.length; idx++) {
    const page = pages[idx];
    await loadAddressV2(page.address);

    const len = page.data.byteLength;
    const body = new Uint8Array(10 + len);
    body[0] = STK2_CMD_PROGRAM_FLASH_ISP;
    body[1] = (len >>> 8) & 0xff;
    body[2] = len & 0xff;
    body[3] = 0xc1; // mode: paged + timed delay
    body[4] = 0x0a; // delay ms
    body[5] = 0x40; // cmd1 (load memory page)
    body[6] = 0x4c; // cmd2 (write memory page)
    body[7] = 0x20; // cmd3 (read program memory)
    body[8] = 0x00; // poll1
    body[9] = 0x00; // poll2
    body.set(page.data, 10);

    await sendStk500v2Command(session, nextSeq(), body, timing.commandTimeoutMs, signal);

    const ratio = (idx + 1) / pages.length;
    const pct = Math.min(writeEndPct, Math.max(14, Math.round(14 + ratio * (writeEndPct - 14))));
    onProgress({
      phase: 'writing',
      overallPct: pct,
      partIndex: idx + 1,
      partCount: pages.length,
      partLabel: `Page 0x${page.address.toString(16)}`,
      message: `Writing flash page ${idx + 1}/${pages.length} (${Math.round(ratio * 100)}%)...`,
    });
  }

  if (verifyAfterWrite) {
    onLog(`[avr] Verifying ${pages.length} flash pages via STK500v2 read-back...`);
    for (let idx = 0; idx < pages.length; idx++) {
      const page = pages[idx];
      await loadAddressV2(page.address);

      const len = page.data.byteLength;
      const resp = await sendStk500v2Command(
        session,
        nextSeq(),
        new Uint8Array([STK2_CMD_READ_FLASH_ISP, (len >>> 8) & 0xff, len & 0xff, 0x20]),
        timing.commandTimeoutMs,
        signal,
      );
      if (resp.byteLength < len + 3 || resp[len + 2] !== STK2_STATUS_CMD_OK) {
        throw new Error(`STK500v2 READ_FLASH_ISP framing error at 0x${page.address.toString(16)}.`);
      }

      for (let b = 0; b < len; b++) {
        if (resp[2 + b] !== page.data[b]) {
          const badAddr = page.address + b;
          throw new Error(
            `Flash verification mismatch at 0x${badAddr.toString(16)}: expected 0x${page.data[b].toString(16).padStart(2, '0')}, read 0x${resp[2 + b].toString(16).padStart(2, '0')}.`,
          );
        }
      }

      const ratio = (idx + 1) / pages.length;
      const pct = Math.min(95, Math.max(63, Math.round(62 + ratio * 33)));
      onProgress({
        phase: 'writing',
        overallPct: pct,
        partIndex: idx + 1,
        partCount: pages.length,
        partLabel: `Verify 0x${page.address.toString(16)}`,
        message: `Verifying flash page ${idx + 1}/${pages.length} (${Math.round(ratio * 100)}%)...`,
      });
    }
    onLog(`[sha256] Verified ${pages.length} pages (${pages.length * board.pageSize} B) byte-for-byte.`);
  }

  await sendStk500v2Command(
    session,
    nextSeq(),
    new Uint8Array([STK2_CMD_LEAVE_PROGMODE_ISP, 0x01, 0x01]),
    timing.commandTimeoutMs,
    signal,
  );

  return { signature, bootloaderVersion };
}

/**
 * Flashes an Intel HEX (`.hex`) firmware image directly to an Arduino AVR board over Web Serial
 * using STK500v1 (Uno / Nano New & Old / Pro Mini) or STK500v2 (Mega 2560).
 */
export async function flashAvrHexImage(options: FlashAvrHexOptions): Promise<AvrFlashResult> {
  const {
    hexText,
    fileName = 'sketch.hex',
    boardId,
    port,
    verifyAfterWrite = true,
    skipSignatureCheck = false,
    reopenAfter = true,
    reconnectBaud = 115200,
    releasePortFromFlash,
    onProgress,
    onLog,
    signal,
  } = options;

  const timing: AvrFlashTimingOptions = {
    ...DEFAULT_TIMING,
    ...(options.timing ?? {}),
  };

  const inspection = inspectAvrHexForBoard(hexText, boardId);
  if (!inspection.valid || !inspection.pages) {
    const msg = inspection.error || 'Invalid Intel HEX firmware image.';
    onLog(`[error] ${msg}`);
    onProgress({
      phase: 'error',
      overallPct: 0,
      partIndex: 0,
      partCount: 1,
      partLabel: fileName,
      message: msg,
    });
    await releasePortFromFlash({ reopen: false }).catch(() => {});
    return {
      ok: false,
      boardId,
      reconnected: false,
      needsUserReconnect: false,
      error: msg,
    };
  }

  const { board, pages } = inspection;
  for (const warn of inspection.warnings) {
    onLog(`[warn] ${warn}`);
  }

  let session: WebSerialByteSession | null = null;
  let released = false;

  try {
    throwIfAborted(signal, 'AVR flash aborted before opening port.');
    onProgress({
      phase: 'connecting',
      overallPct: 5,
      partIndex: 1,
      partCount: pages.length,
      partLabel: board.shortLabel,
      message: `Resetting ${board.mcuName} & syncing ${board.protocol.toUpperCase()} @ ${board.baudRate} bps...`,
    });
    onLog(
      `[avr] Flashing "${fileName}" (${inspection.totalBytes} B -> ${pages.length} × ${board.pageSize} B pages) to ${board.name}`,
    );

    session = await WebSerialByteSession.open(port, board.baudRate);
    await pulseAvrBootloaderReset(session, timing, signal);

    const { signature, bootloaderVersion } =
      board.protocol === 'stk500v2'
        ? await flashViaStk500v2(
            session,
            board,
            pages,
            verifyAfterWrite,
            skipSignatureCheck,
            timing,
            onProgress,
            onLog,
            signal,
          )
        : await flashViaStk500v1(
            session,
            board,
            pages,
            verifyAfterWrite,
            skipSignatureCheck,
            timing,
            onProgress,
            onLog,
            signal,
          );

    onProgress({
      phase: 'resetting',
      overallPct: 96,
      partIndex: pages.length,
      partCount: pages.length,
      partLabel: 'Boot App',
      message: `Leaving ${board.protocol.toUpperCase()} bootloader & starting ${board.mcuName} sketch...`,
    });
    await session.close();
    session = null;

    await sleepAbortable(timing.bootDelayMs);

    let reconnected = false;
    let needsUserReconnect = false;
    if (reopenAfter) {
      onProgress({
        phase: 'reconnecting',
        overallPct: 98,
        partIndex: pages.length,
        partCount: pages.length,
        partLabel: 'Web Serial',
        message: `Re-acquiring Web Serial port at ${reconnectBaud} bps...`,
      });
      const rel = await releasePortFromFlash({
        reopen: true,
        reconnectBaud,
      });
      released = true;
      reconnected = rel.reconnected;
      needsUserReconnect = rel.needsUserReconnect;
    } else {
      await releasePortFromFlash({ reopen: false });
      released = true;
    }

    const signatureHex = formatSignature(signature);
    onLog(
      reconnected
        ? `[ready] Flashed ${inspection.totalBytes} B (${pages.length} pages) to ${board.mcuName} and reconnected at ${reconnectBaud} bps.`
        : `[ready] Flashed ${inspection.totalBytes} B (${pages.length} pages) to ${board.mcuName}.`,
    );
    onProgress({
      phase: 'done',
      overallPct: 100,
      partIndex: pages.length,
      partCount: pages.length,
      partLabel: 'Complete',
      message: reconnected
        ? `Flashed ${board.mcuName} & reconnected at ${reconnectBaud} bps.`
        : `Flashed ${board.mcuName} successfully.`,
    });

    return {
      ok: true,
      chipName: `${board.mcuName} (${bootloaderVersion})`,
      boardId,
      signatureHex,
      bootloaderVersion,
      pagesWritten: pages.length,
      bytesWritten: inspection.totalBytes,
      verified: verifyAfterWrite,
      reconnected,
      needsUserReconnect,
    };
  } catch (err) {
    if (signal?.aborted || isAbortLikeError(err)) {
      const abortMessage = 'AVR flash cancelled before writing flash.';
      onLog(`[warn] ${abortMessage}`);
      onProgress({
        phase: 'idle',
        overallPct: 0,
        partIndex: 0,
        partCount: pages.length,
        partLabel: 'Cancelled',
        message: abortMessage,
      });
      return {
        ok: false,
        aborted: true,
        boardId,
        reconnected: false,
        needsUserReconnect: false,
        error: abortMessage,
      };
    }

    const message = getErrorMessage(err);
    onLog(`[error] ${message}`);
    onProgress({
      phase: 'error',
      overallPct: 0,
      partIndex: 0,
      partCount: pages.length,
      partLabel: 'Failed',
      message,
    });
    return {
      ok: false,
      boardId,
      reconnected: false,
      needsUserReconnect: false,
      error: message,
    };
  } finally {
    if (session) {
      await session.close().catch(() => {});
    }
    if (!released) {
      await releasePortFromFlash({ reopen: false }).catch(() => {});
    }
  }
}
