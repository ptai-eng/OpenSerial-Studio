import type { CommandDefinition } from '../lib/commandFuzzy.ts';
import { formatDiagnosticsText } from '../lib/diagnostics.ts';
import type { ResolvedTheme, ThemePref } from '../lib/theme/themePrefs.ts';
import type { ToastInput } from '../lib/toastQueue.ts';
import {
  WORKSPACE_TAB_LABELS,
  WORKSPACE_TAB_ORDER,
  type WorkspaceTab,
} from '../lib/workspace.ts';

export type StudioConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'released_for_flash'
  | 'error';

export type StudioTransportMode = 'usb' | 'bridge';
export type StudioSourceMode = 'usb' | 'bridge';
export type StudioFlashSourceTab = 'prebuilt' | 'local' | 'micropython' | 'avr';
export type StudioUiFontScale = 'compact' | 'default' | 'large';

export const COMMON_BAUD_RATES = [9600, 57600, 115200, 230400, 460800, 921600] as const;

export const THEME_LABELS: Record<ThemePref, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'System',
};

export const FONT_SCALE_META: Array<{ id: StudioUiFontScale; label: string; hint: string }> = [
  { id: 'compact', label: 'Font Scale: Compact', hint: '15px' },
  { id: 'default', label: 'Font Scale: Default', hint: '17px' },
  { id: 'large', label: 'Font Scale: Large', hint: '18px' },
];

export function isConnectedLikeStatus(status: StudioConnectionStatus): boolean {
  return (
    status === 'connected' ||
    status === 'connecting' ||
    status === 'released_for_flash'
  );
}

export interface StudioDiagnosticsEnv {
  appVersion: string;
  userAgent: string | null;
  platform: string | null;
  webSerialSupported: boolean;
}

export interface StudioCommandsLiveState {
  status: StudioConnectionStatus;
  isRecording: boolean;
  logCount: number;
  activeTab: WorkspaceTab;
  sourceMode: StudioSourceMode;
  baudRate: number;
  detectedChip: string | null;
  activeProtocol: string | null;
  themePref: ThemePref;
  resolvedTheme: ResolvedTheme;
  uiFontScale: StudioUiFontScale;
}

export interface StudioCommandActions {
  setActiveTab: (tab: WorkspaceTab) => void;
  toggleInspector: () => void;
  openSettings: (open: boolean) => void;
  openShortcutSheet: () => void;
  connect: () => void;
  disconnect: () => void;
  setSourceMode: (mode: StudioSourceMode) => void;
  selectTransportMode: (mode: StudioTransportMode) => void;
  setBaudRate: (rate: number) => void;
  setBaudMode: (mode: 'auto' | 'manual') => void;
  reconnectWithBaud: (rate: number) => void;
  startRecording: () => void;
  stopRecording: () => void;
  exportCSV: () => void;
  clearConsole: () => void;
  toggleRfFrozen: () => boolean;
  openCodeGen: () => void;
  openWebFlasher: (tab?: StudioFlashSourceTab) => void;
  setThemePref: (pref: ThemePref) => void;
  setUiFontScale: (scale: StudioUiFontScale) => void;
  copyTextToClipboard: (text: string) => Promise<boolean>;
  pushToast: (input: ToastInput) => void;
}

export interface StudioCommandsBuildContext {
  isConnectedLike: boolean;
  isRecording: boolean;
  isRfFrozen: boolean;
  getState: () => StudioCommandsLiveState;
  getEnv: () => StudioDiagnosticsEnv;
  actions: StudioCommandActions;
}

export function buildStudioCommands(
  ctx: StudioCommandsBuildContext,
): CommandDefinition[] {
  const { isConnectedLike, isRecording, isRfFrozen, getState, getEnv, actions } = ctx;

  return [
    // Navigation
    ...WORKSPACE_TAB_ORDER.map((tab, idx): CommandDefinition => ({
      id: `nav.${tab}`,
      label: `Switch to ${WORKSPACE_TAB_LABELS[tab]}`,
      group: 'Navigation',
      keywords: ['tab', 'view', 'go', tab],
      shortcut: String(idx + 1),
      run: () => actions.setActiveTab(tab),
    })),
    {
      id: 'nav.inspector',
      label: 'Toggle Inspector Panel',
      group: 'Navigation',
      keywords: ['sidebar', 'right', 'panel', 'drawer'],
      shortcut: ']',
      run: () => actions.toggleInspector(),
    },
    {
      id: 'nav.settings',
      label: 'Open Settings & Workspace Profile',
      group: 'Navigation',
      keywords: ['preferences', 'config', 'bridge', 'profile', 'baud'],
      run: () => actions.openSettings(true),
    },
    {
      id: 'nav.shortcuts',
      label: 'Show Keyboard Shortcuts',
      group: 'Navigation',
      keywords: ['keys', 'hotkeys', 'help', 'cheat'],
      shortcut: '?',
      run: () => actions.openShortcutSheet(),
    },

    // Connection
    {
      id: 'conn.toggle',
      label: isConnectedLike ? 'Disconnect Serial' : 'Connect Serial',
      group: 'Connection',
      keywords: ['serial', 'port', 'usb', 'bridge', 'open', 'close'],
      run: () => {
        if (isConnectedLikeStatus(getState().status)) {
          actions.disconnect();
        } else {
          actions.connect();
        }
      },
    },
    {
      id: 'conn.source.usb',
      label: 'Switch Transport: Direct USB (Web Serial)',
      group: 'Connection',
      keywords: ['usb', 'webserial', 'direct', 'transport', 'source'],
      run: () => {
        actions.setSourceMode('usb');
        actions.selectTransportMode('usb');
        actions.pushToast({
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
        actions.setSourceMode('bridge');
        actions.selectTransportMode('bridge');
        actions.pushToast({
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
        actions.setBaudRate(rate);
        actions.setBaudMode('manual');
        if (getState().status === 'connected') {
          actions.reconnectWithBaud(rate);
          actions.pushToast({
            variant: 'info',
            title: `Reconnecting at ${rate.toLocaleString()} bps`,
            key: 'baud-change',
          });
        } else {
          actions.pushToast({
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
        if (getState().isRecording) {
          actions.stopRecording();
        } else {
          actions.startRecording();
        }
      },
    },
    {
      id: 'act.export_csv',
      label: 'Export Telemetry CSV',
      group: 'Actions',
      keywords: ['csv', 'download', 'save', 'export', 'data'],
      when: () => getState().logCount > 0,
      run: () => actions.exportCSV(),
    },
    {
      id: 'act.clear_console',
      label: 'Clear Console Logs',
      group: 'Actions',
      keywords: ['clear', 'console', 'terminal', 'wipe', 'logs'],
      shortcut: 'Mod+L',
      run: () => {
        actions.clearConsole();
        actions.pushToast({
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
      when: () => getState().activeTab === 'wireless',
      run: () => {
        const nowFrozen = actions.toggleRfFrozen();
        actions.pushToast({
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
      run: () => actions.openCodeGen(),
    },
    // P2: Direct 4-tab Web Flasher launchers
    {
      id: 'act.flash.prebuilt',
      label: 'Web Flasher: Prebuilt ESP Firmware',
      group: 'Actions',
      keywords: ['flash', 'flasher', 'esp32', 'esp8266', 'prebuilt', 'firmware'],
      run: () => actions.openWebFlasher('prebuilt'),
    },
    {
      id: 'act.flash.local',
      label: 'Web Flasher: Local .bin Image',
      group: 'Actions',
      keywords: ['flash', 'flasher', 'bin', 'local', 'upload', 'esp'],
      run: () => actions.openWebFlasher('local'),
    },
    {
      id: 'act.flash.micropython',
      label: 'Web Flasher: MicroPython Script',
      group: 'Actions',
      keywords: ['flash', 'flasher', 'micropython', 'mpy', 'python', 'repl', 'pico'],
      run: () => actions.openWebFlasher('micropython'),
    },
    {
      id: 'act.flash.avr',
      label: 'Web Flasher: Arduino AVR (.hex)',
      group: 'Actions',
      keywords: ['flash', 'flasher', 'avr', 'arduino', 'uno', 'nano', 'mega', 'hex', 'stk500'],
      run: () => actions.openWebFlasher('avr'),
    },
    // P4: Copy Safe Diagnostics
    {
      id: 'act.copy_diagnostics',
      label: 'Copy Diagnostics (Safe Bug Report)',
      group: 'Actions',
      keywords: ['diagnostics', 'debug', 'copy', 'version', 'support', 'issue', 'info'],
      run: async () => {
        const s = getState();
        const env = getEnv();
        const text = formatDiagnosticsText({
          appVersion: env.appVersion,
          transport: s.sourceMode,
          status: s.status,
          baudRate: s.baudRate,
          detectedChip: s.detectedChip,
          protocol: s.activeProtocol,
          themePref: s.themePref,
          resolvedTheme: s.resolvedTheme,
          uiFontScale: s.uiFontScale,
          userAgent: env.userAgent,
          platform: env.platform,
          webSerialSupported: env.webSerialSupported,
        });

        const copied = await actions.copyTextToClipboard(text);
        if (copied) {
          actions.pushToast({
            variant: 'ok',
            title: 'Diagnostics copied to clipboard',
            description: 'Redacted safe snapshot — zero tokens, credentials, or logs.',
            key: 'copy-diagnostics',
          });
        } else {
          actions.pushToast({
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
        actions.setThemePref(pref);
        actions.pushToast({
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
        actions.setUiFontScale(item.id);
        actions.pushToast({
          variant: 'info',
          title: `${item.label} (${item.hint})`,
          key: 'font-scale',
        });
      },
    })),
  ];
}
