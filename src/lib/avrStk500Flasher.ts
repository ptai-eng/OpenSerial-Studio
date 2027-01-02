import {
  AVR_BOARD_PROFILES,
  DEFAULT_AVR_FLASH_TIMING,
  formatAvrSignature,
  getAvrBoardProfile,
  getAvrErrorMessage,
  identifyKnownAvrSignature,
  inspectAvrHexForBoard,
  type AvrBoardId,
  type AvrBoardProfile,
  type AvrFlashTimingOptions,
  type AvrHexInspection,
  type AvrProtocolKind,
} from './avrBoards.ts';
import type {
  FlashExecutionResult,
  FlashPortReleaseOptions,
  FlashPortReleaseResult,
  FlashProgress,
} from './espFlashManifestClient.ts';
import type { WebSerialPortLike } from './espFlashReset.ts';
import {
  CRC_EOP,
  STK_ENTER_PROGMODE,
  STK_GET_PARAMETER,
  STK_GET_SYNC,
  STK_INSYNC,
  STK_LEAVE_PROGMODE,
  STK_LOAD_ADDRESS,
  STK_OK,
  STK_PROG_PAGE,
  STK_READ_PAGE,
  STK_READ_SIGN,
  STK_SET_DEVICE,
  buildStk1SetDevicePacket,
  flashViaStk500v1,
} from './stk500v1.ts';
import {
  STK2_CMD_ENTER_PROGMODE_ISP,
  STK2_CMD_LEAVE_PROGMODE_ISP,
  STK2_CMD_LOAD_ADDRESS,
  STK2_CMD_PROGRAM_FLASH_ISP,
  STK2_CMD_READ_FLASH_ISP,
  STK2_CMD_SIGN_ON,
  STK2_CMD_SPI_MULTI,
  STK2_MESSAGE_START,
  STK2_STATUS_CMD_OK,
  STK2_TOKEN,
  buildStk500v2Frame,
  flashViaStk500v2,
  sendStk500v2Command,
} from './stk500v2.ts';
import {
  WebSerialByteSession,
  isAbortLikeError,
  sleepAbortable,
  throwIfAborted,
} from './webSerialStream.ts';

export {
  AVR_BOARD_PROFILES,
  CRC_EOP,
  DEFAULT_AVR_FLASH_TIMING,
  STK2_CMD_ENTER_PROGMODE_ISP,
  STK2_CMD_LEAVE_PROGMODE_ISP,
  STK2_CMD_LOAD_ADDRESS,
  STK2_CMD_PROGRAM_FLASH_ISP,
  STK2_CMD_READ_FLASH_ISP,
  STK2_CMD_SIGN_ON,
  STK2_CMD_SPI_MULTI,
  STK2_MESSAGE_START,
  STK2_STATUS_CMD_OK,
  STK2_TOKEN,
  STK_ENTER_PROGMODE,
  STK_GET_PARAMETER,
  STK_GET_SYNC,
  STK_INSYNC,
  STK_LEAVE_PROGMODE,
  STK_LOAD_ADDRESS,
  STK_OK,
  STK_PROG_PAGE,
  STK_READ_PAGE,
  STK_READ_SIGN,
  STK_SET_DEVICE,
  buildStk1SetDevicePacket,
  buildStk500v2Frame,
  flashViaStk500v1,
  flashViaStk500v2,
  formatAvrSignature,
  getAvrBoardProfile,
  identifyKnownAvrSignature,
  inspectAvrHexForBoard,
  sendStk500v2Command,
};

export type {
  AvrBoardId,
  AvrBoardProfile,
  AvrFlashTimingOptions,
  AvrHexInspection,
  AvrProtocolKind,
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
    ...DEFAULT_AVR_FLASH_TIMING,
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

    const signatureHex = formatAvrSignature(signature);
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

    const message = getAvrErrorMessage(err);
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
