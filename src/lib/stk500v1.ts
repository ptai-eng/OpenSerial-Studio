import {
  formatAvrSignature,
  getAvrErrorMessage,
  identifyKnownAvrSignature,
  type AvrBoardProfile,
  type AvrFlashTimingOptions,
} from './avrBoards.ts';
import type { FlashProgress } from './espFlashManifestClient.ts';
import type { AvrFlashPage } from './intelHex.ts';
import {
  WebSerialByteSession,
  isAbortLikeError,
  sleepAbortable,
  throwIfAborted,
} from './webSerialStream.ts';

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

export function buildStk1SetDevicePacket(board: AvrBoardProfile): Uint8Array {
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

export async function flashViaStk500v1(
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
      `Failed to sync with STK500v1 bootloader on ${board.name} @ ${board.baudRate} bps (${getAvrErrorMessage(lastSyncErr)}). Try switching Nano New (115200) vs Old (57600) Bootloader or press Reset just before clicking Flash.`,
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
  onLog(`[avr] Detected MCU signature: ${formatAvrSignature(signature)} (${detectedMcu})`);

  if (
    !skipSignatureCheck &&
    (signature[0] !== board.signature[0] ||
      signature[1] !== board.signature[1] ||
      signature[2] !== board.signature[2])
  ) {
    throw new Error(
      `AVR signature mismatch: expected ${board.mcuName} (${formatAvrSignature(board.signature)}), detected ${detectedMcu} (${formatAvrSignature(signature)}). Select the matching board profile before flashing.`,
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
    await stk1ExpectInsyncOk(
      session,
      timing.commandTimeoutMs,
      `PROG_PAGE @ 0x${page.address.toString(16)}`,
      signal,
    );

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
