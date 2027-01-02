import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ConnectionStatus } from '../hooks/useWebSerial';
import {
  buildStudioHelloCommand,
  buildTabModeCommand,
  describePartialCapabilities,
  isRadioBreakerActiveForView,
  isTabSupportedByCaps,
  resolveDesiredStudioMode,
  shouldAutoProbeStudioFromBinaryPixels,
} from '../lib/studioSync';
import { useStudioStore } from '../store/useStudioStore';
import type { AppBannersModel, StudioSupportNotice } from './serialTypes';

export interface UseStudioAutoSyncParams {
  status: ConnectionStatus;
  sessionId: number;
  sendCommand: (line: string) => void;
}

export interface UseStudioAutoSyncResult {
  brownoutBanner: AppBannersModel['brownout'];
  studioSupport: StudioSupportNotice | null;
  radioBrownoutTripped: boolean;
  onBinaryStreamConfirmed: (pixelCount: number) => void;
  onBrownoutLine: () => void;
  resetSessionState: () => void;
  resetStudioSyncCursor: () => void;
  onDisconnected: () => void;
}

export function useStudioAutoSync({
  status,
  sessionId,
  sendCommand,
}: UseStudioAutoSyncParams): UseStudioAutoSyncResult {
  const activeTab = useStudioStore((s) => s.activeTab);
  const studioDevice = useStudioStore((s) => s.studioDevice);
  const studioModeOverride = useStudioStore((s) => s.studioModeOverride);
  const setStudioDevice = useStudioStore((s) => s.setStudioDevice);

  // Passive MCU brownout detector + Auto-Sync radio circuit breaker (ESP32 E BOD)
  const [brownoutCount, setBrownoutCount] = useState(0);
  const [brownoutDismissed, setBrownoutDismissed] = useState(false);
  const [radioBrownoutTripped, setRadioBrownoutTripped] = useState(false);
  const brownoutCountRef = useRef(0);

  const statusRef = useRef(status);
  statusRef.current = status;
  const sendCommandRef = useRef(sendCommand);
  sendCommandRef.current = sendCommand;

  const binaryPixelsForProbeRef = useRef<number>(0);
  const binaryStudioProbeAttemptsRef = useRef<number>(0);
  const binaryStudioLastProbeAtMsRef = useRef<number>(0);

  // Debounced All-in-One Auto-Sync Tab dispatcher (zero unsolicited TX before os_studio handshake)
  const lastSyncedStudioRef = useRef<{ key: string; atMs: number } | null>(null);
  const prevBlockedByBreakerRef = useRef(false);

  useEffect(() => {
    if (status !== 'connected' || !studioDevice) {
      prevBlockedByBreakerRef.current = false;
      return;
    }
    const blockedNow = isRadioBreakerActiveForView({
      radioBrownoutTripped,
      studioDevice,
      activeTab,
      studioModeOverride,
    });
    if (blockedNow) {
      if (!prevBlockedByBreakerRef.current) {
        setBrownoutDismissed(false);
      }
      prevBlockedByBreakerRef.current = true;
      return;
    }
    prevBlockedByBreakerRef.current = false;

    const desiredMode = resolveDesiredStudioMode(activeTab, studioModeOverride);
    if (!desiredMode) return;
    if (
      studioModeOverride === 'auto' &&
      !isTabSupportedByCaps(activeTab, studioDevice.caps).supported
    ) {
      return;
    }

    const syncKey = `${sessionId}:${studioDevice.board}:${desiredMode}`;
    if (studioDevice.mode === desiredMode) {
      lastSyncedStudioRef.current = { key: syncKey, atMs: Date.now() };
      return;
    }

    const lastSent = lastSyncedStudioRef.current;
    if (lastSent && lastSent.key === syncKey && Date.now() - lastSent.atMs < 800) {
      return;
    }

    const timer = setTimeout(() => {
      lastSyncedStudioRef.current = { key: syncKey, atMs: Date.now() };
      sendCommandRef.current(buildTabModeCommand(desiredMode));
    }, 150);

    return () => clearTimeout(timer);
  }, [activeTab, status, sessionId, studioDevice, studioModeOverride, radioBrownoutTripped]);

  const activeStudioSupport = useMemo<StudioSupportNotice | null>(() => {
    if (status !== 'connected' || !studioDevice) return null;
    const support = isTabSupportedByCaps(activeTab, studioDevice.caps);
    const partial = support.supported
      ? describePartialCapabilities(activeTab, studioDevice.caps)
      : null;
    if (support.supported && !partial) return null;
    return {
      board: studioDevice.board,
      supported: support.supported,
      reason: support.reason,
      partial,
      hasTelemetry: studioDevice.caps.includes('telemetry'),
    };
  }, [status, studioDevice, activeTab]);

  const onBinaryStreamConfirmed = useCallback((pixelCount: number) => {
    const studioState = useStudioStore.getState();
    binaryPixelsForProbeRef.current += pixelCount;

    // Break STUDIO_MODE_FRAMEBUFFER reconnect deadlock: firmware mutes periodic
    // 3s os_studio heartbeats while streaming binary pixels, so send up to 2x studio_hello
    // probes (600ms apart) once >=8 OpenSerial binary pixel packets confirm our protocol.
    const nowMs = Date.now();
    if (
      shouldAutoProbeStudioFromBinaryPixels({
        status: statusRef.current,
        hasStudioDevice: Boolean(studioState.studioDevice),
        studioModeOverride: studioState.studioModeOverride,
        probeAttempts: binaryStudioProbeAttemptsRef.current,
        lastProbeAtMs: binaryStudioLastProbeAtMsRef.current,
        nowMs,
        confirmedBinaryPixels: binaryPixelsForProbeRef.current,
      })
    ) {
      binaryStudioProbeAttemptsRef.current += 1;
      binaryStudioLastProbeAtMsRef.current = nowMs;
      sendCommandRef.current(buildStudioHelloCommand());
    }
  }, []);

  const onBrownoutLine = useCallback(() => {
    brownoutCountRef.current += 1;
    setBrownoutCount(brownoutCountRef.current);
    setBrownoutDismissed(false);
    setRadioBrownoutTripped(true);
  }, []);

  const resetSessionState = useCallback(() => {
    binaryPixelsForProbeRef.current = 0;
    binaryStudioProbeAttemptsRef.current = 0;
    binaryStudioLastProbeAtMsRef.current = 0;
    brownoutCountRef.current = 0;
    setBrownoutCount(0);
    setBrownoutDismissed(false);
    setRadioBrownoutTripped(false);
  }, []);

  const resetStudioSyncCursor = useCallback(() => {
    lastSyncedStudioRef.current = null;
  }, []);

  const onDisconnected = useCallback(() => {
    setStudioDevice(null);
    lastSyncedStudioRef.current = null;
  }, [setStudioDevice]);

  const handleRetryRadioFromBrownout = useCallback(() => {
    const targetMode = resolveDesiredStudioMode(activeTab, studioModeOverride);
    brownoutCountRef.current = 0;
    setBrownoutCount(0);
    setBrownoutDismissed(false);
    setRadioBrownoutTripped(false);
    if (studioDevice && targetMode) {
      lastSyncedStudioRef.current = {
        key: `${sessionId}:${studioDevice.board}:${targetMode}`,
        atMs: Date.now(),
      };
      sendCommandRef.current(buildTabModeCommand(targetMode));
    } else {
      lastSyncedStudioRef.current = null;
    }
  }, [activeTab, sessionId, studioDevice, studioModeOverride]);

  const handleDismissBrownout = useCallback(() => {
    setBrownoutDismissed(true);
  }, []);

  const brownoutBanner = useMemo<AppBannersModel['brownout']>(
    () => ({
      count: brownoutCount,
      dismissed: brownoutDismissed,
      radioTripped: radioBrownoutTripped,
      onRetryRadio: handleRetryRadioFromBrownout,
      onDismiss: handleDismissBrownout,
    }),
    [
      brownoutCount,
      brownoutDismissed,
      handleDismissBrownout,
      handleRetryRadioFromBrownout,
      radioBrownoutTripped,
    ],
  );

  return {
    brownoutBanner,
    studioSupport: activeStudioSupport,
    radioBrownoutTripped,
    onBinaryStreamConfirmed,
    onBrownoutLine,
    resetSessionState,
    resetStudioSyncCursor,
    onDisconnected,
  };
}
