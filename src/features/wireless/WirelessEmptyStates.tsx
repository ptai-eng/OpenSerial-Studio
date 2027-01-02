import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  Code2,
  Loader2,
  Radio,
  RefreshCw,
} from 'lucide-react';
import {
  buildRfScanBleCommand,
  buildRfScanWifiCommand,
} from '../../lib/rfAnalytics';
import type { CodegenPlatform } from '../../lib/codegen';
import type {
  getWirelessUiCapabilities,
  resolveWirelessEmptyState,
} from '../../lib/studioSync';
import type { RfViewMode } from '../../store/rfStore';
import { useStudioStore } from '../../store/useStudioStore';

interface WirelessEmptyStatesProps {
  emptyState: ReturnType<typeof resolveWirelessEmptyState>;
  viewMode: RfViewMode;
  handshakeGraceActive: boolean;
  uiCaps: ReturnType<typeof getWirelessUiCapabilities>;
  onSendJsonCmd: (payload: Record<string, unknown>) => void;
  onSetViewMode: (mode: RfViewMode) => void;
  onOpenCodeGen: (platform?: CodegenPlatform) => void;
}

export const WirelessEmptyStates: React.FC<WirelessEmptyStatesProps> = ({
  emptyState,
  viewMode,
  handshakeGraceActive,
  uiCaps,
  onSendJsonCmd,
  onSetViewMode,
  onOpenCodeGen,
}) => {
  const hasStudioDevice = useStudioStore((s) => Boolean(s.studioDevice));
  const isInitialScanning = emptyState === 'scanning_initial';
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

  if (emptyState === 'scanning_initial') {
    return (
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
                {!hasStudioDevice && handshakeGraceActive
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
              {!hasStudioDevice && handshakeGraceActive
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
                  onSendJsonCmd(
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
                onClick={() => onSetViewMode('bench')}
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
    );
  }

  if (emptyState === 'radio_paused_brownout') {
    return (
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
    );
  }

  return (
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
              onClick={() => onSetViewMode('bench')}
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
  );
};
