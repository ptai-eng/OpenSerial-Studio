import React from 'react';
import {
  Plug,
  Settings,
  Activity,
  Code2,
  Download,
  Play,
  Square,
  Radio,
  Unlock,
  Lock,
  RefreshCw,
  Zap,
  Search,
  Sun,
  Moon,
  Monitor,
} from 'lucide-react';
import type { ConnectionStatus, TransportMode } from '../../hooks/useWebSerial';
import { useStudioStore, type SourceMode, type ThemePref } from '../../store/useStudioStore';
import { redactBridgeUrl, resolveEffectiveBridgeWsUrl } from '../../lib/bridgeUrl';
import { cn } from '../../lib/utils';
import { Segmented, type SegmentedOption } from '../ui/Segmented';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import { Menu, type MenuItem } from '../ui/Menu';

interface HeaderProps {
  status: ConnectionStatus;
  transportMode: TransportMode;
  onSelectTransportMode: (mode: TransportMode) => void;
  bridgeStatus?: any;
  onSelectBridgePort?: (port: string) => void;
  onReleaseBridgePort?: () => void;
  onRefreshBridgePorts?: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onOpenCodeGen: () => void;
  onOpenWebFlasher?: () => void;
  onOpenSettings: () => void;
  onOpenCommandPalette?: () => void;
  isRecording?: boolean;
  onStartRecording?: () => void;
  onStopRecording?: () => void;
  onExportCSV?: () => void;
  logCount?: number;
}

function formatCompactBaud(baud: number): string {
  if (baud >= 1000 && baud % 100 === 0) {
    const k = baud / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return String(baud);
}

export const Header: React.FC<HeaderProps> = ({
  status,
  transportMode,
  onSelectTransportMode,
  bridgeStatus,
  onSelectBridgePort,
  onReleaseBridgePort,
  onRefreshBridgePorts,
  onConnect,
  onDisconnect,
  onOpenCodeGen,
  onOpenWebFlasher,
  onOpenSettings,
  onOpenCommandPalette,
  isRecording,
  onStartRecording,
  onStopRecording,
  onExportCSV,
  logCount,
}) => {
  const sourceMode = useStudioStore((s) => s.sourceMode);
  const setSourceMode = useStudioStore((s) => s.setSourceMode);
  const bridgeWsUrl = useStudioStore((s) => s.bridgeWsUrl);
  const baudRate = useStudioStore((s) => s.baudRate);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const usbDeviceLabel = useStudioStore((s) => s.usbDeviceLabel);
  const themePref = useStudioStore((s) => s.themePref);
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);
  const setThemePref = useStudioStore((s) => s.setThemePref);

  const effectiveBridgeUrl = redactBridgeUrl(
    resolveEffectiveBridgeWsUrl(bridgeWsUrl, typeof window !== 'undefined' ? window.location : null),
  );
  const availablePorts: any[] = Array.isArray(bridgeStatus?.availablePorts)
    ? bridgeStatus.availablePorts
    : [];

  const handleSourceChange = (mode: SourceMode) => {
    setSourceMode(mode);
    onSelectTransportMode(mode === 'bridge' ? 'bridge' : 'usb');
  };

  const showBridgePortControls =
    sourceMode === 'bridge' && (status === 'connected' || status === 'released_for_flash');

  const sourceOptions: SegmentedOption<SourceMode>[] = [
    {
      value: 'usb',
      label: 'USB',
      icon: <Plug className="w-3.5 h-3.5" />,
      title: 'Direct Browser Web Serial — USB ports plugged into THIS computer (Chrome/Edge)',
    },
    {
      value: 'bridge',
      label: 'Bridge',
      icon: <Radio className="w-3.5 h-3.5" />,
      title: `WebSocket Bridge — USB ports plugged into the Bridge host (${effectiveBridgeUrl})`,
    },
  ];

  const themeMenuItems: MenuItem[] = [
    {
      id: 'light',
      label: 'Light',
      icon: <Sun className="w-3.5 h-3.5" />,
      checked: themePref === 'light',
      testId: 'theme-opt-light',
      onSelect: () => setThemePref('light'),
    },
    {
      id: 'dark',
      label: 'Dark',
      icon: <Moon className="w-3.5 h-3.5" />,
      checked: themePref === 'dark',
      testId: 'theme-opt-dark',
      onSelect: () => setThemePref('dark'),
    },
    {
      id: 'system',
      label: 'System',
      icon: <Monitor className="w-3.5 h-3.5" />,
      checked: themePref === 'system',
      testId: 'theme-opt-system',
      onSelect: () => setThemePref('system'),
    },
  ];

  const ThemeIcon =
    themePref === 'system' ? Monitor : resolvedTheme === 'light' ? Sun : Moon;
  const themeLabelMap: Record<ThemePref, string> = {
    light: 'Light',
    dark: 'Dark',
    system: `System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`,
  };

  const isConnectedLike = status === 'connected' || status === 'released_for_flash';
  const statusDotClass =
    status === 'connected'
      ? 'bg-ok'
      : status === 'connecting'
        ? 'bg-warn animate-pulse'
        : status === 'released_for_flash'
          ? 'bg-warn'
          : status === 'error'
            ? 'bg-err'
            : 'bg-fg-subtle';

  const shortStatusLabel =
    status === 'connected'
      ? transportMode === 'bridge'
        ? 'Bridge'
        : formatCompactBaud(baudRate)
      : status === 'connecting'
        ? 'Connecting'
        : status === 'released_for_flash'
          ? 'Flashing'
          : status === 'error'
            ? 'Error'
            : 'Idle';

  const statusTooltip =
    status === 'connected'
      ? transportMode === 'bridge'
        ? `Bridge connected: ${bridgeStatus?.activePort || effectiveBridgeUrl} @ ${baudRate} bps`
        : `${studioDevice?.board || usbDeviceLabel || 'USB Serial'} @ ${baudRate} bps`
      : status === 'released_for_flash'
        ? 'Bridge port temporarily released for firmware flashing'
        : status === 'connecting'
          ? 'Opening serial connection...'
          : status === 'error'
            ? 'Serial connection error'
            : `Idle (${sourceMode === 'bridge' ? 'Bridge' : 'USB'} · ${baudRate} bps)`;

  return (
    <header className="h-14 border-b border-line bg-bg px-3 lg:px-4 flex items-center justify-between gap-2 select-none z-30 shrink-0">
      {/* Brand & Logo */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="w-8 h-8 rounded-lg bg-surface border border-line shadow-card flex items-center justify-center shrink-0">
          <Activity className="w-4 h-4 text-accent" aria-hidden="true" />
        </div>
        <div className="flex items-baseline gap-1.5 whitespace-nowrap">
          <span className="font-semibold text-sm text-fg tracking-tight">OpenSerial</span>
          <span className="text-xs text-fg-subtle font-mono">Studio</span>
        </div>
      </div>

      {/* Middle: Unified Source Selector [USB | Bridge] & Bridge Port Controls */}
      <div className="flex items-center gap-2 min-w-0">
        <Segmented
          aria-label="Serial transport source"
          options={sourceOptions}
          value={sourceMode}
          onChange={handleSourceChange}
          size="sm"
        />

        {/* Bridge Port Dropdown & Flash Release */}
        {showBridgePortControls && (
          <div className="flex items-center gap-1 bg-surface border border-line rounded-lg p-0.5 min-w-0 shadow-card">
            <select
              aria-label="Bridge serial port"
              value={bridgeStatus?.activePort || ''}
              onChange={(e) => {
                if (e.target.value) onSelectBridgePort?.(e.target.value);
              }}
              className="bg-transparent text-fg text-xs px-2 py-1 font-mono focus:outline-none min-w-0 max-w-[6.75rem] lg:max-w-[9.5rem] xl:max-w-[13rem] truncate"
            >
              {!bridgeStatus?.activePort && (
                <option value="" disabled className="bg-surface text-fg-subtle">
                  {availablePorts.length > 0 ? 'Select bridge port...' : 'No bridge ports'}
                </option>
              )}
              {availablePorts.map((p: any) => (
                <option key={p.path} value={p.path} title={p.path} className="bg-surface text-fg">
                  {p.label || p.path}
                </option>
              ))}
            </select>

            {onRefreshBridgePorts && (
              <IconButton
                aria-label="Refresh serial ports on Bridge host"
                size="sm"
                variant="ghost"
                onClick={onRefreshBridgePorts}
                className="h-6 w-6"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
              </IconButton>
            )}

            <button
              type="button"
              onClick={() => {
                if (status === 'released_for_flash') {
                  const resumeTarget = bridgeStatus?.activePort || availablePorts[0]?.path;
                  if (resumeTarget) onSelectBridgePort?.(resumeTarget);
                } else {
                  onReleaseBridgePort?.();
                }
              }}
              disabled={!bridgeStatus?.activePort && status !== 'released_for_flash'}
              className={cn(
                'flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer',
                status === 'released_for_flash'
                  ? 'bg-warn-dim text-warn-fg border border-warn-border'
                  : 'text-fg-muted hover:text-fg hover:bg-surface-hover',
              )}
              title={
                status === 'released_for_flash'
                  ? 'Resume Port'
                  : 'Release port lock for PlatformIO / esptool / STM32'
              }
            >
              {status === 'released_for_flash' ? (
                <>
                  <Lock className="w-3 h-3 text-warn" aria-hidden="true" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <Unlock className="w-3 h-3 text-fg-subtle" aria-hidden="true" />
                  <span className="hidden 2xl:inline">Flash Unlock</span>
                  <span className="2xl:hidden">Unlock</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Right Controls: Command Palette Trigger, Connection Capsule, REC/CSV, Tools, Theme, Settings */}
      <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
        {/* Responsive Ctrl+K Trigger */}
        <button
          type="button"
          data-testid="command-palette-trigger"
          onClick={onOpenCommandPalette}
          aria-label="Search commands"
          title="Command Palette (Ctrl+K)"
          className={cn(
            'h-8 rounded-lg border border-line bg-surface hover:bg-surface-hover hover:border-line-strong text-fg-muted hover:text-fg transition-colors inline-flex items-center gap-1.5 cursor-pointer shrink-0 shadow-card',
            showBridgePortControls ? 'px-2' : 'px-2 xl:px-2.5',
          )}
        >
          <Search className="w-3.5 h-3.5 text-fg-subtle shrink-0" aria-hidden="true" />
          {!showBridgePortControls && (
            <span className="hidden xl:inline text-xs text-fg-subtle pr-2">Search commands…</span>
          )}
          <Kbd keys="Ctrl K" className="hidden md:inline-flex" />
        </button>

        {/* Connection Capsule */}
        <div
          data-testid="connection-capsule"
          title={statusTooltip}
          className="inline-flex items-center rounded-lg bg-surface border border-line p-0.5 gap-1 shadow-card shrink-0"
        >
          <div className="hidden lg:flex items-center gap-1.5 pl-2 pr-1.5 whitespace-nowrap">
            <span className={cn('w-2 h-2 rounded-full transition-colors shrink-0', statusDotClass)} />
            <span className="text-[0.6875rem] font-mono font-medium text-fg-muted">
              {shortStatusLabel}
            </span>
            {status === 'connected' && studioDevice?.board && (
              <span className="hidden 2xl:inline text-[0.6875rem] font-mono text-fg-subtle max-w-[7rem] truncate">
                · {studioDevice.board}
              </span>
            )}
          </div>

          {!isConnectedLike ? (
            <button
              type="button"
              onClick={onConnect}
              disabled={status === 'connecting'}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 bg-accent-solid hover:brightness-110 text-on-accent rounded-md font-semibold text-xs transition-all disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {sourceMode === 'bridge' ? (
                <Radio className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Plug className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {sourceMode === 'bridge' ? (
                  <>
                    <span className="hidden xl:inline">Connect Bridge</span>
                    <span className="xl:hidden">Connect</span>
                  </>
                ) : (
                  'Connect'
                )}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onDisconnect}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 bg-err-dim hover:bg-err/20 text-err-fg border border-err-border rounded-md font-semibold text-xs transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>Disconnect</span>
            </button>
          )}
        </div>

        {/* Recording Controls */}
        <div className="flex items-center bg-surface border border-line rounded-lg p-0.5 whitespace-nowrap shadow-card">
          {!isRecording ? (
            <button
              type="button"
              onClick={onStartRecording}
              title="Start recording telemetry"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-fg-muted hover:text-ok-fg hover:bg-surface-hover transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 text-ok" aria-hidden="true" />
              <span>REC</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopRecording}
              title="Stop recording"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-err-fg bg-err-dim transition-colors animate-pulse cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              <span>STOP ({logCount})</span>
            </button>
          )}

          <div className="w-px h-3.5 bg-line mx-0.5" />

          <button
            type="button"
            onClick={onExportCSV}
            disabled={!logCount}
            title="Export CSV"
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-fg-muted hover:text-fg hover:bg-surface-hover disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <Download className="w-3 h-3" aria-hidden="true" />
            <span>CSV</span>
          </button>
        </div>

        <div className="w-px h-4 bg-line hidden sm:block" />

        {/* Flasher, CodeGen, Theme Toggle & Settings */}
        {onOpenWebFlasher && (
          <button
            type="button"
            onClick={onOpenWebFlasher}
            aria-label="Open Web Flasher"
            className="h-8 px-2.5 rounded-lg border border-line bg-surface hover:bg-surface-hover hover:border-accent-border text-fg hover:text-accent-fg text-xs font-semibold flex items-center gap-1.5 transition-colors shrink-0 shadow-card cursor-pointer"
            title="Web Flasher (ESP / MicroPython / Arduino AVR)"
          >
            <Zap className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            <span className="hidden md:inline">Flasher</span>
          </button>
        )}

        <IconButton
          aria-label="Open Auto Firmware Code Generator"
          title="Auto Firmware Code Generator"
          onClick={onOpenCodeGen}
        >
          <Code2 className="w-4 h-4" aria-hidden="true" />
        </IconButton>

        <Menu
          ariaLabel="Theme preference"
          items={themeMenuItems}
          trigger={({ open, toggle, triggerRef, ariaProps }) => (
            <IconButton
              ref={triggerRef}
              data-testid="theme-toggle-btn"
              aria-label={`Theme: ${themeLabelMap[themePref]}`}
              title={`Theme: ${themeLabelMap[themePref]}`}
              active={open}
              onClick={toggle}
              {...ariaProps}
            >
              <ThemeIcon className="w-4 h-4" aria-hidden="true" />
            </IconButton>
          )}
        />

        <IconButton
          aria-label="Open Settings"
          title="Settings & Workspace Profile"
          onClick={onOpenSettings}
        >
          <Settings className="w-4 h-4" aria-hidden="true" />
        </IconButton>
      </div>
    </header>
  );
};
