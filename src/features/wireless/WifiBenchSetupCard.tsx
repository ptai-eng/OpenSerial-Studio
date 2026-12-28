import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import {
  buildWifiClearCommand,
  buildWifiSetCommand,
  validateWifiProvisionFormInput,
} from '../../lib/firmwareManifest';
import { useRfBenchStore } from '../../store/rfBenchStore';
import { useRfStore } from '../../store/rfStore';
import { cn } from '../../lib/utils';

interface WifiBenchSetupCardProps {
  isConnected: boolean;
  sourceMode: 'usb' | 'bridge';
  wifiHost: string;
  onSelectWifiHost: (host: string) => void;
  onWriteRedactedUsb?: (
    wireLine: string,
    redactedDisplay: string,
  ) => Promise<{ ok: boolean; error?: string }>;
}

const BRIDGE_RF_BENCH_COMMAND = 'npm run bridge -- --rf-bench --rf-bench-host 0.0.0.0 --no-mcp';

export const WifiBenchSetupCard: React.FC<WifiBenchSetupCardProps> = ({
  isConnected,
  sourceMode,
  wifiHost,
  onSelectWifiHost,
  onWriteRedactedUsb,
}) => {
  const wifiIp = useRfBenchStore((s) => s.wifi.wifiIp);
  const wifiErr = useRfBenchStore((s) => s.wifi.err);
  const bridgeInfo = useRfBenchStore((s) => s.bridgeInfo);
  const wifiSaved = useRfStore((s) => s.wifiSaved);
  const savedSsid = useRfStore((s) => s.savedSsid);

  const [showFirewallHint, setShowFirewallHint] = useState(false);
  const [copiedBridgeCmd, setCopiedBridgeCmd] = useState(false);
  const [showWifiProvision, setShowWifiProvision] = useState(false);
  const [provSsid, setProvSsid] = useState('');
  const [provPass, setProvPass] = useState('');
  const [provShowPass, setProvShowPass] = useState(false);
  const [provBusy, setProvBusy] = useState(false);
  const [provFeedback, setProvFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Auto-open inline Wi-Fi credential setup when board reports missing SSID
  useEffect(() => {
    if (wifiErr && /no wi-fi ssid/i.test(wifiErr)) {
      setShowWifiProvision(true);
    }
  }, [wifiErr]);

  const provValidation = useMemo(
    () => validateWifiProvisionFormInput(provSsid, provPass),
    [provSsid, provPass],
  );

  const handleCopyBridgeCmd = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(BRIDGE_RF_BENCH_COMMAND).then(() => {
        setCopiedBridgeCmd(true);
        window.setTimeout(() => setCopiedBridgeCmd(false), 1800);
      });
    }
  };

  const handleSaveWifiCreds = async () => {
    if (!onWriteRedactedUsb || !provValidation.valid || provBusy) return;
    setProvBusy(true);
    setProvFeedback(null);
    try {
      const cmd = buildWifiSetCommand(provValidation.trimmedSsid, provPass);
      const outcome = await onWriteRedactedUsb(cmd.wireLine, cmd.redactedDisplay);
      if (!outcome.ok) {
        setProvFeedback({ kind: 'err', msg: outcome.error || 'Failed to save Wi-Fi credentials.' });
      } else {
        setProvPass('');
        setProvFeedback({
          kind: 'ok',
          msg: `Saved "${provValidation.trimmedSsid}" to board NVS/EEPROM over USB (passphrase redacted in logs).`,
        });
      }
    } catch (err) {
      setProvFeedback({
        kind: 'err',
        msg: err instanceof Error ? err.message : 'Invalid Wi-Fi credentials.',
      });
    } finally {
      setProvBusy(false);
    }
  };

  const handleClearWifiCreds = async () => {
    if (!onWriteRedactedUsb || provBusy) return;
    setProvBusy(true);
    setProvFeedback(null);
    try {
      const cmd = buildWifiClearCommand();
      const outcome = await onWriteRedactedUsb(cmd.wireLine, cmd.display);
      if (!outcome.ok) {
        setProvFeedback({ kind: 'err', msg: outcome.error || 'Failed to clear Wi-Fi credentials.' });
      } else {
        setProvSsid('');
        setProvPass('');
        setProvFeedback({ kind: 'ok', msg: 'Cleared saved Wi-Fi credentials from board.' });
      }
    } finally {
      setProvBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-line bg-surface shadow-card p-3.5 space-y-3">
      {/* Step 1: Board Wi-Fi STA Status & Inline USB Provisioning */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-line">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-surface-2 border border-line-strong font-mono text-[10px] text-fg-muted shrink-0">
            1
          </span>
          <KeyRound
            className={cn(
              'w-3.5 h-3.5 shrink-0',
              wifiSaved || wifiIp ? 'text-ok' : 'text-warn',
            )}
          />
          {wifiSaved || wifiIp ? (
            <span className="text-fg">
              Board Wi-Fi STA:{' '}
              <span className="font-mono text-ok-fg">
                {savedSsid || 'Connected'}
              </span>
              {wifiIp ? (
                <span className="text-fg-muted font-mono"> · {wifiIp}</span>
              ) : null}
            </span>
          ) : (
            <span className="text-warn-fg">
              Board Wi-Fi STA not configured — save your 2.4 GHz router SSID/password to board over USB first.
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowWifiProvision((v) => !v)}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-surface-2 text-accent-fg border border-accent-border hover:bg-accent-dim transition-colors"
        >
          <KeyRound className="w-3 h-3" />
          {showWifiProvision ? 'Hide Wi-Fi Setup' : wifiSaved ? 'Change Wi-Fi' : 'Configure Wi-Fi (USB)'}
        </button>
      </div>

      {showWifiProvision && (
        <div
          data-testid="rf-bench-wifi-provision-panel"
          className="rounded-lg bg-surface-2 border border-line p-3 space-y-2.5"
        >
          {sourceMode === 'bridge' || !onWriteRedactedUsb ? (
            <p className="text-[11px] text-warn-fg leading-relaxed">
              Wi-Fi NVS/EEPROM provisioning is restricted to direct <strong className="text-fg">USB Web Serial</strong> (blocked over Bridge WebSocket for security). Connect directly via USB or use Web Flasher NVS Provisioning.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-4 space-y-1">
                  <label htmlFor="rf-bench-wifi-ssid" className="text-[11px] font-medium text-fg-muted">
                    2.4 GHz Wi-Fi SSID
                  </label>
                  <input
                    id="rf-bench-wifi-ssid"
                    type="text"
                    value={provSsid}
                    onChange={(e) => setProvSsid(e.target.value)}
                    placeholder={savedSsid || 'MyRouter_2.4G'}
                    maxLength={32}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
                  />
                </div>
                <div className="sm:col-span-4 space-y-1">
                  <label htmlFor="rf-bench-wifi-pass" className="text-[11px] font-medium text-fg-muted">
                    Passphrase (8–63 chars, or blank for Open)
                  </label>
                  <div className="relative">
                    <input
                      id="rf-bench-wifi-pass"
                      type={provShowPass ? 'text' : 'password'}
                      value={provPass}
                      onChange={(e) => setProvPass(e.target.value)}
                      placeholder="WPA2 passphrase"
                      maxLength={63}
                      className="w-full pl-2.5 pr-8 py-1.5 rounded-lg bg-inset border border-line text-xs font-mono text-fg focus:outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={() => setProvShowPass((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg"
                      aria-label={provShowPass ? 'Hide passphrase' : 'Show passphrase'}
                    >
                      {provShowPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div className="sm:col-span-4 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!isConnected || !provValidation.valid || provBusy}
                    onClick={() => void handleSaveWifiCreds()}
                    className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-accent-dim text-accent-fg border border-accent-border hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    {provBusy ? 'Saving...' : 'Save to Board'}
                  </button>
                  <button
                    type="button"
                    disabled={!isConnected || provBusy}
                    onClick={() => void handleClearWifiCreds()}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface text-fg-muted border border-line hover:text-err-fg hover:border-err-border disabled:opacity-40 transition-colors"
                    title="Clear saved Wi-Fi credentials from board NVS/EEPROM"
                  >
                    Clear
                  </button>
                </div>
              </div>
              {!provValidation.valid && provSsid.length > 0 && (
                <p className="text-[11px] text-warn-fg">{provValidation.error}</p>
              )}
              {provFeedback && (
                <p
                  className={cn(
                    'text-[11px]',
                    provFeedback.kind === 'ok' ? 'text-ok-fg' : 'text-err-fg',
                  )}
                >
                  {provFeedback.msg}
                </p>
              )}
            </>
          )}
        </div>
      )}

      {/* Step 2: LAN Bridge Server Status & Firewall Hint */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-surface-2 border border-line-strong font-mono text-[10px] text-fg-muted shrink-0">
            2
          </span>
          <ShieldCheck
            className={cn(
              'w-4 h-4 shrink-0',
              bridgeInfo?.enabled ? 'text-ok' : 'text-fg-subtle',
            )}
          />
          {bridgeInfo?.enabled ? (
            <span className="text-fg">
              Bridge <span className="font-mono text-ok-fg">--rf-bench</span> active ·
              TCP <span className="font-mono text-accent-fg">:{bridgeInfo.tcpPort}</span> / UDP{' '}
              <span className="font-mono text-accent-fg">:{bridgeInfo.udpPort}</span>{' '}
              <span className="text-fg-subtle">(RFC 1918 LAN + loopback only · 64 MB cap)</span>
            </span>
          ) : (
            <span className="flex flex-wrap items-center gap-1.5 text-fg-muted">
              <span>Start LAN iperf-mini server on your PC:</span>
              <code className="px-1.5 py-0.5 rounded bg-inset border border-line text-accent-fg font-mono text-[11px]">
                {BRIDGE_RF_BENCH_COMMAND}
              </code>
              <button
                type="button"
                onClick={handleCopyBridgeCmd}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-2 border border-line text-[11px] text-fg-muted hover:text-accent-fg hover:border-accent-border transition-colors"
                title="Copy Bridge --rf-bench command"
              >
                {copiedBridgeCmd ? (
                  <>
                    <Check className="w-3 h-3 text-ok" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy
                  </>
                )}
              </button>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowFirewallHint((v) => !v)}
          className="flex items-center gap-1 text-[11px] text-fg-muted hover:text-fg"
        >
          <Info className="w-3.5 h-3.5" />
          {showFirewallHint ? 'Hide LAN & Firewall Guide' : 'LAN & Firewall Guide'}
        </button>
      </div>

      {bridgeInfo?.enabled && bridgeInfo.lanHosts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-fg-subtle">Detected LAN targets:</span>
          {bridgeInfo.lanHosts.map((ip) => (
            <button
              key={ip}
              type="button"
              onClick={() => onSelectWifiHost(ip)}
              className={cn(
                'px-2 py-0.5 rounded-md font-mono border transition-colors',
                wifiHost === ip
                  ? 'bg-accent-dim text-accent-fg border-accent-border'
                  : 'bg-surface-2 text-fg-muted border-line hover:border-accent-border hover:text-fg',
              )}
            >
              {ip}
            </button>
          ))}
        </div>
      )}

      {showFirewallHint && (
        <div className="rounded-lg bg-surface-2 border border-line p-3 text-[11px] text-fg-muted space-y-1.5 leading-relaxed">
          <p>
            <strong className="text-fg">Windows host:</strong> Binding{' '}
            <code className="font-mono text-accent-fg">--rf-bench-host 0.0.0.0</code> triggers a
            Windows Defender Firewall prompt — allow <strong className="text-fg">Private networks</strong>{' '}
            for <code className="font-mono">node.exe</code> (inbound TCP 8766 / UDP 8767).
          </p>
          <p>
            <strong className="text-fg">Linux Homelab:</strong> Enable{' '}
            <code className="font-mono text-accent-fg">OPENSERIAL_RF_BENCH=1</code> in{' '}
            <code className="font-mono">/etc/openserial-studio/bridge.env</code> and allow ONLY your
            local LAN subnet in <code className="font-mono">ufw</code>/<code className="font-mono">nftables</code>{' '}
            (Tailscale CGNAT <code className="font-mono">100.64.0.0/10</code> is intentionally rejected).
          </p>
          <p>
            <strong className="text-fg">Privacy note:</strong> Without{' '}
            <code className="font-mono">OPENSERIAL_BRIDGE_TOKEN</code>, detected LAN IPs are visible to
            allowed local/origin browser tabs; with a token configured, unauthenticated{' '}
            <code className="font-mono">/api/health</code> returns only{' '}
            <code className="font-mono">{'{"ok":true}'}</code>.
          </p>
        </div>
      )}
    </div>
  );
};
