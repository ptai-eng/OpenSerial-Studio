import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  Bluetooth,
  Code2,
  Download,
  Info,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  DEFAULT_RF_AUTO_INTERVAL_MS,
  analyzeWifiChannels,
  buildRfAutoCommand,
  buildRfModeCommand,
  buildRfScanBleCommand,
  buildRfScanWifiCommand,
  exportBleDevicesToCsv,
  exportWifiApsToCsv,
} from '../../lib/rfAnalytics';
import type { BleDeviceRecord, WifiApRecord } from '../../lib/rfParser';
import type { CodegenPlatform } from '../../lib/codegen';
import {
  getWirelessUiCapabilities,
  resolvePreferredRfViewMode,
  resolveWirelessEmptyState,
  resolveWirelessScanStatusBadge,
} from '../../lib/studioSync';
import { useRfStore, type RfViewMode } from '../../store/rfStore';
import { useStudioStore } from '../../store/useStudioStore';
import { WifiSpectrumCanvas } from './WifiSpectrumCanvas';
import { WirelessEmptyStates } from './WirelessEmptyStates';
import { RfDeviceTables } from './RfDeviceTables';
import {
  LazyChunkErrorBoundary,
  TabLoadingFallback,
} from '../../components/ui/LazyChunkErrorBoundary';
import { downloadCsvFile } from './wirelessUtils';
import { cn } from '../../lib/utils';

const RfBenchPanel = lazy(() =>
  import('./RfBenchPanel').then((m) => ({ default: m.RfBenchPanel })),
);

interface WirelessTabProps {
  isActive: boolean;
  isConnected: boolean;
  sourceMode?: 'usb' | 'bridge';
  radioBrownoutTripped?: boolean;
  onSend: (data: string) => void;
  onWriteRedactedUsb?: (
    wireLine: string,
    redactedDisplay: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onOpenCodeGen: (platform?: CodegenPlatform) => void;
}

type WifiSortKey = 'rssi' | 'ch' | 'ssid' | 'lastSeenMs';
type BleSortKey = 'rssi' | 'name' | 'packetCount' | 'lastSeenMs';

export const WirelessTab: React.FC<WirelessTabProps> = ({
  isActive,
  isConnected,
  sourceMode = 'usb',
  radioBrownoutTripped = false,
  onSend,
  onWriteRedactedUsb,
  onOpenCodeGen,
}) => {
  const wifiApsMap = useRfStore((s) => s.wifiAps);
  const bleDevicesMap = useRfStore((s) => s.bleDevices);
  const autoScan = useRfStore((s) => s.autoScan);
  const scanning = useRfStore((s) => s.scanning);
  const completedScans = useRfStore((s) => s.completedScans);
  const lastRfEventAtMs = useRfStore((s) => s.lastEventAtMs);
  const isFrozen = useRfStore((s) => s.isFrozen);
  const viewMode = useRfStore((s) => s.viewMode);
  const channelPlan = useRfStore((s) => s.channelPlan);
  const selectedBssid = useRfStore((s) => s.selectedBssid);
  const droppedDeviceEvents = useRfStore((s) => s.droppedDeviceEvents);
  const toggleFrozen = useRfStore((s) => s.toggleFrozen);
  const setViewMode = useRfStore((s) => s.setViewMode);
  const setChannelPlan = useRfStore((s) => s.setChannelPlan);
  const setSelectedBssid = useRfStore((s) => s.setSelectedBssid);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const studioModeOverride = useStudioStore((s) => s.studioModeOverride);
  const uiCaps = useMemo(() => getWirelessUiCapabilities(studioDevice), [studioDevice]);

  useEffect(() => {
    const preferred = resolvePreferredRfViewMode(viewMode, studioDevice);
    if (preferred !== viewMode) {
      setViewMode(preferred);
    }
  }, [studioDevice, viewMode, setViewMode]);
  const clearRf = useRfStore((s) => s.clearRf);

  const [search, setSearch] = useState('');
  const [wifiSort, setWifiSort] = useState<{ key: WifiSortKey; dir: 'asc' | 'desc' }>({
    key: 'rssi',
    dir: 'desc',
  });
  const [bleSort, setBleSort] = useState<{ key: BleSortKey; dir: 'asc' | 'desc' }>({
    key: 'rssi',
    dir: 'desc',
  });
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Periodic host-time staleness pruning & age ticker while tab is visible
  useEffect(() => {
    if (!isActive) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      useRfStore.getState().pruneStale(t);
    }, 2000);
    return () => window.clearInterval(id);
  }, [isActive]);

  const wifiAps = useMemo(() => Object.values(wifiApsMap), [wifiApsMap]);
  const bleDevices = useMemo(() => Object.values(bleDevicesMap), [bleDevicesMap]);

  const analysis = useMemo(
    () => analyzeWifiChannels(wifiAps, channelPlan),
    [wifiAps, channelPlan],
  );

  const activeWifiCount = useMemo(
    () => wifiAps.filter((ap) => !ap.stale).length,
    [wifiAps],
  );
  const staleWifiCount = wifiAps.length - activeWifiCount;
  const activeBleCount = useMemo(
    () => bleDevices.filter((d) => !d.stale).length,
    [bleDevices],
  );
  const randomBleCount = useMemo(
    () => bleDevices.filter((d) => d.addrType === 'random').length,
    [bleDevices],
  );

  const query = search.trim().toLowerCase();

  const filteredWifi = useMemo(() => {
    const list = query
      ? wifiAps.filter(
          (ap) =>
            ap.ssid.toLowerCase().includes(query) ||
            ap.bssid.toLowerCase().includes(query) ||
            ap.auth.toLowerCase().includes(query) ||
            `ch ${ap.ch}`.includes(query),
        )
      : wifiAps;

    const dir = wifiSort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a: WifiApRecord, b: WifiApRecord) => {
      if (wifiSort.key === 'ssid') return a.ssid.localeCompare(b.ssid) * dir;
      return (a[wifiSort.key] - b[wifiSort.key]) * dir;
    });
  }, [wifiAps, query, wifiSort]);

  const filteredBle = useMemo(() => {
    const list = query
      ? bleDevices.filter(
          (d) =>
            d.name.toLowerCase().includes(query) ||
            d.mac.toLowerCase().includes(query) ||
            d.svc.some((s) => s.toLowerCase().includes(query)) ||
            d.mfg.toLowerCase().includes(query),
        )
      : bleDevices;

    const dir = bleSort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a: BleDeviceRecord, b: BleDeviceRecord) => {
      if (bleSort.key === 'name') return a.name.localeCompare(b.name) * dir;
      return (a[bleSort.key] - b[bleSort.key]) * dir;
    });
  }, [bleDevices, query, bleSort]);

  const sendJsonCmd = (payload: Record<string, unknown>) => {
    if (!isConnected) return;
    onSend(`${JSON.stringify(payload)}\n`);
  };

  const handleViewMode = (mode: RfViewMode) => {
    setViewMode(mode);
    if (mode !== 'bench') {
      sendJsonCmd(buildRfModeCommand(mode));
      if ((mode === 'wifi' || mode === 'coex') && wifiAps.length === 0 && uiCaps.hasWifi) {
        sendJsonCmd(buildRfScanWifiCommand());
      } else if (mode === 'ble' && bleDevices.length === 0 && uiCaps.hasBle) {
        sendJsonCmd(buildRfScanBleCommand(1500));
      }
    }
  };

  const handleToggleAuto = () => {
    sendJsonCmd(buildRfAutoCommand(!autoScan, DEFAULT_RF_AUTO_INTERVAL_MS));
  };

  const handleExportWifiCsv = () => {
    if (wifiAps.length === 0) return;
    downloadCsvFile(`openserial_wifi_aps_${Date.now()}.csv`, exportWifiApsToCsv(filteredWifi));
  };

  const handleExportBleCsv = () => {
    if (bleDevices.length === 0) return;
    downloadCsvFile(`openserial_ble_nodes_${Date.now()}.csv`, exportBleDevicesToCsv(filteredBle));
  };

  const handlePrimaryExport = () => {
    if (viewMode === 'ble') {
      handleExportBleCsv();
    } else if (viewMode === 'wifi') {
      handleExportWifiCsv();
    } else {
      if (wifiAps.length > 0) handleExportWifiCsv();
      if (bleDevices.length > 0) handleExportBleCsv();
    }
  };

  const toggleWifiSort = (key: WifiSortKey) => {
    setWifiSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: key === 'ssid' || key === 'ch' ? 'asc' : 'desc' },
    );
  };

  const toggleBleSort = (key: BleSortKey) => {
    setBleSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: key === 'name' ? 'asc' : 'desc' },
    );
  };

  const hasAnyData = wifiAps.length > 0 || bleDevices.length > 0;
  const showWifi = (viewMode === 'wifi' || viewMode === 'coex') && uiCaps.hasWifi;
  const showBle = (viewMode === 'ble' || viewMode === 'coex') && uiCaps.hasBle;

  // Initial port-handshake grace window so ESP8266/ESP32 boards emitting telemetry before
  // their first 3s os_studio heartbeat show a live waiting spinner instead of frozen "Awaiting RF Stream"
  const [handshakeGraceActive, setHandshakeGraceActive] = useState(false);
  useEffect(() => {
    if (!isConnected || !isActive || studioDevice || hasAnyData) {
      setHandshakeGraceActive(false);
      return;
    }
    setHandshakeGraceActive(true);
    const timer = window.setTimeout(() => {
      setHandshakeGraceActive(false);
    }, 8_000);
    return () => window.clearTimeout(timer);
  }, [isConnected, isActive, studioDevice, hasAnyData]);

  // Safety timeout so the toolbar "Scanning..." pill cannot stay stuck if a scan-done packet is missed
  const [scanningTimedOut, setScanningTimedOut] = useState(false);
  useEffect(() => {
    if (!isConnected || !scanning) {
      setScanningTimedOut(false);
      return;
    }
    setScanningTimedOut(false);
    const timer = window.setTimeout(() => {
      setScanningTimedOut(true);
    }, 12_000);
    return () => window.clearTimeout(timer);
  }, [isConnected, scanning, lastRfEventAtMs]);
  const showScanningPill = isConnected && scanning && !scanningTimedOut;
  const scanStatusBadge = useMemo(
    () =>
      resolveWirelessScanStatusBadge({
        isConnected,
        viewMode,
        autoScan,
        scanning: showScanningPill,
        isFrozen,
        completedScans,
        hasAnyData,
      }),
    [isConnected, viewMode, autoScan, showScanningPill, isFrozen, completedScans, hasAnyData],
  );

  const emptyState = useMemo(
    () =>
      resolveWirelessEmptyState({
        isConnected,
        isActive,
        scanning: scanning && !scanningTimedOut,
        studioDevice,
        studioModeOverride,
        radioBrownoutTripped,
        awaitingInitialHandshake: handshakeGraceActive,
      }),
    [
      isConnected,
      isActive,
      scanning,
      scanningTimedOut,
      studioDevice,
      studioModeOverride,
      radioBrownoutTripped,
      handshakeGraceActive,
    ],
  );

  return (
    <div className="h-full w-full flex flex-col bg-bg text-fg overflow-hidden">
      {/* Toolbar */}
      <div className="shrink-0 border-b border-line bg-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!isConnected || !uiCaps.hasWifi}
            onClick={() => sendJsonCmd(buildRfScanWifiCommand())}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-accent-dim text-accent-fg border border-accent-border hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            title={
              uiCaps.hasWifi
                ? 'Trigger immediate 2.4 GHz Wi-Fi scan'
                : '2.4 GHz Wi-Fi scan unavailable on connected board'
            }
          >
            <Wifi className={cn('w-3.5 h-3.5', scanStatusBadge.kind === 'scanning' && 'motion-safe:animate-pulse')} />
            Scan Wi-Fi
          </button>

          <button
            type="button"
            disabled={!isConnected || !uiCaps.hasBle}
            onClick={() => sendJsonCmd(buildRfScanBleCommand(3000))}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-2 text-fg border border-line hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            title={
              uiCaps.hasBle
                ? 'Trigger 3s BLE advertiser scan'
                : 'BLE scan unavailable on connected board'
            }
          >
            <Bluetooth className="w-3.5 h-3.5 text-accent" />
            Scan BLE
          </button>

          {/* View Switcher (anchored ahead of status badge for 0px layout shift) */}
          <div
            data-testid="wireless-view-switcher"
            className="flex items-center rounded-lg bg-surface-2 border border-line p-0.5 ml-1"
          >
            {(
              [
                {
                  id: 'wifi',
                  label: 'Wi-Fi 2.4 GHz',
                  supported: uiCaps.hasWifi,
                  reason: 'Wi-Fi radio unavailable on connected board',
                },
                {
                  id: 'ble',
                  label: 'BLE',
                  supported: uiCaps.hasBle,
                  reason: 'BLE radio unavailable on connected board',
                },
                {
                  id: 'coex',
                  label: 'Split Coex',
                  supported: uiCaps.supportsCoex,
                  reason: 'Split Coex requires both Wi-Fi and BLE radios',
                },
                {
                  id: 'bench',
                  label: 'RF Bench',
                  supported: uiCaps.supportsRfBench,
                  reason: 'RF Throughput Bench requires ESP32 or ESP8266 RF Lab firmware',
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={!opt.supported}
                title={opt.supported ? undefined : opt.reason}
                onClick={() => {
                  if (opt.supported) handleViewMode(opt.id);
                }}
                className={cn(
                  'px-2.5 py-1 rounded-md text-xs font-medium transition-colors disabled:opacity-35 disabled:cursor-not-allowed',
                  viewMode === opt.id
                    ? 'bg-surface text-accent-fg border border-line shadow-card'
                    : 'text-fg-muted hover:text-fg border border-transparent',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Channel Plan Toggle */}
          <button
            type="button"
            onClick={() => setChannelPlan(channelPlan === '1_6_11' ? '1_5_9_13' : '1_6_11')}
            className="px-2.5 py-1.5 rounded-lg text-xs font-mono bg-surface-2 text-fg-muted border border-line hover:border-accent-border hover:text-fg transition-colors"
            title="Switch recommended non-overlapping channel plan (FCC 1/6/11 vs ETSI 1/5/9/13)"
          >
            Plan: {channelPlan === '1_6_11' ? '1/6/11' : '1/5/9/13'}
          </button>

          {/* Stable RF Sweep Status Badge (trailing end -> zero horizontal shift on buttons) */}
          {scanStatusBadge.kind === 'scanning' && (
            <span
              data-testid="wireless-scanning-pill"
              data-scanning="true"
              title={scanStatusBadge.title}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-mono bg-accent-dim text-accent-fg border border-accent-border tabular-nums"
            >
              <Loader2 className="w-3 h-3 animate-spin" />
              {scanStatusBadge.label}
            </span>
          )}
          {scanStatusBadge.kind === 'live' && (
            <span
              data-testid="wireless-live-pill"
              data-scanning={scanStatusBadge.activeSweep ? 'true' : 'false'}
              title={scanStatusBadge.title}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-mono bg-surface-2 text-fg border border-line tabular-nums"
            >
              <span
                className={cn(
                  'w-1.5 h-1.5 rounded-full transition-colors duration-300',
                  scanStatusBadge.activeSweep ? 'bg-accent' : 'bg-ok',
                )}
              />
              {scanStatusBadge.label}
            </span>
          )}
          {scanStatusBadge.kind === 'idle' && (
            <span
              data-testid="wireless-idle-pill"
              data-scanning="false"
              title={scanStatusBadge.title}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-mono bg-surface-2/70 text-fg-muted border border-line tabular-nums"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-fg-subtle" />
              {scanStatusBadge.label}
            </span>
          )}
          {scanStatusBadge.kind === 'frozen' && (
            <span
              data-testid="wireless-frozen-pill"
              data-scanning="false"
              title={scanStatusBadge.title}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-mono bg-warn-dim text-warn-fg border border-warn-border tabular-nums"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-warn" />
              {scanStatusBadge.label}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fg-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter SSID, MAC, UUID..."
              aria-label="Filter RF scan results"
              className="w-40 sm:w-48 pl-8 pr-2.5 py-1.5 rounded-lg bg-inset border border-line text-xs text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent"
            />
          </div>

          <button
            type="button"
            disabled={!isConnected || !uiCaps.hasAnyRadio}
            onClick={handleToggleAuto}
            className={cn(
              'flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-40',
              autoScan
                ? 'bg-accent-dim text-accent-fg border-accent-border'
                : 'bg-surface-2 text-fg-muted border-line hover:text-fg',
            )}
            title="Toggle periodic device auto-scan"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Auto
          </button>

          <button
            type="button"
            onClick={toggleFrozen}
            className={cn(
              'flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors',
              isFrozen
                ? 'bg-warn-dim text-warn-fg border-warn-border'
                : 'bg-surface-2 text-fg-muted border-line hover:bg-surface-hover hover:text-fg',
            )}
            title="Freeze live RF updates without discarding captured rows"
          >
            {isFrozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {isFrozen ? 'Frozen' : 'Freeze'}
          </button>

          <button
            type="button"
            disabled={!hasAnyData}
            onClick={handlePrimaryExport}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-2 text-fg-muted border border-line hover:bg-surface-hover hover:text-fg disabled:opacity-40 transition-colors"
            title="Export sanitized CSV"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>

          <button
            type="button"
            disabled={!hasAnyData}
            onClick={() => clearRf()}
            className="p-1.5 rounded-lg text-fg-muted hover:text-err-fg bg-surface-2 border border-line hover:bg-surface-hover disabled:opacity-40 transition-colors"
            title="Clear RF tables"
            aria-label="Clear RF tables"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onOpenCodeGen(uiCaps.recommendedFirmwarePlatform)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-2 text-accent-fg border border-accent-border hover:bg-accent-dim transition-colors"
            title={`Open ${uiCaps.firmwareButtonLabel} generator`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{uiCaps.firmwareButtonLabel}</span>
            <span className="xl:hidden">Firmware</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {viewMode === 'bench' ? (
          <LazyChunkErrorBoundary label="RF Bench">
            <Suspense fallback={<TabLoadingFallback label="Loading RF Bench..." />}>
              <RfBenchPanel
                isConnected={isConnected}
                sourceMode={sourceMode}
                radioBrownoutTripped={radioBrownoutTripped}
                onSend={onSend}
                onWriteRedactedUsb={onWriteRedactedUsb}
                onOpenCodeGen={onOpenCodeGen}
              />
            </Suspense>
          </LazyChunkErrorBoundary>
        ) : !hasAnyData ? (
          <WirelessEmptyStates
            emptyState={emptyState}
            viewMode={viewMode}
            handshakeGraceActive={handshakeGraceActive}
            uiCaps={uiCaps}
            onSendJsonCmd={sendJsonCmd}
            onSetViewMode={setViewMode}
            onOpenCodeGen={onOpenCodeGen}
          />
        ) : (
          <>
            {/* 4-Card KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-line bg-surface shadow-card px-4 py-3">
                <div className="text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
                  Wi-Fi 2.4 GHz APs
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-xl font-bold font-mono text-fg">{activeWifiCount}</span>
                  {staleWifiCount > 0 && (
                    <span className="text-[11px] font-mono text-fg-subtle">
                      +{staleWifiCount} stale
                    </span>
                  )}
                </div>
              </div>

              <div
                className="rounded-xl border border-line bg-surface shadow-card px-4 py-3"
                title="RSSI-sum estimate of co/adjacent-channel energy, not measured airtime utilization."
              >
                <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
                  <span>Best Channel</span>
                  <Info className="w-3.5 h-3.5 text-fg-subtle" />
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-xl font-bold font-mono text-accent-fg">
                    Ch {analysis.bestChannel}
                  </span>
                  <span className="text-xs font-mono text-fg-muted">
                    {analysis.bestScore}/100
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface shadow-card px-4 py-3">
                <div className="text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
                  Strongest AP
                </div>
                <div className="mt-1 flex items-baseline gap-2 min-w-0">
                  <span className="text-xl font-bold font-mono text-fg shrink-0">
                    {analysis.strongestAp ? `${analysis.strongestAp.rssi} dBm` : '—'}
                  </span>
                  {analysis.strongestAp && (
                    <span className="text-xs text-fg-muted truncate">
                      {analysis.strongestAp.ssid || '‹hidden›'} · Ch {analysis.strongestAp.ch}
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface shadow-card px-4 py-3">
                <div className="text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
                  BLE Nodes
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-xl font-bold font-mono text-fg">{activeBleCount}</span>
                  <span className="text-[11px] font-mono text-fg-subtle">
                    {randomBleCount} random
                    {droppedDeviceEvents > 0 ? ` · ${droppedDeviceEvents} dropped` : ''}
                  </span>
                </div>
              </div>
            </div>

            {/* 2.4 GHz Spectrum Canvas */}
            {showWifi && (
              <div className="rounded-xl border border-line bg-surface shadow-card overflow-hidden">
                <div className="px-4 py-2.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wifi className="w-4 h-4 text-accent" />
                    <h3 className="text-xs font-semibold text-fg">
                      2.4 GHz Channel Spectrum (2400–2486 MHz · Ch 1–13)
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono text-fg-subtle">
                    <span>Click peak or table row to highlight</span>
                    {selectedBssid && (
                      <button
                        type="button"
                        onClick={() => setSelectedBssid(null)}
                        className="text-accent-fg hover:underline"
                      >
                        Clear selection
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-[230px] w-full p-2">
                  <WifiSpectrumCanvas
                    aps={wifiAps}
                    analysis={analysis}
                    selectedBssid={selectedBssid}
                    onSelectBssid={setSelectedBssid}
                  />
                </div>
                {/* Compact Channel Score Strip */}
                <div className="px-3 py-2 border-t border-line bg-inset grid grid-cols-7 sm:grid-cols-[repeat(13,minmax(0,1fr))] gap-1">
                  {analysis.channels.map((c) => {
                    const isBest = c.channel === analysis.bestChannel;
                    const inPlan = analysis.planChannels.includes(c.channel);
                    return (
                      <div
                        key={c.channel}
                        title={`Ch ${c.channel} (${c.freqMhz} MHz): ${c.apCount} primary APs, ${c.overlappingApCount} overlapping, est. ${c.interferenceDbm.toFixed(1)} dBm, score ${c.score}/100`}
                        className={cn(
                          'rounded-md px-1 py-1 text-center font-mono border text-[10px]',
                          isBest
                            ? 'bg-accent-dim border-accent-border text-accent-fg font-semibold shadow-card'
                            : inPlan
                              ? 'bg-surface border-line-strong text-fg shadow-card'
                              : 'bg-transparent border-line/70 text-fg-subtle',
                        )}
                      >
                        <div className="font-semibold">C{c.channel}</div>
                        <div className="text-[9px] opacity-80">{c.score}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Data Tables */}
            <RfDeviceTables
              showWifi={showWifi}
              showBle={showBle}
              filteredWifi={filteredWifi}
              filteredBle={filteredBle}
              nowMs={nowMs}
              onToggleWifiSort={toggleWifiSort}
              onToggleBleSort={toggleBleSort}
              onExportWifiCsv={handleExportWifiCsv}
              onExportBleCsv={handleExportBleCsv}
            />
          </>
        )}
      </div>
    </div>
  );
};
