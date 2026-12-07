import type {
  FlashExecutionResult,
  FlashPortReleaseOptions,
  FlashPortReleaseResult,
  FlashProgress,
  WebSerialPortLike,
} from './espFlasher.ts';
import {
  WebSerialByteSession,
  isAbortLikeError,
  sleepAbortable,
  throwIfAborted,
} from './webSerialStream.ts';

export const MICROPYTHON_MAX_SCRIPT_BYTES = 256 * 1024;
export const MICROPYTHON_DEFAULT_CHUNK_BYTES = 128;
export const MICROPYTHON_DEFAULT_BAUD = 115200;

export type MicroPythonPresetId = 'all_in_one' | 'virtual_shield' | 'telemetry' | 'custom';

const SAFE_MPY_FILENAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}\.py$/;
const TMP_UPLOAD_FILENAME = '_os_tmp.py';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

const CTRL_A = new Uint8Array([0x01]);
const CTRL_B = new Uint8Array([0x02]);
const CTRL_C_BURST = new Uint8Array([0x0d, 0x03, 0x03]);
const CTRL_D = new Uint8Array([0x04]);
const RAW_REPL_PROMPT_SUFFIX = textEncoder.encode('raw REPL; CTRL-B to exit\r\n>');
const RAW_REPL_ALT_SUFFIX = textEncoder.encode('raw REPL; CTRL-B to exit\n>');
const OK_PREFIX = textEncoder.encode('OK');
const EOT_BYTE = new Uint8Array([0x04]);
const PROMPT_GT = new Uint8Array([0x3e]); // '>'

export interface MicroPythonTimingOptions {
  drainMs: number;
  interruptDelayMs: number;
  enterRawTimeoutMs: number;
  execTimeoutMs: number;
  exitDelayMs: number;
  bootDelayMs: number;
  enterAttempts: number;
}

const DEFAULT_TIMING: MicroPythonTimingOptions = {
  drainMs: 80,
  interruptDelayMs: 120,
  enterRawTimeoutMs: 2000,
  execTimeoutMs: 4000,
  exitDelayMs: 60,
  bootDelayMs: 450,
  enterAttempts: 3,
};

export type MicroPythonPathValidation =
  | { valid: true; fileName: string }
  | { valid: false; error: string };

export type MicroPythonScriptValidation =
  | {
      valid: true;
      bytes: Uint8Array;
      normalizedText: string;
      crc32: number;
      lineCount: number;
    }
  | { valid: false; error: string };

export interface DeployMicroPythonOptions {
  scriptText: string;
  targetFileName?: string;
  port: WebSerialPortLike;
  baudRate?: number;
  softReboot?: boolean;
  reopenAfter?: boolean;
  verifyCrc32?: boolean;
  normalizeLineEndings?: boolean;
  chunkSize?: number;
  timing?: Partial<MicroPythonTimingOptions>;
  releasePortFromFlash: (options?: FlashPortReleaseOptions) => Promise<FlashPortReleaseResult>;
  onProgress: (progress: FlashProgress) => void;
  onLog: (line: string) => void;
  signal?: AbortSignal;
}

export interface MicroPythonDeployResult extends FlashExecutionResult {
  targetFileName?: string;
  bytesWritten?: number;
  crc32Hex?: string;
  platformInfo?: string;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Standard IEEE 802.3 CRC-32 matching Python `binascii.crc32(data) & 0xFFFFFFFF`.
 */
export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function bytesToHexLower(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Validates that the target filename on MicroPython flash is a safe single-segment `.py` path.
 * Blocks directory traversal (`..`, `/`, `\`), hidden dotfiles, quotes, and control characters.
 */
export function validateMicroPythonTargetPath(rawPath: string): MicroPythonPathValidation {
  const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!trimmed) {
    return { valid: false, error: 'Target filename is required (e.g. main.py).' };
  }
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    return {
      valid: false,
      error: 'Target filename must be a single root filename without path separators or "..".',
    };
  }
  if (trimmed === TMP_UPLOAD_FILENAME) {
    return {
      valid: false,
      error: `Filename "${TMP_UPLOAD_FILENAME}" is reserved for atomic upload staging.`,
    };
  }
  if (!SAFE_MPY_FILENAME_REGEX.test(trimmed)) {
    return {
      valid: false,
      error:
        'Filename must start with a letter/digit, end with ".py", and use only [A-Za-z0-9._-] (max 64 chars).',
    };
  }
  return { valid: true, fileName: trimmed };
}

export function normalizeMicroPythonScript(
  scriptText: string,
  normalizeLineEndings = true,
): MicroPythonScriptValidation {
  if (typeof scriptText !== 'string' || scriptText.trim().length === 0) {
    return { valid: false, error: 'MicroPython script is empty.' };
  }
  const normalizedText = normalizeLineEndings
    ? scriptText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    : scriptText;
  const bytes = textEncoder.encode(normalizedText);
  if (bytes.byteLength === 0) {
    return { valid: false, error: 'MicroPython script encoded to 0 bytes.' };
  }
  if (bytes.byteLength > MICROPYTHON_MAX_SCRIPT_BYTES) {
    return {
      valid: false,
      error: `Script size (${bytes.byteLength} B) exceeds MicroPython browser deploy limit (${MICROPYTHON_MAX_SCRIPT_BYTES} B).`,
    };
  }
  const crc32 = computeCrc32(bytes);
  const lineCount = normalizedText.split('\n').length;
  return { valid: true, bytes, normalizedText, crc32, lineCount };
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err || 'Unknown MicroPython deploy error');
}

/**
 * Enters MicroPython Raw REPL by sending Ctrl+C interrupts followed by Ctrl+A.
 */
async function enterRawRepl(
  session: WebSerialByteSession,
  timing: MicroPythonTimingOptions,
  onLog: (line: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= timing.enterAttempts; attempt++) {
    throwIfAborted(signal, 'MicroPython deploy aborted before entering Raw REPL.');
    onLog(`[mpy] Interrupting running script & entering Raw REPL (attempt ${attempt}/${timing.enterAttempts})...`);

    await session.write(CTRL_C_BURST);
    await sleepAbortable(timing.interruptDelayMs, signal);
    await session.drain(Math.min(60, timing.drainMs), signal);

    // Second interrupt burst breaks tight stdout/polling loops cleanly
    await session.write(CTRL_C_BURST);
    await sleepAbortable(Math.max(20, Math.floor(timing.interruptDelayMs / 2)), signal);
    await session.drain(Math.min(40, timing.drainMs), signal);

    await session.write(new Uint8Array([0x0d, CTRL_A[0]]));

    try {
      const bannerBytes = await session.readUntil(
        PROMPT_GT,
        timing.enterRawTimeoutMs,
        16_384,
        signal,
      );
      const bannerText = textDecoder.decode(bannerBytes);
      if (
        bannerText.includes('raw REPL') ||
        endsWithBytes(bannerBytes, RAW_REPL_PROMPT_SUFFIX) ||
        endsWithBytes(bannerBytes, RAW_REPL_ALT_SUFFIX)
      ) {
        onLog('[mpy] Entered MicroPython Raw REPL cleanly.');
        return;
      }

      // Some boards still had residual '>' from friendly REPL '>>> ' before printing raw REPL banner
      if (bannerText.includes('>>>')) {
        const secondBanner = await session.readUntil(
          RAW_REPL_PROMPT_SUFFIX,
          timing.enterRawTimeoutMs,
          16_384,
          signal,
        );
        if (textDecoder.decode(secondBanner).includes('raw REPL')) {
          onLog('[mpy] Entered MicroPython Raw REPL cleanly.');
          return;
        }
      }
      lastErr = new Error(
        `Unexpected REPL prompt while entering Raw REPL: "${bannerText.trim().slice(-60)}"`,
      );
    } catch (err) {
      if (isAbortLikeError(err)) throw err;
      lastErr = err;
    }
  }

  throw new Error(
    `Could not enter MicroPython Raw REPL (${getErrorMessage(lastErr)}). Ensure MicroPython firmware is installed on this board and no other serial monitor is attached.`,
  );
}

function endsWithBytes(haystack: Uint8Array, suffix: Uint8Array): boolean {
  if (haystack.byteLength < suffix.byteLength) return false;
  const offset = haystack.byteLength - suffix.byteLength;
  for (let i = 0; i < suffix.byteLength; i++) {
    if (haystack[offset + i] !== suffix[i]) return false;
  }
  return true;
}

/**
 * Executes a single Python snippet in MicroPython Raw REPL and parses the
 * `OK<stdout>\x04<stderr>\x04>` response contract.
 */
async function execRawRepl(
  session: WebSerialByteSession,
  code: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string }> {
  const payload = textEncoder.encode(code);
  // Write in bounded 128-byte USB-CDC slices to avoid overflowing small UART/CDC FIFOs
  const writeSlice = 128;
  for (let i = 0; i < payload.byteLength; i += writeSlice) {
    await session.write(payload.subarray(i, Math.min(payload.byteLength, i + writeSlice)));
  }
  await session.write(CTRL_D);

  // Wait for 'OK' acknowledgment (skipping any stray leading '>' prompt characters)
  await session.readUntil(OK_PREFIX, timeoutMs, 8192, signal);

  const stdoutRaw = await session.readUntil(EOT_BYTE, timeoutMs, 32_768, signal);
  const stderrRaw = await session.readUntil(EOT_BYTE, timeoutMs, 32_768, signal);
  await session.readUntil(PROMPT_GT, timeoutMs, 1024, signal);

  const stdout = textDecoder.decode(stdoutRaw.subarray(0, stdoutRaw.byteLength - 1));
  const stderr = textDecoder.decode(stderrRaw.subarray(0, stderrRaw.byteLength - 1));

  if (stderr.trim().length > 0) {
    throw new Error(`MicroPython execution error: ${stderr.trim()}`);
  }

  return { stdout, stderr };
}

function buildVerifySnippet(tmpFileName: string): string {
  return [
    'try:',
    ' import binascii as _ba',
    ' _cf = _ba.crc32',
    'except Exception:',
    ' try:',
    '  import ubinascii as _ba',
    '  _cf = _ba.crc32',
    ' except Exception:',
    '  _cf = None',
    '_n = 0',
    '_c = 0',
    `with open('${tmpFileName}', 'rb') as _vf:`,
    ' while True:',
    '  _b = _vf.read(256)',
    '  if not _b:',
    '   break',
    '  _n += len(_b)',
    '  if _cf:',
    '   _c = _cf(_b, _c)',
    '  else:',
    '   _c ^= 0xFFFFFFFF',
    '   for _x in _b:',
    '    _c ^= _x',
    '    for _ in range(8):',
    '     _c = (_c >> 1) ^ (0xEDB88320 if (_c & 1) else 0)',
    '   _c ^= 0xFFFFFFFF',
    'print(_n, _c & 0xFFFFFFFF)',
  ].join('\n');
}

/**
 * Deploys a MicroPython script directly to flash over Web Serial Raw REPL:
 * 1. Validates safe target filename & script bounds.
 * 2. Interrupts active script (`Ctrl+C`) and enters Raw REPL (`Ctrl+A`).
 * 3. Streams binary-safe hex chunks into `_os_tmp.py` (never half-overwriting `main.py`).
 * 4. Verifies exact byte length and IEEE CRC-32 on-device.
 * 5. Atomically swaps `_os_tmp.py` -> target filename, exits Raw REPL (`Ctrl+B`),
 *    soft-reboots (`Ctrl+D`), and hands Web Serial cleanly back to OpenSerial Studio.
 */
export async function deployMicroPythonScript(
  options: DeployMicroPythonOptions,
): Promise<MicroPythonDeployResult> {
  const {
    scriptText,
    targetFileName = 'main.py',
    port,
    baudRate = MICROPYTHON_DEFAULT_BAUD,
    softReboot = true,
    reopenAfter = true,
    verifyCrc32 = true,
    normalizeLineEndings = true,
    chunkSize = MICROPYTHON_DEFAULT_CHUNK_BYTES,
    releasePortFromFlash,
    onProgress,
    onLog,
    signal,
  } = options;

  const timing: MicroPythonTimingOptions = {
    ...DEFAULT_TIMING,
    ...(options.timing ?? {}),
  };

  const pathCheck = validateMicroPythonTargetPath(targetFileName);
  if (!pathCheck.valid) {
    onLog(`[error] ${pathCheck.error}`);
    onProgress({
      phase: 'error',
      overallPct: 0,
      partIndex: 0,
      partCount: 1,
      partLabel: targetFileName,
      message: pathCheck.error,
    });
    await releasePortFromFlash({ reopen: false }).catch(() => {});
    return {
      ok: false,
      reconnected: false,
      needsUserReconnect: false,
      error: pathCheck.error,
    };
  }

  const scriptCheck = normalizeMicroPythonScript(scriptText, normalizeLineEndings);
  if (!scriptCheck.valid) {
    onLog(`[error] ${scriptCheck.error}`);
    onProgress({
      phase: 'error',
      overallPct: 0,
      partIndex: 0,
      partCount: 1,
      partLabel: pathCheck.fileName,
      message: scriptCheck.error,
    });
    await releasePortFromFlash({ reopen: false }).catch(() => {});
    return {
      ok: false,
      reconnected: false,
      needsUserReconnect: false,
      error: scriptCheck.error,
    };
  }

  const safeChunkSize = Math.max(32, Math.min(512, Math.floor(chunkSize)));
  const totalBytes = scriptCheck.bytes.byteLength;
  const expectedCrcHex = scriptCheck.crc32.toString(16).padStart(8, '0');
  const totalChunks = Math.max(1, Math.ceil(totalBytes / safeChunkSize));

  let session: WebSerialByteSession | null = null;
  let released = false;
  let tempFileOpened = false;
  let enteredRaw = false;

  try {
    throwIfAborted(signal, 'MicroPython deploy aborted before opening serial port.');

    onProgress({
      phase: 'connecting',
      overallPct: 5,
      partIndex: 1,
      partCount: 1,
      partLabel: pathCheck.fileName,
      message: `Opening Web Serial @ ${baudRate} bps & entering MicroPython Raw REPL...`,
    });
    onLog(
      `[mpy] Deploying "${pathCheck.fileName}" (${totalBytes} B, ${scriptCheck.lineCount} lines, CRC32 0x${expectedCrcHex}) @ ${baudRate} bps`,
    );

    session = await WebSerialByteSession.open(port, baudRate);
    // Assert DTR=true so RP2040 Pico & ESP32-S3 Native USB-CDC transmit REPL responses
    await session.setSignals({ dataTerminalReady: true, requestToSend: false }).catch(() => {});
    await session.drain(timing.drainMs, signal);

    await enterRawRepl(session, timing, onLog, signal);
    enteredRaw = true;

    let platformInfo = 'MicroPython';
    try {
      const infoRes = await execRawRepl(
        session,
        'import sys\nprint(sys.platform, sys.version)',
        timing.execTimeoutMs,
        signal,
      );
      const trimmedInfo = infoRes.stdout.trim().split('\n')[0]?.trim();
      if (trimmedInfo) {
        platformInfo = trimmedInfo.slice(0, 96);
        onLog(`[mpy] Detected runtime: ${platformInfo}`);
      }
    } catch (err) {
      if (isAbortLikeError(err)) throw err;
      onLog('[warn] Could not read sys.platform banner; continuing upload...');
    }

    throwIfAborted(signal, 'MicroPython deploy aborted before writing flash.');

    onProgress({
      phase: 'writing',
      overallPct: 14,
      partIndex: 1,
      partCount: 1,
      partLabel: pathCheck.fileName,
      message: `Staging ${pathCheck.fileName} (${totalBytes} B) via atomic temp file...`,
    });

    await execRawRepl(
      session,
      `_f = open('${TMP_UPLOAD_FILENAME}', 'wb')`,
      timing.execTimeoutMs,
      signal,
    );
    tempFileOpened = true;

    let writtenBytes = 0;
    for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
      throwIfAborted(signal, 'MicroPython deploy aborted during staging write.');
      const start = chunkIdx * safeChunkSize;
      const end = Math.min(totalBytes, start + safeChunkSize);
      const slice = scriptCheck.bytes.subarray(start, end);
      const hex = bytesToHexLower(slice);

      await execRawRepl(
        session,
        `_f.write(bytes.fromhex('${hex}'))`,
        timing.execTimeoutMs,
        signal,
      );

      writtenBytes = end;
      const ratio = totalBytes > 0 ? writtenBytes / totalBytes : 1;
      const pct = Math.min(86, Math.max(15, Math.round(15 + ratio * 71)));
      onProgress({
        phase: 'writing',
        overallPct: pct,
        partIndex: 1,
        partCount: 1,
        partLabel: pathCheck.fileName,
        message: `Writing ${pathCheck.fileName} (${writtenBytes}/${totalBytes} B · ${Math.round(ratio * 100)}%)...`,
      });
    }

    await execRawRepl(session, '_f.close()', timing.execTimeoutMs, signal);
    tempFileOpened = false;

    if (verifyCrc32) {
      onProgress({
        phase: 'writing',
        overallPct: 90,
        partIndex: 1,
        partCount: 1,
        partLabel: 'CRC-32 Verify',
        message: 'Verifying uploaded file size & IEEE CRC-32 on MCU...',
      });
      const verifyRes = await execRawRepl(
        session,
        buildVerifySnippet(TMP_UPLOAD_FILENAME),
        Math.max(timing.execTimeoutMs, 6000),
        signal,
      );
      const tokens = verifyRes.stdout.trim().split(/\s+/);
      const remoteLen = Number.parseInt(tokens[0] ?? '', 10);
      const remoteCrc = Number.parseInt(tokens[1] ?? '', 10) >>> 0;
      if (remoteLen !== totalBytes || remoteCrc !== scriptCheck.crc32) {
        throw new Error(
          `Integrity check failed on MCU: expected ${totalBytes} B / CRC32 0x${expectedCrcHex}, got ${remoteLen} B / CRC32 0x${remoteCrc.toString(16).padStart(8, '0')}. Original ${pathCheck.fileName} was left untouched.`,
        );
      }
      onLog(`[sha256] Verified ${remoteLen} B · CRC-32 0x${expectedCrcHex} on device flash.`);
    }

    // Atomic swap temp -> target filename
    await execRawRepl(
      session,
      [
        'import os',
        'try:',
        ` os.remove('${pathCheck.fileName}')`,
        'except OSError:',
        ' pass',
        `os.rename('${TMP_UPLOAD_FILENAME}', '${pathCheck.fileName}')`,
        'for _k in ("_f","_n","_c","_vf","_b","_cf","_ba"):',
        ' try:',
        '  del globals()[_k]',
        ' except Exception:',
        '  pass',
      ].join('\n'),
      timing.execTimeoutMs,
      signal,
    );
    onLog(`[mpy] Committed "${pathCheck.fileName}" atomically to flash.`);

    onProgress({
      phase: 'resetting',
      overallPct: 95,
      partIndex: 1,
      partCount: 1,
      partLabel: softReboot ? 'Soft Reboot' : 'Exit REPL',
      message: softReboot
        ? `Exiting Raw REPL & soft-rebooting MCU to run ${pathCheck.fileName}...`
        : 'Exiting Raw REPL cleanly...',
    });

    await session.write(CTRL_B);
    enteredRaw = false;
    await sleepAbortable(timing.exitDelayMs);

    if (softReboot) {
      await session.write(CTRL_D);
      onLog(`[reset] Sent Ctrl+D soft reboot to execute ${pathCheck.fileName}.`);
    }

    await session.close();
    session = null;

    if (softReboot) {
      await sleepAbortable(timing.bootDelayMs);
    }

    let reconnected = false;
    let needsUserReconnect = false;
    if (reopenAfter) {
      onProgress({
        phase: 'reconnecting',
        overallPct: 98,
        partIndex: 1,
        partCount: 1,
        partLabel: 'Web Serial',
        message: `Re-acquiring Web Serial port at ${baudRate} bps...`,
      });
      const rel = await releasePortFromFlash({
        reopen: true,
        reconnectBaud: baudRate,
      });
      released = true;
      reconnected = rel.reconnected;
      needsUserReconnect = rel.needsUserReconnect;
    } else {
      await releasePortFromFlash({ reopen: false });
      released = true;
    }

    onLog(
      reconnected
        ? `[ready] Deployed ${pathCheck.fileName} (${totalBytes} B) and reconnected at ${baudRate} bps.`
        : `[ready] Deployed ${pathCheck.fileName} (${totalBytes} B) successfully.`,
    );
    onProgress({
      phase: 'done',
      overallPct: 100,
      partIndex: 1,
      partCount: 1,
      partLabel: 'Complete',
      message: reconnected
        ? `Deployed ${pathCheck.fileName} & reconnected at ${baudRate} bps.`
        : `Deployed ${pathCheck.fileName} successfully.`,
    });

    return {
      ok: true,
      chipName: platformInfo,
      targetFileName: pathCheck.fileName,
      bytesWritten: totalBytes,
      crc32Hex: expectedCrcHex,
      platformInfo,
      reconnected,
      needsUserReconnect,
    };
  } catch (err) {
    // Best-effort cleanup of temp staging file if Raw REPL is still open
    if (session && enteredRaw) {
      const cleanupLines = [
        ...(tempFileOpened ? ['try:\n _f.close()\nexcept Exception:\n pass'] : []),
        `import os\ntry:\n os.remove('${TMP_UPLOAD_FILENAME}')\nexcept Exception:\n pass`,
      ].join('\n');
      await execRawRepl(session, cleanupLines, 800).catch(() => {});
      await session.write(CTRL_B).catch(() => {});
    }

    if (signal?.aborted || isAbortLikeError(err)) {
      const abortMessage = 'MicroPython deploy cancelled by user.';
      onLog(`[warn] ${abortMessage}`);
      onProgress({
        phase: 'idle',
        overallPct: 0,
        partIndex: 0,
        partCount: 1,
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

    const message = getErrorMessage(err);
    onLog(`[error] ${message}`);
    onProgress({
      phase: 'error',
      overallPct: 0,
      partIndex: 0,
      partCount: 1,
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
    if (session) {
      await session.close().catch(() => {});
    }
    if (!released) {
      await releasePortFromFlash({ reopen: false }).catch(() => {});
    }
  }
}
