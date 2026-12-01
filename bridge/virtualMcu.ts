/**
 * Closed-Loop Virtual MCU Simulator for OpenSerial-Studio v3.1.0
 * 
 * Simulates microcontrollers streaming real-time hardware telemetry with microsecond timebase (t_us),
 * while responding dynamically in real time to incoming control commands (PID tuning, frequency modulation, PWM, 3D Raymarching).
 */

import { raymarchPixel, encodeBinaryPixelPacket } from '../src/lib/framebuffer.ts';

export type SimulationScenario =
  | 'dsp_harmonics'
  | 'pid_motor'
  | 'iot_env'
  | 'raymarcher_gpu'
  | 'wireless_rf';

interface SimWifiApDef {
  ssid: string;
  bssid: string;
  ch: number;
  sec: 'none' | 'above' | 'below';
  baseRssi: number;
  auth: string;
}

interface SimBleAdvDef {
  mac: string;
  addrType: 'public' | 'random';
  name: string;
  baseRssi: number;
  txPwr?: number;
  advType: string;
  svc: string[];
  mfg: string;
}

const SIM_WIFI_APS: readonly SimWifiApDef[] = [
  { ssid: 'Lab_Core_2G', bssid: 'A4:2B:8C:11:00:01', ch: 1, sec: 'none', baseRssi: -48, auth: 'WPA3' },
  { ssid: 'Guest_IoT', bssid: 'A4:2B:8C:11:00:02', ch: 1, sec: 'none', baseRssi: -64, auth: 'WPA2' },
  { ssid: 'MakerSpace_40P', bssid: 'A4:2B:8C:11:00:03', ch: 1, sec: 'above', baseRssi: -56, auth: 'WPA2/WPA3' },
  { ssid: 'Neighbor_Ch3', bssid: 'A4:2B:8C:11:00:04', ch: 3, sec: 'none', baseRssi: -72, auth: 'WPA2' },
  { ssid: 'Studio_Bench', bssid: 'A4:2B:8C:11:00:05', ch: 6, sec: 'none', baseRssi: -44, auth: 'WPA3' },
  { ssid: 'Office_Mesh_A', bssid: 'A4:2B:8C:11:00:06', ch: 6, sec: 'none', baseRssi: -61, auth: 'WPA2' },
  { ssid: 'Printer_Direct', bssid: 'A4:2B:8C:11:00:07', ch: 6, sec: 'none', baseRssi: -76, auth: 'WPA2' },
  { ssid: '', bssid: 'A4:2B:8C:11:00:08', ch: 6, sec: 'none', baseRssi: -69, auth: 'WPA2' },
  { ssid: 'Cafe_Overlap_9', bssid: 'A4:2B:8C:11:00:09', ch: 9, sec: 'none', baseRssi: -74, auth: 'OPEN' },
  { ssid: 'Backhaul_40M', bssid: 'A4:2B:8C:11:00:0A', ch: 11, sec: 'below', baseRssi: -63, auth: 'WPA2' },
  { ssid: 'Clean_Node_11', bssid: 'A4:2B:8C:11:00:0B', ch: 11, sec: 'none', baseRssi: -81, auth: 'WPA3' },
  { ssid: "=CMD|' /C calc'!A0\u202e", bssid: 'A4:2B:8C:11:00:0C', ch: 2, sec: 'none', baseRssi: -78, auth: 'OPEN' },
];

const SIM_BLE_DEVS: readonly SimBleAdvDef[] = [
  {
    mac: 'D4:8A:FC:34:00:01',
    addrType: 'public',
    name: 'ESP32S3-EnvNode',
    baseRssi: -54,
    txPwr: 3,
    advType: 'ADV_IND',
    svc: ['180F', '181A'],
    mfg: '02E50100',
  },
  {
    mac: 'D4:8A:FC:34:00:02',
    addrType: 'public',
    name: 'Nordic-UART-Lab',
    baseRssi: -59,
    txPwr: 0,
    advType: 'ADV_IND',
    svc: ['6E400001-B5A3-F393-E0A9-E50E24DCCA9E'],
    mfg: '0059CAFE',
  },
  {
    mac: 'D4:8A:FC:34:00:03',
    addrType: 'random',
    name: 'HeartRate-Band',
    baseRssi: -68,
    txPwr: -4,
    advType: 'ADV_IND',
    svc: ['180D', '180F'],
    mfg: '',
  },
  {
    mac: 'D4:8A:FC:34:00:04',
    addrType: 'public',
    name: 'Battery-Beacon',
    baseRssi: -73,
    advType: 'ADV_NONCONN_IND',
    svc: ['180F', '180A'],
    mfg: '004C0215',
  },
  {
    mac: 'D4:8A:FC:34:00:05',
    addrType: 'random',
    name: 'SmartLock-04',
    baseRssi: -63,
    txPwr: 4,
    advType: 'ADV_IND',
    svc: ['180A'],
    mfg: '00751234',
  },
  {
    mac: 'D4:8A:FC:34:00:06',
    addrType: 'random',
    name: 'TempSensor-RPA',
    baseRssi: -79,
    advType: 'ADV_SCAN_IND',
    svc: ['181A'],
    mfg: '',
  },
  {
    mac: 'D4:8A:FC:34:00:07',
    addrType: 'public',
    name: 'MotorCtrl-BLE',
    baseRssi: -51,
    txPwr: 6,
    advType: 'ADV_IND',
    svc: ['6E400001-B5A3-F393-E0A9-E50E24DCCA9E', '180A'],
    mfg: '02E5BEEF',
  },
  {
    mac: 'D4:8A:FC:34:00:08',
    addrType: 'random',
    name: '',
    baseRssi: -84,
    txPwr: -8,
    advType: 'ADV_NONCONN_IND',
    svc: [],
    mfg: '00060109',
  },
];

function createSeededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface VirtualMcuOptions {
  scenario?: SimulationScenario;
  sampleRateHz?: number;
  onTxData?: (line: string, rawBytes: Uint8Array) => void;
}

export class VirtualMcuSimulator {
  public scenario: SimulationScenario;
  public sampleRateHz: number;
  public isRunning = false;

  private timer: NodeJS.Timeout | null = null;
  private onTxData?: (line: string, rawBytes: Uint8Array) => void;
  private baseEpochMicros: number;
  private tickCount = 0;

  // --- Scenario 1: DSP Harmonics State ---
  public dsp = {
    f1Hz: 4.0,
    f2Hz: 9.5,
    a1: 2.0,
    a2: 0.85,
    dcOffset: 2.5,
    noiseAmp: 0.05,
    get f1() { return this.f1Hz; },
    set f1(v: number) { this.f1Hz = v; },
  };

  // --- Scenario 2: Closed-Loop PID Motor State ---
  public pid = {
    setpointRpm: 1000.0,
    currentRpm: 0.0,
    velocity: 0.0,
    integral: 0.0,
    lastError: 0.0,
    kp: 0.45,
    ki: 0.08,
    kd: 0.02,
    get rpm() { return this.currentRpm; },
    set rpm(v: number) { this.currentRpm = v; },
    get setpoint() { return this.setpointRpm; },
    set setpoint(v: number) { this.setpointRpm = v; },
  };

  // --- Scenario 3: IoT Environmental Station State ---
  public iot = {
    tempC: 28.5,
    humidityPct: 62.0,
    vbatV: 3.84,
    fanPwm: 0,
    relay1: 0,
  };

  // --- Scenario 4: 64-Core RISC-V 3D Raymarching GPU ---
  public gpu = {
    width: 160,
    height: 120,
    rotX: 0.0,
    rotY: 0.0,
    lightIntensity: 1.0,
    currentScanY: 0,
    get cam_rot_x() { return this.rotX; },
    set cam_rot_x(v: number) { this.rotX = v; },
    get cam_rot_y() { return this.rotY; },
    set cam_rot_y(v: number) { this.rotY = v; },
  };

  // --- Scenario 5: Wireless & RF Lab (Wi-Fi 2.4 GHz + BLE + RF Bench) ---
  public rf = {
    mode: 'coex' as 'wifi' | 'ble' | 'coex',
    auto: true,
    intervalMs: 4000,
    scanSeq: 0,
    bleCursor: 0,
    scanning: false,
  };

  private rfBench = {
    active: false,
    proto: 'tcp_tx' as 'tcp_tx' | 'tcp_rx' | 'udp_echo',
    host: '127.0.0.1',
    port: 8766,
    durationMs: 10_000,
    chunkBytes: 1460,
    pps: 50,
    coex: false,
    prevAuto: true,
    seq: 0,
    totalTicks: 40,
    totalBytes: 0,
    sumMbps: 0,
    peakMbps: 0,
    sumRssi: 0,
    rttSamples: [] as number[],
    jitterMs: 0,
    prevRttMs: null as number | null,
    sumLossPct: 0,
  };

  private rfRand: () => number = createSeededPrng(0x34005f11);

  constructor(optionsOrScenario: VirtualMcuOptions | SimulationScenario = 'dsp_harmonics', sampleRateHz?: number) {
    const defaultRate = (sc: SimulationScenario): number =>
      sc === 'dsp_harmonics' ? 50 : sc === 'raymarcher_gpu' ? 40 : sc === 'wireless_rf' ? 4 : 20;

    if (typeof optionsOrScenario === 'string') {
      this.scenario = optionsOrScenario;
      this.sampleRateHz = sampleRateHz ?? defaultRate(this.scenario);
    } else {
      this.scenario = optionsOrScenario.scenario ?? 'dsp_harmonics';
      this.sampleRateHz = sampleRateHz ?? optionsOrScenario.sampleRateHz ?? defaultRate(this.scenario);
      this.onTxData = optionsOrScenario.onTxData;
    }
    this.baseEpochMicros = Date.now() * 1000;
  }

  public setTxCallback(cb: (line: string, rawBytes: Uint8Array) => void): void {
    this.onTxData = cb;
  }

  public start(cb?: (line: string, rawBytes: Uint8Array) => void): void {
    if (cb) this.onTxData = cb;
    if (this.isRunning) return;
    this.isRunning = true;
    this.tickCount = 0;
    this.baseEpochMicros = Date.now() * 1000;
    this.rfRand = createSeededPrng(0x34005f11);
    this.rf.scanSeq = 0;
    this.rf.bleCursor = 0;
    this.rfBench.active = false;

    // Emit initial frame immediately at t=0
    this.step();

    const intervalMs = Math.max(5, Math.floor(1000 / this.sampleRateHz));
    this.timer = setInterval(() => this.step(), intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.isRunning = false;
  }

  /**
   * Processes incoming command lines or JSON commands sent from Web UI or AI Agent via MCP.
   */
  public receiveCommand(commandText: string): void {
    const trimmed = commandText.trim();
    if (!trimmed) return;

    // 1. Try parsing JSON command (e.g. {"Kp": 0.5, "Setpoint_rpm": 1200})
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        this.applyParsedCommand(parsed);
        return;
      } catch {
        // Fall through to plain text parsing
      }
    }

    // 2. Try parsing Key:Value or Key=Value pairs (e.g. "Kp=0.5,Setpoint=1200")
    const pairs = trimmed.split(/[,;\s]+/);
    const parsedObj: Record<string, unknown> = {};
    for (const pair of pairs) {
      const match = pair.match(/^([A-Za-z0-9_]+)[:=](.+)$/);
      if (match) {
        const k = match[1];
        const v = match[2];
        const num = Number(v);
        parsedObj[k] = Number.isFinite(num) ? num : v;
      }
    }
    if (Object.keys(parsedObj).length > 0) {
      this.applyParsedCommand(parsedObj);
    }
  }

  private applyParsedCommand(cmd: Record<string, unknown>): void {
    // DSP parameters
    if (typeof cmd.f1 === 'number') this.dsp.f1Hz = cmd.f1;
    if (typeof cmd.f1Hz === 'number') this.dsp.f1Hz = cmd.f1Hz;
    if (typeof cmd.f1_hz === 'number') this.dsp.f1Hz = cmd.f1_hz;
    if (typeof cmd.harm_amp === 'number') this.dsp.a2 = cmd.harm_amp;
    if (typeof cmd.noise === 'number') this.dsp.noiseAmp = cmd.noise;
    if (typeof cmd.noise_v === 'number') this.dsp.noiseAmp = cmd.noise_v;

    // PID parameters
    if (typeof cmd.Kp === 'number') this.pid.kp = cmd.Kp;
    if (typeof cmd.kp === 'number') this.pid.kp = cmd.kp;
    if (typeof cmd.Ki === 'number') this.pid.ki = cmd.Ki;
    if (typeof cmd.ki === 'number') this.pid.ki = cmd.ki;
    if (typeof cmd.Kd === 'number') this.pid.kd = cmd.Kd;
    if (typeof cmd.kd === 'number') this.pid.kd = cmd.kd;
    if (typeof cmd.Setpoint_rpm === 'number') this.pid.setpointRpm = cmd.Setpoint_rpm;
    if (typeof cmd.setpoint === 'number') this.pid.setpointRpm = cmd.setpoint;

    // IoT parameters
    if (typeof cmd.FAN_PWM === 'number') this.iot.fanPwm = Math.max(0, Math.min(255, cmd.FAN_PWM));
    if (typeof cmd.RELAY_1 === 'number') this.iot.relay1 = cmd.RELAY_1 ? 1 : 0;

    // GPU Raymarcher parameters
    if (typeof cmd.cam_rot_x === 'number') this.gpu.rotX = cmd.cam_rot_x;
    if (typeof cmd.cam_rot_y === 'number') this.gpu.rotY = cmd.cam_rot_y;
    if (typeof cmd.light_intensity === 'number') this.gpu.lightIntensity = cmd.light_intensity;
    if (typeof cmd.light_val === 'number') this.gpu.lightIntensity = cmd.light_val / 100.0;

    // Wireless & RF Lab commands
    if (this.scenario === 'wireless_rf' && typeof cmd.cmd === 'string') {
      const nowMs = Math.max(0, Math.floor((Date.now() * 1000 - this.baseEpochMicros) / 1000));
      if (cmd.cmd === 'rf_mode') {
        if (cmd.mode === 'wifi' || cmd.mode === 'ble' || cmd.mode === 'coex') {
          this.rf.mode = cmd.mode;
          this.emitRfStatus(nowMs, false);
          if (cmd.mode === 'ble') {
            this.emitBleBurst(nowMs, 2);
          } else {
            this.emitWifiSweep(nowMs);
          }
        }
      } else if (cmd.cmd === 'rf_scan_wifi') {
        this.emitRfStatus(nowMs, true);
        this.emitWifiSweep(nowMs);
        this.emitRfStatus(nowMs + 120, false);
      } else if (cmd.cmd === 'rf_scan_ble') {
        this.emitRfStatus(nowMs, true);
        this.emitBleBurst(nowMs, SIM_BLE_DEVS.length);
        this.emitRfStatus(nowMs + 150, false);
      } else if (cmd.cmd === 'rf_auto') {
        if (typeof cmd.enabled === 'boolean') this.rf.auto = cmd.enabled;
        if (typeof cmd.interval_ms === 'number' && Number.isFinite(cmd.interval_ms)) {
          this.rf.intervalMs = Math.max(2000, Math.min(60_000, Math.round(cmd.interval_ms)));
        }
        this.emitRfStatus(nowMs, false);
      } else if (cmd.cmd === 'rf_bench_wifi') {
        const proto =
          cmd.proto === 'tcp_rx' || cmd.proto === 'udp_echo' ? cmd.proto : 'tcp_tx';
        const host = typeof cmd.host === 'string' && cmd.host.trim() ? cmd.host.trim().slice(0, 63) : '127.0.0.1';
        const port =
          typeof cmd.port === 'number' && Number.isFinite(cmd.port)
            ? Math.max(1, Math.min(65535, Math.round(cmd.port)))
            : proto === 'udp_echo'
              ? 8767
              : 8766;
        const durationMs =
          typeof cmd.duration_ms === 'number' && Number.isFinite(cmd.duration_ms)
            ? Math.max(1000, Math.min(30_000, Math.round(cmd.duration_ms)))
            : 10_000;
        const chunkBytes =
          typeof cmd.chunk_bytes === 'number' && Number.isFinite(cmd.chunk_bytes)
            ? Math.max(12, Math.min(16_384, Math.round(cmd.chunk_bytes)))
            : proto === 'udp_echo'
              ? 256
              : 1460;
        const pps =
          typeof cmd.pps === 'number' && Number.isFinite(cmd.pps)
            ? Math.max(1, Math.min(4000, Math.round(cmd.pps)))
            : 50;
        const coex = Boolean(cmd.coex);

        if (!this.rfBench.active) {
          this.rfBench.prevAuto = this.rf.auto;
        }
        this.rf.auto = false;
        this.rfBench = {
          active: true,
          proto,
          host,
          port,
          durationMs,
          chunkBytes,
          pps,
          coex,
          prevAuto: this.rfBench.prevAuto,
          seq: 0,
          totalTicks: Math.max(4, Math.round((durationMs / 1000) * this.sampleRateHz)),
          totalBytes: 0,
          sumMbps: 0,
          peakMbps: 0,
          sumRssi: 0,
          rttSamples: [],
          jitterMs: 0,
          prevRttMs: null,
          sumLossPct: 0,
        };
        this.emitTextLine(
          JSON.stringify({
            rf: 'rf_bench_status',
            state: 'connecting',
            proto,
            host,
            port,
            wifi_ip: '192.168.1.142',
            rssi: -49,
            coex,
            err: '',
            t_ms: nowMs,
          }),
        );
        this.emitTextLine(
          JSON.stringify({
            rf: 'rf_bench_status',
            state: 'running',
            proto,
            host,
            port,
            wifi_ip: '192.168.1.142',
            rssi: -49,
            coex,
            err: '',
            t_ms: nowMs + 15,
          }),
        );
      } else if (cmd.cmd === 'rf_bench_stop') {
        if (this.rfBench.active) {
          this.finishRfBench(nowMs, true);
        } else {
          this.emitTextLine(
            JSON.stringify({
              rf: 'rf_bench_status',
              state: 'idle',
              proto: this.rfBench.proto,
              host: this.rfBench.host,
              port: this.rfBench.port,
              wifi_ip: '192.168.1.142',
              rssi: -52,
              coex: false,
              err: '',
              t_ms: nowMs,
            }),
          );
        }
      }
    }
  }

  private emitTextLine(payloadString: string, rawPayloadBytes: Uint8Array | null = null): void {
    if (!this.onTxData) return;
    const lineWithEnding = `${payloadString}\n`;
    const textBytes = new TextEncoder().encode(lineWithEnding);
    let combinedBytes = textBytes;

    if (rawPayloadBytes) {
      combinedBytes = new Uint8Array(rawPayloadBytes.length + textBytes.length);
      combinedBytes.set(rawPayloadBytes, 0);
      combinedBytes.set(textBytes, rawPayloadBytes.length);
    }

    this.onTxData(lineWithEnding, combinedBytes);
  }

  private nextFadedRssi(baseRssi: number): number {
    const delta = Math.round((this.rfRand() - 0.5) * 8); // ±4 dB
    return Math.max(-98, Math.min(-28, baseRssi + delta));
  }

  private emitRfStatus(tMs: number, scanning: boolean): void {
    this.rf.scanning = scanning;
    this.emitTextLine(
      JSON.stringify({
        rf: 'rf_status',
        mode: this.rf.mode,
        scanning,
        auto: this.rf.auto,
        t_ms: tMs,
      }),
    );
  }

  private emitWifiSweep(tMs: number): void {
    this.rf.scanSeq += 1;
    const scan = this.rf.scanSeq;
    this.emitTextLine(JSON.stringify({ rf: 'wifi_scan_start', scan, t_ms: tMs }));
    for (let i = 0; i < SIM_WIFI_APS.length; i++) {
      const ap = SIM_WIFI_APS[i];
      this.emitTextLine(
        JSON.stringify({
          rf: 'wifi_ap',
          scan,
          ssid: ap.ssid,
          bssid: ap.bssid,
          ch: ap.ch,
          sec: ap.sec,
          rssi: this.nextFadedRssi(ap.baseRssi),
          auth: ap.auth,
          t_ms: tMs + i * 6,
        }),
      );
    }
    this.emitTextLine(
      JSON.stringify({
        rf: 'wifi_scan_end',
        scan,
        count: SIM_WIFI_APS.length,
        t_ms: tMs + SIM_WIFI_APS.length * 6 + 10,
      }),
    );
  }

  private emitBleBurst(tMs: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const dev = SIM_BLE_DEVS[this.rf.bleCursor % SIM_BLE_DEVS.length];
      this.rf.bleCursor += 1;
      const packet: Record<string, unknown> = {
        rf: 'ble_adv',
        mac: dev.mac,
        addr_type: dev.addrType,
        name: dev.name,
        rssi: this.nextFadedRssi(dev.baseRssi),
        adv_type: dev.advType,
        svc: dev.svc,
        mfg: dev.mfg,
        t_ms: tMs + i * 4,
      };
      if (dev.txPwr !== undefined) {
        packet.tx_pwr = dev.txPwr;
      }
      this.emitTextLine(JSON.stringify(packet));
    }
  }

  private stepRfBench(tMs: number): void {
    const b = this.rfBench;
    b.seq += 1;
    const progress = Math.min(1, b.seq / Math.max(1, b.totalTicks));

    // Realistic walk-away RSSI sweep (-46 dBm -> -78 dBm) so σ_RSSI > 3 dB over 20+ samples
    const rssiWalk = -46 - 30 * progress + Math.sin(progress * Math.PI * 3) * 3.5;
    const rssiNoise = (this.rfRand() - 0.5) * 3.0;
    const rssi = Math.round(Math.max(-92, Math.min(-34, rssiWalk + rssiNoise)));
    const snrNorm = Math.max(0.08, Math.min(1, (rssi + 88) / 44));

    const coexPenalty = b.coex ? 0.66 : 1.0;
    const dtSec = 1 / this.sampleRateHz;
    let mbps: number;
    let rttMs: number | null = null;
    let rttMinMs: number | null = null;
    let rttP95Ms: number | null = null;
    let jitterMs: number | null = null;
    let lossPct = 0;

    if (b.proto === 'udp_echo') {
      const nominalMbps = (b.pps * b.chunkBytes * 8) / 1_000_000;
      const lossBase = (1 - snrNorm) * 2.2 + (b.coex ? 2.8 : 0.15);
      lossPct = Number(Math.max(0, Math.min(25, lossBase + (this.rfRand() - 0.5) * 0.8)).toFixed(2));
      mbps = Number(Math.max(0.05, nominalMbps * (1 - lossPct / 100) * coexPenalty).toFixed(3));
      const baseRtt = 2.1 + (1 - snrNorm) * 7.5 + (b.coex ? 4.6 : 0);
      rttMs = Number(Math.max(0.8, baseRtt + (this.rfRand() - 0.5) * (b.coex ? 3.8 : 1.1)).toFixed(2));
      if (b.prevRttMs !== null) {
        const d = Math.abs(rttMs - b.prevRttMs);
        b.jitterMs = b.jitterMs + (d - b.jitterMs) / 16;
      }
      b.prevRttMs = rttMs;
      b.rttSamples.push(rttMs);
      if (b.rttSamples.length > 256) b.rttSamples.shift();
      const sorted = [...b.rttSamples].sort((x, y) => x - y);
      rttMinMs = sorted[0];
      rttP95Ms = sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.95))];
      jitterMs = Number(b.jitterMs.toFixed(2));
    } else {
      const peakCap = b.proto === 'tcp_rx' ? 29.5 : 24.5;
      const noise = (this.rfRand() - 0.5) * 1.4;
      mbps = Number(Math.max(1.2, (3.5 + snrNorm * (peakCap - 3.5)) * coexPenalty + noise).toFixed(2));
      if (b.coex && b.seq % 3 === 0) {
        // Keep BLE activity visible in Split/BLE panels during Coex Stress
        this.emitBleBurst(tMs + 5, 1);
      }
    }

    const bytes = Math.round((mbps * 1_000_000 * dtSec) / 8);
    b.totalBytes += bytes;
    b.sumMbps += mbps;
    if (mbps > b.peakMbps) b.peakMbps = mbps;
    b.sumRssi += rssi;
    b.sumLossPct += lossPct;

    this.emitTextLine(
      JSON.stringify({
        rf: 'rf_bench_sample',
        proto: b.proto,
        seq: b.seq,
        mbps,
        rssi,
        ...(rttMs !== null ? { rtt_ms: rttMs, rtt_min_ms: rttMinMs, rtt_p95_ms: rttP95Ms, jitter_ms: jitterMs } : {}),
        loss_pct: lossPct,
        bytes,
        coex: b.coex,
        t_ms: tMs,
      }),
    );

    if (b.seq >= b.totalTicks) {
      this.finishRfBench(tMs, false);
    }
  }

  private finishRfBench(tMs: number, stoppedEarly: boolean): void {
    const b = this.rfBench;
    b.active = false;
    this.rf.auto = b.prevAuto;

    const count = Math.max(1, b.seq);
    const avgMbps = Number((b.sumMbps / count).toFixed(2));
    const avgRssi = Math.round(b.sumRssi / count);
    const avgLoss = Number((b.sumLossPct / count).toFixed(2));
    const sorted = [...b.rttSamples].sort((x, y) => x - y);
    const rttMin = sorted.length > 0 ? sorted[0] : 0;
    const rttAvg =
      sorted.length > 0
        ? Number((sorted.reduce((acc, v) => acc + v, 0) / sorted.length).toFixed(2))
        : 0;
    const rttP95 =
      sorted.length > 0
        ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.95))]
        : 0;

    if (b.seq > 0) {
      this.emitTextLine(
        JSON.stringify({
          rf: 'rf_bench_summary',
          proto: b.proto,
          duration_ms: Math.round((b.seq / this.sampleRateHz) * 1000),
          avg_mbps: avgMbps,
          peak_mbps: Number(b.peakMbps.toFixed(2)),
          avg_rssi: avgRssi,
          rtt_min_ms: rttMin,
          rtt_avg_ms: rttAvg,
          rtt_p95_ms: rttP95,
          jitter_ms: Number(b.jitterMs.toFixed(2)),
          loss_pct: avgLoss,
          total_bytes: b.totalBytes,
          coex: b.coex,
          t_ms: tMs,
        }),
      );
    }

    this.emitTextLine(
      JSON.stringify({
        rf: 'rf_bench_status',
        state: stoppedEarly ? 'idle' : 'done',
        proto: b.proto,
        host: b.host,
        port: b.port,
        wifi_ip: '192.168.1.142',
        rssi: b.seq > 0 ? avgRssi : -52,
        coex: b.coex,
        err: '',
        t_ms: tMs + 10,
      }),
    );
  }

  /**
   * Advances simulation physics by one step and emits telemetry frame.
   */
  public step(): void {
    this.tickCount++;
    const dt = 1.0 / this.sampleRateHz;
    const currentMicros = this.baseEpochMicros + Math.floor(this.tickCount * dt * 1000000);
    const tSec = this.tickCount * dt;

    let payloadString = '';
    let rawPayloadBytes: Uint8Array | null = null;

    if (this.scenario === 'wireless_rf') {
      const tMs = Math.floor(tSec * 1000);
      if (this.rfBench.active) {
        this.stepRfBench(tMs);
        return;
      }
      if (this.tickCount === 1) {
        this.emitRfStatus(tMs, false);
        if (this.rf.mode === 'wifi' || this.rf.mode === 'coex') {
          this.emitWifiSweep(tMs);
        }
        if (this.rf.mode === 'ble' || this.rf.mode === 'coex') {
          this.emitBleBurst(tMs + 100, 3);
        }
        return;
      }
      if (!this.rf.auto) return;
      const wifiEveryTicks = Math.max(4, Math.round((this.rf.intervalMs / 1000) * this.sampleRateHz));
      if ((this.rf.mode === 'wifi' || this.rf.mode === 'coex') && this.tickCount % wifiEveryTicks === 0) {
        this.emitWifiSweep(tMs);
      }
      if (this.rf.mode === 'ble' || this.rf.mode === 'coex') {
        this.emitBleBurst(tMs, 2);
      }
      return;
    }

    if (this.scenario === 'dsp_harmonics') {
      // Dual-tone harmonic signal with microsecond hardware timebase
      const noise = (Math.random() - 0.5) * 2.0 * this.dsp.noiseAmp;
      const sigV =
        this.dsp.dcOffset +
        this.dsp.a1 * Math.sin(2 * Math.PI * this.dsp.f1Hz * tSec) +
        this.dsp.a2 * Math.sin(2 * Math.PI * this.dsp.f2Hz * tSec) +
        noise;

      const vibG = 1.2 * Math.sin(2 * Math.PI * 6.25 * tSec);

      const payload = {
        t_us: currentMicros,
        Signal_V: Number(sigV.toFixed(4)),
        Vibration_g: Number(vibG.toFixed(4)),
      };
      payloadString = JSON.stringify(payload);
    } else if (this.scenario === 'pid_motor') {
      // Discrete-time 2nd-order closed-loop motor model
      const error = this.pid.setpointRpm - this.pid.currentRpm;
      this.pid.integral = Math.max(-500, Math.min(500, this.pid.integral + error * dt));
      const derivative = (error - this.pid.lastError) / dt;
      this.pid.lastError = error;

      const pidOutput = this.pid.kp * error + this.pid.ki * this.pid.integral + this.pid.kd * derivative;
      // Mechanical inertia and damping
      this.pid.velocity = 0.85 * this.pid.velocity + 0.15 * pidOutput;
      this.pid.currentRpm = Math.max(0, this.pid.currentRpm + this.pid.velocity * dt * 8.0);
      const currentMa = Math.max(40, 120 + Math.abs(this.pid.velocity) * 1.5 + this.pid.currentRpm * 0.08);

      const payload = {
        t_us: currentMicros,
        Setpoint_rpm: Number(this.pid.setpointRpm.toFixed(1)),
        Rotor_rpm: Number(this.pid.currentRpm.toFixed(1)),
        Current_mA: Number(currentMa.toFixed(1)),
      };
      payloadString = JSON.stringify(payload);
    } else if (this.scenario === 'raymarcher_gpu') {
      // 64-Core RISC-V Raymarching Cluster
      const w = this.gpu.width;
      const h = this.gpu.height;
      const linesPerTick = 2; // Render 2 scanlines per simulation step
      const totalPixels = w * linesPerTick;
      const packetLen = 8; // [0xAA, 0x55, X, Y, R, G, B, CORE_ID]

      const pixelBytes = new Uint8Array(totalPixels * packetLen);
      let byteIdx = 0;

      for (let l = 0; l < linesPerTick; l++) {
        const y = this.gpu.currentScanY;
        this.gpu.currentScanY = (this.gpu.currentScanY + 1) % h;

        for (let x = 0; x < w; x++) {
          const px = raymarchPixel(
            x,
            y,
            w,
            h,
            this.gpu.rotX,
            this.gpu.rotY,
            this.gpu.lightIntensity
          );

          const pkt = encodeBinaryPixelPacket(px);
          pixelBytes.set(pkt, byteIdx);
          byteIdx += 8;
        }
      }

      rawPayloadBytes = pixelBytes;
      const companionJson = {
        t_us: currentMicros,
        GPU_FPS: 24.0,
        Active_Cores: 64,
        Scanline: this.gpu.currentScanY,
      };
      payloadString = JSON.stringify(companionJson);
    } else {
      // IoT Environmental Station (Plotter Key:Value format)
      const cooling = (this.iot.fanPwm / 255.0) * 3.5;
      const targetTemp = 24.0 + Math.sin(tSec * 0.1) * 2.0 - cooling;
      this.iot.tempC = 0.95 * this.iot.tempC + 0.05 * targetTemp;
      this.iot.humidityPct = 58.0 + Math.cos(tSec * 0.08) * 6.0;
      this.iot.vbatV = 3.82 + Math.sin(tSec * 0.02) * 0.08;

      payloadString = `t_us:${currentMicros},Temp:${this.iot.tempC.toFixed(2)}C,Humidity:${this.iot.humidityPct.toFixed(1)}%,Vbat:${this.iot.vbatV.toFixed(2)}V,FanPwm:${this.iot.fanPwm},Relay:${this.iot.relay1}`;
    }

    this.emitTextLine(payloadString, rawPayloadBytes);
  }
}
