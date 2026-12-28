import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Download,
  Gauge,
  Loader2,
  Play,
  Radio,
  Square,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  RF_BENCH_DEFAULT_TCP_PORT,
  RF_BENCH_DEFAULT_UDP_PORT,
  type RfBenchProto,
  buildRfBenchStopCommand,
  buildRfBenchWifiCommand,
  computeRssiThroughputCorrelation,
  exportWifiBenchToCsv,
  formatPearsonBadge,
  isLoopbackRfBenchHost,
  sanitizeRfBenchHost,
} from '../../lib/rfBench';
import { getWirelessUiCapabilities } from '../../lib/studioSync';
import { useRfBenchStore } from '../../store/rfBenchStore';
import { useStudioStore } from '../../store/useStudioStore';
import { RfBenchCanvas } from './RfBenchCanvas';
import { WifiBenchSetupCard } from './WifiBenchSetupCard';
import { downloadCsvFile, formatBytes } from './wirelessUtils';
import { cn } from '../../lib/utils';

interface WifiLanBenchSectionProps {
  isConnected: boolean;
  sourceMode: 'usb' | 'bridge';
  onSend: (data: string) => void;
  onWriteRedactedUsb?: (
    wireLine: string,
    redactedDisplay: string,
  ) => Promise<{ ok: boolean; error?: string }>;
}

type WifiChartMode = 'timeseries' | 'scatter';

export const WifiLanBenchSection: React.FC<WifiLanBenchSectionProps> = ({
  isConnected,
  sourceMode,
  onSend,
  onWriteRedactedUsb,
}) => {
  const wifi = useRfBenchStore((s) => s.wifi);
  const bridgeInfo = useRfBenchStore((s) => s.bridgeInfo);
  const clearWifiRun = useRfBenchStore((s) => s.clearWifiRun);
  const clearWifiAll = useRfBenchStore((s) => s.clearWifiAll);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const uiCaps = useMemo(() => getWirelessUiCapabilities(studioDevice), [studioDevice]);

  const [wifiChartMode, setWifiChartMode] = useState<WifiChartMode>('timeseries');
  const [wifiPendingAck, setWifiPendingAck] = useState(false);
  const [wifiAckError, setWifiAckError] = useState<string | null>(null);
  const wifiAckTimerRef = useRef<number | null>(null);
  const wifiPendingSinceRef = useRef<number>(0);

  // Wi-Fi iperf-mini form state
  const [wifiProto, setWifiProto] = useState<RfBenchProto>('tcp_tx');
  const [wifiHost, setWifiHost] = useState<string>('127.0.0.1');
  const [wifiPort, setWifiPort] = useState<number>(RF_BENCH_DEFAULT_TCP_PORT);
  const [wifiDurationSec, setWifiDurationSec] = useState<number>(10);
  const [wifiChunkBytes, setWifiChunkBytes] = useState<number>(1460);
  const [wifiPps, setWifiPps] = useState<number>(50);
  const [wifiCoex, setWifiCoex] = useState<boolean>(false);

  // Auto-prefill Bridge LAN host & port when Bridge advertises --rf-bench
  useEffect(() => {
    if (!bridgeInfo?.enabled) return;
    if (bridgeInfo.lanHosts.length > 0 && (wifiHost === '127.0.0.1' || wifiHost === '')) {
      setWifiHost(bridgeInfo.lanHosts[0]);
    }
    setWifiPort(wifiProto === 'udp_echo' ? bridgeInfo.udpPort : bridgeInfo.tcpPort);
  }, [bridgeInfo, wifiProto]); // eslint-disable-line react-hooks/exhaustive-deps

  const validWifiHost = sanitizeRfBenchHost(wifiHost);
  const isLoopbackHost = isLoopbackRfBenchHost(wifiHost);
  const isVirtualSim = Boolean(
    bridgeInfo?.enabled && studioDevice?.board?.toLowerCase().includes('sim'),
  );
  const showLoopbackWarning = isLoopbackHost && !isVirtualSim;
  const wifiRunning = wifi.state === 'connecting' || wifi.state === 'running' || wifiPendingAck;

  // Clear pending ACK spinner as soon as any Wi-Fi bench status/sample arrives from the board
  useEffect(() => {
    if (!wifiPendingAck) return;
    if (wifi.updatedAtMs && wifi.updatedAtMs >= wifiPendingSinceRef.current) {
      setWifiPendingAck(false);
      setWifiAckError(null);
      if (wifiAckTimerRef.current !== null) {
        window.clearTimeout(wifiAckTimerRef.current);
        wifiAckTimerRef.current = null;
      }
    }
  }, [wifiPendingAck, wifi.updatedAtMs, wifi.state, wifi.err]);

  // Clear pending ACK timer on disconnect or unmount
  useEffect(() => {
    if (!isConnected) {
      setWifiPendingAck(false);
      if (wifiAckTimerRef.current !== null) {
        window.clearTimeout(wifiAckTimerRef.current);
        wifiAckTimerRef.current = null;
      }
    }
    return () => {
      if (wifiAckTimerRef.current !== null) {
        window.clearTimeout(wifiAckTimerRef.current);
        wifiAckTimerRef.current = null;
      }
    };
  }, [isConnected]);

  const handleSelectWifiProto = (proto: RfBenchProto) => {
    setWifiProto(proto);
    if (proto === 'udp_echo') {
      setWifiPort(bridgeInfo?.enabled ? bridgeInfo.udpPort : RF_BENCH_DEFAULT_UDP_PORT);
      setWifiChunkBytes((prev) => Math.min(1472, prev > 1472 ? 256 : prev));
    } else {
      setWifiPort(bridgeInfo?.enabled ? bridgeInfo.tcpPort : RF_BENCH_DEFAULT_TCP_PORT);
      setWifiChunkBytes((prev) => (prev < 256 ? 1460 : prev));
    }
  };

  const handleStartWifiBench = () => {
    if (!isConnected || !validWifiHost) return;
    const cmd = buildRfBenchWifiCommand({
      proto: wifiProto,
      host: validWifiHost,
      port: wifiPort,
      durationMs: wifiDurationSec * 1000,
      chunkBytes: wifiChunkBytes,
      pps: wifiPps,
      coex: uiCaps.hasBle ? wifiCoex : false,
    });
    if (cmd) {
      setWifiAckError(null);
      setWifiPendingAck(true);
      wifiPendingSinceRef.current = Date.now();
      if (wifiAckTimerRef.current !== null) {
        window.clearTimeout(wifiAckTimerRef.current);
      }
      wifiAckTimerRef.current = window.setTimeout(() => {
        wifiAckTimerRef.current = null;
        setWifiPendingAck(false);
        setWifiAckError(
          'No benchmark response from board within 3s. Ensure OpenSerial Studio v3.8.4+ ESP32 or ESP8266 All-in-One firmware is flashed and connected.',
        );
      }, 3000);
      onSend(`${cmd}\n`);
    }
  };

  const handleStopWifiBench = () => {
    setWifiPendingAck(false);
    setWifiAckError(null);
    if (wifiAckTimerRef.current !== null) {
      window.clearTimeout(wifiAckTimerRef.current);
      wifiAckTimerRef.current = null;
    }
    if (!isConnected) return;
    onSend(`${buildRfBenchStopCommand()}\n`);
  };

  // Wi-Fi derived metrics
  const wifiSeries = useMemo(
    () =>
      wifi.samples.map((s) => ({
        seq: s.seq,
        primary: s.mbps,
        secondary: wifi.proto === 'udp_echo' && s.rttMs !== null ? s.rttMs : s.rssi,
      })),
    [wifi.samples, wifi.proto],
  );

  const wifiLast = wifi.samples.length > 0 ? wifi.samples[wifi.samples.length - 1] : null;
  const wifiAvgMbps = useMemo(() => {
    if (wifi.summary) return wifi.summary.avgMbps;
    if (wifi.samples.length === 0) return null;
    return wifi.samples.reduce((acc, s) => acc + s.mbps, 0) / wifi.samples.length;
  }, [wifi.summary, wifi.samples]);

  const wifiPeakMbps = useMemo(() => {
    if (wifi.summary) return wifi.summary.peakMbps;
    if (wifi.samples.length === 0) return null;
    return Math.max(...wifi.samples.map((s) => s.mbps));
  }, [wifi.summary, wifi.samples]);

  const wifiTotalBytes = useMemo(() => {
    if (wifi.summary) return wifi.summary.totalBytes;
    return wifi.samples.reduce((acc, s) => acc + s.bytes, 0);
  }, [wifi.summary, wifi.samples]);

  const scatterCorr = useMemo(
    () =>
      computeRssiThroughputCorrelation(
        wifi.scatterHistory.map((p) => ({ rssi: p.rssi, mbps: p.mbps })),
      ),
    [wifi.scatterHistory],
  );
  const pearsonBadge = formatPearsonBadge(scatterCorr);

  return (
    <div className="space-y-4">
      {/* Guided Step 1 (Board Wi-Fi Creds) + Step 2 (LAN Bridge Server) */}
      <WifiBenchSetupCard
        isConnected={isConnected}
        sourceMode={sourceMode}
        wifiHost={wifiHost}
        onSelectWifiHost={setWifiHost}
        onWriteRedactedUsb={onWriteRedactedUsb}
      />

      {/* Wi-Fi Benchmark Controls */}
      <div className="rounded-xl border border-line bg-surface shadow-card p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          {/* Protocol */}
          <div className="md:col-span-3 space-y-1">
            <label className="text-[11px] font-medium text-fg-muted">Protocol</label>
            <div className="grid grid-cols-3 rounded-lg bg-surface-2 border border-line p-0.5">
              {(
                [
                  { id: 'tcp_tx', label: 'TCP TX' },
                  { id: 'tcp_rx', label: 'TCP RX' },
                  { id: 'udp_echo', label: 'UDP' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={wifiRunning}
                  onClick={() => handleSelectWifiProto(p.id)}
                  className={cn(
                    'py-1 rounded-md text-[11px] font-medium transition-colors disabled:opacity-50',
                    wifiProto === p.id
                      ? 'bg-surface text-accent-fg border border-line shadow-card'
                      : 'text-fg-muted hover:text-fg border border-transparent',
                  )}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Target Host */}
          <div className="md:col-span-3 space-y-1">
            <label
              htmlFor="rf-bench-host"
              title="Target LAN IPv4 / IPv6 / Hostname"
              className="text-[11px] font-medium text-fg-muted"
            >
              Target Host (LAN)
            </label>
            <input
              id="rf-bench-host"
              type="text"
              disabled={wifiRunning}
              value={wifiHost}
              onChange={(e) => setWifiHost(e.target.value)}
              placeholder="192.168.1.50"
              className={cn(
                'w-full px-2.5 py-1.5 rounded-lg bg-inset border text-xs font-mono text-fg focus:outline-none',
                validWifiHost
                  ? 'border-line focus:border-accent'
                  : 'border-err focus:border-err',
              )}
            />
          </div>

          {/* Port */}
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="rf-bench-port" className="text-[11px] font-medium text-fg-muted">
              Port
            </label>
            <input
              id="rf-bench-port"
              type="number"
              disabled={wifiRunning}
              min={1}
              max={65535}
              value={wifiPort}
              onChange={(e) => setWifiPort(Number(e.target.value) || RF_BENCH_DEFAULT_TCP_PORT)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
            />
          </div>

          {/* Duration */}
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="rf-bench-dur" className="text-[11px] font-medium text-fg-muted">
              Duration
            </label>
            <select
              id="rf-bench-dur"
              disabled={wifiRunning}
              value={wifiDurationSec}
              onChange={(e) => setWifiDurationSec(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
            >
              <option value={5}>5 s</option>
              <option value={10}>10 s</option>
              <option value={20}>20 s</option>
              <option value={30}>30 s</option>
            </select>
          </div>

          {/* Chunk / PPS */}
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="rf-bench-chunk" className="text-[11px] font-medium text-fg-muted">
              {wifiProto === 'udp_echo' ? 'UDP Size / PPS' : 'Chunk Bytes'}
            </label>
            <div className="flex gap-1.5">
              <input
                id="rf-bench-chunk"
                type="number"
                disabled={wifiRunning}
                min={wifiProto === 'udp_echo' ? 12 : 256}
                max={wifiProto === 'udp_echo' ? 1472 : 16384}
                value={wifiChunkBytes}
                onChange={(e) => setWifiChunkBytes(Number(e.target.value) || 1460)}
                className="w-full px-2 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
              />
              {wifiProto === 'udp_echo' && (
                <input
                  aria-label="UDP packets per second"
                  type="number"
                  disabled={wifiRunning}
                  min={1}
                  max={4000}
                  value={wifiPps}
                  onChange={(e) => setWifiPps(Number(e.target.value) || 50)}
                  className="w-16 px-2 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
                  title="Packets per second"
                />
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={wifiRunning || !uiCaps.hasBle}
              onClick={() => setWifiCoex((v) => !v)}
              className={cn(
                'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-50',
                wifiCoex && uiCaps.hasBle
                  ? 'bg-err-dim text-err-fg border-err-border'
                  : 'bg-surface-2 text-fg-muted border-line hover:bg-surface-hover hover:text-fg',
              )}
              title={
                uiCaps.hasBle
                  ? 'Run concurrent BLE scanning during Wi-Fi benchmark to measure 2.4 GHz coexistence impact'
                  : 'BLE Coex Stress requires BLE hardware (unavailable on Wi-Fi-only boards like ESP8266)'
              }
            >
              <Radio className="w-3.5 h-3.5" />
              BLE Coex Stress: {wifiCoex && uiCaps.hasBle ? 'ON' : 'OFF'}
            </button>

            <span className="text-[11px] font-mono text-fg-subtle">
              State:{' '}
              <span
                className={cn(
                  wifiPendingAck
                    ? 'text-warn-fg'
                    : wifi.state === 'running'
                      ? 'text-accent-fg'
                      : wifi.state === 'done'
                        ? 'text-ok-fg'
                        : wifi.state === 'error' || wifiAckError
                          ? 'text-err-fg'
                          : 'text-fg-muted',
                )}
              >
                {wifiPendingAck ? 'STARTING...' : wifi.state.toUpperCase()}
              </span>
              {wifi.wifiIp ? ` · STA ${wifi.wifiIp}` : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {wifiRunning ? (
              <button
                type="button"
                onClick={handleStopWifiBench}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-err-dim text-err-fg border border-err-border hover:bg-err/20 transition-colors"
              >
                {wifiPendingAck ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )}
                {wifiPendingAck ? 'Cancel Start' : 'Stop Bench'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!isConnected || !validWifiHost || !uiCaps.hasWifi}
                onClick={handleStartWifiBench}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-dim text-accent-fg border border-accent-border hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                Start Wi-Fi Bench
              </button>
            )}

            <button
              type="button"
              disabled={wifi.samples.length === 0}
              onClick={() =>
                downloadCsvFile(
                  `openserial_wifi_bench_${Date.now()}.csv`,
                  exportWifiBenchToCsv(wifi.samples, { host: wifi.host || wifiHost }),
                )
              }
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-2 text-fg-muted border border-line hover:bg-surface-hover hover:text-fg disabled:opacity-40 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>

            <button
              type="button"
              disabled={wifi.samples.length === 0 && wifi.scatterHistory.length === 0}
              onClick={clearWifiAll}
              className="p-1.5 rounded-lg text-fg-muted hover:text-err-fg bg-surface-2 border border-line hover:bg-surface-hover disabled:opacity-40 transition-colors"
              title="Clear Wi-Fi benchmark run & scatter history"
              aria-label="Clear Wi-Fi benchmark data"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {showLoopbackWarning && (
          <div
            data-testid="rf-bench-loopback-warning"
            className="rounded-lg bg-warn-dim border border-warn-border px-3 py-2 text-xs text-warn-fg flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-warn mt-0.5" />
            <span>
              <strong className="text-fg">Loopback host ({wifiHost.trim()}) cannot reach your PC from a microcontroller.</strong>{' '}
              Enter your PC&apos;s LAN IPv4 (e.g. <code className="font-mono text-fg">192.168.1.x</code>) and run Bridge with{' '}
              <code className="font-mono text-fg">--rf-bench --rf-bench-host 0.0.0.0</code>.
            </span>
          </div>
        )}

        {wifiAckError && (
          <div
            data-testid="rf-bench-ack-error"
            className="rounded-lg bg-err-dim border border-err-border px-3 py-2 text-xs text-err-fg flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-err" />
            <span>{wifiAckError}</span>
          </div>
        )}

        {wifi.err && (
          <div className="rounded-lg bg-err-dim border border-err-border px-3 py-2 text-xs text-err-fg flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-err" />
            <span>{wifi.err}</span>
          </div>
        )}
      </div>

      {/* Wi-Fi KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-line bg-surface shadow-card p-3">
          <div className="text-[11px] text-fg-subtle flex items-center justify-between">
            <span>Throughput</span>
            <Gauge className="w-3.5 h-3.5 text-accent" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-accent-fg">
            {wifiAvgMbps !== null ? `${wifiAvgMbps.toFixed(2)} Mbps` : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-fg-subtle tabular-nums">
            Peak {wifiPeakMbps !== null ? `${wifiPeakMbps.toFixed(2)}` : '—'} ·{' '}
            {formatBytes(wifiTotalBytes)}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface shadow-card p-3">
          <div className="text-[11px] text-fg-subtle flex items-center justify-between">
            <span>Link Signal</span>
            <Wifi className="w-3.5 h-3.5 text-ok" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-fg">
            {wifi.lastRssi !== null ? `${wifi.lastRssi} dBm` : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-fg-subtle truncate">
            {wifi.wifiIp || (isConnected ? 'Awaiting STA' : 'Serial disconnected')}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface shadow-card p-3">
          <div className="text-[11px] text-fg-subtle flex items-center justify-between">
            <span>RTT / Jitter</span>
            <Activity className="w-3.5 h-3.5 text-warn" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-fg">
            {wifi.summary?.rttAvgMs
              ? `${wifi.summary.rttAvgMs.toFixed(2)} ms`
              : wifiLast?.rttMs !== null && wifiLast?.rttMs !== undefined
                ? `${wifiLast.rttMs.toFixed(2)} ms`
                : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-fg-subtle tabular-nums">
            P95{' '}
            {wifi.summary?.rttP95Ms
              ? `${wifi.summary.rttP95Ms.toFixed(2)} ms`
              : wifiLast?.rttP95Ms !== null && wifiLast?.rttP95Ms !== undefined
                ? `${wifiLast.rttP95Ms.toFixed(2)} ms`
                : '—'}{' '}
            · J{' '}
            {wifi.summary?.jitterMs
              ? `${wifi.summary.jitterMs.toFixed(2)} ms`
              : wifiLast?.jitterMs !== null && wifiLast?.jitterMs !== undefined
                ? `${wifiLast.jitterMs.toFixed(2)} ms`
                : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface shadow-card p-3">
          <div className="text-[11px] text-fg-subtle flex items-center justify-between">
            <span>Loss &amp; Mode</span>
            <Radio className="w-3.5 h-3.5 text-err" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-fg">
            {wifi.summary
              ? `${wifi.summary.lossPct.toFixed(2)}%`
              : wifiLast
                ? `${wifiLast.lossPct.toFixed(2)}%`
                : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-fg-subtle">
            {wifi.coex ? 'BLE Coex Stress' : 'Wi-Fi Only'} · {wifi.samples.length} pts
          </div>
        </div>
      </div>

      {/* Chart Header + Canvas */}
      <div className="rounded-xl border border-line bg-surface shadow-card p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center rounded-lg bg-surface-2 border border-line p-0.5">
            <button
              type="button"
              onClick={() => setWifiChartMode('timeseries')}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                wifiChartMode === 'timeseries'
                  ? 'bg-surface text-accent-fg border border-line shadow-card'
                  : 'text-fg-muted hover:text-fg border border-transparent',
              )}
            >
              Time-Series
            </button>
            <button
              type="button"
              onClick={() => setWifiChartMode('scatter')}
              className={cn(
                'px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
                wifiChartMode === 'scatter'
                  ? 'bg-surface text-accent-fg border border-line shadow-card'
                  : 'text-fg-muted hover:text-fg border border-transparent',
              )}
            >
              RSSI vs Throughput ({wifi.scatterHistory.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'px-2 py-0.5 rounded-md text-[11px] font-mono border',
                pearsonBadge.tone === 'ok'
                  ? 'bg-ok-dim text-ok-fg border-ok-border'
                  : 'bg-surface-2 text-fg-muted border-line',
              )}
            >
              {pearsonBadge.text}
            </span>
            {wifi.samples.length > 0 && (
              <button
                type="button"
                onClick={clearWifiRun}
                className="text-[11px] text-fg-subtle hover:text-fg"
              >
                Reset Run
              </button>
            )}
          </div>
        </div>

        <RfBenchCanvas
          mode={wifiChartMode}
          series={wifiSeries}
          primaryLabel="Throughput"
          primaryUnit="Mbps"
          secondaryLabel={wifi.proto === 'udp_echo' ? 'RTT' : 'RSSI'}
          secondaryUnit={wifi.proto === 'udp_echo' ? 'ms' : 'dBm'}
          secondaryIsRssi={wifi.proto !== 'udp_echo'}
          scatterPoints={wifi.scatterHistory}
          emptyMessage={
            isConnected
              ? 'Configure Step 1 & 2 above, enter your PC LAN IP, then click "Start Wi-Fi Bench"'
              : 'Connect ESP32 or ESP8266 (USB / Bridge) or sim://wireless_rf to run Wi-Fi benchmark'
          }
        />
      </div>
    </div>
  );
};
