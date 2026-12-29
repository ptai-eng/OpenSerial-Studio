import { BaudProbeEvaluator } from './autoSerial.ts';
import {
  isDeviceLostError,
  isExpectedReaderReleaseError,
  isRecoverableSerialReadError,
} from './serialErrors.ts';
import { resolveEffectiveControlLinesBehavior, type SerialControlLinesMode } from './serialSignals.ts';

export interface AutoScanProgress {
  currentBaud: number;
  index: number;
  total: number;
}

export interface AutoScanResult {
  matchedBaud: number | null;
  cancelled: boolean;
  error?: string;
}

export interface AutoScanAbortState {
  cancelled: boolean;
  cancelReader: (() => void) | null;
  settlePromise?: Promise<void> | null;
}

export interface UsbSerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  open: (options: {
    baudRate: number;
    dataBits?: 7 | 8;
    stopBits?: 1 | 2;
    parity?: 'none' | 'even' | 'odd';
  }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number } | null;
}

export interface RunUsbAutoBaudParams {
  port: UsbSerialPortLike;
  candidates: number[];
  fallbackBaud: number;
  controlLinesMode: SerialControlLinesMode;
  abortState: AutoScanAbortState;
  isTokenValid: () => boolean;
  isPortStillCurrent: () => boolean;
  stopExistingReader: () => Promise<void>;
  reopenAtBaud: (baud: number) => Promise<void>;
  onRecoverFromDownloadMode: () => Promise<void>;
  onProgress?: (progress: AutoScanProgress) => void;
  onScanFinished: () => void;
  onMatched: (baud: number, replayBytes: Uint8Array | null) => void;
  onFallbackRestored: (cancelled: boolean) => void;
  onDeviceLost: () => void;
  onError: (msg: string, restored: boolean) => void;
  now?: () => number;
  delay?: (ms: number) => Promise<void>;
  maxSilentWaitMsForIndex?: (index: number) => number;
}

const defaultDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const defaultMaxSilentWaitMs = (index: number) => (index === 0 ? 3000 : index <= 2 ? 2200 : 1400);

/**
 * Probes candidate USB serial baud rates against a Web Serial port (or fake
 * `ReadableStream` test double), tolerating transient framing errors, recovering
 * once from download mode when policy permits, and preserving replay bytes.
 */
export async function runUsbAutoBaudScan(params: RunUsbAutoBaudParams): Promise<AutoScanResult> {
  const {
    port,
    candidates,
    fallbackBaud,
    controlLinesMode,
    abortState,
    isTokenValid,
    isPortStillCurrent,
    stopExistingReader,
    reopenAtBaud,
    onRecoverFromDownloadMode,
    onProgress,
    onScanFinished,
    onMatched,
    onFallbackRestored,
    onDeviceLost,
    onError,
  } = params;

  const now = params.now ?? Date.now;
  const delay = params.delay ?? defaultDelay;
  const getWaitMs = params.maxSilentWaitMsForIndex ?? defaultMaxSilentWaitMs;

  let weakBootMatch: { baud: number; bytes: Uint8Array } | null = null;
  let didRecoverDownloadMode = false;
  const controlBehavior = resolveEffectiveControlLinesBehavior(
    controlLinesMode,
    typeof port.getInfo === 'function' ? port.getInfo() : null,
  );

  const canTouchPort = () => isTokenValid() && isPortStillCurrent();
  const safeFinishScan = () => {
    if (isTokenValid()) onScanFinished();
  };
  let resolveSettle: (() => void) | null = null;

  try {
    await stopExistingReader();
    if (!canTouchPort()) {
      safeFinishScan();
      return { matchedBaud: null, cancelled: true };
    }
    abortState.settlePromise = new Promise<void>((resolve) => {
      resolveSettle = resolve;
    });
    await delay(100);

    for (let i = 0; i < candidates.length; i++) {
      if (abortState.cancelled || !canTouchPort()) {
        break;
      }

      const candidateBaud = candidates[i];
      if (isTokenValid()) {
        onProgress?.({
          currentBaud: candidateBaud,
          index: i + 1,
          total: candidates.length,
        });
      }

      let opened = false;
      try {
        await reopenAtBaud(candidateBaud);
        opened = true;
      } catch {
        // Skip baud rates rejected by the host UART driver
        if (!canTouchPort()) break;
        await port.close().catch(() => {});
        await delay(100);
        continue;
      }

      if (!opened) {
        if (!canTouchPort()) break;
        await port.close().catch(() => {});
        await delay(100);
        continue;
      }

      const maxSilentWaitMs = getWaitMs(i);
      const startMs = now();
      const evaluator = new BaudProbeEvaluator(startMs, maxSilentWaitMs);
      let matched = false;
      let replayBytes: Uint8Array | undefined;
      let sawDownloadMode = false;
      let rejected = false;
      let didCancelProbe = false;
      let activeProbeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      let cancelPromise: Promise<void> | null = null;
      let timerId: ReturnType<typeof setTimeout> | null = null;
      let armedDeadlineMs = evaluator.getDeadlineMs();
      let streamRotations = 0;

      const triggerCancel = () => {
        didCancelProbe = true;
        if (!cancelPromise && activeProbeReader) {
          const targetReader = activeProbeReader;
          cancelPromise = targetReader.cancel().catch(() => {});
        }
      };

      const armTimerForDeadline = (targetDeadlineMs: number) => {
        if (timerId !== null) clearTimeout(timerId);
        armedDeadlineMs = targetDeadlineMs;
        const delayMs = Math.max(20, targetDeadlineMs - now());
        timerId = setTimeout(triggerCancel, delayMs);
      };

      abortState.cancelReader = triggerCancel;
      armTimerForDeadline(armedDeadlineMs);

      try {
        while (
          !didCancelProbe &&
          !abortState.cancelled &&
          canTouchPort() &&
          now() < armedDeadlineMs
        ) {
          let readableWait = 0;
          while (
            !port.readable &&
            readableWait < 10 &&
            !didCancelProbe &&
            !abortState.cancelled &&
            canTouchPort() &&
            now() < armedDeadlineMs
          ) {
            await delay(40);
            readableWait += 1;
          }
          if (!port.readable || port.readable.locked) {
            break;
          }

          const probeReader: ReadableStreamDefaultReader<Uint8Array> = port.readable.getReader();
          activeProbeReader = probeReader;
          cancelPromise = null;
          let gotStreamEof = false;

          try {
            while (!didCancelProbe && !abortState.cancelled && canTouchPort()) {
              const { value, done } = await probeReader.read();
              if (done) {
                gotStreamEof = true;
                break;
              }
              if (!value || value.length === 0) continue;

              const step = evaluator.push(value, now());
              if (step.decision === 'locked') {
                matched = true;
                replayBytes = step.replayBytes;
                break;
              }
              if (step.decision === 'download_mode') {
                sawDownloadMode = true;
                break;
              }
              if (step.decision === 'rejected') {
                rejected = true;
                break;
              }
              if (step.nextDeadlineMs < armedDeadlineMs) {
                armTimerForDeadline(step.nextDeadlineMs);
              }
            }
          } catch (probeErr: unknown) {
            if (isDeviceLostError(probeErr)) {
              throw probeErr;
            }
            if (
              isExpectedReaderReleaseError(
                probeErr,
                !didCancelProbe && !abortState.cancelled && canTouchPort(),
              )
            ) {
              break;
            }
            if (isRecoverableSerialReadError(probeErr)) {
              const errStep = evaluator.noteRecoverableError(now());
              if (errStep.decision === 'rejected') {
                rejected = true;
                break;
              }
              if (errStep.nextDeadlineMs < armedDeadlineMs) {
                armTimerForDeadline(errStep.nextDeadlineMs);
              }
              continue;
            }
            break;
          } finally {
            if (activeProbeReader === probeReader) {
              activeProbeReader = null;
            }
            if (cancelPromise) {
              await cancelPromise;
              cancelPromise = null;
            }
            try {
              probeReader.releaseLock();
            } catch {
              // Lock already released
            }
          }

          if (matched || sawDownloadMode || rejected) {
            break;
          }
          if (gotStreamEof) {
            streamRotations += 1;
            if (streamRotations > 3) {
              break;
            }
            await delay(40);
          }
        }
      } finally {
        if (timerId !== null) clearTimeout(timerId);
        abortState.cancelReader = null;
        if (!matched && activeProbeReader) {
          triggerCancel();
        }
        if (cancelPromise) {
          await cancelPromise;
        }
      }

      if (!canTouchPort()) {
        if (!isPortStillCurrent()) {
          await port.close().catch(() => {});
        }
        safeFinishScan();
        return { matchedBaud: null, cancelled: true };
      }

      const shouldTryBootReset =
        !matched &&
        !didRecoverDownloadMode &&
        controlBehavior.allowAutoResetWatchdog &&
        !abortState.cancelled &&
        (sawDownloadMode || (i === 0 && evaluator.getTotalByteCount() === 0));

      if (shouldTryBootReset) {
        didRecoverDownloadMode = true;
        await onRecoverFromDownloadMode();
        if (!canTouchPort()) {
          if (!isPortStillCurrent()) await port.close().catch(() => {});
          break;
        }
        await port.close().catch(() => {});
        await delay(150);
        if (!canTouchPort()) break;
        // Retry this candidate once now that the MCU is booted cleanly
        i -= 1;
        continue;
      }

      if (!matched && !sawDownloadMode && !rejected && !abortState.cancelled) {
        const timeoutOutcome = evaluator.onTimeout();
        if (timeoutOutcome.decision === 'locked') {
          matched = true;
          replayBytes = timeoutOutcome.replayBytes;
        } else if (timeoutOutcome.decision === 'weak_boot_match' && !weakBootMatch) {
          weakBootMatch = {
            baud: candidateBaud,
            bytes: timeoutOutcome.replayBytes ?? new Uint8Array(0),
          };
        }
      }

      if (matched) {
        if (didCancelProbe || !port.readable) {
          if (!canTouchPort()) {
            safeFinishScan();
            return { matchedBaud: null, cancelled: true };
          }
          await port.close().catch(() => {});
          await delay(120);
          if (!canTouchPort()) {
            safeFinishScan();
            return { matchedBaud: null, cancelled: true };
          }
          await reopenAtBaud(candidateBaud);
        }
        if (!canTouchPort()) {
          safeFinishScan();
          return { matchedBaud: null, cancelled: true };
        }
        safeFinishScan();
        onMatched(candidateBaud, replayBytes && replayBytes.length > 0 ? replayBytes : null);
        return { matchedBaud: candidateBaud, cancelled: false };
      }

      if (!canTouchPort()) break;
      await port.close().catch(() => {});
      await delay(120);
    }

    const wasCancelled = abortState.cancelled;
    safeFinishScan();

    if (!canTouchPort()) {
      return { matchedBaud: null, cancelled: true };
    }

    if (!wasCancelled && weakBootMatch) {
      await reopenAtBaud(weakBootMatch.baud);
      if (!canTouchPort()) {
        return { matchedBaud: null, cancelled: true };
      }
      onMatched(
        weakBootMatch.baud,
        weakBootMatch.bytes.length > 0 ? weakBootMatch.bytes : null,
      );
      return { matchedBaud: weakBootMatch.baud, cancelled: false };
    }

    await reopenAtBaud(fallbackBaud);
    if (!canTouchPort()) {
      return { matchedBaud: null, cancelled: true };
    }
    onFallbackRestored(wasCancelled);
    return { matchedBaud: null, cancelled: wasCancelled };
  } catch (err: unknown) {
    safeFinishScan();

    if (isDeviceLostError(err)) {
      if (canTouchPort()) {
        await port.close().catch(() => {});
        if (!canTouchPort()) {
          return { matchedBaud: null, cancelled: true, error: 'Device was physically unplugged' };
        }
        onDeviceLost();
        return { matchedBaud: null, cancelled: false, error: 'Device was physically unplugged' };
      }
      return { matchedBaud: null, cancelled: true, error: 'Device was physically unplugged' };
    }

    const msg = err instanceof Error ? err.message : 'Baud auto-scan failed';
    if (canTouchPort()) {
      try {
        await port.close().catch(() => {});
        await delay(50);
        if (!canTouchPort()) {
          return { matchedBaud: null, cancelled: true, error: msg };
        }
        await reopenAtBaud(fallbackBaud);
        if (!canTouchPort()) {
          return { matchedBaud: null, cancelled: true, error: msg };
        }
        onError(msg, true);
      } catch {
        if (!canTouchPort()) {
          return { matchedBaud: null, cancelled: true, error: msg };
        }
        onError(msg, false);
      }
      return { matchedBaud: null, cancelled: false, error: msg };
    }
    return { matchedBaud: null, cancelled: true, error: msg };
  } finally {
    if (resolveSettle) {
      abortState.settlePromise = null;
      resolveSettle();
    }
  }
}
