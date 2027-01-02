/**
 * Pure Wireless & RF Lab wire parser and state reducer.
 *
 * Kept strictly free of spectral math, command builders, CSV export, and React/DOM
 * imports so the eager serial pipeline can parse RF events without pulling lazy
 * Wireless tab analytics into the initial bundle.
 */

export const RF_MAX_LINE_LEN = 8192;
export const RF_MAX_BATCH_APS = 32;
export const RF_MAX_WIFI_APS = 256;
export const RF_MAX_BLE_DEVICES = 256;
export const RF_MAX_RSSI_HISTORY = 30;
export const RF_MAX_BLE_SERVICES = 8;
export const RF_MAX_BLE_MFG_HEX = 64;
export const RF_MAX_SSID_LEN = 32;
export const RF_MAX_BLE_NAME_LEN = 64;
export const RF_MAX_AUTH_LEN = 24;
export const RF_MAX_ADV_TYPE_LEN = 24;

export const RF_RSSI_MIN = -120;
export const RF_RSSI_MAX = 0;

export const RF_WIFI_STALE_SCANS = 3;
export const RF_WIFI_EXPIRE_SCANS = 6;
export const RF_WIFI_FALLBACK_STALE_MS = 15_000;
export const RF_WIFI_FALLBACK_EXPIRE_MS = 60_000;
export const RF_BLE_STALE_MS = 15_000;
export const RF_BLE_EXPIRE_MS = 120_000;

export type RfTag =
  | 'wifi_scan_start'
  | 'wifi_ap'
  | 'wifi_scan_end'
  | 'wifi_scan'
  | 'ble_adv'
  | 'rf_status';

export const RF_TAGS: ReadonlySet<string> = new Set<RfTag>([
  'wifi_scan_start',
  'wifi_ap',
  'wifi_scan_end',
  'wifi_scan',
  'ble_adv',
  'rf_status',
]);

export type RfMode = 'wifi' | 'ble' | 'coex';
export type WifiSecondaryOffset = 'none' | 'above' | 'below';
export type WifiBandwidthMhz = 20 | 40;
export type WifiChannelPlan = '1_6_11' | '1_5_9_13';
export type BleAddrType = 'public' | 'random';

export interface WifiApPayload {
  scan?: number;
  ssid: string;
  bssid: string;
  ch: number;
  sec: WifiSecondaryOffset;
  bw: WifiBandwidthMhz;
  rssi: number;
  auth: string;
  tMs?: number;
}

export interface BleAdvPayload {
  mac: string;
  addrType: BleAddrType;
  name: string;
  rssi: number;
  txPwr: number | null;
  advType: string;
  svc: string[];
  mfg: string;
  tMs?: number;
}

export type RfEvent =
  | { type: 'wifi_scan_start'; scan: number; tMs?: number }
  | { type: 'wifi_ap'; ap: WifiApPayload }
  | { type: 'wifi_scan_end'; scan: number; count?: number; tMs?: number }
  | { type: 'wifi_scan'; scan: number; aps: WifiApPayload[]; tMs?: number }
  | { type: 'ble_adv'; adv: BleAdvPayload }
  | {
      type: 'rf_status';
      mode: RfMode;
      scanning: boolean;
      auto?: boolean;
      ch?: number;
      dropped?: number;
      wifiSaved?: boolean;
      ssid?: string;
      tMs?: number;
    };

export interface WifiApRecord {
  bssid: string;
  ssid: string;
  ch: number;
  sec: WifiSecondaryOffset;
  bw: WifiBandwidthMhz;
  rssi: number;
  minRssi: number;
  maxRssi: number;
  rssiHistory: number[];
  auth: string;
  seenCount: number;
  lastScanId: number;
  missedScans: number;
  stale: boolean;
  firstSeenMs: number;
  lastSeenMs: number;
  deviceTimeMs?: number;
}

export interface BleDeviceRecord {
  mac: string;
  addrType: BleAddrType;
  name: string;
  rssi: number;
  minRssi: number;
  maxRssi: number;
  rssiHistory: number[];
  txPwr: number | null;
  advType: string;
  svc: string[];
  mfg: string;
  packetCount: number;
  stale: boolean;
  firstSeenMs: number;
  lastSeenMs: number;
  deviceTimeMs?: number;
}

export interface RfDataState {
  wifiAps: Record<string, WifiApRecord>;
  bleDevices: Record<string, BleDeviceRecord>;
  mode: RfMode;
  scanning: boolean;
  autoScan: boolean;
  wifiSaved: boolean | null;
  savedSsid: string;
  lastScanId: number;
  completedScans: number;
  activeScanSeenBssids: Record<string, true>;
  totalRfEvents: number;
  droppedDeviceEvents: number;
  lastEventAtMs: number | null;
  isFrozen: boolean;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAC_PATTERN = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const HEX_UUID_PATTERN = /^[0-9A-F]{4}$|^[0-9A-F]{8}$|^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/;
const HEX_BYTES_PATTERN = /^[0-9A-F]+$/;

function isForbiddenCodePoint(code: number): boolean {
  // C0 controls & DEL
  if (code <= 0x1f || code === 0x7f) return true;
  // C1 controls
  if (code >= 0x80 && code <= 0x9f) return true;
  // Bidi override / isolate controls
  if (
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  ) {
    return true;
  }
  // Zero-width & BOM
  if ((code >= 0x200b && code <= 0x200d) || code === 0x2060 || code === 0xfeff) {
    return true;
  }
  return false;
}

/**
 * Strips C0/DEL/C1 controls, bidi reordering characters, and zero-width characters
 * while preserving U+FFFD and truncating safely by Unicode code point count.
 */
export function sanitizeRfString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string' || maxLen <= 0) return '';
  let out = '';
  let count = 0;
  for (const ch of raw) {
    const code = ch.codePointAt(0);
    if (code === undefined || isForbiddenCodePoint(code)) continue;
    out += ch;
    count += 1;
    if (count >= maxLen) break;
  }
  return out;
}

export function normalizeMacAddress(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().replace(/-/g, ':').toUpperCase();
  return MAC_PATTERN.test(normalized) ? normalized : null;
}

export function clampRssi(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.max(RF_RSSI_MIN, Math.min(RF_RSSI_MAX, Math.round(raw)));
}

export function parseWifiChannel(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return null;
  if (raw < 1 || raw > 13) return null;
  return raw;
}

export function hasForbiddenKeysDeep(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (hasForbiddenKeysDeep(value[i], depth + 1)) return true;
    }
    return false;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeysDeep((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

function parseOptionalNonNegInt(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return undefined;
  return Math.floor(raw);
}

function deriveSecAndBw(ch: number, rawSec: unknown): { sec: WifiSecondaryOffset; bw: WifiBandwidthMhz } {
  if (rawSec === 'above' && ch <= 9) {
    return { sec: 'above', bw: 40 };
  }
  if (rawSec === 'below' && ch >= 5) {
    return { sec: 'below', bw: 40 };
  }
  return { sec: 'none', bw: 20 };
}

function parseWifiApObject(
  obj: Record<string, unknown>,
  fallbackScan?: number,
): WifiApPayload | null {
  const bssid = normalizeMacAddress(obj.bssid);
  const ch = parseWifiChannel(obj.ch);
  const rssi = clampRssi(obj.rssi);
  if (!bssid || ch === null || rssi === null) return null;

  const { sec, bw } = deriveSecAndBw(ch, obj.sec);
  const ssid = sanitizeRfString(obj.ssid ?? '', RF_MAX_SSID_LEN);
  const auth = sanitizeRfString(obj.auth ?? 'OPEN', RF_MAX_AUTH_LEN) || 'OPEN';
  const scan = parseOptionalNonNegInt(obj.scan) ?? fallbackScan;
  const tMs = parseOptionalNonNegInt(obj.t_ms);

  const payload: WifiApPayload = { ssid, bssid, ch, sec, bw, rssi, auth };
  if (scan !== undefined) payload.scan = scan;
  if (tMs !== undefined) payload.tMs = tMs;
  return payload;
}

function parseBleAdvObject(obj: Record<string, unknown>): BleAdvPayload | null {
  const mac = normalizeMacAddress(obj.mac);
  const rssi = clampRssi(obj.rssi);
  if (!mac || rssi === null) return null;

  const addrType: BleAddrType = obj.addr_type === 'random' ? 'random' : 'public';
  const name = sanitizeRfString(obj.name ?? '', RF_MAX_BLE_NAME_LEN);

  let txPwr: number | null = null;
  if (typeof obj.tx_pwr === 'number' && Number.isFinite(obj.tx_pwr)) {
    txPwr = Math.max(-127, Math.min(20, Math.round(obj.tx_pwr)));
  }

  const advType = sanitizeRfString(obj.adv_type ?? 'ADV_IND', RF_MAX_ADV_TYPE_LEN) || 'ADV_IND';

  const svc: string[] = [];
  if (Array.isArray(obj.svc)) {
    for (const rawSvc of obj.svc) {
      if (svc.length >= RF_MAX_BLE_SERVICES) break;
      const cleaned = sanitizeRfString(rawSvc, 36).trim().toUpperCase();
      if (HEX_UUID_PATTERN.test(cleaned) && !svc.includes(cleaned)) {
        svc.push(cleaned);
      }
    }
  }

  let mfg = '';
  if (typeof obj.mfg === 'string') {
    const cleaned = obj.mfg.trim().toUpperCase();
    if (cleaned.length > 0 && HEX_BYTES_PATTERN.test(cleaned)) {
      mfg = cleaned.slice(0, RF_MAX_BLE_MFG_HEX);
    }
  }

  const tMs = parseOptionalNonNegInt(obj.t_ms);
  const payload: BleAdvPayload = {
    mac,
    addrType,
    name,
    rssi,
    txPwr,
    advType,
    svc,
    mfg,
  };
  if (tMs !== undefined) payload.tMs = tMs;
  return payload;
}

export function isRfJsonEnvelope(rawLine: string): boolean {
  if (!rawLine || rawLine.length > RF_MAX_LINE_LEN) return false;
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}') || !trimmed.includes('"rf"')) {
    return false;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const tag = (parsed as Record<string, unknown>).rf;
    return typeof tag === 'string' && RF_TAGS.has(tag);
  } catch {
    return false;
  }
}

export function parseRfEvent(rawLine: string): RfEvent | null {
  if (!rawLine || rawLine.length > RF_MAX_LINE_LEN) return null;
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}') || !trimmed.includes('"rf"')) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (hasForbiddenKeysDeep(parsed)) return null;

  const obj = parsed as Record<string, unknown>;
  if (typeof obj.rf !== 'string' || !RF_TAGS.has(obj.rf)) return null;

  const tag = obj.rf as RfTag;

  if (tag === 'wifi_scan_start') {
    const scan = parseOptionalNonNegInt(obj.scan) ?? 0;
    const tMs = parseOptionalNonNegInt(obj.t_ms);
    return tMs !== undefined
      ? { type: 'wifi_scan_start', scan, tMs }
      : { type: 'wifi_scan_start', scan };
  }

  if (tag === 'wifi_ap') {
    const ap = parseWifiApObject(obj);
    return ap ? { type: 'wifi_ap', ap } : null;
  }

  if (tag === 'wifi_scan_end') {
    const scan = parseOptionalNonNegInt(obj.scan) ?? 0;
    const count = parseOptionalNonNegInt(obj.count);
    const tMs = parseOptionalNonNegInt(obj.t_ms);
    const ev: Extract<RfEvent, { type: 'wifi_scan_end' }> = { type: 'wifi_scan_end', scan };
    if (count !== undefined) ev.count = count;
    if (tMs !== undefined) ev.tMs = tMs;
    return ev;
  }

  if (tag === 'wifi_scan') {
    if (!Array.isArray(obj.aps)) return null;
    const scan = parseOptionalNonNegInt(obj.scan) ?? 0;
    const tMs = parseOptionalNonNegInt(obj.t_ms);
    const aps: WifiApPayload[] = [];
    for (const item of obj.aps) {
      if (aps.length >= RF_MAX_BATCH_APS) break;
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const ap = parseWifiApObject(item as Record<string, unknown>, scan);
      if (ap) aps.push(ap);
    }
    return tMs !== undefined
      ? { type: 'wifi_scan', scan, aps, tMs }
      : { type: 'wifi_scan', scan, aps };
  }

  if (tag === 'ble_adv') {
    const adv = parseBleAdvObject(obj);
    return adv ? { type: 'ble_adv', adv } : null;
  }

  // rf_status
  const rawMode = obj.mode;
  const mode: RfMode = rawMode === 'ble' || rawMode === 'coex' ? rawMode : 'wifi';
  const scanning = Boolean(obj.scanning);
  const ev: Extract<RfEvent, { type: 'rf_status' }> = { type: 'rf_status', mode, scanning };
  if (typeof obj.auto === 'boolean') ev.auto = obj.auto;
  const ch = parseWifiChannel(obj.ch);
  if (ch !== null) ev.ch = ch;
  const dropped = parseOptionalNonNegInt(obj.dropped);
  if (dropped !== undefined) ev.dropped = dropped;
  if (typeof obj.wifi_saved === 'boolean') ev.wifiSaved = obj.wifi_saved;
  if (typeof obj.ssid === 'string') ev.ssid = sanitizeRfString(obj.ssid, RF_MAX_SSID_LEN);
  const tMs = parseOptionalNonNegInt(obj.t_ms);
  if (tMs !== undefined) ev.tMs = tMs;
  return ev;
}

// ---------------------------------------------------------------------------
// Pure State Reducer (testable in Node without Zustand/Vite)
// ---------------------------------------------------------------------------

export function createInitialRfDataState(): RfDataState {
  return {
    wifiAps: {},
    bleDevices: {},
    mode: 'wifi',
    scanning: false,
    autoScan: true,
    wifiSaved: null,
    savedSsid: '',
    lastScanId: 0,
    completedScans: 0,
    activeScanSeenBssids: {},
    totalRfEvents: 0,
    droppedDeviceEvents: 0,
    lastEventAtMs: null,
    isFrozen: false,
  };
}

function evictOldestIfNeeded<T extends { lastSeenMs: number }>(
  map: Record<string, T>,
  maxEntries: number,
  protectedKey: string,
): void {
  const keys = Object.keys(map);
  if (keys.length <= maxEntries) return;

  let oldestKey: string | null = null;
  let oldestTs = Number.POSITIVE_INFINITY;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === protectedKey) continue;
    const ts = map[k].lastSeenMs;
    if (ts < oldestTs) {
      oldestTs = ts;
      oldestKey = k;
    }
  }
  if (oldestKey !== null) {
    delete map[oldestKey];
  }
}

function appendRssiSample(history: readonly number[], rssi: number): number[] {
  if (history.length < RF_MAX_RSSI_HISTORY) {
    return [...history, rssi];
  }
  return [...history.slice(history.length - RF_MAX_RSSI_HISTORY + 1), rssi];
}

function upsertWifiAp(
  wifiAps: Record<string, WifiApRecord>,
  ap: WifiApPayload,
  nowMs: number,
  fallbackScanId: number,
): void {
  const existing = wifiAps[ap.bssid];
  const scanId = ap.scan ?? fallbackScanId;
  if (existing) {
    wifiAps[ap.bssid] = {
      ...existing,
      ssid: ap.ssid || existing.ssid,
      ch: ap.ch,
      sec: ap.sec,
      bw: ap.bw,
      rssi: ap.rssi,
      minRssi: Math.min(existing.minRssi, ap.rssi),
      maxRssi: Math.max(existing.maxRssi, ap.rssi),
      rssiHistory: appendRssiSample(existing.rssiHistory, ap.rssi),
      auth: ap.auth,
      seenCount: existing.seenCount + 1,
      lastScanId: scanId,
      missedScans: 0,
      stale: false,
      lastSeenMs: nowMs,
      deviceTimeMs: ap.tMs ?? existing.deviceTimeMs,
    };
  } else {
    wifiAps[ap.bssid] = {
      bssid: ap.bssid,
      ssid: ap.ssid,
      ch: ap.ch,
      sec: ap.sec,
      bw: ap.bw,
      rssi: ap.rssi,
      minRssi: ap.rssi,
      maxRssi: ap.rssi,
      rssiHistory: [ap.rssi],
      auth: ap.auth,
      seenCount: 1,
      lastScanId: scanId,
      missedScans: 0,
      stale: false,
      firstSeenMs: nowMs,
      lastSeenMs: nowMs,
      deviceTimeMs: ap.tMs,
    };
    evictOldestIfNeeded(wifiAps, RF_MAX_WIFI_APS, ap.bssid);
  }
}

function finalizeWifiScan(
  wifiAps: Record<string, WifiApRecord>,
  seenInScan: Record<string, true>,
): void {
  for (const bssid of Object.keys(wifiAps)) {
    if (seenInScan[bssid]) continue;
    const rec = wifiAps[bssid];
    const missed = rec.missedScans + 1;
    if (missed >= RF_WIFI_EXPIRE_SCANS) {
      delete wifiAps[bssid];
    } else {
      wifiAps[bssid] = {
        ...rec,
        missedScans: missed,
        stale: missed >= RF_WIFI_STALE_SCANS,
      };
    }
  }
}

function upsertBleDevice(
  bleDevices: Record<string, BleDeviceRecord>,
  adv: BleAdvPayload,
  nowMs: number,
): void {
  const existing = bleDevices[adv.mac];
  if (existing) {
    bleDevices[adv.mac] = {
      ...existing,
      addrType: adv.addrType,
      name: adv.name || existing.name,
      rssi: adv.rssi,
      minRssi: Math.min(existing.minRssi, adv.rssi),
      maxRssi: Math.max(existing.maxRssi, adv.rssi),
      rssiHistory: appendRssiSample(existing.rssiHistory, adv.rssi),
      txPwr: adv.txPwr !== null ? adv.txPwr : existing.txPwr,
      advType: adv.advType || existing.advType,
      svc: adv.svc.length > 0 ? adv.svc : existing.svc,
      mfg: adv.mfg || existing.mfg,
      packetCount: existing.packetCount + 1,
      stale: false,
      lastSeenMs: nowMs,
      deviceTimeMs: adv.tMs ?? existing.deviceTimeMs,
    };
  } else {
    bleDevices[adv.mac] = {
      mac: adv.mac,
      addrType: adv.addrType,
      name: adv.name,
      rssi: adv.rssi,
      minRssi: adv.rssi,
      maxRssi: adv.rssi,
      rssiHistory: [adv.rssi],
      txPwr: adv.txPwr,
      advType: adv.advType,
      svc: adv.svc,
      mfg: adv.mfg,
      packetCount: 1,
      stale: false,
      firstSeenMs: nowMs,
      lastSeenMs: nowMs,
      deviceTimeMs: adv.tMs,
    };
    evictOldestIfNeeded(bleDevices, RF_MAX_BLE_DEVICES, adv.mac);
  }
}

export function pruneStaleRfState(state: RfDataState, nowMs: number): RfDataState {
  if (state.isFrozen) return state;

  let wifiChanged = false;
  let nextWifi = state.wifiAps;

  // Host-age fallback only when firmware has not emitted wifi_scan_end framing
  if (state.completedScans === 0) {
    for (const bssid of Object.keys(state.wifiAps)) {
      const ap = state.wifiAps[bssid];
      const age = nowMs - ap.lastSeenMs;
      if (age >= RF_WIFI_FALLBACK_EXPIRE_MS) {
        if (!wifiChanged) {
          nextWifi = { ...state.wifiAps };
          wifiChanged = true;
        }
        delete nextWifi[bssid];
      } else if (age >= RF_WIFI_FALLBACK_STALE_MS && !ap.stale) {
        if (!wifiChanged) {
          nextWifi = { ...state.wifiAps };
          wifiChanged = true;
        }
        nextWifi[bssid] = { ...ap, stale: true };
      }
    }
  }

  let bleChanged = false;
  let nextBle = state.bleDevices;
  for (const mac of Object.keys(state.bleDevices)) {
    const dev = state.bleDevices[mac];
    const age = nowMs - dev.lastSeenMs;
    if (age >= RF_BLE_EXPIRE_MS) {
      if (!bleChanged) {
        nextBle = { ...state.bleDevices };
        bleChanged = true;
      }
      delete nextBle[mac];
    } else if (age >= RF_BLE_STALE_MS && !dev.stale) {
      if (!bleChanged) {
        nextBle = { ...state.bleDevices };
        bleChanged = true;
      }
      nextBle[mac] = { ...dev, stale: true };
    }
  }

  if (!wifiChanged && !bleChanged) return state;
  return {
    ...state,
    wifiAps: nextWifi,
    bleDevices: nextBle,
  };
}

export function applyRfBatch(
  state: RfDataState,
  events: readonly RfEvent[],
  nowMs: number,
): RfDataState {
  if (state.isFrozen || events.length === 0) return state;

  const wifiAps: Record<string, WifiApRecord> = { ...state.wifiAps };
  const bleDevices: Record<string, BleDeviceRecord> = { ...state.bleDevices };
  let activeScanSeenBssids: Record<string, true> = { ...state.activeScanSeenBssids };
  let mode = state.mode;
  let scanning = state.scanning;
  let autoScan = state.autoScan;
  let wifiSaved = state.wifiSaved;
  let savedSsid = state.savedSsid;
  let lastScanId = state.lastScanId;
  let completedScans = state.completedScans;
  let droppedDeviceEvents = state.droppedDeviceEvents;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    switch (ev.type) {
      case 'wifi_scan_start': {
        scanning = true;
        lastScanId = ev.scan;
        activeScanSeenBssids = {};
        break;
      }
      case 'wifi_ap': {
        upsertWifiAp(wifiAps, ev.ap, nowMs, lastScanId);
        activeScanSeenBssids[ev.ap.bssid] = true;
        break;
      }
      case 'wifi_scan_end': {
        scanning = false;
        lastScanId = ev.scan;
        completedScans += 1;
        finalizeWifiScan(wifiAps, activeScanSeenBssids);
        activeScanSeenBssids = {};
        break;
      }
      case 'wifi_scan': {
        lastScanId = ev.scan;
        scanning = false;
        const batchSeen: Record<string, true> = {};
        for (let j = 0; j < ev.aps.length; j++) {
          upsertWifiAp(wifiAps, ev.aps[j], nowMs, ev.scan);
          batchSeen[ev.aps[j].bssid] = true;
        }
        completedScans += 1;
        finalizeWifiScan(wifiAps, batchSeen);
        activeScanSeenBssids = {};
        break;
      }
      case 'ble_adv': {
        upsertBleDevice(bleDevices, ev.adv, nowMs);
        break;
      }
      case 'rf_status': {
        mode = ev.mode;
        scanning = ev.scanning;
        if (ev.auto !== undefined) autoScan = ev.auto;
        if (ev.dropped !== undefined) droppedDeviceEvents = ev.dropped;
        if (ev.wifiSaved !== undefined) {
          wifiSaved = ev.wifiSaved;
          if (!ev.wifiSaved && ev.ssid === undefined) {
            savedSsid = '';
          }
        }
        if (ev.ssid !== undefined) savedSsid = ev.ssid;
        break;
      }
    }
  }

  const updated: RfDataState = {
    wifiAps,
    bleDevices,
    mode,
    scanning,
    autoScan,
    wifiSaved,
    savedSsid,
    lastScanId,
    completedScans,
    activeScanSeenBssids,
    totalRfEvents: state.totalRfEvents + events.length,
    droppedDeviceEvents,
    lastEventAtMs: nowMs,
    isFrozen: state.isFrozen,
  };

  return pruneStaleRfState(updated, nowMs);
}

// ---------------------------------------------------------------------------
// Safe CSV Cell Escaping (Formula Injection Neutralization)
// ---------------------------------------------------------------------------

function isRfCsvFormulaTrigger(str: string): boolean {
  if (str.length === 0) return false;
  const first = str.charCodeAt(0);
  if (first === 0x09 || first === 0x0d) return true;
  let i = 0;
  while (i < str.length && str.charCodeAt(i) <= 0x20) i++;
  if (i >= str.length) return false;
  const ch = str[i];
  return ch === '=' || ch === '+' || ch === '-' || ch === '@';
}

export function escapeRfCsvCell(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  let str = String(val);
  if (isRfCsvFormulaTrigger(str)) {
    str = `'${str}`;
  }
  if (
    str.includes('"') ||
    str.includes(',') ||
    str.includes('\n') ||
    str.includes('\r')
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
