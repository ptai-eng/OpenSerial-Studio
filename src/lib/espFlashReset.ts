import type { IEspLoaderTerminal, ResetConstructors } from 'esptool-js';
import {
  pulseHardwareResetSignals,
  type HardwareResetSignalOptions,
  type SerialControlSignals,
  type SerialSignalPortLike,
} from './serialSignals.ts';

export interface EsptoolLoaderAdapter {
  IS_STUB: boolean;
  main: (mode?: 'default_reset' | 'no_reset' | 'no_reset_no_sync') => Promise<string>;
  eraseFlash: () => Promise<unknown>;
  writeFlash: (options: {
    fileArray: Array<{ data: Uint8Array; address: number }>;
    flashSize: 'keep';
    flashMode: 'keep';
    flashFreq: 'keep';
    eraseAll: boolean;
    compress: boolean;
    reportProgress?: (fileIndex: number, written: number, total: number) => void;
  }) => Promise<void>;
  after: (mode?: 'hard_reset' | 'soft_reset' | 'no_reset' | 'no_reset_stub') => Promise<void>;
}

export interface EsptoolTransportAdapter {
  device?: WebSerialPortLike;
  _DTR_state?: boolean;
  setDTR?: (state: boolean) => Promise<void>;
  setRTS?: (state: boolean) => Promise<void>;
  setSignals?: (dtr: boolean, rts: boolean, breakSignal?: boolean) => Promise<void>;
  disconnect: () => Promise<void>;
}

export type EsptoolModuleFactory = () => Promise<{
  ESPLoader: new (options: {
    transport: any;
    baudrate: number;
    romBaudrate: number;
    terminal?: IEspLoaderTerminal;
    debugLogging?: boolean;
    resetConstructors?: ResetConstructors;
  }) => EsptoolLoaderAdapter;
  Transport: new (device: any, tracing?: boolean) => EsptoolTransportAdapter;
}>;

export interface WebSerialPortLike {
  readable?: ReadableStream<Uint8Array> | null;
  writable?: WritableStream<Uint8Array> | null;
  open?: (options: { baudRate: number }) => Promise<void>;
  close?: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
  setSignals?: (signals: {
    dataTerminalReady?: boolean;
    requestToSend?: boolean;
    break?: boolean;
  }) => Promise<void>;
}

export interface WebSerialResetStrategyOptions {
  /** Override host OS detection for RTS-before-DTR signal sequencing. */
  preferRtsBeforeDtr?: boolean;
  /** Gap in ms between setting RTS and flushing via DTR (default: 5 ms). */
  rtsToDtrGapMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isWindowsHost(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? nav.platform ?? '';
  const ua = nav.userAgent ?? '';
  return /Win/i.test(`${platform} ${ua}`);
}

async function applySingleControlSignal(
  transport: EsptoolTransportAdapter,
  signal: { requestToSend?: boolean; dataTerminalReady?: boolean },
): Promise<void> {
  if (typeof transport.device?.setSignals === 'function') {
    if (signal.dataTerminalReady !== undefined) {
      transport._DTR_state = signal.dataTerminalReady;
    }
    await transport.device.setSignals(signal);
    return;
  }
  if (signal.requestToSend !== undefined && typeof transport.setRTS === 'function') {
    await transport.setRTS(signal.requestToSend);
  }
  if (signal.dataTerminalReady !== undefined && typeof transport.setDTR === 'function') {
    await transport.setDTR(signal.dataTerminalReady);
  }
}

async function applyCombinedControlSignals(
  transport: EsptoolTransportAdapter,
  dtr: boolean,
  rts: boolean,
): Promise<void> {
  if (typeof transport.setSignals === 'function') {
    transport._DTR_state = dtr;
    await transport.setSignals(dtr, rts);
    return;
  }
  if (typeof transport.device?.setSignals === 'function') {
    transport._DTR_state = dtr;
    await transport.device.setSignals({ dataTerminalReady: dtr, requestToSend: rts });
  }
}

async function runRtsBeforeDtrReset(
  transport: EsptoolTransportAdapter,
  resetDelay: number,
  gapMs: number,
): Promise<void> {
  // Queue RTS=true before flushing with DTR=false -> atomic USB (DTR=0, RTS=1) so EN pulls LOW.
  await applySingleControlSignal(transport, { requestToSend: true });
  await sleep(gapMs);
  await applySingleControlSignal(transport, { dataTerminalReady: false });
  await sleep(100);
  // Queue RTS=false before DTR=true; after >=2ms on Windows usbser.sys, DTR=true issues one atomic
  // SET_CONTROL_LINE_STATE (DTR=1, RTS=0) instead of a transient (DTR=1, RTS=1) flash-boot glitch.
  await applySingleControlSignal(transport, { requestToSend: false });
  await sleep(gapMs);
  await applySingleControlSignal(transport, { dataTerminalReady: true });
  await sleep(resetDelay);
  await applySingleControlSignal(transport, { dataTerminalReady: false });
}

async function runSimultaneousClassicReset(
  transport: EsptoolTransportAdapter,
  resetDelay: number,
): Promise<void> {
  await applyCombinedControlSignals(transport, false, true);
  await sleep(100);
  await applyCombinedControlSignals(transport, true, false);
  await sleep(resetDelay);
  await applyCombinedControlSignals(transport, false, false);
}

/**
 * Create a ClassicReset strategy tuned for Chromium Web Serial on Windows (`usbser.sys` / CH343)
 * while retaining simultaneous ClassicReset fallback on odd retries and non-Windows hosts.
 */
export function createWebSerialClassicResetStrategy<T extends EsptoolTransportAdapter>(
  transport: T,
  resetDelay: number,
  options: WebSerialResetStrategyOptions = {},
): { transport: T; resetDelay: number; reset: () => Promise<void> } {
  const preferRtsBeforeDtr = options.preferRtsBeforeDtr ?? isWindowsHost();
  const rtsToDtrGapMs = options.rtsToDtrGapMs ?? 5;

  return {
    transport,
    resetDelay,
    reset: async () => {
      const useRtsBeforeDtr = preferRtsBeforeDtr ? resetDelay <= 100 : resetDelay > 100;
      if (useRtsBeforeDtr) {
        await runRtsBeforeDtrReset(transport, Math.min(resetDelay, 100), rtsToDtrGapMs);
        return;
      }
      await runSimultaneousClassicReset(transport, resetDelay);
    },
  };
}

/**
 * Trigger an explicit USB-CDC-safe EN reset pulse on external UART bridges so
 * ESP chips (including CH343 on Windows `usbser.sys`) leave download mode cleanly
 * and boot into normal flash execution without stranding EN=LOW.
 */
export async function pulseUartHardReset(
  transport: EsptoolTransportAdapter,
  options: HardwareResetSignalOptions = {},
): Promise<void> {
  const hasDeviceSignals = typeof transport.device?.setSignals === 'function';
  const hasCombinedSignals = typeof transport.setSignals === 'function';
  const hasSplitSignals =
    typeof transport.setRTS === 'function' || typeof transport.setDTR === 'function';
  if (!hasDeviceSignals && !hasCombinedSignals && !hasSplitSignals) {
    return;
  }

  let currentDtr = typeof transport._DTR_state === 'boolean' ? transport._DTR_state : false;
  let currentRts = false;

  const signalPort: SerialSignalPortLike = {
    getInfo: () => transport.device?.getInfo?.() ?? null,
    setSignals: async (signals: SerialControlSignals) => {
      if (hasDeviceSignals) {
        if (signals.dataTerminalReady !== undefined) {
          currentDtr = signals.dataTerminalReady;
          transport._DTR_state = currentDtr;
        }
        if (signals.requestToSend !== undefined) {
          currentRts = signals.requestToSend;
        }
        await transport.device!.setSignals!(signals);
        return;
      }

      if (hasCombinedSignals) {
        if (signals.dataTerminalReady !== undefined) {
          currentDtr = signals.dataTerminalReady;
          transport._DTR_state = currentDtr;
        }
        if (signals.requestToSend !== undefined) {
          currentRts = signals.requestToSend;
        }
        await transport.setSignals!(currentDtr, currentRts, signals.break);
        return;
      }

      // Split setDTR / setRTS adapter: order transitions so RTS updates always execute
      // while DTR=true or immediately before a DTR drop, avoiding usbser.sys CLRRTS drops.
      const hasDtr = signals.dataTerminalReady !== undefined;
      const hasRts = signals.requestToSend !== undefined;
      if (hasDtr && hasRts) {
        const nextDtr = signals.dataTerminalReady!;
        const nextRts = signals.requestToSend!;
        if (nextDtr) {
          currentDtr = true;
          transport._DTR_state = true;
          if (typeof transport.setDTR === 'function') {
            await transport.setDTR(true);
          }
          currentRts = nextRts;
          if (typeof transport.setRTS === 'function') {
            await transport.setRTS(nextRts);
          }
        } else {
          currentRts = nextRts;
          if (typeof transport.setRTS === 'function') {
            await transport.setRTS(nextRts);
          }
          currentDtr = false;
          transport._DTR_state = false;
          if (typeof transport.setDTR === 'function') {
            await transport.setDTR(false);
          }
        }
        return;
      }

      if (hasRts) {
        currentRts = signals.requestToSend!;
        if (typeof transport.setRTS === 'function') {
          await transport.setRTS(currentRts);
        }
      }
      if (hasDtr) {
        currentDtr = signals.dataTerminalReady!;
        transport._DTR_state = currentDtr;
        if (typeof transport.setDTR === 'function') {
          await transport.setDTR(currentDtr);
        }
      }
    },
  };

  await pulseHardwareResetSignals(signalPort, options);
}
