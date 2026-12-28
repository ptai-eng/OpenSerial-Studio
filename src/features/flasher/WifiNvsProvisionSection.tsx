import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  buildWifiClearCommand,
  buildWifiSetCommand,
  validateWifiProvisionFormInput,
} from '../../lib/firmwareManifest';
import { useRfStore } from '../../store/rfStore';
import type { FlasherModalSession } from './WebFlasherModal';

interface WifiNvsProvisionSectionProps {
  flasherSession?: Pick<FlasherModalSession, 'status' | 'sourceMode' | 'writeRedactedUsb'>;
  isFlashing: boolean;
  isBleOnlyH2Target: boolean;
  onAppendLog: (line: string) => void;
  onManualReconnect: () => void;
}

export const WifiNvsProvisionSection: React.FC<WifiNvsProvisionSectionProps> = ({
  flasherSession,
  isFlashing,
  isBleOnlyH2Target,
  onAppendLog,
  onManualReconnect,
}) => {
  // Runtime NVS Wi-Fi Provisioning state (stored in React state only, cleared on Save)
  const wifiSaved = useRfStore((s) => s.wifiSaved);
  const savedSsid = useRfStore((s) => s.savedSsid);
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPass, setWifiPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [wifiStatusMsg, setWifiStatusMsg] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [wifiSending, setWifiSending] = useState(false);

  useEffect(() => {
    if (isFlashing) {
      setWifiStatusMsg(null);
    }
  }, [isFlashing]);

  const wifiValidation = useMemo(
    () => validateWifiProvisionFormInput(wifiSsid, wifiPass),
    [wifiSsid, wifiPass],
  );

  const isBridgeMode = flasherSession?.sourceMode === 'bridge';
  const isUsbConnected =
    flasherSession?.status === 'connected' && flasherSession.sourceMode === 'usb';

  const handleProvisionWifi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!flasherSession || wifiSending || isFlashing || isBridgeMode) return;
    if (!wifiValidation.valid) {
      setWifiStatusMsg({ kind: 'error', text: wifiValidation.error ?? 'Invalid Wi-Fi credentials.' });
      return;
    }

    const ssidToSave = wifiValidation.trimmedSsid;
    setWifiSending(true);
    setWifiStatusMsg(null);
    try {
      const cmd = buildWifiSetCommand(ssidToSave, wifiPass);
      const outcome = await flasherSession.writeRedactedUsb(cmd.wireLine, cmd.redactedDisplay);
      if (outcome.ok) {
        onAppendLog(`[nvs] Provisioned SSID "${ssidToSave}" to device NVS (pass redacted).`);
        setWifiPass('');
        setShowPass(false);
        setWifiStatusMsg({
          kind: 'ok',
          text: `Sent "${ssidToSave}" to device NVS ("os_wifi"). Password cleared from browser input.`,
        });
      } else {
        setWifiStatusMsg({
          kind: 'error',
          text: outcome.error || 'Failed to write Wi-Fi credentials over USB.',
        });
      }
    } catch (err) {
      setWifiStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setWifiSending(false);
    }
  };

  const handleClearWifiNvs = async () => {
    if (!flasherSession || wifiSending || isFlashing || isBridgeMode) return;
    setWifiSending(true);
    setWifiStatusMsg(null);
    try {
      const cmd = buildWifiClearCommand();
      const outcome = await flasherSession.writeRedactedUsb(cmd.wireLine, cmd.display);
      if (outcome.ok) {
        onAppendLog('[nvs] Cleared saved Wi-Fi credentials from device NVS.');
        setWifiSsid('');
        setWifiPass('');
        setWifiStatusMsg({
          kind: 'ok',
          text: 'Cleared NVS Wi-Fi credentials ("os_wifi") and disconnected STA.',
        });
      } else {
        setWifiStatusMsg({
          kind: 'error',
          text: outcome.error || 'Failed to send wifi_clear over USB.',
        });
      }
    } finally {
      setWifiSending(false);
    }
  };

  return (
    <div className="rounded-2xl border border-line bg-surface shadow-card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wifi className="w-4 h-4 text-accent" />
          <div>
            <h3 className="text-sm font-semibold text-fg">
              2. Runtime NVS Wi-Fi Provisioning (Zero Recompile · USB Only)
            </h3>
            <p className="text-[11px] text-fg-muted">
              Writes Wi-Fi STA credentials to NVS (<code className="font-mono">0x9000</code>, key{' '}
              <code className="font-mono">os_wifi</code>) over local USB Web Serial for OpenSerial
              All-in-One / RF firmware. Redacted in Console &amp; HEX logs; blocked over Bridge WebSocket.
            </p>
          </div>
        </div>

        <div className="text-[11px] font-mono">
          {wifiSaved === true ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-ok-dim border border-ok-border px-2.5 py-1 text-ok-fg">
              <CheckCircle2 className="w-3 h-3" />
              Saved: {savedSsid || '(configured)'}
            </span>
          ) : wifiSaved === false ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 border border-line px-2.5 py-1 text-fg-muted">
              No NVS Wi-Fi Saved
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 border border-line px-2.5 py-1 text-fg-subtle">
              {isUsbConnected ? 'Awaiting rf_status...' : 'USB Disconnected'}
            </span>
          )}
        </div>
      </div>

      {isBleOnlyH2Target && (
        <div className="rounded-xl border border-warn-border bg-warn-dim px-3.5 py-2.5 text-xs text-warn-fg">
          <strong className="text-fg">ESP32-H2 Notice:</strong> This SoC supports BLE + IEEE 802.15.4 only (no Wi-Fi
          radio). Saving NVS Wi-Fi credentials is optional and unused by ESP32-H2 firmware.
        </div>
      )}

      {isBridgeMode ? (
        <div className="rounded-xl border border-warn-border bg-warn-dim px-3.5 py-2.5 text-xs text-warn-fg">
          Wi-Fi NVS provisioning is disabled while connected via Homelab Bridge WebSocket to keep
          credentials strictly local to physical USB Web Serial. Switch transport to{' '}
          <strong className="text-fg">USB</strong> in the header to provision.
        </div>
      ) : (
        <form onSubmit={(e) => void handleProvisionWifi(e)} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="wf-wifi-ssid" className="block text-[11px] font-medium text-fg-muted">
                Wi-Fi SSID (1–32 UTF-8 bytes)
              </label>
              <input
                id="wf-wifi-ssid"
                type="text"
                maxLength={32}
                autoComplete="off"
                placeholder="Lab_24GHz_AP"
                disabled={wifiSending || isFlashing}
                value={wifiSsid}
                onChange={(e) => setWifiSsid(e.target.value)}
                className="w-full rounded-lg border border-line bg-inset px-3 py-2 text-xs font-mono text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="wf-wifi-pass" className="block text-[11px] font-medium text-fg-muted">
                Password (blank for Open AP, or 8–63 bytes)
              </label>
              <div className="relative">
                <input
                  id="wf-wifi-pass"
                  type={showPass ? 'text' : 'password'}
                  maxLength={63}
                  autoComplete="new-password"
                  placeholder="WPA2/WPA3 passphrase"
                  disabled={wifiSending || isFlashing}
                  value={wifiPass}
                  onChange={(e) => setWifiPass(e.target.value)}
                  className="w-full rounded-lg border border-line bg-inset pl-3 pr-9 py-2 text-xs font-mono text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent"
                />
                <button
                  type="button"
                  aria-label={showPass ? 'Hide Wi-Fi password' : 'Show Wi-Fi password'}
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg"
                >
                  {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>

          {(wifiSsid.length > 0 || wifiPass.length > 0) && !wifiValidation.valid && (
            <p className="text-[11px] text-err-fg">{wifiValidation.error}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={!isUsbConnected || !wifiValidation.valid || wifiSending || isFlashing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent-dim border border-accent-border text-accent-fg hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed px-3.5 py-2 text-xs font-semibold transition-colors"
              >
                {wifiSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
                Save Wi-Fi to NVS
              </button>

              <button
                type="button"
                disabled={!isUsbConnected || wifiSending || isFlashing}
                onClick={() => void handleClearWifiNvs()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-surface-2 border border-line text-fg-muted hover:text-err-fg hover:border-err-border disabled:opacity-40 disabled:cursor-not-allowed px-3 py-2 text-xs font-medium transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear NVS Wi-Fi
              </button>
            </div>

            {!isUsbConnected && flasherSession && (
              <button
                type="button"
                disabled={isFlashing}
                onClick={() => {
                  setWifiStatusMsg(null);
                  onManualReconnect();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent-border bg-surface-2 text-accent-fg hover:bg-accent-dim px-3 py-1.5 text-xs font-medium transition-colors"
              >
                <PlugZap className="w-3.5 h-3.5" />
                Connect USB Port
              </button>
            )}
          </div>

          {wifiStatusMsg && (
            <p
              className={`text-xs ${
                wifiStatusMsg.kind === 'ok' ? 'text-ok-fg' : 'text-err-fg'
              }`}
            >
              {wifiStatusMsg.text}
            </p>
          )}
        </form>
      )}
    </div>
  );
};
