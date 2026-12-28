import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Header } from './components/layout/Header';
import { AppBanners } from './components/shell/AppBanners';
import { TabRail } from './components/shell/TabRail';
import { StatusBar } from './components/shell/StatusBar';
import { TelemetryTab } from './features/telemetry/TelemetryTab';
import { Inspector } from './features/inspector/Inspector';
import type { CodegenPlatform } from './lib/codegen';
import { WebFlasherModal, type FlashSourceTab } from './features/flasher/WebFlasherModal';
import { CommandPalette } from './components/command/CommandPalette';
import { ShortcutSheet } from './components/command/ShortcutSheet';
import { Toaster } from './components/feedback/Toaster';
import {
  LazyChunkErrorBoundary,
  TabLoadingFallback,
} from './components/ui/LazyChunkErrorBoundary';
import { useStudioCommands } from './app/useStudioCommands';
import { useSerialDiagnostics } from './app/useSerialDiagnostics';
import { useSerialPipeline } from './app/useSerialPipeline';
import { useCommandStore } from './store/commandStore';
import { pushToast } from './store/toastStore';
import { useWebSerial } from './hooks/useWebSerial';
import { useDataLogger } from './hooks/useDataLogger';
import { useHotkeys } from './hooks/useHotkeys';
import { useThemeSync } from './hooks/useThemeSync';
import { useStudioStore, UI_FONT_SCALE_PX } from './store/useStudioStore';
import { serializeWorkspaceProfile, parseWorkspaceProfile } from './lib/workspace';
import { buildStudioHelloCommand } from './lib/studioSync';
import { cn } from './lib/utils';

const WirelessTab = lazy(() =>
  import('./features/wireless/WirelessTab').then((m) => ({ default: m.WirelessTab })),
);
const VirtualShieldTab = lazy(() =>
  import('./features/shield/VirtualShieldTab').then((m) => ({ default: m.VirtualShieldTab })),
);
const FramebufferTab = lazy(() =>
  import('./features/framebuffer/FramebufferTab').then((m) => ({ default: m.FramebufferTab })),
);
const ConsoleTab = lazy(() =>
  import('./features/console/ConsoleTab').then((m) => ({ default: m.ConsoleTab })),
);
const ControlsTab = lazy(() =>
  import('./features/controls/ControlsTab').then((m) => ({ default: m.ControlsTab })),
);
const CodeGeneratorModal = lazy(() =>
  import('./components/widgets/CodeGeneratorModal').then((m) => ({ default: m.CodeGeneratorModal })),
);
const SettingsModal = lazy(() =>
  import('./components/widgets/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);

function App() {
  useThemeSync();
  useHotkeys();

  const {
    status,
    transportMode,
    setTransportMode,
    setControlLinesMode: setWebSerialControlLinesMode,
    safeResetBoard,
    bridgeStatus,
    selectBridgePort,
    releaseBridgePort,
    refreshBridgePorts,
    connect,
    disconnect,
    acquirePortForFlash,
    releasePortFromFlash,
    reconnectWithBaud,
    autoDetectBaud,
    cancelAutoDetectBaud,
    isAutoScanning,
    autoScanProgress,
    rxFramingErrorCount,
    consumePendingReplayBytes,
    usbPortInfo,
    sessionId,
    registerCallbacks,
    readLoop,
    write,
    writeBytes,
    error,
    clearError,
  } = useWebSerial();

  const { isRecording, startRecording, stopRecording, clearLog, exportCSV, logData, logCount } =
    useDataLogger();

  // Zustand Studio Store Selectors & Actions
  const activeTab = useStudioStore((s) => s.activeTab);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const sourceMode = useStudioStore((s) => s.sourceMode);
  const setSourceMode = useStudioStore((s) => s.setSourceMode);
  const uiFontScale = useStudioStore((s) => s.uiFontScale);
  const setUiFontScale = useStudioStore((s) => s.setUiFontScale);
  const baudRate = useStudioStore((s) => s.baudRate);
  const setBaudRate = useStudioStore((s) => s.setBaudRate);
  const baudMode = useStudioStore((s) => s.baudMode);
  const setBaudMode = useStudioStore((s) => s.setBaudMode);
  const bufferSize = useStudioStore((s) => s.bufferSize);
  const setBufferSize = useStudioStore((s) => s.setBufferSize);
  const bufferMode = useStudioStore((s) => s.bufferMode);
  const setBufferMode = useStudioStore((s) => s.setBufferMode);
  const controlLinesMode = useStudioStore((s) => s.controlLinesMode);
  const setStoreControlLinesMode = useStudioStore((s) => s.setControlLinesMode);
  const bridgeWsUrl = useStudioStore((s) => s.bridgeWsUrl);
  const bridgeToken = useStudioStore((s) => s.bridgeToken);
  const setBridgeConfig = useStudioStore((s) => s.setBridgeConfig);
  const controls = useStudioStore((s) => s.controls);
  const setControls = useStudioStore((s) => s.setControls);
  const widgetPrefs = useStudioStore((s) => s.widgetPrefs);
  const setStoreStatus = useStudioStore((s) => s.setStatus);
  const setStoreError = useStudioStore((s) => s.setError);
  const setBridgeStatus = useStudioStore((s) => s.setBridgeStatus);
  const isCodeGenOpen = useStudioStore((s) => s.isCodeGenOpen);
  const openCodeGen = useStudioStore((s) => s.openCodeGen);
  const isFlasherOpen = useStudioStore((s) => s.isFlasherOpen);
  const openFlasher = useStudioStore((s) => s.openFlasher);
  const isSettingsOpen = useStudioStore((s) => s.isSettingsOpen);
  const openSettings = useStudioStore((s) => s.openSettings);

  const [flasherInitialTab, setFlasherInitialTab] = useState<FlashSourceTab>('prebuilt');
  const [codeGenPlatform, setCodeGenPlatform] = useState<CodegenPlatform | undefined>(undefined);

  const openCodeGenWithPlatform = useCallback(
    (platform?: CodegenPlatform) => {
      openFlasher(false);
      setCodeGenPlatform(platform);
      openCodeGen(true);
    },
    [openCodeGen, openFlasher],
  );

  const openWebFlasherModal = useCallback(
    (tab?: FlashSourceTab) => {
      openCodeGen(false);
      setCodeGenPlatform(undefined);
      setFlasherInitialTab(tab ?? 'prebuilt');
      openFlasher(true);
    },
    [openCodeGen, openFlasher],
  );

  const handleStartRecording = useCallback(() => {
    startRecording();
    pushToast({
      variant: 'info',
      title: 'Recording telemetry started',
      key: 'rec-status',
    });
  }, [startRecording]);

  const handleStopRecording = useCallback(() => {
    stopRecording();
    pushToast({
      variant: 'info',
      title: 'Recording stopped',
      description:
        logCount > 0 ? `${logCount.toLocaleString()} rows captured — ready to export CSV.` : undefined,
      key: 'rec-status',
    });
  }, [stopRecording, logCount]);

  const handleExportCSV = useCallback(() => {
    const exportedRows = exportCSV();
    if (exportedRows > 0) {
      pushToast({
        variant: 'ok',
        title: 'Telemetry CSV exported',
        description: `${exportedRows.toLocaleString()} ${exportedRows === 1 ? 'row' : 'rows'} saved.`,
        key: 'csv-export',
      });
    }
  }, [exportCSV]);

  const handleConnect = useCallback(() => {
    connect(baudRate, { wsUrl: bridgeWsUrl, wsToken: bridgeToken, controlLinesMode });
  }, [connect, baudRate, bridgeWsUrl, bridgeToken, controlLinesMode]);

  // Apply root typography scale (15px Compact / 17px Default / 18px Large)
  useEffect(() => {
    const px = UI_FONT_SCALE_PX[uiFontScale] ?? 17;
    document.documentElement.style.fontSize = `${px}px`;
  }, [uiFontScale]);

  // Keep transportMode synced with persisted sourceMode on mount / profile import
  useEffect(() => {
    setTransportMode(sourceMode === 'bridge' ? 'bridge' : 'usb');
  }, [sourceMode, setTransportMode]);

  // Keep USB control-lines policy synced with persisted store setting
  useEffect(() => {
    setWebSerialControlLinesMode(controlLinesMode);
  }, [controlLinesMode, setWebSerialControlLinesMode]);

  // Sync connection state with store
  useEffect(() => {
    setStoreStatus(status);
  }, [status, setStoreStatus]);

  useEffect(() => {
    setStoreError(error);
  }, [error, setStoreError]);

  useEffect(() => {
    setBridgeStatus(bridgeStatus);
  }, [bridgeStatus, setBridgeStatus]);

  const bridgeActivePort = sourceMode === 'bridge' ? (bridgeStatus?.activePort ?? null) : null;
  const sendLineRef = useRef<(line: string) => void>(() => {});
  const sendCommand = useCallback((line: string) => {
    sendLineRef.current(line);
  }, []);

  const diagnostics = useSerialDiagnostics({
    status,
    sessionId,
    sourceMode,
    transportMode,
    baudRate,
    controlLinesMode,
    usbPortInfo,
    bridgeStatus,
    rxFramingErrorCount,
    isAutoScanning,
    autoScanProgress,
    safeResetBoard,
    reconnectWithBaud,
    autoDetectBaud,
    cancelAutoDetectBaud,
    sendCommand,
  });

  const pipeline = useSerialPipeline({
    status,
    sessionId,
    sourceMode,
    transportMode,
    bridgeActivePort,
    bufferSize,
    bufferMode,
    isRecording,
    logData,
    clearLog,
    clearError,
    consumePendingReplayBytes,
    registerCallbacks,
    readLoop,
    write,
    writeBytes,
    sink: diagnostics.sink,
  });
  sendLineRef.current = pipeline.handleWrite;

  useStudioCommands({
    status,
    isRecording,
    logCount,
    onConnect: handleConnect,
    onDisconnect: disconnect,
    onSelectTransportMode: setTransportMode,
    onReconnectWithBaud: (rate) => {
      reconnectWithBaud(rate);
    },
    onStartRecording: handleStartRecording,
    onStopRecording: handleStopRecording,
    onExportCSV: handleExportCSV,
    onClearConsole: pipeline.handleClearConsole,
    onOpenCodeGen: () => openCodeGenWithPlatform(undefined),
    onOpenWebFlasher: openWebFlasherModal,
  });

  // Connection lifecycle toasts (skip initial mount)
  const prevToastStatusRef = useRef(status);
  useEffect(() => {
    const prev = prevToastStatusRef.current;
    prevToastStatusRef.current = status;
    if (prev === status) return;

    if (status === 'connected') {
      const target =
        sourceMode === 'bridge'
          ? bridgeStatus?.activePort || 'Local Bridge'
          : diagnostics.activeDeviceDesc.chipLabel || 'USB Serial';
      pushToast({
        variant: 'ok',
        title: 'Connected',
        description: `${target} @ ${baudRate.toLocaleString()} bps`,
        key: 'conn-status',
      });
    } else if (
      status === 'disconnected' &&
      (prev === 'connected' || prev === 'released_for_flash')
    ) {
      pushToast({
        variant: 'info',
        title: 'Disconnected',
        description: 'Serial session closed.',
        key: 'conn-status',
      });
    } else if (status === 'error' && error) {
      pushToast({
        variant: 'error',
        title: 'Connection error',
        description: error,
        key: 'conn-error',
      });
    }
  }, [
    status,
    sourceMode,
    bridgeStatus?.activePort,
    diagnostics.activeDeviceDesc.chipLabel,
    baudRate,
    error,
  ]);

  const sourceModeRef = useRef(sourceMode);
  sourceModeRef.current = sourceMode;
  const baudRateRef = useRef(baudRate);
  baudRateRef.current = baudRate;

  const reconnectUsbForFlash = useCallback(
    async (targetBaud = baudRateRef.current): Promise<boolean> => {
      if (sourceModeRef.current !== 'usb') return false;
      setTransportMode('usb');
      return await connect(targetBaud);
    },
    [connect, setTransportMode],
  );

  const flasherSession = useMemo(
    () => ({
      status,
      sourceMode,
      baudRate,
      usbPortInfo,
      bridgeActivePort:
        typeof bridgeStatus?.activePort === 'string' ? bridgeStatus.activePort : null,
      acquirePortForFlash,
      releasePortFromFlash,
      releaseBridgePort,
      reconnectUsb: reconnectUsbForFlash,
      writeRedactedUsb: pipeline.writeRedactedUsb,
    }),
    [
      status,
      sourceMode,
      baudRate,
      usbPortInfo,
      bridgeStatus?.activePort,
      acquirePortForFlash,
      releasePortFromFlash,
      releaseBridgePort,
      reconnectUsbForFlash,
      pipeline.writeRedactedUsb,
    ],
  );

  const handleExportProfile = () => {
    const json = serializeWorkspaceProfile({
      baudRate,
      baudMode,
      bufferSize,
      bufferMode,
      controlLinesMode,
      sourceMode,
      controls,
      widgetPrefs,
      activeTab,
      inspectorOpen: useStudioStore.getState().inspectorOpen,
    });
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openserial_profile_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportProfile = (rawJson: string): boolean => {
    const profile = parseWorkspaceProfile(rawJson);
    if (!profile) return false;
    setBaudRate(profile.baudRate);
    if (profile.baudMode) setBaudMode(profile.baudMode);
    if (profile.bufferSize) setBufferSize(profile.bufferSize);
    if (profile.bufferMode) setBufferMode(profile.bufferMode);
    if (profile.controlLinesMode) {
      setStoreControlLinesMode(profile.controlLinesMode);
      setWebSerialControlLinesMode(profile.controlLinesMode);
    }
    if (profile.sourceMode) setSourceMode(profile.sourceMode);
    setControls(profile.controls);
    if (profile.activeTab) setActiveTab(profile.activeTab);
    return true;
  };

  const isHardwareConnected =
    status === 'connected' && (sourceMode === 'usb' || Boolean(bridgeStatus?.activePort));

  // Synchronous latches: lazy tabs stay mounted behind hidden + inert after 1st visit;
  // lazy modals stay mounted after 1st open to preserve selected platform/section state.
  const visitedTabsRef = useRef<Set<typeof activeTab>>(new Set([activeTab]));
  visitedTabsRef.current.add(activeTab);
  const visitedTabs = visitedTabsRef.current;

  const hasOpenedCodeGenRef = useRef(false);
  if (isCodeGenOpen) hasOpenedCodeGenRef.current = true;
  const hasOpenedSettingsRef = useRef(false);
  if (isSettingsOpen) hasOpenedSettingsRef.current = true;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-bg text-fg font-sans selection:bg-accent-dim selection:text-accent-fg">
      {/* 1. Header (56px) */}
      <Header
        status={status}
        transportMode={transportMode}
        onSelectTransportMode={setTransportMode}
        bridgeStatus={bridgeStatus}
        onSelectBridgePort={(port) => selectBridgePort(port, baudRate)}
        onReleaseBridgePort={releaseBridgePort}
        onRefreshBridgePorts={refreshBridgePorts}
        onConnect={handleConnect}
        onDisconnect={disconnect}
        onOpenCodeGen={() => openCodeGenWithPlatform(undefined)}
        onOpenWebFlasher={() => openWebFlasherModal('prebuilt')}
        onOpenSettings={() => openSettings(true)}
        onOpenCommandPalette={() => useCommandStore.getState().openPalette()}
        isRecording={isRecording}
        onStartRecording={handleStartRecording}
        onStopRecording={handleStopRecording}
        onExportCSV={handleExportCSV}
        logCount={logCount}
      />

      {/* 2. Sub-Header Tab Rail (44px) */}
      <TabRail onProbeStudio={() => pipeline.handleWrite(buildStudioHelloCommand())} />

      {/* Stacked Non-Blocking Status, Safety & Update Banners */}
      <AppBanners
        model={diagnostics.bannerModel}
        status={status}
        error={error}
        isRecording={isRecording}
        logCount={logCount}
        onClearError={clearError}
        onStopRecording={stopRecording}
        onDisconnect={disconnect}
        onSwitchToBridge={() => {
          setSourceMode('bridge');
          setTransportMode('bridge');
        }}
        onOpenWebFlasher={() => openWebFlasherModal('prebuilt')}
        onOpenSettings={() => openSettings(true)}
      />

      {/* 3. Main Workspace & Collapsible Inspector */}
      <div className="flex-1 flex overflow-hidden relative">
        <main className="flex-1 overflow-hidden relative flex flex-col bg-bg">
          {/* Tab 1: Telemetry */}
          <div
            className={cn('h-full w-full', activeTab !== 'telemetry' && 'hidden')}
            inert={activeTab !== 'telemetry' ? true : undefined}
          >
            <TelemetryTab
              isActive={activeTab === 'telemetry'}
              onClearDashboard={pipeline.handleClearDashboard}
              onOpenCodeGen={() => openCodeGen(true)}
              canAutoScanBaud={diagnostics.canAutoScanBaud}
              isScanningBaud={isAutoScanning}
              onAutoScanBaud={diagnostics.handleAutoScanBaud}
            />
          </div>

          {/* Tab 2: Wireless & RF */}
          <div
            className={cn('h-full w-full', activeTab !== 'wireless' && 'hidden')}
            inert={activeTab !== 'wireless' ? true : undefined}
          >
            {visitedTabs.has('wireless') && (
              <LazyChunkErrorBoundary label="Wireless & RF">
                <Suspense fallback={<TabLoadingFallback label="Loading Wireless & RF..." />}>
                  <WirelessTab
                    isActive={activeTab === 'wireless'}
                    isConnected={isHardwareConnected}
                    sourceMode={sourceMode}
                    radioBrownoutTripped={diagnostics.radioBrownoutTripped}
                    onSend={pipeline.handleWrite}
                    onWriteRedactedUsb={pipeline.writeRedactedUsb}
                    onOpenCodeGen={openCodeGenWithPlatform}
                  />
                </Suspense>
              </LazyChunkErrorBoundary>
            )}
          </div>

          {/* Tab 3: Virtual Shield */}
          <div
            className={cn('h-full w-full', activeTab !== 'shield' && 'hidden')}
            inert={activeTab !== 'shield' ? true : undefined}
          >
            {visitedTabs.has('shield') && (
              <LazyChunkErrorBoundary label="Virtual Shield">
                <Suspense fallback={<TabLoadingFallback label="Loading Virtual Shield..." />}>
                  <VirtualShieldTab
                    isActive={activeTab === 'shield'}
                    isConnected={isHardwareConnected}
                    onSendButton={pipeline.handleSendShieldButton}
                    onScheduleSensors={pipeline.handleScheduleShieldSensors}
                    onFlushSensorsNow={pipeline.handleFlushShieldSensorsNow}
                    onOpenCodeGen={openCodeGenWithPlatform}
                  />
                </Suspense>
              </LazyChunkErrorBoundary>
            )}
          </div>

          {/* Tab 4: Framebuffer */}
          <div
            className={cn('h-full w-full', activeTab !== 'framebuffer' && 'hidden')}
            inert={activeTab !== 'framebuffer' ? true : undefined}
          >
            {visitedTabs.has('framebuffer') && (
              <LazyChunkErrorBoundary label="Framebuffer">
                <Suspense fallback={<TabLoadingFallback label="Loading Framebuffer..." />}>
                  <FramebufferTab
                    incomingPixels={pipeline.incomingPixelsBatch}
                    isActive={activeTab === 'framebuffer'}
                    hasPixels={pipeline.hasPixels}
                    onClear={pipeline.handleClearCanvas}
                    onOpenCodeGen={() => openCodeGen(true)}
                  />
                </Suspense>
              </LazyChunkErrorBoundary>
            )}
          </div>

          {/* Tab 5: Console */}
          <div
            className={cn('h-full w-full', activeTab !== 'console' && 'hidden')}
            inert={activeTab !== 'console' ? true : undefined}
          >
            {visitedTabs.has('console') && (
              <LazyChunkErrorBoundary label="Console & Sniffer">
                <Suspense fallback={<TabLoadingFallback label="Loading Console..." />}>
                  <ConsoleTab
                    logs={pipeline.logs}
                    isActive={activeTab === 'console'}
                    onClear={pipeline.handleClearConsole}
                    onSend={pipeline.handleWrite}
                    onSendBytes={pipeline.handleWriteBytes}
                  />
                </Suspense>
              </LazyChunkErrorBoundary>
            )}
          </div>

          {/* Tab 6: Controls */}
          <div
            className={cn('h-full w-full', activeTab !== 'controls' && 'hidden')}
            inert={activeTab !== 'controls' ? true : undefined}
          >
            {visitedTabs.has('controls') && (
              <LazyChunkErrorBoundary label="Control Panel">
                <Suspense fallback={<TabLoadingFallback label="Loading Controls..." />}>
                  <ControlsTab isActive={activeTab === 'controls'} onSend={pipeline.handleWrite} />
                </Suspense>
              </LazyChunkErrorBoundary>
            )}
          </div>
        </main>

        {/* Right Collapsible Inspector Panel */}
        <Inspector onSend={pipeline.handleWrite} />
      </div>

      {/* 4. Bottom Status Bar (28px) */}
      <StatusBar />

      {/* Modals */}
      {hasOpenedCodeGenRef.current && (
        <LazyChunkErrorBoundary label="Code Generator">
          <Suspense fallback={null}>
            <CodeGeneratorModal
              isOpen={isCodeGenOpen}
              onClose={() => {
                openCodeGen(false);
                setCodeGenPlatform(undefined);
              }}
              widgetKeys={Array.from(useStudioStore.getState().widgets.keys())}
              controls={controls}
              initialPlatform={codeGenPlatform}
              onOpenWebFlasher={openWebFlasherModal}
            />
          </Suspense>
        </LazyChunkErrorBoundary>
      )}

      <WebFlasherModal
        isOpen={isFlasherOpen}
        onClose={() => openFlasher(false)}
        flasherSession={flasherSession}
        initialSourceTab={flasherInitialTab}
        onOpenCodeTab={openCodeGenWithPlatform}
      />
      {hasOpenedSettingsRef.current && (
        <LazyChunkErrorBoundary label="Settings">
          <Suspense fallback={null}>
            <SettingsModal
              isOpen={isSettingsOpen}
              onClose={() => openSettings(false)}
              isConnected={isHardwareConnected}
              canAutoScanBaud={diagnostics.canAutoScanBaud}
              isScanningBaud={isAutoScanning}
              onAutoScanBaud={diagnostics.handleAutoScanBaud}
              currentBaudRate={baudRate}
              onSaveBaudRate={(rate) => {
                setBaudRate(rate);
                setBaudMode('manual');
              }}
              onReconnectWithBaud={(rate) => {
                reconnectWithBaud(rate);
              }}
              onReconnectWithSettings={(rate, nextControlLinesMode) => {
                setWebSerialControlLinesMode(nextControlLinesMode);
                reconnectWithBaud(rate, { controlLinesMode: nextControlLinesMode });
              }}
              currentControlLinesMode={controlLinesMode}
              onSaveControlLinesMode={(mode) => {
                setStoreControlLinesMode(mode);
                setWebSerialControlLinesMode(mode);
              }}
              currentBufferSize={bufferSize}
              currentBufferMode={bufferMode}
              onSaveBufferConfig={(size, mode) => {
                setBufferMode(mode);
                if (mode === 'manual') {
                  setBufferSize(size);
                }
              }}
              currentUiFontScale={uiFontScale}
              onChangeUiFontScale={setUiFontScale}
              currentBridgeWsUrl={bridgeWsUrl}
              currentBridgeToken={bridgeToken}
              onSaveBridgeConfig={setBridgeConfig}
              onExportProfile={handleExportProfile}
              onImportProfile={handleImportProfile}
            />
          </Suspense>
        </LazyChunkErrorBoundary>
      )}
      <CommandPalette />
      <ShortcutSheet />
      <Toaster />
    </div>
  );
}

export default App;
