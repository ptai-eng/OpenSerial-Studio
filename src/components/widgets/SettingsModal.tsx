import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Settings2,
  Check,
  Download,
  Upload,
  Radio,
  RotateCcw,
  Type,
  RefreshCw,
  Zap,
  SlidersHorizontal,
  Palette,
  Sun,
  Moon,
  Monitor,
} from 'lucide-react';
import { resolveDefaultBridgeWsUrl } from '../../lib/bridgeUrl';
import type { AutoOrManual, SerialControlLinesMode } from '../../lib/workspace';
import { useStudioStore, type ThemePref, type UiFontScale } from '../../store/useStudioStore';
import { Segmented, type SegmentedOption } from '../ui/Segmented';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { cn } from '../../lib/utils';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isConnected?: boolean;
  canAutoScanBaud?: boolean;
  isScanningBaud?: boolean;
  onAutoScanBaud?: () => void;
  currentBaudRate: number;
  onSaveBaudRate: (baud: number) => void;
  onReconnectWithBaud?: (baud: number) => void;
  onReconnectWithSettings?: (baud: number, controlLinesMode: SerialControlLinesMode) => void;
  currentControlLinesMode?: SerialControlLinesMode;
  onSaveControlLinesMode?: (mode: SerialControlLinesMode) => void;
  currentBufferSize?: number;
  currentBufferMode?: AutoOrManual;
  onSaveBufferConfig?: (size: number, mode: AutoOrManual) => void;
  currentUiFontScale?: UiFontScale;
  onChangeUiFontScale?: (scale: UiFontScale) => void;
  currentBridgeWsUrl?: string;
  currentBridgeToken?: string;
  onSaveBridgeConfig?: (wsUrl: string, token: string) => void;
  onExportProfile?: () => void;
  onImportProfile?: (rawJson: string) => boolean;
}

const STANDARD_BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

const FONT_SCALE_OPTIONS: { id: UiFontScale; label: string; hint: string }[] = [
  { id: 'compact', label: 'Compact', hint: '15px' },
  { id: 'default', label: 'Default', hint: '17px' },
  { id: 'large', label: 'Large', hint: '18px' },
];

const THEME_OPTIONS: SegmentedOption<ThemePref>[] = [
  { value: 'light', label: 'Light', icon: <Sun className="w-3.5 h-3.5" />, testId: 'settings-theme-light' },
  { value: 'dark', label: 'Dark', icon: <Moon className="w-3.5 h-3.5" />, testId: 'settings-theme-dark' },
  { value: 'system', label: 'System', icon: <Monitor className="w-3.5 h-3.5" />, testId: 'settings-theme-system' },
];

const CONTROL_LINES_OPTIONS: {
  id: SerialControlLinesMode;
  label: string;
  badge: string;
  description: string;
}[] = [
  {
    id: 'auto',
    label: 'Auto',
    badge: 'Recommended',
    description:
      'RTS-first release on USB-UART bridges (CH343/CP210x/FTDI/CH340) with 1x silent auto-reset; skips DTR drop on Native USB-CDC.',
  },
  {
    id: 'no-touch',
    label: 'No-Touch',
    badge: 'Keep DTR/RTS',
    description:
      'Never alters DTR/RTS on connect and skips automatic watchdog reset. Best for custom RS-485 DE/RE wiring or flow-control rigs.',
  },
  {
    id: 'esp-auto-reset',
    label: 'ESP Auto-Reset',
    badge: 'RTS-First',
    description:
      'Forces RTS-first release (Windows usbser.sys-safe) and allows 1x automatic Safe Reset even on unrecognized USB VID/PIDs.',
  },
  {
    id: 'native-cdc',
    label: 'Native USB-CDC',
    badge: 'Keep DTR=true',
    description:
      'Asserts DTR=true on connect and skips automatic reset. Best for RP2040, STM32 CDC, Teensy, TinyUSB, or custom USB-CDC boards.',
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  isConnected = false,
  canAutoScanBaud = false,
  isScanningBaud = false,
  onAutoScanBaud,
  currentBaudRate,
  onSaveBaudRate,
  onReconnectWithBaud,
  onReconnectWithSettings,
  currentControlLinesMode = 'auto',
  onSaveControlLinesMode,
  currentBufferSize = 128,
  currentBufferMode = 'auto',
  onSaveBufferConfig,
  currentUiFontScale = 'default',
  onChangeUiFontScale,
  currentBridgeWsUrl = '',
  currentBridgeToken = '',
  onSaveBridgeConfig,
  onExportProfile,
  onImportProfile,
}) => {
  const themePref = useStudioStore((s) => s.themePref);
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);
  const setThemePref = useStudioStore((s) => s.setThemePref);

  const isStandard = STANDARD_BAUD_RATES.includes(currentBaudRate);
  const autoBridgeUrl = resolveDefaultBridgeWsUrl(
    typeof window !== 'undefined' ? window.location : null,
  );

  const [selectedBaud, setSelectedBaud] = useState<number>(currentBaudRate);
  const [selectedControlLinesMode, setSelectedControlLinesMode] =
    useState<SerialControlLinesMode>(currentControlLinesMode);
  const [selectedBufferSize, setSelectedBufferSize] = useState<number>(currentBufferSize);
  const [selectedBufferMode, setSelectedBufferMode] = useState<AutoOrManual>(currentBufferMode);
  const [isCustom, setIsCustom] = useState<boolean>(!isStandard);
  const [customBaud, setCustomBaud] = useState<string>(!isStandard ? currentBaudRate.toString() : '');
  const [bridgeUrlInput, setBridgeUrlInput] = useState<string>(currentBridgeWsUrl);
  const [bridgeTokenInput, setBridgeTokenInput] = useState<string>(currentBridgeToken);
  const [profileFeedback, setProfileFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const std = STANDARD_BAUD_RATES.includes(currentBaudRate);
    setSelectedBaud(currentBaudRate);
    setSelectedControlLinesMode(currentControlLinesMode);
    setIsCustom(!std);
    setCustomBaud(!std ? currentBaudRate.toString() : '');
    setSelectedBufferSize(currentBufferSize);
    setSelectedBufferMode(currentBufferMode);
    setBridgeUrlInput(currentBridgeWsUrl);
    setBridgeTokenInput(currentBridgeToken);
    setProfileFeedback(null);
  }, [
    isOpen,
    currentBaudRate,
    currentControlLinesMode,
    currentBufferSize,
    currentBufferMode,
    currentBridgeWsUrl,
    currentBridgeToken,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const resolvePendingBaud = (): number | null => {
    if (isCustom) {
      const parsed = parseInt(customBaud, 10);
      return !Number.isNaN(parsed) && parsed > 0 ? parsed : null;
    }
    return selectedBaud;
  };

  const pendingBaud = resolvePendingBaud();
  const baudChangedWhileConnected = isConnected && pendingBaud !== null && pendingBaud !== currentBaudRate;
  const controlLinesChangedWhileConnected =
    isConnected && selectedControlLinesMode !== currentControlLinesMode;
  const shouldOfferReconnect =
    (baudChangedWhileConnected || controlLinesChangedWhileConnected) &&
    Boolean(onReconnectWithSettings || onReconnectWithBaud);

  const commitSettings = (reconnect: boolean) => {
    const nextBaud = resolvePendingBaud();
    if (nextBaud !== null) {
      onSaveBaudRate(nextBaud);
    }
    if (onSaveControlLinesMode) {
      onSaveControlLinesMode(selectedControlLinesMode);
    }
    if (onSaveBufferConfig) {
      onSaveBufferConfig(selectedBufferSize, selectedBufferMode);
    }
    if (onSaveBridgeConfig) {
      onSaveBridgeConfig(bridgeUrlInput, bridgeTokenInput);
    }
    onClose();
    if (reconnect && nextBaud !== null) {
      if (onReconnectWithSettings) {
        onReconnectWithSettings(nextBaud, selectedControlLinesMode);
      } else if (onReconnectWithBaud) {
        onReconnectWithBaud(nextBaud);
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onImportProfile) return;

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const ok = onImportProfile(content);
      if (ok) {
        setProfileFeedback({ type: 'ok', msg: `Imported profile from "${file.name}"` });
      } else {
        setProfileFeedback({ type: 'err', msg: 'Invalid workspace profile JSON file.' });
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const fontSegmentedOptions: SegmentedOption<UiFontScale>[] = FONT_SCALE_OPTIONS.map((opt) => ({
    value: opt.id,
    label: opt.label,
  }));

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-bg/75 backdrop-blur-sm p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        className="bg-surface border border-line rounded-2xl w-full max-w-md max-h-[90vh] flex flex-col shadow-pop overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-line bg-surface-2/60 shrink-0">
          <div className="flex items-center gap-2">
            <Settings2 className="w-5 h-5 text-accent" aria-hidden="true" />
            <h2 id="settings-modal-title" className="text-base font-bold text-fg">
              Hardware & Workspace Settings
            </h2>
          </div>
          <IconButton aria-label="Close settings" size="sm" onClick={onClose}>
            <X className="w-4 h-4" aria-hidden="true" />
          </IconButton>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6 overflow-y-auto">
          {/* Appearance: Theme & UI Text Size */}
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <Palette className="w-4 h-4 text-accent" aria-hidden="true" />
                  <span className="text-sm font-semibold text-fg">Appearance</span>
                </div>
                <span className="text-[0.6875rem] font-mono text-fg-subtle">
                  {themePref === 'system'
                    ? `System · ${resolvedTheme === 'dark' ? 'Dark' : 'Light'}`
                    : themePref === 'dark'
                      ? 'Dark'
                      : 'Light'}
                </span>
              </div>

              <Segmented
                aria-label="Theme mode"
                options={THEME_OPTIONS}
                value={themePref}
                onChange={setThemePref}
                fullWidth
                size="md"
              />

              {/* Theme preview swatches */}
              <div className="grid grid-cols-2 gap-2.5 mt-2.5">
                <button
                  type="button"
                  onClick={() => setThemePref('dark')}
                  className={cn(
                    'rounded-xl border p-2 text-left transition-all cursor-pointer',
                    resolvedTheme === 'dark'
                      ? 'border-accent ring-1 ring-accent-border bg-accent-dim/40'
                      : 'border-line bg-surface-2 hover:border-line-strong',
                  )}
                >
                  <div
                    className="h-9 rounded-lg border p-1.5 flex flex-col justify-between"
                    style={{ backgroundColor: '#08090b', borderColor: 'rgba(255,255,255,0.12)' }}
                  >
                    <div className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#22d3ee' }} />
                      <span className="h-1.5 w-10 rounded-full" style={{ backgroundColor: '#eef1f5', opacity: 0.7 }} />
                    </div>
                    <div className="h-2.5 rounded" style={{ backgroundColor: '#15181c' }} />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[0.6875rem]">
                    <span className="font-medium text-fg">Signal Dark</span>
                    <span className="font-mono text-fg-subtle">#08090b</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setThemePref('light')}
                  className={cn(
                    'rounded-xl border p-2 text-left transition-all cursor-pointer',
                    resolvedTheme === 'light'
                      ? 'border-accent ring-1 ring-accent-border bg-accent-dim/40'
                      : 'border-line bg-surface-2 hover:border-line-strong',
                  )}
                >
                  <div
                    className="h-9 rounded-lg border p-1.5 flex flex-col justify-between"
                    style={{ backgroundColor: '#f7f8fa', borderColor: '#d0d5dd' }}
                  >
                    <div className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#0891b2' }} />
                      <span className="h-1.5 w-10 rounded-full" style={{ backgroundColor: '#0d1117', opacity: 0.65 }} />
                    </div>
                    <div className="h-2.5 rounded border" style={{ backgroundColor: '#ffffff', borderColor: '#e4e7ec' }} />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[0.6875rem]">
                    <span className="font-medium text-fg">Signal Light</span>
                    <span className="font-mono text-fg-subtle">#f7f8fa</span>
                  </div>
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <Type className="w-4 h-4 text-accent" aria-hidden="true" />
                  <span className="text-sm font-semibold text-fg">UI Text Size</span>
                </div>
                <span className="text-[0.6875rem] font-mono text-fg-subtle">
                  {FONT_SCALE_OPTIONS.find((o) => o.id === currentUiFontScale)?.hint ?? '17px'}
                </span>
              </div>
              <Segmented
                aria-label="UI text size"
                options={fontSegmentedOptions}
                value={currentUiFontScale}
                onChange={(scale) => onChangeUiFontScale?.(scale)}
                fullWidth
                size="md"
              />
              <p className="text-[0.6875rem] text-fg-subtle mt-1.5">
                Saved locally for this browser. Changes apply immediately.
              </p>
            </div>
          </div>

          {/* UART Baud Rate */}
          <div className="pt-4 border-t border-line">
            <div className="flex items-center justify-between gap-2 mb-3">
              <label className="text-sm font-semibold text-fg block">
                UART Baud Rate (bps)
              </label>
              {canAutoScanBaud && onAutoScanBaud ? (
                <button
                  type="button"
                  disabled={isScanningBaud}
                  onClick={() => {
                    onClose();
                    onAutoScanBaud();
                  }}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[0.6875rem] font-mono font-semibold bg-accent-dim hover:bg-accent/20 disabled:opacity-60 text-accent-fg border border-accent-border transition-colors cursor-pointer"
                  title="Close settings and automatically scan standard baud rates on this USB port"
                >
                  <Zap className="w-3 h-3 text-accent" aria-hidden="true" />
                  <span>{isScanningBaud ? 'Scanning...' : 'Auto-Scan'}</span>
                </button>
              ) : (
                <span className="text-[0.6875rem] font-mono text-fg-subtle">
                  Applies on reconnect
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {STANDARD_BAUD_RATES.map((baud) => (
                <button
                  key={baud}
                  type="button"
                  onClick={() => {
                    setIsCustom(false);
                    setSelectedBaud(baud);
                  }}
                  className={cn(
                    'py-2 px-3 rounded-lg text-xs font-mono font-medium transition-all border cursor-pointer',
                    !isCustom && selectedBaud === baud
                      ? 'bg-accent-dim border-accent-border text-accent-fg'
                      : 'bg-surface-2 border-line text-fg-muted hover:bg-surface-hover hover:text-fg',
                  )}
                >
                  {baud}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setIsCustom(true)}
                className={cn(
                  'py-2 px-3 rounded-lg text-xs font-medium transition-all border cursor-pointer',
                  isCustom
                    ? 'bg-accent-dim border-accent-border text-accent-fg'
                    : 'bg-surface-2 border-line text-fg-muted hover:bg-surface-hover hover:text-fg',
                )}
              >
                Custom
              </button>
            </div>

            {isCustom && (
              <div className="mt-3">
                <label className="text-xs text-fg-subtle mb-1 block">Custom Baud Rate (bps)</label>
                <input
                  type="number"
                  min="1"
                  value={customBaud}
                  onChange={(e) => setCustomBaud(e.target.value)}
                  placeholder="e.g. 74880 or 1000000"
                  className="w-full bg-inset border border-line rounded-lg px-4 py-2 text-sm text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-all"
                />
              </div>
            )}
          </div>

          {/* USB Control Lines (DTR / RTS) Policy */}
          <div className="pt-4 border-t border-line">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-1.5">
                <SlidersHorizontal className="w-4 h-4 text-accent" aria-hidden="true" />
                <label className="text-sm font-semibold text-fg">
                  Control Lines (DTR / RTS)
                </label>
              </div>
              <span className="text-[0.6875rem] font-mono text-fg-subtle">
                USB Web Serial
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {CONTROL_LINES_OPTIONS.map((opt) => {
                const active = selectedControlLinesMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`control-lines-opt-${opt.id}`}
                    onClick={() => setSelectedControlLinesMode(opt.id)}
                    className={cn(
                      'py-2 px-3 rounded-lg text-left transition-all border cursor-pointer',
                      active
                        ? 'bg-accent-dim border-accent-border text-accent-fg'
                        : 'bg-surface-2 border-line text-fg hover:bg-surface-hover',
                    )}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div
                      className={cn(
                        'text-[0.6875rem] font-mono mt-0.5',
                        active ? 'text-accent-fg' : 'text-fg-subtle',
                      )}
                    >
                      {opt.badge}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-[0.6875rem] text-fg-subtle mt-2 leading-relaxed">
              {CONTROL_LINES_OPTIONS.find((o) => o.id === selectedControlLinesMode)?.description}
            </p>
          </div>

          {/* Ring-Buffer / FFT Window Size */}
          <div className="pt-4 border-t border-line">
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-semibold text-fg block">
                Telemetry Buffer / FFT Size (N)
              </label>
              <span className="text-xs font-mono text-accent-fg bg-accent-dim px-2 py-0.5 rounded border border-accent-border">
                {selectedBufferMode === 'auto' ? `Auto · N=${currentBufferSize}` : `N = ${selectedBufferSize}`}
              </span>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedBufferMode('auto')}
                className={cn(
                  'py-2 px-1 rounded-lg text-xs font-mono font-semibold transition-all border text-center cursor-pointer',
                  selectedBufferMode === 'auto'
                    ? 'bg-accent-dim border-accent-border text-accent-fg'
                    : 'bg-surface-2 border-line text-fg-muted hover:bg-surface-hover hover:text-fg',
                )}
                title="Automatically pick N (64..1024) from live measured sample rate Fs with hysteresis"
              >
                Auto
              </button>
              {([64, 128, 256, 512, 1024] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => {
                    setSelectedBufferMode('manual');
                    setSelectedBufferSize(size);
                  }}
                  className={cn(
                    'py-2 px-1 rounded-lg text-xs font-mono font-medium transition-all border text-center cursor-pointer',
                    selectedBufferMode === 'manual' && selectedBufferSize === size
                      ? 'bg-accent-dim border-accent-border text-accent-fg'
                      : 'bg-surface-2 border-line text-fg-muted hover:bg-surface-hover hover:text-fg',
                  )}
                >
                  {size}
                </button>
              ))}
            </div>
            <p className="text-[0.6875rem] text-fg-subtle mt-2">
              Auto scales N from measured sample rate Fs (3s stability window). Larger N increases FFT resolution (Δf = Fs / N).
            </p>
          </div>

          {/* Bridge Endpoint Configuration */}
          <div className="pt-4 border-t border-line space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Radio className="w-4 h-4 text-accent" aria-hidden="true" />
                <label className="text-sm font-semibold text-fg">
                  Bridge Endpoint (WebSocket)
                </label>
              </div>
              <button
                type="button"
                onClick={() => setBridgeUrlInput('')}
                title="Reset to automatic origin resolution"
                className="flex items-center gap-1 px-2 py-0.5 rounded text-[0.6875rem] font-mono text-accent-fg hover:bg-accent-dim border border-accent-border transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Auto
              </button>
            </div>

            <div>
              <label className="text-xs text-fg-subtle mb-1 block">
                WebSocket URL (leave empty for Auto)
              </label>
              <input
                type="text"
                value={bridgeUrlInput}
                onChange={(e) => setBridgeUrlInput(e.target.value)}
                placeholder={autoBridgeUrl}
                className="w-full bg-inset border border-line rounded-lg px-3 py-2 text-xs font-mono text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent transition-colors"
              />
              <p className="text-[0.6875rem] text-fg-subtle mt-1 font-mono truncate">
                Auto: {autoBridgeUrl}
              </p>
            </div>

            <div>
              <label className="text-xs text-fg-subtle mb-1 block">
                Auth Token (optional — matches bridge <code className="text-fg-muted">--token</code>)
              </label>
              <input
                type="password"
                value={bridgeTokenInput}
                onChange={(e) => setBridgeTokenInput(e.target.value)}
                placeholder="Leave blank if bridge auth is disabled"
                autoComplete="off"
                className="w-full bg-inset border border-line rounded-lg px-3 py-2 text-xs font-mono text-fg placeholder:text-fg-subtle focus:outline-none focus:border-accent transition-colors"
              />
              <p className="text-[0.6875rem] text-fg-subtle mt-1">
                Stored locally in this browser only; never included in exported profile JSON.
              </p>
            </div>
          </div>

          {/* Workspace Profile Export / Import */}
          <div className="pt-4 border-t border-line">
            <label className="text-sm font-semibold text-fg mb-1 block">
              Workspace Profile (.json)
            </label>
            <p className="text-xs text-fg-subtle mb-3">
              Controls, baud rate, and chart modes are automatically persisted to browser storage. Export or import JSON profiles to share hardware setups.
            </p>

            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={onExportProfile}
                leftIcon={<Download className="w-3.5 h-3.5 text-accent" />}
                className="flex-1"
              >
                Export Profile
              </Button>

              <Button
                variant="secondary"
                onClick={() => fileInputRef.current?.click()}
                leftIcon={<Upload className="w-3.5 h-3.5 text-ok" />}
                className="flex-1"
              >
                Import Profile
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            {profileFeedback && (
              <div
                className={cn(
                  'mt-2 text-xs font-mono px-3 py-1.5 rounded-lg border',
                  profileFeedback.type === 'ok'
                    ? 'bg-ok-dim text-ok-fg border-ok-border'
                    : 'bg-err-dim text-err-fg border-err-border',
                )}
              >
                {profileFeedback.msg}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-line bg-surface-2/50 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[0.6875rem] font-mono text-fg-subtle">
            v{__APP_VERSION__}
          </span>
          <div className="flex items-center gap-2">
            {shouldOfferReconnect && (
              <Button
                variant="secondary"
                onClick={() => commitSettings(true)}
                leftIcon={<RefreshCw className="w-3.5 h-3.5 text-accent" />}
                className="border-accent-border text-accent-fg"
              >
                Save & Reconnect
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => commitSettings(false)}
              leftIcon={<Check className="w-4 h-4" />}
            >
              Save Settings
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
