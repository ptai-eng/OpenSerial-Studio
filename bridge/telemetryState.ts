import {
  parseSerialPayloadDetailed,
  extractWidgetsFromBatch,
  type ParsedTelemetryFrame,
  type WidgetConfig,
} from '../src/lib/parser.ts';
import { analyzeSignalAndSpectrum, type SignalMetrics } from '../src/lib/dsp.ts';
import { redactSensitiveSerialText } from '../src/lib/firmwareManifest.ts';
import { parseStudioAnnouncement, type StudioDeviceState } from '../src/lib/studioSync.ts';
import {
  applyVirtualShieldPatch,
  createInitialShieldOutputState,
  parseVirtualShieldEvent,
  type VirtualShieldOutputState,
} from '../src/lib/virtualShield.ts';
import {
  applyRfBatch,
  createInitialRfDataState,
  parseRfEvent,
  type RfDataState,
} from '../src/lib/rf.ts';

export interface ConsoleLogEntry {
  timestamp: number;
  direction: 'rx' | 'tx';
  origin?: 'web' | 'mcp';
  text: string;
}

export interface VirtualShieldTelemetrySummary {
  lcdRows: string[];
  lcdBacklight: boolean;
  seg7: string;
  leds: boolean[];
  rgb: [number, number, number];
  servoDeg: number;
  buzzer: {
    freq: number;
    on: boolean;
  };
  rxPacketCount: number;
  lastRxAtMs: number | null;
}

export interface RfTelemetrySummary {
  mode: RfDataState['mode'];
  scanning: boolean;
  autoScan: boolean;
  wifiSaved: boolean | null;
  savedSsid: string;
  completedScans: number;
  totalRfEvents: number;
  wifiApCount: number;
  bleDeviceCount: number;
  topWifiAps: Array<{
    ssid: string;
    bssid: string;
    ch: number;
    bw: number;
    rssi: number;
    auth: string;
    stale: boolean;
  }>;
  topBleDevices: Array<{
    mac: string;
    name: string;
    rssi: number;
    advType: string;
    packetCount: number;
    stale: boolean;
  }>;
  wifiApsTruncated: boolean;
  bleDevicesTruncated: boolean;
}

export interface TelemetrySummaryResponse {
  activePort: string | null;
  status: string;
  channels: Record<
    string,
    {
      latestValue: number | string | boolean;
      unit?: string;
      metrics?: SignalMetrics;
      sampleCount: number;
    }
  >;
  recentFrames?: ParsedTelemetryFrame[];
  studioDevice: StudioDeviceState | null;
  virtualShield: VirtualShieldTelemetrySummary | null;
  rf: RfTelemetrySummary | null;
  recentLogs: ConsoleLogEntry[];
  coverage: {
    completeness: 'complete' | 'partial';
    bufferedFrames: number;
    droppedFrames: number;
    bufferedLogs: number;
    droppedLogs: number;
    hasStudioDevice: boolean;
    hasVirtualShield: boolean;
    hasRfState: boolean;
  };
  residual_unknowns: string[];
  _meta: {
    provenance: {
      untrusted_content: boolean;
      source: string;
    };
  };
}

/**
 * Bounded per-session telemetry, RF, Virtual Shield, Studio Auto-Sync, and
 * redacted console log accumulator backing the Bridge MCP `getTelemetry` tool.
 */
export class BridgeTelemetryState {
  public static readonly MAX_BRIDGE_WIDGETS = 256;
  public static readonly MAX_INCOMING_LINE_CHARS = 8192;
  public static readonly MAX_CONSOLE_LOGS = 200;
  public static readonly MAX_CONSOLE_LOG_CHARS = 512;

  private readonly maxBufferedFrames: number;
  private frameBuffer: ParsedTelemetryFrame[] = [];
  private widgetsMap: Map<string, WidgetConfig> = new Map();
  private rawBytesBuffer: Uint8Array[] = [];
  private studioDevice: StudioDeviceState | null = null;
  private virtualShieldState: VirtualShieldOutputState | null = null;
  private rfState: RfDataState | null = null;
  private consoleLogs: ConsoleLogEntry[] = [];
  private droppedConsoleLogs = 0;
  private droppedFrames = 0;
  private totalFramesReceived = 0;

  constructor(maxBufferedFrames = 256) {
    this.maxBufferedFrames = Math.max(16, maxBufferedFrames);
  }

  public getTotalFramesReceived(): number {
    return this.totalFramesReceived;
  }

  public getDroppedFrames(): number {
    return this.droppedFrames;
  }

  public resetSession(): void {
    this.frameBuffer = [];
    this.widgetsMap = new Map();
    this.rawBytesBuffer = [];
    this.studioDevice = null;
    this.virtualShieldState = null;
    this.rfState = null;
    this.consoleLogs = [];
    this.droppedConsoleLogs = 0;
    this.droppedFrames = 0;
  }

  public appendConsoleLog(entry: ConsoleLogEntry): void {
    const scrubbed = redactSensitiveSerialText(entry.text);
    const boundedText =
      scrubbed.length > BridgeTelemetryState.MAX_CONSOLE_LOG_CHARS
        ? `${scrubbed.slice(0, BridgeTelemetryState.MAX_CONSOLE_LOG_CHARS)}…`
        : scrubbed;

    this.consoleLogs.push({
      ...entry,
      text: boundedText,
    });

    if (this.consoleLogs.length > BridgeTelemetryState.MAX_CONSOLE_LOGS) {
      const evictCount = this.consoleLogs.length - BridgeTelemetryState.MAX_CONSOLE_LOGS;
      this.consoleLogs = this.consoleLogs.slice(evictCount);
      this.droppedConsoleLogs += evictCount;
    }
  }

  public ingestLine(
    data: string,
    rawBytes?: Uint8Array,
    now = Date.now(),
  ): { safeLine: string; frame: ParsedTelemetryFrame | null; timestamp: number } {
    this.totalFramesReceived++;

    if (rawBytes) {
      this.rawBytesBuffer.push(rawBytes);
      if (this.rawBytesBuffer.length > 50) {
        this.rawBytesBuffer = this.rawBytesBuffer.slice(-25);
      }
    }

    const safeLine =
      data.length > BridgeTelemetryState.MAX_INCOMING_LINE_CHARS
        ? data.slice(0, BridgeTelemetryState.MAX_INCOMING_LINE_CHARS)
        : data;

    if (safeLine.trim().length > 0) {
      this.appendConsoleLog({
        timestamp: now,
        direction: 'rx',
        text: safeLine,
      });
    }

    const studioAnnouncement = parseStudioAnnouncement(safeLine, now);
    if (studioAnnouncement) {
      this.studioDevice = studioAnnouncement;
    } else {
      const vsPatch = parseVirtualShieldEvent(safeLine);
      if (vsPatch) {
        const baseShield = this.virtualShieldState ?? createInitialShieldOutputState('16x2');
        this.virtualShieldState = applyVirtualShieldPatch(baseShield, vsPatch, '16x2', now);
      } else {
        const rfEvent = parseRfEvent(safeLine);
        if (rfEvent) {
          const baseRf = this.rfState ?? createInitialRfDataState();
          this.rfState = applyRfBatch(baseRf, [rfEvent], now);
        }
      }
    }

    const frame = parseSerialPayloadDetailed(safeLine);
    if (frame) {
      this.frameBuffer.push(frame);
      if (this.frameBuffer.length > this.maxBufferedFrames) {
        const keepCount = Math.max(1, Math.floor(this.maxBufferedFrames / 2));
        const evictedCount = this.frameBuffer.length - keepCount;
        this.frameBuffer = this.frameBuffer.slice(-keepCount);
        this.droppedFrames += evictedCount;
      }
      this.widgetsMap = extractWidgetsFromBatch(
        [frame],
        this.widgetsMap,
        128,
        BridgeTelemetryState.MAX_BRIDGE_WIDGETS,
      );
    }

    return { safeLine, frame, timestamp: now };
  }

  public getTelemetry(
    activePort: string | null,
    status: string,
    detail: 'summary' | 'complete' = 'summary',
  ): TelemetrySummaryResponse {
    const channels: TelemetrySummaryResponse['channels'] = {};

    for (const [key, widget] of this.widgetsMap.entries()) {
      let metrics: SignalMetrics | undefined;
      if (widget.type === 'chart' && widget.history.length >= 8) {
        metrics = analyzeSignalAndSpectrum(widget.history, 'hann').metrics;
      }

      channels[key] = {
        latestValue: widget.value,
        unit: widget.unit,
        metrics,
        sampleCount: widget.history.length,
      };
    }

    const recentFrames =
      detail === 'complete' ? this.frameBuffer.slice(-20) : this.frameBuffer.slice(-5);
    const logLimit = detail === 'complete' ? 50 : 10;
    const recentLogs = this.consoleLogs.slice(-logLimit);

    const virtualShield: VirtualShieldTelemetrySummary | null = this.virtualShieldState
      ? {
          lcdRows: [...this.virtualShieldState.lcdRows],
          lcdBacklight: this.virtualShieldState.lcdBacklight,
          seg7: this.virtualShieldState.seg7,
          leds: [...this.virtualShieldState.leds],
          rgb: [...this.virtualShieldState.rgb] as [number, number, number],
          servoDeg: this.virtualShieldState.servoDeg,
          buzzer: { ...this.virtualShieldState.buzzer },
          rxPacketCount: this.virtualShieldState.rxPacketCount,
          lastRxAtMs: this.virtualShieldState.lastRxAtMs,
        }
      : null;

    let rf: RfTelemetrySummary | null = null;
    if (this.rfState) {
      const rfItemLimit = detail === 'complete' ? 40 : 10;
      const allAps = Object.values(this.rfState.wifiAps).sort((a, b) => b.rssi - a.rssi);
      const allBle = Object.values(this.rfState.bleDevices).sort((a, b) => b.rssi - a.rssi);
      rf = {
        mode: this.rfState.mode,
        scanning: this.rfState.scanning,
        autoScan: this.rfState.autoScan,
        wifiSaved: this.rfState.wifiSaved,
        savedSsid: this.rfState.savedSsid,
        completedScans: this.rfState.completedScans,
        totalRfEvents: this.rfState.totalRfEvents,
        wifiApCount: allAps.length,
        bleDeviceCount: allBle.length,
        topWifiAps: allAps.slice(0, rfItemLimit).map((ap) => ({
          ssid: ap.ssid,
          bssid: ap.bssid,
          ch: ap.ch,
          bw: ap.bw,
          rssi: ap.rssi,
          auth: ap.auth,
          stale: ap.stale,
        })),
        topBleDevices: allBle.slice(0, rfItemLimit).map((dev) => ({
          mac: dev.mac,
          name: dev.name,
          rssi: dev.rssi,
          advType: dev.advType,
          packetCount: dev.packetCount,
          stale: dev.stale,
        })),
        wifiApsTruncated: allAps.length > rfItemLimit,
        bleDevicesTruncated: allBle.length > rfItemLimit,
      };
    }

    const residualUnknowns: string[] = [];
    if (status !== 'connected') {
      residualUnknowns.push('Device not currently connected; metrics reflect retained historical samples');
    }
    if (this.droppedFrames > 0) {
      residualUnknowns.push(
        `${this.droppedFrames} telemetry frames evicted from fixed-capacity ring buffer`,
      );
    }
    if (this.consoleLogs.length > recentLogs.length || this.droppedConsoleLogs > 0) {
      residualUnknowns.push(
        `Console logs truncated (${recentLogs.length} returned of ${this.consoleLogs.length} buffered, ${this.droppedConsoleLogs} evicted); request detail="complete" for wider history`,
      );
    }
    if (rf && (rf.wifiApsTruncated || rf.bleDevicesTruncated)) {
      residualUnknowns.push(
        'RF AP/BLE tables truncated in summary view; request detail="complete" for up to 40 entries each',
      );
    }

    return {
      activePort,
      status,
      channels,
      recentFrames,
      studioDevice: this.studioDevice
        ? { ...this.studioDevice, caps: [...this.studioDevice.caps] }
        : null,
      virtualShield,
      rf,
      recentLogs,
      coverage: {
        completeness: status === 'connected' ? 'complete' : 'partial',
        bufferedFrames: this.frameBuffer.length,
        droppedFrames: this.droppedFrames,
        bufferedLogs: this.consoleLogs.length,
        droppedLogs: this.droppedConsoleLogs,
        hasStudioDevice: this.studioDevice !== null,
        hasVirtualShield: virtualShield !== null,
        hasRfState: rf !== null,
      },
      residual_unknowns: residualUnknowns,
      _meta: {
        provenance: {
          untrusted_content: true,
          source: 'uart_hardware_stream',
        },
      },
    };
  }
}
