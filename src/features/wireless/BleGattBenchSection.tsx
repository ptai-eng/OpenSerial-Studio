import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bluetooth,
  Download,
  Gauge,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import {
  BLE_DEFAULT_MAX_PAYLOAD,
  type BleBenchMode,
  clampChunkToNegotiatedMtu,
  exportBleBenchToCsv,
} from '../../lib/rfBench';
import { buildRfModeCommand } from '../../lib/rfAnalytics';
import {
  getWirelessUiCapabilities,
  shouldAutoWakeBleAdvertising,
} from '../../lib/studioSync';
import { useRfBenchStore } from '../../store/rfBenchStore';
import { useRfStore } from '../../store/rfStore';
import { useStudioStore } from '../../store/useStudioStore';
import type { useWebBluetooth } from '../../hooks/useWebBluetooth';
import { RfBenchCanvas } from './RfBenchCanvas';
import { downloadCsvFile, formatBytes } from './wirelessUtils';
import { cn } from '../../lib/utils';

interface BleGattBenchSectionProps {
  isActiveSubTab: boolean;
  isConnected: boolean;
  radioBrownoutTripped: boolean;
  onSend: (data: string) => void;
  webBt: ReturnType<typeof useWebBluetooth>;
}

const BLE_CHUNK_PRESETS = [20, 64, 128, 180, 240] as const;

export const BleGattBenchSection: React.FC<BleGattBenchSectionProps> = ({
  isActiveSubTab,
  isConnected,
  radioBrownoutTripped,
  onSend,
  webBt,
}) => {
  const ble = useRfBenchStore((s) => s.ble);
  const clearBleBench = useRfBenchStore((s) => s.clearBleBench);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const studioModeOverride = useStudioStore((s) => s.studioModeOverride);
  const lastRfEventAtMs = useRfStore((s) => s.lastEventAtMs);
  const rfMode = useRfStore((s) => s.mode);
  const hasObservedBle = useRfStore((s) => Object.keys(s.bleDevices).length > 0);
  const uiCaps = useMemo(() => getWirelessUiCapabilities(studioDevice), [studioDevice]);

  const lastBleWakeKeyRef = useRef<string | null>(null);

  // BLE GATT form state
  const [bleMode, setBleMode] = useState<BleBenchMode>('echo');
  const [bleChunkBytes, setBleChunkBytes] = useState<number>(BLE_DEFAULT_MAX_PAYLOAD);
  const [bleDurationSec, setBleDurationSec] = useState<number>(10);
  const [bleEchoCount, setBleEchoCount] = useState<number>(40);
  const [blePaceMs, setBlePaceMs] = useState<number>(15);

  const canAutoWakeBle = shouldAutoWakeBleAdvertising({
    isConnected,
    hasBle: uiCaps.hasBle,
    hasConfirmedRfFirmware: Boolean(studioDevice) || (lastRfEventAtMs !== null && lastRfEventAtMs > 0),
    bleConnectionState: ble.connectionState,
    radioBrownoutTripped,
    studioDevice,
    studioModeOverride,
    rfMode,
    hasObservedBle,
  });

  // Automatically wake BLE GATT advertising over USB when opening the BLE GATT workbench
  useEffect(() => {
    if (!isActiveSubTab || !canAutoWakeBle) {
      if (!isActiveSubTab) {
        lastBleWakeKeyRef.current = null;
      }
      return;
    }
    const wakeKey = `${studioDevice?.board ?? 'rf'}:${studioDevice?.mode ?? 'unknown'}`;
    if (lastBleWakeKeyRef.current === wakeKey) return;
    lastBleWakeKeyRef.current = wakeKey;
    onSend(`${JSON.stringify(buildRfModeCommand('ble'))}\n`);
  }, [isActiveSubTab, canAutoWakeBle, studioDevice?.board, studioDevice?.mode, onSend]);

  const handleConnectBle = () => {
    // Synchronously wake BLE GATT advertising over USB before Web Bluetooth picker
    // (no await before requestDevice so Chromium user-activation gesture is preserved)
    if (canAutoWakeBle) {
      onSend(`${JSON.stringify(buildRfModeCommand('ble'))}\n`);
    }
    void webBt.connect();
  };

  // Clamp selected BLE chunk whenever negotiated ATT MTU changes
  const effectiveBleChunk = clampChunkToNegotiatedMtu(
    bleChunkBytes,
    ble.maxPayload,
    bleMode === 'tx_burst' ? 8 : 12,
  );
  useEffect(() => {
    if (bleChunkBytes > ble.maxPayload) {
      setBleChunkBytes(ble.maxPayload);
    }
  }, [ble.maxPayload, bleChunkBytes]);

  const bleBoardLabel = studioDevice?.board ? `OpenSerial-${studioDevice.board} NUS` : 'OpenSerial NUS';

  const handleStartBleBench = () => {
    if (ble.connectionState !== 'connected' || ble.running) return;
    if (bleMode === 'echo') {
      void webBt.runEcho({
        count: bleEchoCount,
        payloadBytes: effectiveBleChunk,
        intervalMs: Math.max(20, blePaceMs),
      });
    } else if (bleMode === 'tx_burst') {
      void webBt.runTxBurst({
        durationMs: bleDurationSec * 1000,
        payloadBytes: effectiveBleChunk,
        paceMs: blePaceMs,
      });
    } else {
      void webBt.runRxStream({
        durationMs: bleDurationSec * 1000,
        payloadBytes: effectiveBleChunk,
        paceMs: blePaceMs,
      });
    }
  };

  // BLE derived metrics
  const bleSeries = useMemo(
    () =>
      ble.samples.map((s) => ({
        seq: s.seq,
        primary: s.kbps,
        secondary: s.rttMs,
      })),
    [ble.samples],
  );
  const bleLast = ble.samples.length > 0 ? ble.samples[ble.samples.length - 1] : null;
  const bleAvgKbps = useMemo(() => {
    if (ble.summary) return ble.summary.avgKbps;
    if (ble.samples.length === 0) return null;
    return ble.samples.reduce((acc, s) => acc + s.kbps, 0) / ble.samples.length;
  }, [ble.summary, ble.samples]);

  const blePeakKbps = useMemo(() => {
    if (ble.summary) return ble.summary.peakKbps;
    if (ble.samples.length === 0) return null;
    return Math.max(...ble.samples.map((s) => s.kbps));
  }, [ble.summary, ble.samples]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-surface shadow-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {ble.connectionState === 'connected' ? (
              <button
                type="button"
                onClick={webBt.disconnect}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-err-dim text-err-fg border border-err-border hover:bg-err/20 transition-colors"
              >
                <Bluetooth className="w-3.5 h-3.5" />
                Disconnect {ble.deviceName || 'NUS'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!webBt.isSupported || ble.connectionState === 'connecting'}
                onClick={handleConnectBle}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-dim text-accent-fg border border-accent-border hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Bluetooth className="w-3.5 h-3.5" />
                {ble.connectionState === 'connecting'
                  ? 'Connecting NUS...'
                  : 'Connect ESP32-S3 (Web Bluetooth)'}
              </button>
            )}

            <span
              className={cn(
                'px-2.5 py-1 rounded-lg text-[11px] font-mono border',
                ble.mtuConfirmed
                  ? 'bg-ok-dim text-ok-fg border-ok-border'
                  : 'bg-surface-2 text-fg-muted border-line',
              )}
              title="Web Bluetooth JS cannot read ATT MTU directly; ESP32 reports negotiated MTU via OSBM frame."
            >
              ATT MTU: {ble.mtu} B · Max Payload: {ble.maxPayload} B{' '}
              {ble.mtuConfirmed ? '(OSBM verified)' : '(safe default)'}
            </span>
          </div>

          {!webBt.isSupported && (
            <span className="text-[11px] text-warn-fg">
              Requires Chrome / Edge over HTTPS or localhost
            </span>
          )}
        </div>

        {ble.err && (
          <div className="rounded-lg bg-err-dim border border-err-border px-3 py-2 text-xs text-err-fg flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-err" />
            <span>{ble.err}</span>
          </div>
        )}

        {/* BLE Mode & Clamped Chunk Selector */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-1">
          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] font-medium text-fg-muted">GATT Benchmark Mode</label>
            <div className="grid grid-cols-3 rounded-lg bg-surface-2 border border-line p-0.5">
              {(
                [
                  { id: 'echo', label: 'Echo RTT' },
                  { id: 'tx_burst', label: 'TX Burst' },
                  { id: 'rx_stream', label: 'RX Stream' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={ble.running}
                  onClick={() => setBleMode(m.id)}
                  className={cn(
                    'py-1 rounded-md text-[11px] font-medium transition-colors disabled:opacity-50',
                    bleMode === m.id
                      ? 'bg-surface text-accent-fg border border-line shadow-card'
                      : 'text-fg-muted hover:text-fg border border-transparent',
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] font-medium text-fg-muted">
              Chunk Size (clamped ≤ {ble.maxPayload} B)
            </label>
            <div className="flex flex-wrap gap-1">
              {BLE_CHUNK_PRESETS.map((sz) => {
                const exceedsMtu = sz > ble.maxPayload;
                const active = effectiveBleChunk === sz;
                return (
                  <button
                    key={sz}
                    type="button"
                    disabled={ble.running || exceedsMtu}
                    onClick={() => setBleChunkBytes(sz)}
                    title={
                      exceedsMtu
                        ? `Exceeds negotiated ATT MTU payload (${ble.maxPayload} B)`
                        : `Set GATT payload to ${sz} bytes`
                    }
                    className={cn(
                      'px-2 py-1 rounded-md text-[11px] font-mono border transition-colors disabled:opacity-35 disabled:cursor-not-allowed',
                      active
                        ? 'bg-accent-dim text-accent-fg border-accent-border'
                        : 'bg-surface-2 text-fg-muted border-line hover:border-accent-border hover:text-fg',
                    )}
                  >
                    {sz}B
                  </button>
                );
              })}
            </div>
          </div>

          <div className="md:col-span-2 space-y-1">
            <label htmlFor="ble-bench-dur" className="text-[11px] font-medium text-fg-muted">
              {bleMode === 'echo' ? 'Echo Pings' : 'Duration'}
            </label>
            {bleMode === 'echo' ? (
              <select
                id="ble-bench-dur"
                disabled={ble.running}
                value={bleEchoCount}
                onChange={(e) => setBleEchoCount(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
              >
                <option value={20}>20 pkts</option>
                <option value={40}>40 pkts</option>
                <option value={80}>80 pkts</option>
                <option value={120}>120 pkts</option>
              </select>
            ) : (
              <select
                id="ble-bench-dur"
                disabled={ble.running}
                value={bleDurationSec}
                onChange={(e) => setBleDurationSec(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
              >
                <option value={5}>5 s</option>
                <option value={10}>10 s</option>
                <option value={20}>20 s</option>
              </select>
            )}
          </div>

          <div className="md:col-span-2 space-y-1">
            <label htmlFor="ble-bench-pace" className="text-[11px] font-medium text-fg-muted">
              Pace (ms)
            </label>
            <input
              id="ble-bench-pace"
              type="number"
              disabled={ble.running}
              min={0}
              max={200}
              value={blePaceMs}
              onChange={(e) => setBlePaceMs(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-2.5 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line">
          <span className="text-[11px] text-fg-subtle">
            {canAutoWakeBle
              ? `USB link active — BLE GATT advertising auto-enabled on board (${bleBoardLabel})`
              : `Zero USB cable required — connects directly to ${bleBoardLabel} (Nordic UART Service)`}
          </span>

          <div className="flex items-center gap-1.5">
            {ble.running ? (
              <button
                type="button"
                onClick={() => void webBt.stopBench()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-err-dim text-err-fg border border-err-border hover:bg-err/20 transition-colors"
              >
                <Square className="w-3.5 h-3.5" />
                Stop BLE Bench
              </button>
            ) : (
              <button
                type="button"
                disabled={ble.connectionState !== 'connected'}
                onClick={handleStartBleBench}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-dim text-accent-fg border border-accent-border hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                Run BLE Bench
              </button>
            )}

            <button
              type="button"
              disabled={ble.samples.length === 0}
              onClick={() =>
                downloadCsvFile(
                  `openserial_ble_gatt_bench_${Date.now()}.csv`,
                  exportBleBenchToCsv(ble.samples, { deviceName: ble.deviceName }),
                )
              }
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-2 text-fg-muted border border-line hover:bg-surface-hover hover:text-fg disabled:opacity-40 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>

            <button
              type="button"
              disabled={ble.samples.length === 0 && !ble.summary}
              onClick={clearBleBench}
              className="p-1.5 rounded-lg text-fg-muted hover:text-err-fg bg-surface-2 border border-line hover:bg-surface-hover disabled:opacity-40 transition-colors"
              title="Clear BLE benchmark data"
              aria-label="Clear BLE benchmark data"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* BLE KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-line bg-surface shadow-card p-3">
          <div className="text-[11px] text-fg-subtle flex items-center justify-between">
            <span>Throughput</span>
            <Gauge className="w-3.5 h-3.5 text-accent" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-accent-fg">
            {bleAvgKbps !== null ? `${bleAvgKbps.toFixed(2)} kB/s` : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-fg-subtle tabular-nums">
            Peak {blePeakKbps !== null ? `${blePeakKbps.toFixed(2)}` : '—'} ·{' '}
            {ble.summary ? formatBytes(ble.summary.totalBytes) : `${effectiveBleChunk} B/pkt`}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface shadow-card p-3">
          <div className="text-[11px] text-fg-subtle flex items-center justify-between">
            <span>Echo RTT</span>
            <Activity className="w-3.5 h-3.5 text-warn" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-fg">
            {ble.summary?.rttAvgMs !== null && ble.summary?.rttAvgMs !== undefined
              ? `${ble.summary.rttAvgMs.toFixed(1)} ms`
              : bleLast?.rttMs !== null && bleLast?.rttMs !== undefined
                ? `${bleLast.rttMs.toFixed(1)} ms`
                : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-fg-subtle tabular-nums">
            Min{' '}
            {ble.summary?.rttMinMs !== null && ble.summary?.rttMinMs !== undefined
              ? `${ble.summary.rttMinMs.toFixed(1)}`
              : bleLast?.rttMinMs !== null && bleLast?.rttMinMs !== undefined
                ? `${bleLast.rttMinMs.toFixed(1)}`
                : '—'}{' '}
            · P95{' '}
            {ble.summary?.rttP95Ms !== null && ble.summary?.rttP95Ms !== undefined
              ? `${ble.summary.rttP95Ms.toFixed(1)}`
              : bleLast?.rttP95Ms !== null && bleLast?.rttP95Ms !== undefined
                ? `${bleLast.rttP95Ms.toFixed(1)}`
                : '—'}{' '}
            ms
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface shadow-card p-3">
          <div className="text-[11px] text-fg-subtle flex items-center justify-between">
            <span>RFC 3550 Jitter</span>
            <Activity className="w-3.5 h-3.5 text-ok" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-fg">
            {ble.summary?.jitterMs !== null && ble.summary?.jitterMs !== undefined
              ? `${ble.summary.jitterMs.toFixed(2)} ms`
              : bleLast?.jitterMs !== null && bleLast?.jitterMs !== undefined
                ? `${bleLast.jitterMs.toFixed(2)} ms`
                : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-fg-subtle">
            MTU {ble.mtu} B · {ble.mode.replace('_', ' ')}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface shadow-card p-3">
          <div className="text-[11px] text-fg-subtle flex items-center justify-between">
            <span>Packet Loss</span>
            <Bluetooth className="w-3.5 h-3.5 text-accent" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-fg">
            {ble.summary
              ? `${ble.summary.lossPct.toFixed(2)}%`
              : bleLast
                ? `${bleLast.lossPct.toFixed(2)}%`
                : '—'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-fg-subtle tabular-nums">
            {ble.summary
              ? `Rx ${ble.summary.rxPkts} · Lost ${ble.summary.lostPkts}`
              : `${ble.samples.length} samples`}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-line bg-surface shadow-card p-3.5">
        <RfBenchCanvas
          mode="timeseries"
          series={bleSeries}
          primaryLabel="BLE Throughput"
          primaryUnit="kB/s"
          secondaryLabel="Echo RTT"
          secondaryUnit="ms"
          secondaryIsRssi={false}
          emptyMessage={
            ble.connectionState === 'connected'
              ? 'Select Echo RTT, TX Burst, or RX Stream and click "Run BLE Bench"'
              : 'Connect an ESP32-S3 advertising Nordic UART Service ("OpenSerial-S3") via Web Bluetooth'
          }
        />
      </div>
    </div>
  );
};
