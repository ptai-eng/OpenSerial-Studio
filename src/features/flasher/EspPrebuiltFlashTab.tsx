import React, { useMemo } from 'react';
import {
  Cpu,
  Download,
  FileCode2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Usb,
} from 'lucide-react';
import type { CodegenPlatform } from '../../lib/codegen';
import type {
  FirmwareFamily,
  FirmwareManifest,
  FirmwareUsbVariant,
  SupportedEspChip,
} from '../../lib/firmwareManifest';
import type { FlasherModalSession } from './WebFlasherModal';
import { formatByteSize, resolvePrebuiltSelection } from './flashExecutor';

interface EspPrebuiltFlashTabProps {
  manifestLoading: boolean;
  manifest: FirmwareManifest | null;
  manifestReason: string;
  family: FirmwareFamily;
  onSelectFamily: (family: FirmwareFamily) => void;
  selectedChip: 'AUTO' | SupportedEspChip;
  onSelectChip: (chip: 'AUTO' | SupportedEspChip) => void;
  usbVariant: FirmwareUsbVariant;
  onSelectUsbVariant: (variant: FirmwareUsbVariant) => void;
  usbPortInfo: FlasherModalSession['usbPortInfo'];
  isFlashing: boolean;
  onReloadManifest: () => void;
  onSwitchToLocal: () => void;
  onSwitchToCodeTab?: (platform: CodegenPlatform) => void;
}

export const EspPrebuiltFlashTab: React.FC<EspPrebuiltFlashTabProps> = ({
  manifestLoading,
  manifest,
  manifestReason,
  family,
  onSelectFamily,
  selectedChip,
  onSelectChip,
  usbVariant,
  onSelectUsbVariant,
  usbPortInfo,
  isFlashing,
  onReloadManifest,
  onSwitchToLocal,
  onSwitchToCodeTab,
}) => {
  const {
    familyTargets,
    availableChipsForFamily,
    allInOneChipCount,
    hasNativeUsbForSelection,
    activeTarget,
  } = useMemo(
    () => resolvePrebuiltSelection(manifest, family, selectedChip, usbVariant),
    [manifest, family, selectedChip, usbVariant],
  );

  if (manifestLoading) {
    return (
      <div className="flex items-center gap-2.5 text-xs text-fg-muted py-6 justify-center">
        <Loader2 className="w-4 h-4 animate-spin text-accent" />
        Loading prebuilt reference firmware manifest...
      </div>
    );
  }

  if (manifest && familyTargets.length > 0) {
    return (
      <div className="space-y-4">
        {/* Firmware Family Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {allInOneChipCount > 0 && (
            <button
              type="button"
              disabled={isFlashing}
              onClick={() => onSelectFamily('all_in_one')}
              className={`sm:col-span-2 text-left rounded-xl border p-3.5 transition-all ${
                family === 'all_in_one'
                  ? 'border-accent bg-accent-dim ring-1 ring-accent-border'
                  : 'border-line bg-inset hover:border-line-strong'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-fg">
                    All-in-One Studio (Recommended — All Tabs)
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-ok-dim border border-ok-border text-ok-fg">
                    Auto-Sync · No Re-Flash
                  </span>
                </div>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-2 border border-accent-border text-accent-fg">
                  {allInOneChipCount} ESP Chips
                </span>
              </div>
              <p className="mt-1 text-[11px] text-fg-muted leading-relaxed">
                Unified firmware with runtime <code className="font-mono text-fg">tab_mode</code>{' '}
                switching across Telemetry (50 Hz), Wireless &amp; RF, Virtual Shield HAL, and 80x60 Framebuffer.
              </p>
            </button>
          )}

          {manifest.targets.some((t) => t.family === 'rf_lab') && (
            <button
              type="button"
              disabled={isFlashing}
              onClick={() => onSelectFamily('rf_lab')}
              className={`text-left rounded-xl border p-3.5 transition-all ${
                family === 'rf_lab'
                  ? 'border-accent bg-accent-dim'
                  : 'border-line bg-inset hover:border-line-strong'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg">
                  ESP32-S3 RF Lab (Tab #2)
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-2 border border-line text-accent-fg">
                  Wi-Fi + BLE + NVS
                </span>
              </div>
              <p className="mt-1 text-[11px] text-fg-muted leading-relaxed">
                2.4 GHz AP Scanner, BLE GATT bench, LAN iperf-mini client & Runtime NVS Wi-Fi.
              </p>
            </button>
          )}

          {manifest.targets.some((t) => t.family === 'virtual_shield') && (
            <button
              type="button"
              disabled={isFlashing}
              onClick={() => onSelectFamily('virtual_shield')}
              className={`text-left rounded-xl border p-3.5 transition-all ${
                family === 'virtual_shield'
                  ? 'border-accent bg-accent-dim'
                  : 'border-line bg-inset hover:border-line-strong'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg">
                  ESP32-S3 Virtual Shield (Tab #3)
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-2 border border-line text-ok-fg">
                  LCD + Servo HAL
                </span>
              </div>
              <p className="mt-1 text-[11px] text-fg-muted leading-relaxed">
                Closed-loop 16x2 LCD, 7-Segment, RGB LED, Servo & Button HAL simulator firmware.
              </p>
            </button>
          )}
        </div>

        {/* Target Chip Selector (Auto-Detect Default + Manual Inspection Override) */}
        <div className="rounded-xl border border-line bg-inset p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-fg">
              <Cpu className="w-3.5 h-3.5 text-accent" />
              Target ESP Chip
            </div>
            <span className="text-[11px] text-fg-muted">
              {selectedChip === 'AUTO'
                ? 'Auto-detects connected ROM chip & flashes exact binary offsets'
                : `Manual selection: ${selectedChip}`}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Target ESP chip selector">
            <button
              type="button"
              disabled={isFlashing}
              onClick={() => onSelectChip('AUTO')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-medium border transition-colors ${
                selectedChip === 'AUTO'
                  ? 'border-accent bg-accent-dim text-accent-fg'
                  : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
              }`}
            >
              Auto-Detect Chip
            </button>
            {availableChipsForFamily.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={isFlashing}
                onClick={() => onSelectChip(chip)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-medium border transition-colors ${
                  selectedChip === chip
                    ? 'border-accent bg-accent-dim text-accent-fg'
                    : 'border-line bg-surface-2 text-fg-muted hover:text-fg'
                }`}
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        {/* USB Interface Variant Selector + Auto-suggestion */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-line bg-inset p-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-medium text-fg">
              <Usb className="w-3.5 h-3.5 text-accent" />
              USB Port Mode ({selectedChip === 'AUTO' ? 'Auto-Detect' : selectedChip})
            </div>
            <p className="text-[11px] text-fg-muted">
              {!hasNativeUsbForSelection ? (
                <span>
                  Selected chip uses external USB-UART bridge (RX/TX) — UART Bridge mode is active.
                </span>
              ) : usbPortInfo?.usbVendorId === 0x303a ? (
                <span className="text-accent-fg">
                  Auto-detected Espressif Native USB (VID 0x303A) — Native USB CDC recommended.
                </span>
              ) : usbPortInfo?.usbVendorId ? (
                <span>
                  Detected USB-UART bridge (VID{' '}
                  <code className="font-mono">
                    0x{usbPortInfo.usbVendorId.toString(16).toUpperCase()}
                  </code>
                  ) — UART USB recommended.
                </span>
              ) : (
                <span>
                  Choose UART USB for COM/CH343/CP210x port, or Native USB CDC for direct OTG port.
                </span>
              )}
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5 text-xs shrink-0">
            <button
              type="button"
              disabled={isFlashing}
              onClick={() => onSelectUsbVariant('uart')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                usbVariant === 'uart' || !hasNativeUsbForSelection
                  ? 'bg-surface text-accent-fg border border-accent-border shadow-card'
                  : 'text-fg-muted hover:text-fg border border-transparent'
              }`}
            >
              UART USB (Bridge)
            </button>
            <button
              type="button"
              disabled={isFlashing || !hasNativeUsbForSelection}
              onClick={() => onSelectUsbVariant('native_usb')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                usbVariant === 'native_usb' && hasNativeUsbForSelection
                  ? 'bg-surface text-accent-fg border border-accent-border shadow-card'
                  : 'text-fg-muted hover:text-fg border border-transparent'
              }`}
            >
              Native USB (CDC)
            </button>
          </div>
        </div>

        {/* Verified Build Specs & Multi-Part Offset Table */}
        {activeTarget ? (
          <div className="rounded-xl border border-line bg-inset p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-muted">
              <span className="flex items-center gap-1.5 text-fg font-medium">
                <ShieldCheck className="w-3.5 h-3.5 text-ok" />
                {activeTarget.chip === 'ESP8266'
                  ? 'SHA-256 Verified Single-Image Flash (0x0)'
                  : 'SHA-256 Verified Multi-Part Flash (Preserves NVS at 0x9000)'}
              </span>
              <span className="font-mono text-fg-muted">
                v{activeTarget.version} · {activeTarget.chip} · {activeTarget.flashMode.toUpperCase()} ·{' '}
                {activeTarget.flashSize} · {activeTarget.partitionScheme}
              </span>
            </div>

            {activeTarget.caps && activeTarget.caps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                <span className="text-fg-subtle">Capabilities:</span>
                {activeTarget.caps.map((cap) => (
                  <span
                    key={cap}
                    className="rounded bg-accent-dim border border-accent-border px-1.5 py-0.5 text-accent-fg"
                  >
                    {cap}
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
              {activeTarget.parts.map((part) => {
                const name = part.url.split('/').pop() ?? part.url;
                return (
                  <div
                    key={part.url}
                    className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 border border-line px-2.5 py-1.5"
                  >
                    <div className="min-w-0 truncate">
                      <span className="text-accent-fg font-semibold">
                        0x{part.offset.toString(16)}
                      </span>{' '}
                      <span className="text-fg truncate" title={name}>
                        {name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-fg-muted">
                      <span>{formatByteSize(part.size)}</span>
                      <a
                        href={part.url}
                        download={name}
                        title={`Download ${name}`}
                        className="text-fg-muted hover:text-accent-fg transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-accent-border bg-accent-dim p-3 space-y-2 text-[11px] text-fg-muted">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium text-accent-fg">
                <ShieldCheck className="w-3.5 h-3.5 text-ok" />
                1-Click ROM Auto-Detect + SHA-256 Verification
              </span>
              <span className="font-mono text-fg-muted">
                {availableChipsForFamily.length} chip{availableChipsForFamily.length === 1 ? '' : 's'} ready
              </span>
            </div>
            <p className="text-fg-muted leading-relaxed">
              Clicking <strong className="text-fg">Flash Firmware</strong> reads the exact chip ID over Web Serial and downloads the verified segments for{' '}
              <span className="font-mono text-fg">{availableChipsForFamily.join(' · ')}</span>. Click any chip pill above to inspect or download its raw <code className="font-mono">.bin</code> files.
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-warn-border bg-warn-dim p-4 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-warn-fg">
          Prebuilt Firmware Not Available Here
        </span>
        <button
          type="button"
          onClick={onReloadManifest}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line bg-surface-2 text-fg-muted hover:text-fg text-[11px]"
        >
          <RefreshCw className="w-3 h-3" />
          Retry
        </button>
      </div>
      <p className="text-fg-muted leading-relaxed">{manifestReason}</p>
      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          onClick={onSwitchToLocal}
          className="px-3 py-1.5 rounded-lg bg-accent-dim border border-accent-border text-accent-fg font-medium text-[11px] hover:bg-accent/20"
        >
          Switch to Local .bin Picker
        </button>
        {onSwitchToCodeTab && (
          <button
            type="button"
            onClick={() => onSwitchToCodeTab('esp32_all')}
            className="px-3 py-1.5 rounded-lg bg-surface-2 border border-line text-fg-muted font-medium text-[11px] hover:text-fg inline-flex items-center gap-1.5"
          >
            <FileCode2 className="w-3.5 h-3.5 text-accent" />
            Open Sketch Source
          </button>
        )}
      </div>
    </div>
  );
};
