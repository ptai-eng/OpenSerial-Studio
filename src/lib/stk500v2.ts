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

export async function sendStk500v2Command(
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

export async function flashViaStk500v2(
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
      `Failed to sign on to STK500v2 bootloader on ${board.name} @ ${board.baudRate} bps (${getAvrErrorMessage(lastErr)}).`,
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
  onLog(`[avr] Detected MCU signature: ${formatAvrSignature(signature)} (${detectedMcu})`);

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
      `AVR signature mismatch: expected ${board.mcuName} (${formatAvrSignature(board.signature)}), detected ${detectedMcu} (${formatAvrSignature(signature)}).`,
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
