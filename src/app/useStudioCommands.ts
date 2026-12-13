import { useEffect, useRef } from 'react';
import type { ConnectionStatus, TransportMode } from '../hooks/useWebSerial';
import type { FlashSourceTab } from '../features/flasher/WebFlasherModal';
import { copyTextToClipboard } from '../lib/clipboard';
import type { CommandDefinition } from '../lib/commandFuzzy';
import { formatDiagnosticsText } from '../lib/diagnostics';
import { WORKSPACE_TAB_LABELS, WORKSPACE_TAB_ORDER } from '../lib/workspace';
import { useCommandStore } from '../store/commandStore';
import { useRfStore } from '../store/rfStore';
import { pushToast } from '../store/toastStore';
import {
  useStudioStore,
  type ThemePref,
  type UiFontScale,
} from '../store/useStudioStore';

export interface StudioCommandsParams {
  status: ConnectionStatus;
  isRecording: boolean;
  logCount: number;
  onConnect: () => void;
  onDisconnect: () => void;
  onSelectTransportMode: (mode: TransportMode) => void;
  onReconnectWithBaud: (rate: number) => void;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onExportCSV: () => void;
  onClearConsole: () => void;
  onOpenCodeGen: () => void;
  onOpenWebFlasher: (tab?: FlashSourceTab) => void;
}

const COMMON_BAUD_RATES = [9600, 57600, 115200, 230400, 460800, 921600] as const;

const THEME_LABELS: Record<ThemePref, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'System',
};

const FONT_SCALE_META: Array<{ id: UiFontScale; label: string; hint: string }> = [
  { id: 'compact', label: 'Font Scale: Compact', hint: '15px' },
  { id: 'default', label: 'Font Scale: Default', hint: '17px' },
  { id: 'large', label: 'Font Scale: Large', hint: '18px' },
];

export function useStudioCommands(params: StudioCommandsParams): void {
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const isConnectedLike =
    params.status === 'connected' ||
    params.status === 'connecting' ||
    params.status === 'released_for_flash';
  const isRecording = params.isRecording;
  const isRfFrozen = useRfStore((s) => s.isFrozen);

  useEffect(() => {
    const commands: CommandDefinition[] = [
      // Navigation
      ...WORKSPACE_TAB_ORDER.map((tab, idx): CommandDefinition => ({
        id: `nav.${tab}`,
        label: `Switch to ${WORKSPACE_TAB_LABELS[tab]}`,
        group: 'Navigation',
        keywords: ['tab', 'view', 'go', tab],
        shortcut: String(idx + 1),
        run: () => useStudioStore.getState().setActiveTab(tab),
      })),
      {
        id: 'nav.inspector',
        label: 'Toggle Inspector Panel',
        group: 'Navigation',
        keywords: ['sidebar', 'right', 'panel', 'drawer'],
        shortcut: ']',
        run: () => useStudioStore.getState().toggleInspector(),
      },
      {
        id: 'nav.settings',
        label: 'Open Settings & Workspace Profile',
        group: 'Navigation',
        keywords: ['preferences', 'config', 'bridge', 'profile', 'baud'],
        run: () => useStudioStore.getState().openSettings(true),
      },
      {
        id: 'nav.shortcuts',
        label: 'Show Keyboard Shortcuts',
        group: 'Navigation',
        keywords: ['keys', 'hotkeys', 'help', 'cheat'],
        shortcut: '?',
        run: () => useCommandStore.getState().openShortcutSheet(),
      },

      // Connection
      {
        id: 'conn.toggle',
        label: isConnectedLike ? 'Disconnect Serial' : 'Connect Serial',
        group: 'Connection',
        keywords: ['serial', 'port', 'usb', 'bridge', 'open', 'close'],
        run: () => {
          const p = paramsRef.current;
          if (
            p.status === 'connected' ||
            p.status === 'connecting' ||
            p.status === 'released_for_flash'
          ) {
            p.onDisconnect();
          } else {
            p.onConnect();
          }
        },
      },
      {
        id: 'conn.source.usb',
        label: 'Switch Transport: Direct USB (Web Serial)',
        group: 'Connection',
        keywords: ['usb', 'webserial', 'direct', 'transport', 'source'],
        run: () => {
          useStudioStore.getState().setSourceMode('usb');
          paramsRef.current.onSelectTransportMode('usb');
          pushToast({
            variant: 'info',
            title: 'Transport switched to Direct USB',
            key: 'transport-mode',
          });
        },
      },
      {
        id: 'conn.source.bridge',
        label: 'Switch Transport: Local Bridge (WebSocket)',
        group: 'Connection',
        keywords: ['bridge', 'ws', 'homelab', 'remote', 'transport', 'source'],
        run: () => {
          useStudioStore.getState().setSourceMode('bridge');
          paramsRef.current.onSelectTransportMode('bridge');
          pushToast({
            variant: 'info',
            title: 'Transport switched to Local Bridge',
            key: 'transport-mode',
          });
        },
      },
      ...COMMON_BAUD_RATES.map((rate): CommandDefinition => ({
        id: `conn.baud.${rate}`,
        label: `Set Baud Rate: ${rate.toLocaleString()} bps`,
        group: 'Connection',
        keywords: ['baud', 'baudrate', 'speed', 'bps', String(rate)],
        run: () => {
          const store = useStudioStore.getState();
          store.setBaudRate(rate);
          store.setBaudMode('manual');
          if (paramsRef.current.status === 'connected') {
            paramsRef.current.onReconnectWithBaud(rate);
            pushToast({
              variant: 'info',
              title: `Reconnecting at ${rate.toLocaleString()} bps`,
              key: 'baud-change',
            });
          } else {
            pushToast({
              variant: 'info',
              title: `Baud rate set to ${rate.toLocaleString()} bps`,
              key: 'baud-change',
            });
          }
        },
      })),

      // Actions
      {
        id: 'act.rec',
        label: isRecording ? 'Stop Recording Telemetry (REC)' : 'Start Recording Telemetry (REC)',
        group: 'Actions',
        keywords: ['record', 'rec', 'capture', 'log', 'telemetry'],
        run: () => {
          const p = paramsRef.current;
          if (p.isRecording) {
            p.onStopRecording();
          } else {
            p.onStartRecording();
          }
        },
      },
      {
        id: 'act.export_csv',
        label: 'Export Telemetry CSV',
        group: 'Actions',
        keywords: ['csv', 'download', 'save', 'export', 'data'],
        when: () => paramsRef.current.logCount > 0,
        run: () => paramsRef.current.onExportCSV(),
      },
      {
        id: 'act.clear_console',
        label: 'Clear Console Logs',
        group: 'Actions',
        keywords: ['clear', 'console', 'terminal', 'wipe', 'logs'],
        shortcut: 'Mod+L',
        run: () => {
          paramsRef.current.onClearConsole();
          pushToast({
            variant: 'info',
            title: 'Console cleared',
            key: 'console-clear',
          });
        },
      },
      {
        id: 'act.freeze_rf',
        label: isRfFrozen ? 'Unfreeze RF Spectrum & Waterfall' : 'Freeze RF Spectrum & Waterfall',
        group: 'Actions',
        keywords: ['rf', 'wifi', 'ble', 'spectrum', 'freeze', 'pause'],
        when: () => useStudioStore.getState().activeTab === 'wireless',
        run: () => {
          useRfStore.getState().toggleFrozen();
          const nowFrozen = useRfStore.getState().isFrozen;
          pushToast({
            variant: 'info',
            title: nowFrozen ? 'RF capture frozen' : 'RF capture resumed',
            key: 'rf-freeze',
          });
        },
      },
      {
        id: 'act.codegen',
        label: 'Open Auto Firmware Code Generator',
        group: 'Actions',
        keywords: ['code', 'arduino', 'esp32', 'stm32', 'micropython', 'sketch'],
        run: () => paramsRef.current.onOpenCodeGen(),
      },
      // P2: Direct 4-tab Web Flasher launchers
      {
        id: 'act.flash.prebuilt',
        label: 'Web Flasher: Prebuilt ESP Firmware',
        group: 'Actions',
        keywords: ['flash', 'flasher', 'esp32', 'esp8266', 'prebuilt', 'firmware'],
        run: () => paramsRef.current.onOpenWebFlasher('prebuilt'),
      },
      {
        id: 'act.flash.local',
        label: 'Web Flasher: Local .bin Image',
        group: 'Actions',
        keywords: ['flash', 'flasher', 'bin', 'local', 'upload', 'esp'],
        run: () => paramsRef.current.onOpenWebFlasher('local'),
      },
      {
        id: 'act.flash.micropython',
        label: 'Web Flasher: MicroPython Script',
        group: 'Actions',
        keywords: ['flash', 'flasher', 'micropython', 'mpy', 'python', 'repl', 'pico'],
        run: () => paramsRef.current.onOpenWebFlasher('micropython'),
      },
      {
        id: 'act.flash.avr',
        label: 'Web Flasher: Arduino AVR (.hex)',
        group: 'Actions',
        keywords: ['flash', 'flasher', 'avr', 'arduino', 'uno', 'nano', 'mega', 'hex', 'stk500'],
        run: () => paramsRef.current.onOpenWebFlasher('avr'),
      },
      // P4: Copy Safe Diagnostics
      {
        id: 'act.copy_diagnostics',
        label: 'Copy Diagnostics (Safe Bug Report)',
        group: 'Actions',
        keywords: ['diagnostics', 'debug', 'copy', 'version', 'support', 'issue', 'info'],
        run: async () => {
          const s = useStudioStore.getState();
          const nav = typeof navigator !== 'undefined' ? navigator : undefined;
          const platform =
            (nav as (Navigator & { userAgentData?: { platform?: string } }) | undefined)
              ?.userAgentData?.platform ??
            nav?.platform ??
            null;
          const text = formatDiagnosticsText({
            appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev',
            transport: s.sourceMode,
            status: s.status,
            baudRate: s.baudRate,
            detectedChip: s.studioDevice?.board ?? s.usbDeviceLabel ?? null,
            protocol: s.activeProtocol,
            themePref: s.themePref,
            resolvedTheme: s.resolvedTheme,
            uiFontScale: s.uiFontScale,
            userAgent: nav?.userAgent ?? null,
            platform,
            webSerialSupported: Boolean(nav && 'serial' in nav),
          });

          const copied = await copyTextToClipboard(text);
          if (copied) {
            pushToast({
              variant: 'ok',
              title: 'Diagnostics copied to clipboard',
              description: 'Redacted safe snapshot — zero tokens, credentials, or logs.',
              key: 'copy-diagnostics',
            });
          } else {
            pushToast({
              variant: 'error',
              title: 'Could not copy diagnostics',
              description: 'Clipboard access was denied by the browser.',
              key: 'copy-diagnostics',
            });
          }
        },
      },

      // Appearance
      ...(['light', 'dark', 'system'] as const).map((pref): CommandDefinition => ({
        id: `theme.${pref}`,
        label: `Theme: ${THEME_LABELS[pref]}`,
        group: 'Appearance',
        keywords: ['theme', 'mode', 'color', 'appearance', pref],
        run: () => {
          useStudioStore.getState().setThemePref(pref);
          pushToast({
            variant: 'info',
            title: `Theme set to ${THEME_LABELS[pref]}`,
            key: 'theme-pref',
          });
        },
      })),
      ...FONT_SCALE_META.map((item): CommandDefinition => ({
        id: `font.${item.id}`,
        label: item.label,
        hint: item.hint,
        group: 'Appearance',
        keywords: ['font', 'size', 'scale', 'text', 'density', item.id],
        run: () => {
          useStudioStore.getState().setUiFontScale(item.id);
          pushToast({
            variant: 'info',
            title: `${item.label} (${item.hint})`,
            key: 'font-scale',
          });
        },
      })),
    ];

    useCommandStore.getState().setCommands(commands);
  }, [isConnectedLike, isRecording, isRfFrozen]);
}
