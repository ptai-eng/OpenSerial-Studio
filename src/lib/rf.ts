/**
 * Pure Wireless & RF Lab domain facade (re-exports parser/reducer + analytics).
 *
 * Runtime callers in the eager serial pipeline import `./rfParser` directly,
 * while lazy Wireless UI callers import `./rfAnalytics` directly so Rolldown
 * keeps spectral math, command builders, and CSV export off initial page load.
 */

export {
  RF_MAX_LINE_LEN,
  RF_MAX_BATCH_APS,
  RF_MAX_WIFI_APS,
  RF_MAX_BLE_DEVICES,
  RF_MAX_RSSI_HISTORY,
  RF_MAX_BLE_SERVICES,
  RF_MAX_BLE_MFG_HEX,
  RF_MAX_SSID_LEN,
  RF_MAX_BLE_NAME_LEN,
  RF_MAX_AUTH_LEN,
  RF_MAX_ADV_TYPE_LEN,
  RF_RSSI_MIN,
  RF_RSSI_MAX,
  RF_WIFI_STALE_SCANS,
  RF_WIFI_EXPIRE_SCANS,
  RF_WIFI_FALLBACK_STALE_MS,
  RF_WIFI_FALLBACK_EXPIRE_MS,
  RF_BLE_STALE_MS,
  RF_BLE_EXPIRE_MS,
  RF_TAGS,
  sanitizeRfString,
  normalizeMacAddress,
  clampRssi,
  parseWifiChannel,
  hasForbiddenKeysDeep,
  isRfJsonEnvelope,
  parseRfEvent,
  createInitialRfDataState,
  pruneStaleRfState,
  applyRfBatch,
} from './rfParser.ts';

export type {
  RfTag,
  RfMode,
  WifiSecondaryOffset,
  WifiBandwidthMhz,
  WifiChannelPlan,
  BleAddrType,
  WifiApPayload,
  BleAdvPayload,
  RfEvent,
  WifiApRecord,
  BleDeviceRecord,
  RfDataState,
} from './rfParser.ts';

export {
  RF_NOISE_FLOOR_DBM,
  WIFI_CHANNEL_PLAN_1_6_11,
  WIFI_CHANNEL_PLAN_1_5_9_13,
  DEFAULT_RF_AUTO_INTERVAL_MS,
  MIN_RF_AUTO_INTERVAL_MS,
  MAX_RF_AUTO_INTERVAL_MS,
  wifiChannelToFreqMhz,
  occupiedChannelCenter,
  occupiedFreqCenterMhz,
  evaluateWifiSpectralMaskDbm,
  channelOverlapWeight,
  analyzeWifiChannels,
  buildRfScanWifiCommand,
  buildRfScanBleCommand,
  buildRfModeCommand,
  buildRfAutoCommand,
  escapeRfCsvCell,
  exportWifiApsToCsv,
  exportBleDevicesToCsv,
} from './rfAnalytics.ts';

export type {
  WifiChannelMetrics,
  WifiChannelAnalysis,
} from './rfAnalytics.ts';
