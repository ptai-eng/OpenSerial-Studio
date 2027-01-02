/**
 * Pure Wireless & RF Lab spectral analytics, host command builders, and safe CSV export.
 *
 * Strictly imported only by lazy Wireless UI components (never by the eager serial
 * pipeline) so spectral math, command builders, and CSV table serializers stay off
 * initial page load.
 */

import {
  escapeRfCsvCell,
  type BleDeviceRecord,
  type RfMode,
  type WifiApRecord,
  type WifiChannelPlan,
  type WifiSecondaryOffset,
} from './rfParser.ts';

export { escapeRfCsvCell };

export const RF_NOISE_FLOOR_DBM = -100;

export const WIFI_CHANNEL_PLAN_1_6_11 = [1, 6, 11] as const;
export const WIFI_CHANNEL_PLAN_1_5_9_13 = [1, 5, 9, 13] as const;

export interface WifiChannelMetrics {
  channel: number;
  freqMhz: number;
  apCount: number;
  overlappingApCount: number;
  interferenceMw: number;
  interferenceDbm: number;
  score: number;
}

export interface WifiChannelAnalysis {
  plan: WifiChannelPlan;
  planChannels: readonly number[];
  channels: WifiChannelMetrics[];
  bestChannel: number;
  bestScore: number;
  strongestAp: WifiApRecord | null;
}

// ---------------------------------------------------------------------------
// 2.4 GHz Spectral & Channel Congestion Math (IEEE 802.11 Ch 1..13)
// ---------------------------------------------------------------------------

export function wifiChannelToFreqMhz(channel: number): number {
  if (!Number.isInteger(channel) || channel < 1 || channel > 13) return Number.NaN;
  return 2407 + 5 * channel;
}

export function occupiedChannelCenter(channel: number, sec: WifiSecondaryOffset): number {
  if (sec === 'above') return channel + 2;
  if (sec === 'below') return channel - 2;
  return channel;
}

export function occupiedFreqCenterMhz(channel: number, sec: WifiSecondaryOffset): number {
  return 2407 + 5 * occupiedChannelCenter(channel, sec);
}

/**
 * Raised-cosine flat-top display spectral mask centered at occupied band center.
 * HT20: flatHalf = 9 MHz, totalHalf = 11 MHz.
 * HT40: flatHalf = 19 MHz, totalHalf = 21 MHz.
 */
export function evaluateWifiSpectralMaskDbm(
  freqMhz: number,
  primaryCh: number,
  sec: WifiSecondaryOffset,
  rssiDbm: number,
  floorDbm = RF_NOISE_FLOOR_DBM,
): number {
  const centerFreq = occupiedFreqCenterMhz(primaryCh, sec);
  const flatHalf = sec === 'none' ? 9 : 19;
  const totalHalf = sec === 'none' ? 11 : 21;
  const peak = Math.max(floorDbm, rssiDbm);
  const df = Math.abs(freqMhz - centerFreq);

  if (df <= flatHalf) return peak;
  if (df >= totalHalf) return floorDbm;

  const t = (df - flatHalf) / (totalHalf - flatHalf);
  const weight = 0.5 * (1 + Math.cos(Math.PI * t));
  return floorDbm + (peak - floorDbm) * weight;
}

/**
 * Overlap weight between a candidate 20 MHz channel j and an AP occupying
 * center c_i with half-width h_i (HT20: 2.2 ch, HT40: 4.2 ch; candidate h_j = 2.2 ch).
 */
export function channelOverlapWeight(
  candidateCh: number,
  apPrimaryCh: number,
  apSec: WifiSecondaryOffset,
): number {
  const apCenter = occupiedChannelCenter(apPrimaryCh, apSec);
  const hAp = apSec === 'none' ? 2.2 : 4.2;
  const hCand = 2.2;
  const delta = Math.abs(candidateCh - apCenter);
  return Math.max(0, 1 - delta / (hAp + hCand));
}

export function analyzeWifiChannels(
  aps: readonly WifiApRecord[],
  plan: WifiChannelPlan = '1_6_11',
): WifiChannelAnalysis {
  const activeAps = aps.filter((ap) => !ap.stale);
  const channels: WifiChannelMetrics[] = [];

  for (let ch = 1; ch <= 13; ch++) {
    let apCount = 0;
    let overlappingApCount = 0;
    let interferenceMw = 0;

    for (let i = 0; i < activeAps.length; i++) {
      const ap = activeAps[i];
      if (ap.ch === ch) apCount += 1;
      const w = channelOverlapWeight(ch, ap.ch, ap.sec);
      if (w > 0) {
        overlappingApCount += 1;
        interferenceMw += w * Math.pow(10, ap.rssi / 10);
      }
    }

    const interferenceDbm =
      interferenceMw > 0
        ? Math.max(RF_NOISE_FLOOR_DBM, 10 * Math.log10(interferenceMw))
        : RF_NOISE_FLOOR_DBM;
    const rawScore = ((-40 - interferenceDbm) / 60) * 100;
    const score = Math.round(Math.max(0, Math.min(100, rawScore)));

    channels.push({
      channel: ch,
      freqMhz: wifiChannelToFreqMhz(ch),
      apCount,
      overlappingApCount,
      interferenceMw,
      interferenceDbm,
      score,
    });
  }

  const planChannels =
    plan === '1_5_9_13' ? WIFI_CHANNEL_PLAN_1_5_9_13 : WIFI_CHANNEL_PLAN_1_6_11;

  let bestChannel: number = planChannels[0];
  let bestScore = -1;
  let bestInterferenceMw = Number.POSITIVE_INFINITY;

  for (const ch of planChannels) {
    const m = channels[ch - 1];
    if (
      m.score > bestScore ||
      (m.score === bestScore && m.interferenceMw + 1e-15 < bestInterferenceMw)
    ) {
      bestChannel = ch;
      bestScore = m.score;
      bestInterferenceMw = m.interferenceMw;
    }
  }

  let strongestAp: WifiApRecord | null = null;
  const pool = activeAps.length > 0 ? activeAps : aps;
  for (let i = 0; i < pool.length; i++) {
    if (!strongestAp || pool[i].rssi > strongestAp.rssi) {
      strongestAp = pool[i];
    }
  }

  return {
    plan,
    planChannels,
    channels,
    bestChannel,
    bestScore,
    strongestAp,
  };
}

// ---------------------------------------------------------------------------
// Host -> Device Command Builders (clamped per §2.2)
// ---------------------------------------------------------------------------

export function buildRfScanWifiCommand(): { cmd: 'rf_scan_wifi' } {
  return { cmd: 'rf_scan_wifi' };
}

export function buildRfScanBleCommand(durationMs = 3000): {
  cmd: 'rf_scan_ble';
  duration_ms: number;
} {
  const safe = Number.isFinite(durationMs)
    ? Math.max(500, Math.min(10_000, Math.round(durationMs)))
    : 3000;
  return { cmd: 'rf_scan_ble', duration_ms: safe };
}

export function buildRfModeCommand(mode: RfMode): { cmd: 'rf_mode'; mode: RfMode } {
  return { cmd: 'rf_mode', mode };
}

export const DEFAULT_RF_AUTO_INTERVAL_MS = 1500;
export const MIN_RF_AUTO_INTERVAL_MS = 1000;
export const MAX_RF_AUTO_INTERVAL_MS = 60_000;

export function buildRfAutoCommand(
  enabled: boolean,
  intervalMs = DEFAULT_RF_AUTO_INTERVAL_MS,
): { cmd: 'rf_auto'; enabled: boolean; interval_ms: number } {
  const safe = Number.isFinite(intervalMs)
    ? Math.max(MIN_RF_AUTO_INTERVAL_MS, Math.min(MAX_RF_AUTO_INTERVAL_MS, Math.round(intervalMs)))
    : DEFAULT_RF_AUTO_INTERVAL_MS;
  return { cmd: 'rf_auto', enabled: Boolean(enabled), interval_ms: safe };
}

// ---------------------------------------------------------------------------
// Safe CSV Export (Formula Injection Neutralization via escapeRfCsvCell)
// ---------------------------------------------------------------------------

export function exportWifiApsToCsv(aps: readonly WifiApRecord[]): string {
  const header = [
    'SSID',
    'BSSID',
    'Channel',
    'Secondary',
    'Bandwidth_MHz',
    'RSSI_dBm',
    'Min_RSSI_dBm',
    'Max_RSSI_dBm',
    'Auth',
    'Seen_Count',
    'Stale',
    'Last_Seen_ISO',
  ].join(',');

  const rows = aps.map((ap) =>
    [
      escapeRfCsvCell(ap.ssid || '<hidden>'),
      escapeRfCsvCell(ap.bssid),
      escapeRfCsvCell(ap.ch),
      escapeRfCsvCell(ap.sec),
      escapeRfCsvCell(ap.bw),
      escapeRfCsvCell(ap.rssi),
      escapeRfCsvCell(ap.minRssi),
      escapeRfCsvCell(ap.maxRssi),
      escapeRfCsvCell(ap.auth),
      escapeRfCsvCell(ap.seenCount),
      escapeRfCsvCell(ap.stale),
      escapeRfCsvCell(new Date(ap.lastSeenMs).toISOString()),
    ].join(','),
  );

  return [header, ...rows].join('\n');
}

export function exportBleDevicesToCsv(devices: readonly BleDeviceRecord[]): string {
  const header = [
    'Name',
    'MAC',
    'Addr_Type',
    'RSSI_dBm',
    'Min_RSSI_dBm',
    'Max_RSSI_dBm',
    'Tx_Power_dBm',
    'Adv_Type',
    'Services',
    'Mfg_Hex',
    'Packet_Count',
    'Stale',
    'Last_Seen_ISO',
  ].join(',');

  const rows = devices.map((dev) =>
    [
      escapeRfCsvCell(dev.name || '<unnamed>'),
      escapeRfCsvCell(dev.mac),
      escapeRfCsvCell(dev.addrType),
      escapeRfCsvCell(dev.rssi),
      escapeRfCsvCell(dev.minRssi),
      escapeRfCsvCell(dev.maxRssi),
      escapeRfCsvCell(dev.txPwr === null ? '' : dev.txPwr),
      escapeRfCsvCell(dev.advType),
      escapeRfCsvCell(dev.svc.join(';')),
      escapeRfCsvCell(dev.mfg),
      escapeRfCsvCell(dev.packetCount),
      escapeRfCsvCell(dev.stale),
      escapeRfCsvCell(new Date(dev.lastSeenMs).toISOString()),
    ].join(','),
  );

  return [header, ...rows].join('\n');
}
