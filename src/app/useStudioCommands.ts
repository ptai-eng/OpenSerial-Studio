import { useEffect, useRef } from 'react';
import type { FlashSourceTab } from '../features/flasher/WebFlasherModal';
import type { ConnectionStatus, TransportMode } from '../hooks/useWebSerial';
import { copyTextToClipboard } from '../lib/clipboard';
import { useCommandStore } from '../store/commandStore';
import { useRfStore } from '../store/rfStore';
import { pushToast } from '../store/toastStore';
import { useStudioStore } from '../store/useStudioStore';
import {
  buildStudioCommands,
  isConnectedLikeStatus,
  type StudioDiagnosticsEnv,
} from './studioCommandsBuilder';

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

function readBrowserDiagnosticsEnv(): StudioDiagnosticsEnv {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const platform =
    (nav as (Navigator & { userAgentData?: { platform?: string } }) | undefined)
      ?.userAgentData?.platform ??
    nav?.platform ??
    null;

  return {
    appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev',
    userAgent: nav?.userAgent ?? null,
    platform,
    webSerialSupported: Boolean(nav && 'serial' in nav),
  };
}

export function useStudioCommands(params: StudioCommandsParams): void {
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const isConnectedLike = isConnectedLikeStatus(params.status);
  const isRecording = params.isRecording;
  const isRfFrozen = useRfStore((s) => s.isFrozen);

  useEffect(() => {
    const commands = buildStudioCommands({
      isConnectedLike,
      isRecording,
      isRfFrozen,
      getState: () => {
        const s = useStudioStore.getState();
        const p = paramsRef.current;
        return {
          status: p.status,
          isRecording: p.isRecording,
          logCount: p.logCount,
          activeTab: s.activeTab,
          sourceMode: s.sourceMode,
          baudRate: s.baudRate,
          detectedChip: s.studioDevice?.board ?? s.usbDeviceLabel ?? null,
          activeProtocol: s.activeProtocol,
          themePref: s.themePref,
          resolvedTheme: s.resolvedTheme,
          uiFontScale: s.uiFontScale,
        };
      },
      getEnv: readBrowserDiagnosticsEnv,
      actions: {
        setActiveTab: (tab) => useStudioStore.getState().setActiveTab(tab),
        toggleInspector: () => useStudioStore.getState().toggleInspector(),
        openSettings: (open) => useStudioStore.getState().openSettings(open),
        openShortcutSheet: () => useCommandStore.getState().openShortcutSheet(),
        connect: () => paramsRef.current.onConnect(),
        disconnect: () => paramsRef.current.onDisconnect(),
        setSourceMode: (mode) => useStudioStore.getState().setSourceMode(mode),
        selectTransportMode: (mode) => paramsRef.current.onSelectTransportMode(mode),
        setBaudRate: (rate) => useStudioStore.getState().setBaudRate(rate),
        setBaudMode: (mode) => useStudioStore.getState().setBaudMode(mode),
        reconnectWithBaud: (rate) => paramsRef.current.onReconnectWithBaud(rate),
        startRecording: () => paramsRef.current.onStartRecording(),
        stopRecording: () => paramsRef.current.onStopRecording(),
        exportCSV: () => paramsRef.current.onExportCSV(),
        clearConsole: () => paramsRef.current.onClearConsole(),
        toggleRfFrozen: () => {
          useRfStore.getState().toggleFrozen();
          return useRfStore.getState().isFrozen;
        },
        openCodeGen: () => paramsRef.current.onOpenCodeGen(),
        openWebFlasher: (tab) => paramsRef.current.onOpenWebFlasher(tab),
        setThemePref: (pref) => useStudioStore.getState().setThemePref(pref),
        setUiFontScale: (scale) => useStudioStore.getState().setUiFontScale(scale),
        copyTextToClipboard,
        pushToast,
      },
    });

    useCommandStore.getState().setCommands(commands);
  }, [isConnectedLike, isRecording, isRfFrozen]);
}
