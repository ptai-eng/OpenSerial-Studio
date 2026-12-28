import { useCallback, useEffect, useRef, useState } from 'react';
import type { TerminalLogEntry } from '../components/widgets/TerminalLog';
import type {
  ConnectionStatus,
  SerialDataCallback,
  SerialRawCallback,
  TransportMode,
} from '../hooks/useWebSerial';
import {
  AUTO_N_DEBOUNCE_MS,
  isBrownoutLogLine,
  stepAutoBufferTracker,
  type AutoBufferTracker,
} from '../lib/autoSerial';
import { executeRedactedUsbWrite } from '../lib/firmwareManifest';
import {
  extractPixelsFromJson,
  RESOLUTION_PRESETS,
  StatefulBinaryDemuxer,
  type PixelData,
} from '../lib/framebuffer';
import {
  extractWidgetsFromBatch,
  parseSerialPayloadDetailed,
  type ParsedTelemetryFrame,
} from '../lib/parser';
import { parseRfEvent, type RfEvent } from '../lib/rf';
import { parseRfBenchEvent, type RfBenchEvent } from '../lib/rfBench';
import {
  hasStudioBoardChanged,
  parseStudioAnnouncement,
  stepSessionResetTracker,
} from '../lib/studioSync';
import {
  buildShieldSensorsCommand,
  parseVirtualShieldEvent,
  ShieldTxScheduler,
  type SensorEncodingMode,
  type ShieldSensorValues,
  type VirtualShieldPatch,
} from '../lib/virtualShield';
import {
  DEFAULT_BUFFER_SIZE,
  VALID_BUFFER_SIZES,
  type AutoOrManual,
  type ValidBufferSize,
} from '../lib/workspace';
import { framebufferStore } from '../store/framebufferStore';
import { useRfBenchStore } from '../store/rfBenchStore';
import { useRfStore } from '../store/rfStore';
import { useStudioStore, type SourceMode } from '../store/useStudioStore';
import { useVirtualShieldStore } from '../store/virtualShieldStore';
import type { SerialPipelineDiagnosticsSink } from './serialTypes';

export interface UseSerialPipelineParams {
  status: ConnectionStatus;
  sessionId: number;
  sourceMode: SourceMode;
  transportMode: TransportMode;
  bridgeActivePort: string | null;
  bufferSize: number;
  bufferMode: AutoOrManual;
  isRecording: boolean;
  logData: (values: Record<string, unknown>) => void;
  clearLog: () => void;
  clearError: () => void;
  consumePendingReplayBytes: () => number;
  registerCallbacks: (onData?: SerialDataCallback, onRawData?: SerialRawCallback) => void;
  readLoop: () => Promise<void>;
  write: (data: string) => Promise<boolean>;
  writeBytes: (bytes: Uint8Array) => Promise<boolean>;
  sink: SerialPipelineDiagnosticsSink;
}

export interface UseSerialPipelineResult {
  logs: TerminalLogEntry[];
  incomingPixelsBatch: PixelData[];
  hasPixels: boolean;
  handleClearConsole: () => void;
  handleClearDashboard: () => void;
  handleClearCanvas: () => void;
  handleWrite: (data: string) => void;
  handleWriteBytes: (bytes: Uint8Array, displayHex: string) => void;
  writeRedactedUsb: (
    wireLine: string,
    redactedDisplay: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  handleSendShieldButton: (line: string) => void;
  handleScheduleShieldSensors: (
    sensors: ShieldSensorValues,
    mode: SensorEncodingMode,
    rateHz: number,
  ) => void;
  handleFlushShieldSensorsNow: (
    sensors: ShieldSensorValues,
    mode: SensorEncodingMode,
  ) => void;
}

export function useSerialPipeline({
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
  sink,
}: UseSerialPipelineParams): UseSerialPipelineResult {
  const setActiveProtocol = useStudioStore((s) => s.setActiveProtocol);
  const setWidgets = useStudioStore((s) => s.setWidgets);
  const setBufferSizeAuto = useStudioStore((s) => s.setBufferSizeAuto);
  const pushLog = useStudioStore((s) => s.pushLog);
  const clearLogs = useStudioStore((s) => s.clearLogs);
  const markNewPixels = useStudioStore((s) => s.markNewPixels);
  const markNewShield = useStudioStore((s) => s.markNewShield);
  const setStudioDevice = useStudioStore((s) => s.setStudioDevice);
  const setStudioModeOverride = useStudioStore((s) => s.setStudioModeOverride);

  // Live mirrors so session effects and 50ms/500ms intervals never capture stale values
  const isRecordingRef = useRef(isRecording);
  isRecordingRef.current = isRecording;
  const statusRef = useRef(status);
  statusRef.current = status;
  const sourceModeRef = useRef(sourceMode);
  sourceModeRef.current = sourceMode;
  const transportModeRef = useRef(transportMode);
  transportModeRef.current = transportMode;
  const bufferSizeRef = useRef<number>(bufferSize);
  bufferSizeRef.current = bufferSize;
  const bufferModeRef = useRef(bufferMode);
  bufferModeRef.current = bufferMode;
  const clearLogRef = useRef(clearLog);
  clearLogRef.current = clearLog;
  const clearErrorRef = useRef(clearError);
  clearErrorRef.current = clearError;
  const sinkRef = useRef(sink);
  sinkRef.current = sink;

  const prevConnectedSessionRef = useRef<number | null>(null);
  const prevBridgePortRef = useRef<string | null>(null);
  const lastAnnouncedBoardRef = useRef<string | null>(null);

  // Fast Buffering Queues between 50ms UI frames
  const logsBuffer = useRef<TerminalLogEntry[]>([]);
  const payloadQueueRef = useRef<ParsedTelemetryFrame[]>([]);
  const telemetryTimestampsRef = useRef<number[]>([]);
  const latestRawChunkRef = useRef<Uint8Array | null>(null);
  const binaryDemuxerRef = useRef<StatefulBinaryDemuxer>(new StatefulBinaryDemuxer());
  const incomingPixelsBufferRef = useRef<PixelData[]>([]);
  const rfEventsBufferRef = useRef<RfEvent[]>([]);
  const rfBenchEventsBufferRef = useRef<RfBenchEvent[]>([]);
  const shieldEventsBufferRef = useRef<VirtualShieldPatch[]>([]);
  const handleWriteRef = useRef<(data: string) => void>(() => {});
  const shieldTxSchedulerRef = useRef<ShieldTxScheduler>(
    new ShieldTxScheduler((line) => {
      handleWriteRef.current(line);
      useVirtualShieldStore.getState().recordTx(line);
    }),
  );

  const [incomingPixelsBatch, setIncomingPixelsBatch] = useState<PixelData[]>([]);
  const [hasPixels, setHasPixels] = useState(false);
  const [logs, setLogs] = useState<TerminalLogEntry[]>([]);

  useEffect(() => {
    const scheduler = shieldTxSchedulerRef.current;
    return () => {
      scheduler.dispose();
    };
  }, []);

  const toValidBufferSize = useCallback(
    (n: number): ValidBufferSize =>
      VALID_BUFFER_SIZES.includes(n as ValidBufferSize)
        ? (n as ValidBufferSize)
        : DEFAULT_BUFFER_SIZE,
    [],
  );

  const autoBufferTrackerRef = useRef<AutoBufferTracker>({
    activeN: toValidBufferSize(bufferSize),
    pendingN: null,
    pendingSinceMs: null,
  });

  const clearTelemetryAndLogs = useCallback(
    (clearRecorder: boolean) => {
      setWidgets(() => new Map());
      setActiveProtocol(null);
      payloadQueueRef.current = [];
      telemetryTimestampsRef.current = [];
      autoBufferTrackerRef.current = {
        activeN: toValidBufferSize(bufferSizeRef.current),
        pendingN: null,
        pendingSinceMs: null,
      };
      logsBuffer.current = [];
      setLogs([]);
      clearLogs();
      useStudioStore.getState().rateMeter.reset();
      if (clearRecorder) {
        clearLogRef.current();
      }
    },
    [setWidgets, setActiveProtocol, clearLogs, toValidBufferSize],
  );

  const resetLiveDeviceData = useCallback(() => {
    clearTelemetryAndLogs(!isRecordingRef.current);
    framebufferStore.clear();
    framebufferStore.resetStudioResolutionAuto();
    incomingPixelsBufferRef.current = [];
    binaryDemuxerRef.current = new StatefulBinaryDemuxer();
    latestRawChunkRef.current = null;
    setIncomingPixelsBatch([]);
    setHasPixels(false);
    rfEventsBufferRef.current = [];
    rfBenchEventsBufferRef.current = [];
    useRfStore.getState().clearRf({ resetViewMode: true });
    useRfBenchStore.getState().clearWifiAll();
    useRfBenchStore.getState().clearBleBench();
    shieldEventsBufferRef.current = [];
    shieldTxSchedulerRef.current.cancelPending();
    useVirtualShieldStore.getState().resetOutputState();
    useVirtualShieldStore.getState().setSensorAutoStream(false);
    useVirtualShieldStore.getState().silenceBuzzer();
    const studio = useStudioStore.getState();
    studio.markNewPixels(false);
    studio.markNewRf(false);
    studio.markNewShield(false);
    setStudioDevice(null);
    setStudioModeOverride('auto');
    sinkRef.current.resetStudioSyncCursor();
    lastAnnouncedBoardRef.current = null;
    sinkRef.current.resetSessionState();
    clearErrorRef.current();
  }, [clearTelemetryAndLogs, setStudioDevice, setStudioModeOverride]);

  // Session transition & disconnect reset effect (unconditional diagnostics reset first)
  useEffect(() => {
    sinkRef.current.resetSessionState();

    const transition = stepSessionResetTracker(
      {
        prevSessionId: prevConnectedSessionRef.current,
        prevBridgePort: prevBridgePortRef.current,
      },
      {
        status,
        sessionId,
        bridgeActivePort,
      },
    );
    prevConnectedSessionRef.current = transition.next.prevSessionId;
    prevBridgePortRef.current = transition.next.prevBridgePort;

    if (status === 'connected') {
      sinkRef.current.onConnected(Date.now());
      if (transition.shouldReset) {
        resetLiveDeviceData();
      }
      consumePendingReplayBytes();
    } else if (status === 'disconnected') {
      sinkRef.current.onDisconnected();
      useStudioStore.getState().rateMeter.reset();
      framebufferStore.resetStudioResolutionAuto();
      shieldTxSchedulerRef.current.cancelPending();
      useVirtualShieldStore.getState().setSensorAutoStream(false);
      useVirtualShieldStore.getState().silenceBuzzer();
    }
  }, [
    status,
    sessionId,
    bridgeActivePort,
    resetLiveDeviceData,
    consumePendingReplayBytes,
  ]);

  const handleRawChunk = useCallback(
    (chunk: Uint8Array) => {
      if (chunk.length > 0) {
        sinkRef.current.onRxBytes(chunk.length);
      }
      latestRawChunkRef.current = chunk;
      const { pixels } = binaryDemuxerRef.current.push(chunk);
      if (pixels.length > 0) {
        const studioState = useStudioStore.getState();
        studioState.rateMeter.record(0, pixels.length * 8);
        incomingPixelsBufferRef.current.push(...pixels);
        framebufferStore.putPixels(pixels);
        setHasPixels(true);
        markNewPixels(true);
        sinkRef.current.onBinaryStreamConfirmed(pixels.length);
      }

      sinkRef.current.onRawChunkForBaud(chunk);
    },
    [markNewPixels],
  );

  const handleData = useCallback(
    (data: string, sampleTimestamp?: number, rawBytes?: Uint8Array, isMcpTx = false) => {
      const entry: TerminalLogEntry = {
        text: data,
        isTx: isMcpTx,
        isMcpTx,
        rawBytes,
      };
      logsBuffer.current.push(entry);
      pushLog(entry);

      if (!isMcpTx) {
        if (isBrownoutLogLine(data)) {
          sinkRef.current.onBrownoutLine();
          return;
        }
        // Check RF envelopes first so RF lines avoid double JSON.parse and never pollute Tab 1
        const rfEvent = parseRfEvent(data);
        if (rfEvent) {
          rfEventsBufferRef.current.push(rfEvent);
          if (rfEventsBufferRef.current.length > 1024) {
            rfEventsBufferRef.current = rfEventsBufferRef.current.slice(-512);
          }
          sinkRef.current.onReadableTraffic();
          return;
        }

        const rfBenchEvent = parseRfBenchEvent(data);
        if (rfBenchEvent) {
          rfBenchEventsBufferRef.current.push(rfBenchEvent);
          if (rfBenchEventsBufferRef.current.length > 512) {
            rfBenchEventsBufferRef.current = rfBenchEventsBufferRef.current.slice(-256);
          }
          sinkRef.current.onReadableTraffic();
          return;
        }

        const studioAnnouncement = parseStudioAnnouncement(data);
        if (studioAnnouncement) {
          if (hasStudioBoardChanged(lastAnnouncedBoardRef.current, studioAnnouncement.board)) {
            resetLiveDeviceData();
            logsBuffer.current.push(entry);
            pushLog(entry);
          }
          lastAnnouncedBoardRef.current = studioAnnouncement.board;
          useStudioStore.getState().setStudioDevice(studioAnnouncement);
          if (studioAnnouncement.caps.includes('framebuffer')) {
            framebufferStore.applyStudioResolutionPreset(RESOLUTION_PRESETS[1]);
          }
          sinkRef.current.onReadableTraffic();
          return;
        }

        const vsPatch = parseVirtualShieldEvent(data);
        if (vsPatch) {
          shieldEventsBufferRef.current.push(vsPatch);
          if (shieldEventsBufferRef.current.length > 512) {
            shieldEventsBufferRef.current = shieldEventsBufferRef.current.slice(-256);
          }
          sinkRef.current.onReadableTraffic();
          return;
        }

        if (data.startsWith('{') && data.endsWith('}')) {
          try {
            const parsedObj = JSON.parse(data);
            const pxs = extractPixelsFromJson(parsedObj);
            if (pxs.length > 0) {
              incomingPixelsBufferRef.current.push(...pxs);
              framebufferStore.putPixels(pxs);
              setHasPixels(true);
              markNewPixels(true);
            }
          } catch {
            // Ignore parse errors
          }
        }

        const nowTs = sampleTimestamp ?? Date.now();
        const frame = parseSerialPayloadDetailed(data, nowTs);
        if (frame) {
          payloadQueueRef.current.push(frame);
          if (payloadQueueRef.current.length > 512) {
            payloadQueueRef.current = payloadQueueRef.current.slice(-256);
          }
          telemetryTimestampsRef.current.push(Date.now());
          if (telemetryTimestampsRef.current.length > 2048) {
            telemetryTimestampsRef.current = telemetryTimestampsRef.current.slice(-1024);
          }
          sinkRef.current.onReadableTraffic();
          logData(frame.values);
        }
      }
    },
    [logData, pushLog, markNewPixels, resetLiveDeviceData],
  );

  useEffect(() => {
    autoBufferTrackerRef.current = {
      activeN: toValidBufferSize(bufferSize),
      pendingN: null,
      pendingSinceMs: null,
    };
  }, [bufferSize, bufferMode, toValidBufferSize]);

  // Auto FFT Window Size N (hysteresis ±15% + 3s stability window)
  useEffect(() => {
    const interval = setInterval(() => {
      if (bufferModeRef.current !== 'auto' || statusRef.current !== 'connected') {
        return;
      }
      const now = Date.now();
      const cutoff = now - 2000;
      const times = telemetryTimestampsRef.current;
      let firstValidIdx = 0;
      while (firstValidIdx < times.length && times[firstValidIdx] < cutoff) {
        firstValidIdx++;
      }
      if (firstValidIdx > 0) {
        times.splice(0, firstValidIdx);
      }
      if (times.length < 2) {
        return;
      }
      const spanSec = (times[times.length - 1] - times[0]) / 1000;
      if (spanSec < 0.25) {
        return;
      }
      const fsHz = (times.length - 1) / spanSec;
      const next = stepAutoBufferTracker(
        autoBufferTrackerRef.current,
        fsHz,
        now,
        AUTO_N_DEBOUNCE_MS,
      );
      const changed = next.activeN !== autoBufferTrackerRef.current.activeN;
      autoBufferTrackerRef.current = next;
      if (changed) {
        setBufferSizeAuto(next.activeN);
      }
    }, 500);
    return () => clearInterval(interval);
  }, [setBufferSizeAuto]);

  // UI Refresh Loop (20 FPS = 50ms)
  useEffect(() => {
    const interval = setInterval(() => {
      if (logsBuffer.current.length > 0) {
        const incomingLogs = logsBuffer.current;
        logsBuffer.current = [];
        setLogs((prev) => [...prev, ...incomingLogs].slice(-500));
      }
      if (payloadQueueRef.current.length > 0) {
        const batch = payloadQueueRef.current;
        payloadQueueRef.current = [];
        const lastProto = batch[batch.length - 1].protocol;
        setActiveProtocol(lastProto);
        setWidgets((currentWidgets) =>
          extractWidgetsFromBatch(batch, currentWidgets, bufferSizeRef.current),
        );
      }
      if (incomingPixelsBufferRef.current.length > 0) {
        const drained = incomingPixelsBufferRef.current;
        incomingPixelsBufferRef.current = [];
        setIncomingPixelsBatch(drained);
      }
      if (rfEventsBufferRef.current.length > 0) {
        const rfBatch = rfEventsBufferRef.current;
        rfEventsBufferRef.current = [];
        useRfStore.getState().ingestBatch(rfBatch, Date.now());
        if (useStudioStore.getState().activeTab !== 'wireless') {
          useStudioStore.getState().markNewRf(true);
        }
      }
      if (rfBenchEventsBufferRef.current.length > 0) {
        const benchBatch = rfBenchEventsBufferRef.current;
        rfBenchEventsBufferRef.current = [];
        useRfBenchStore.getState().ingestWifiEvents(benchBatch, Date.now());
        if (useStudioStore.getState().activeTab !== 'wireless') {
          useStudioStore.getState().markNewRf(true);
        }
      }
      if (shieldEventsBufferRef.current.length > 0) {
        const vsBatch = shieldEventsBufferRef.current;
        shieldEventsBufferRef.current = [];
        useVirtualShieldStore.getState().ingestBatch(vsBatch, Date.now());
        if (useStudioStore.getState().activeTab !== 'shield') {
          markNewShield(true);
        }
      }
    }, 50);
    return () => clearInterval(interval);
  }, [setActiveProtocol, setWidgets, markNewShield]);

  // Keep stream callbacks fresh via refs without re-entering readLoop
  useEffect(() => {
    registerCallbacks(
      (line, isMcpTx, rawBytes) =>
        handleData(line, undefined, rawBytes ?? (latestRawChunkRef.current ?? undefined), isMcpTx),
      (chunk) => handleRawChunk(chunk),
    );
  }, [registerCallbacks, handleData, handleRawChunk]);

  useEffect(() => {
    if (status === 'connected') {
      readLoop();
    }
  }, [status, sessionId, readLoop]);

  const handleClearConsole = useCallback(() => {
    logsBuffer.current = [];
    setLogs([]);
    clearLogs();
  }, [clearLogs]);

  const handleClearDashboard = useCallback(() => {
    clearTelemetryAndLogs(true);
  }, [clearTelemetryAndLogs]);

  const handleClearCanvas = useCallback(() => {
    framebufferStore.clear();
    setIncomingPixelsBatch([]);
    setHasPixels(false);
  }, []);

  const handleWrite = useCallback(
    (data: string) => {
      const cleanEcho = data.replace(/\r?\n$/, '');
      const entry: TerminalLogEntry = {
        text: `> ${cleanEcho}`,
        isTx: true,
        rawBytes: new TextEncoder().encode(data),
      };
      logsBuffer.current.push(entry);
      pushLog(entry);
      write(data);
    },
    [pushLog, write],
  );
  handleWriteRef.current = handleWrite;

  const handleWriteBytes = useCallback(
    (bytes: Uint8Array, displayHex: string) => {
      const entry: TerminalLogEntry = {
        text: `> [HEX] ${displayHex}`,
        isTx: true,
        rawBytes: bytes,
      };
      logsBuffer.current.push(entry);
      pushLog(entry);
      writeBytes(bytes);
    },
    [pushLog, writeBytes],
  );

  const writeRedactedUsb = useCallback(
    async (wireLine: string, redactedDisplay: string): Promise<{ ok: boolean; error?: string }> => {
      const outcome = await executeRedactedUsbWrite({
        transportMode: transportModeRef.current,
        sourceMode: sourceModeRef.current,
        isConnected: statusRef.current === 'connected',
        wireLine,
        redactedDisplay,
        sendRaw: (line) => write(line),
      });
      if (!outcome.ok) {
        return { ok: false, error: outcome.error };
      }
      logsBuffer.current.push(outcome.entry);
      pushLog(outcome.entry);
      return { ok: true };
    },
    [pushLog, write],
  );

  const handleSendShieldButton = useCallback((line: string) => {
    shieldTxSchedulerRef.current.sendButton(line);
  }, []);

  const handleScheduleShieldSensors = useCallback(
    (sensors: ShieldSensorValues, mode: SensorEncodingMode, rateHz: number) => {
      shieldTxSchedulerRef.current.scheduleSensors(
        () => buildShieldSensorsCommand(sensors, mode),
        rateHz,
      );
    },
    [],
  );

  const handleFlushShieldSensorsNow = useCallback(
    (sensors: ShieldSensorValues, mode: SensorEncodingMode) => {
      shieldTxSchedulerRef.current.flushSensorsNow(buildShieldSensorsCommand(sensors, mode));
    },
    [],
  );

  return {
    logs,
    incomingPixelsBatch,
    hasPixels,
    handleClearConsole,
    handleClearDashboard,
    handleClearCanvas,
    handleWrite,
    handleWriteBytes,
    writeRedactedUsb,
    handleSendShieldButton,
    handleScheduleShieldSensors,
    handleFlushShieldSensorsNow,
  };
}
