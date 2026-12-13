import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  Code2,
  Download,
  Info,
  Loader2,
  Pause,
  Play,
  Radio,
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
  type BleDeviceRecord,
  type WifiApRecord,
} from '../../lib/rf';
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
import { RfBenchPanel } from './RfBenchPanel';
import { cn } from '../../lib/utils';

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

function downloadCsvFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatAge(lastSeenMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - lastSeenMs) / 1000));
  if (sec < 1) return 'now';
  if (sec < 60) return `${sec}s ago`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function rssiPercent(rssi: number): number {
  return Math.max(0, Math.min(100, Math.round(((rssi + 100) / 70) * 100)));
}

function rssiColorClass(rssi: number): string {
  if (rssi >= -55) return 'bg-ok';
  if (rssi >= -72) return 'bg-accent';
  if (rssi >= -84) return 'bg-warn';
  return 'bg-err';
}

const MiniSparkline: React.FC<{ samples: readonly number[] }> = ({ samples }) => {
  if (samples.length < 2) {
    return <span className="inline-block w-12 h-3.5 text-[10px] text-fg-subtle font-mono">—</span>;
  }
  const w = 48;
  const h = 14;
  const pts = samples
    .map((v, idx) => {
      const x = (idx / (samples.length - 1)) * w;
      const norm = Math.max(0, Math.min(1, (v + 100) / 70));
      const y = h - norm * (h - 2) - 1;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block align-middle shrink-0">
      <polyline
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="1.25"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={pts}
      />
    </svg>
  );
};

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
  const selectedBleMac = useRfStore((s) => s.selectedBleMac);
  const droppedDeviceEvents = useRfStore((s) => s.droppedDeviceEvents);
  const toggleFrozen = useRfStore((s) => s.toggleFrozen);
  const setViewMode = useRfStore((s) => s.setViewMode);
  const setChannelPlan = useRfStore((s) => s.setChannelPlan);
  const setSelectedBssid = useRfStore((s) => s.setSelectedBssid);
  const setSelectedBleMac = useRfStore((s) => s.setSelectedBleMac);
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
  const isInitialScanning = !hasAnyData && viewMode !== 'bench' && emptyState === 'scanning_initial';
  const [scanElapsedMs, setScanElapsedMs] = useState(0);

  useEffect(() => {
    if (!isInitialScanning) {
      setScanElapsedMs(0);
      return;
    }
    const startedAt = Date.now();
    setScanElapsedMs(0);
    const id = window.setInterval(() => {
      setScanElapsedMs(Date.now() - startedAt);
    }, 200);
    return () => window.clearInterval(id);
  }, [isInitialScanning]);

  const scanElapsedSec = scanElapsedMs / 1000;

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
          <RfBenchPanel
            isConnected={isConnected}
            sourceMode={sourceMode}
            radioBrownoutTripped={radioBrownoutTripped}
            onSend={onSend}
            onWriteRedactedUsb={onWriteRedactedUsb}
            onOpenCodeGen={onOpenCodeGen}
          />
        ) : !hasAnyData ? (
          emptyState === 'scanning_initial' ? (
            <div className="h-full min-h-[340px] flex items-center justify-center">
              <div
                data-testid="wireless-initial-scan-card"
                className="max-w-lg w-full rounded-2xl border border-accent-border bg-surface p-6 text-center space-y-4 shadow-card"
              >
                <div className="mx-auto w-11 h-11 rounded-xl bg-accent-dim border border-accent-border flex items-center justify-center">
                  <Loader2 className="w-5 h-5 text-accent animate-spin" />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-center gap-2">
                    <h2 className="text-base font-semibold text-fg">
                      {!studioDevice && handshakeGraceActive
                        ? 'Waiting for Board & RF Sweep...'
                        : viewMode === 'ble'
                          ? 'Scanning BLE Advertisers...'
                          : viewMode === 'wifi' || !uiCaps.hasBle
                            ? 'Scanning 2.4 GHz Wi-Fi Channels...'
                            : 'Scanning 2.4 GHz Wi-Fi & BLE...'}
                    </h2>
                    <span className="px-2 py-0.5 rounded-md bg-accent-dim border border-accent-border text-[11px] font-mono text-accent-fg tabular-nums">
                      {scanElapsedSec.toFixed(1)}s
                    </span>
                  </div>
                  <p className="text-xs text-fg-muted leading-relaxed">
                    {!studioDevice && handshakeGraceActive
                      ? 'Waiting for board boot/handshake and initial 2.4 GHz Wi-Fi sweep (typically 2–6s on ESP8266 / ESP32)...'
                      : viewMode === 'ble'
                        ? 'Waking BLE radio and listening for nearby GATT/beacon advertisers (typically 2–3s on first sweep)...'
                        : viewMode === 'wifi' || !uiCaps.hasBle
                          ? 'Initializing 2.4 GHz Wi-Fi STA and sweeping channels 1–13 (typically 2–3s on first sweep)...'
                          : 'Initializing 2.4 GHz Wi-Fi + BLE radios and sweeping channels 1–13 (typically 3–5s on first sweep)...'}
                  </p>
                </div>

                {scanElapsedSec >= 8 && (
                  <div className="rounded-xl bg-warn-dim border border-warn-border px-3.5 py-2.5 text-xs text-warn-fg space-y-2">
                    <p>
                      Taking longer than expected. Trigger an immediate sweep or inspect{' '}
                      <span className="font-mono text-fg font-semibold">Console &amp; Sniffer</span> for firmware output.
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        sendJsonCmd(
                          viewMode === 'ble' ? buildRfScanBleCommand(3000) : buildRfScanWifiCommand(),
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-warn/20 hover:bg-warn/30 text-warn-fg border border-warn-border transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Trigger Scan Now
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {uiCaps.supportsRfBench && (
                    <button
                      type="button"
                      onClick={() => setViewMode('bench')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-surface-2 text-fg border border-line-strong hover:bg-surface-hover transition-colors"
                    >
                      <Bluetooth className="w-3.5 h-3.5 text-accent" />
                      Open RF Bench
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenCodeGen(uiCaps.recommendedFirmwarePlatform)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-surface-2 text-fg-muted border border-line hover:bg-surface-hover hover:text-fg transition-colors"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    {uiCaps.firmwareButtonLabel}
                  </button>
                </div>
              </div>
            </div>
          ) : emptyState === 'radio_paused_brownout' ? (
            <div className="h-full min-h-[340px] flex items-center justify-center">
              <div
                data-testid="wireless-brownout-paused-card"
                className="max-w-lg w-full rounded-2xl border border-warn-border bg-warn-dim p-6 text-center space-y-3 shadow-card"
              >
                <div className="mx-auto w-11 h-11 rounded-xl bg-warn/15 border border-warn-border flex items-center justify-center">
                  <AlertTriangle className="w-5 h-5 text-warn" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold text-warn-fg">
                    RF Auto-Sync Paused (USB Brownout Protection)
                  </h2>
                  <p className="text-xs text-fg-muted leading-relaxed">
                    Wi-Fi/BLE auto-activation was paused after a USB 5V brownout reset. Use a shorter data cable or direct PC USB port, then click{' '}
                    <span className="font-semibold text-fg">Resume Radio Sync</span> in the banner above.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="h-full min-h-[340px] flex items-center justify-center">
              <div className="max-w-lg w-full rounded-2xl border border-line bg-surface p-6 text-center space-y-4 shadow-card">
                <div className="mx-auto w-11 h-11 rounded-xl bg-accent-dim border border-accent-border flex items-center justify-center">
                  <Radio className="w-5 h-5 text-accent" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold text-fg">
                    Wireless &amp; RF Lab — Awaiting RF Stream
                  </h2>
                  <p className="text-xs text-fg-muted leading-relaxed">
                    Connect an ESP32-S3 running the Wireless &amp; RF Bench sketch (115200 bps) or switch to{' '}
                    <span className="font-mono text-accent-fg">Bridge → sim://wireless_rf</span> to inspect 2.4 GHz
                    channel congestion and BLE advertisers in real time.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {uiCaps.supportsRfBench && (
                    <button
                      type="button"
                      onClick={() => setViewMode('bench')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-surface-2 text-fg border border-line-strong hover:bg-surface-hover transition-colors"
                    >
                      <Bluetooth className="w-4 h-4 text-accent" />
                      Open RF Bench (BLE GATT / Wi-Fi)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenCodeGen(uiCaps.recommendedFirmwarePlatform)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-accent-dim text-accent-fg border border-accent-border hover:bg-accent/20 transition-colors"
                  >
                    <Code2 className="w-4 h-4" />
                    Generate {uiCaps.firmwareButtonLabel}
                  </button>
                </div>
                <div className="rounded-xl bg-inset border border-line px-3 py-2 text-[11px] font-mono text-fg-muted text-left overflow-x-auto">
                  npm run bridge -- --sim wireless_rf --no-mcp
                </div>
              </div>
            </div>
          )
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
            <div
              className={cn(
                'grid gap-4',
                showWifi && showBle ? 'grid-cols-1 2xl:grid-cols-2' : 'grid-cols-1',
              )}
            >
              {/* Wi-Fi AP Table */}
              {showWifi && (
                <div className="rounded-xl border border-line bg-surface shadow-card overflow-hidden flex flex-col">
                  <div className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wifi className="w-3.5 h-3.5 text-accent" />
                      <h3 className="text-xs font-semibold text-fg">
                        Wi-Fi Access Points ({filteredWifi.length})
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleExportWifiCsv}
                      disabled={filteredWifi.length === 0}
                      className="text-[11px] font-mono text-fg-muted hover:text-accent-fg disabled:opacity-40"
                    >
                      CSV ↓
                    </button>
                  </div>
                  <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-surface-2 text-[11px] text-fg-subtle uppercase tracking-wider border-b border-line">
                        <tr>
                          <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => toggleWifiSort('ssid')}>
                            SSID
                          </th>
                          <th className="px-3 py-2 whitespace-nowrap">BSSID</th>
                          <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => toggleWifiSort('ch')}>
                            Ch / BW
                          </th>
                          <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => toggleWifiSort('rssi')}>
                            RSSI
                          </th>
                          <th className="px-3 py-2 whitespace-nowrap">Auth</th>
                          <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => toggleWifiSort('lastSeenMs')}>
                            Seen
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line font-mono">
                        {filteredWifi.map((ap) => {
                          const selected = ap.bssid === selectedBssid;
                          const bwLabel =
                            ap.bw === 40 ? (ap.sec === 'above' ? 'HT40+' : 'HT40−') : 'HT20';
                          return (
                            <tr
                              key={ap.bssid}
                              onClick={() => setSelectedBssid(selected ? null : ap.bssid)}
                              className={cn(
                                'cursor-pointer transition-colors hover:bg-surface-hover',
                                selected && 'bg-accent-dim',
                                ap.stale && 'opacity-45',
                              )}
                            >
                              <td className="px-3 py-2 font-sans max-w-[160px] truncate">
                                {ap.ssid ? (
                                  <span className="text-fg font-medium">{ap.ssid}</span>
                                ) : (
                                  <span className="italic text-fg-subtle">‹hidden›</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-[11px] text-fg-muted">{ap.bssid}</td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <span className="text-fg">Ch {ap.ch}</span>
                                <span
                                  className={cn(
                                    'ml-1.5 px-1.5 py-0.5 rounded text-[10px] border',
                                    ap.bw === 40
                                      ? 'bg-warn-dim text-warn-fg border-warn-border'
                                      : 'bg-surface-2 text-fg-muted border-line',
                                  )}
                                >
                                  {bwLabel}
                                </span>
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <span className="w-12 text-right text-fg">{ap.rssi} dBm</span>
                                  <div className="w-10 h-1.5 rounded-full bg-surface-2 overflow-hidden shrink-0">
                                    <div
                                      className={cn('h-full rounded-full', rssiColorClass(ap.rssi))}
                                      style={{ width: `${rssiPercent(ap.rssi)}%` }}
                                    />
                                  </div>
                                  <MiniSparkline samples={ap.rssiHistory} />
                                </div>
                              </td>
                              <td className="px-3 py-2 text-[11px] text-fg-muted">{ap.auth}</td>
                              <td className="px-3 py-2 text-[11px] text-fg-subtle whitespace-nowrap">
                                {ap.stale ? 'stale' : formatAge(ap.lastSeenMs, nowMs)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* BLE Advertisers Table */}
              {showBle && (
                <div className="rounded-xl border border-line bg-surface shadow-card overflow-hidden flex flex-col">
                  <div className="px-4 py-2.5 border-b border-line flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bluetooth className="w-3.5 h-3.5 text-accent" />
                      <h3 className="text-xs font-semibold text-fg">
                        BLE Advertisers ({filteredBle.length})
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleExportBleCsv}
                      disabled={filteredBle.length === 0}
                      className="text-[11px] font-mono text-fg-muted hover:text-accent-fg disabled:opacity-40"
                    >
                      CSV ↓
                    </button>
                  </div>
                  <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-surface-2 text-[11px] text-fg-subtle uppercase tracking-wider border-b border-line">
                        <tr>
                          <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => toggleBleSort('name')}>
                            Name
                          </th>
                          <th className="px-3 py-2 whitespace-nowrap">MAC</th>
                          <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => toggleBleSort('rssi')}>
                            RSSI
                          </th>
                          <th className="px-3 py-2 whitespace-nowrap">Tx Pwr</th>
                          <th className="px-3 py-2 whitespace-nowrap">Services</th>
                          <th className="px-3 py-2 whitespace-nowrap cursor-pointer hover:text-fg" onClick={() => toggleBleSort('packetCount')}>
                            Pkts / Seen
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line font-mono">
                        {filteredBle.map((dev) => {
                          const selected = dev.mac === selectedBleMac;
                          return (
                            <tr
                              key={dev.mac}
                              onClick={() => setSelectedBleMac(selected ? null : dev.mac)}
                              className={cn(
                                'cursor-pointer transition-colors hover:bg-surface-hover',
                                selected && 'bg-accent-dim',
                                dev.stale && 'opacity-45',
                              )}
                            >
                              <td className="px-3 py-2 font-sans max-w-[140px] truncate">
                                {dev.name ? (
                                  <span className="text-fg font-medium">{dev.name}</span>
                                ) : (
                                  <span className="italic text-fg-subtle">‹unnamed›</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-[11px] text-fg-muted whitespace-nowrap">
                                <span>{dev.mac}</span>
                                {dev.addrType === 'random' && (
                                  <span
                                    className="ml-1.5 px-1 py-0.2 rounded text-[9px] bg-surface-2 text-fg-muted border border-line"
                                    title="Random / possibly rotating private address (RPA)"
                                  >
                                    random
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <span className="w-12 text-right text-fg">{dev.rssi} dBm</span>
                                  <div className="w-8 h-1.5 rounded-full bg-surface-2 overflow-hidden shrink-0">
                                    <div
                                      className={cn('h-full rounded-full', rssiColorClass(dev.rssi))}
                                      style={{ width: `${rssiPercent(dev.rssi)}%` }}
                                    />
                                  </div>
                                  <MiniSparkline samples={dev.rssiHistory} />
                                </div>
                              </td>
                              <td className="px-3 py-2 text-[11px] text-fg-muted whitespace-nowrap">
                                {dev.txPwr === null ? '—' : `${dev.txPwr} dBm`}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex flex-wrap gap-1 max-w-[160px]">
                                  {dev.svc.length === 0 ? (
                                    <span className="text-fg-subtle">—</span>
                                  ) : (
                                    dev.svc.slice(0, 3).map((u) => (
                                      <span
                                        key={u}
                                        title={u}
                                        className="px-1.5 py-0.2 rounded bg-surface-2 border border-line text-[10px] text-accent-fg"
                                      >
                                        {u.length > 8 ? `${u.slice(0, 8)}…` : u}
                                      </span>
                                    ))
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-[11px] text-fg-subtle whitespace-nowrap">
                                {dev.packetCount} · {dev.stale ? 'stale' : formatAge(dev.lastSeenMs, nowMs)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
