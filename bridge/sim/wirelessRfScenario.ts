/**
 * Wireless & RF Lab scenario engine for VirtualMcuSimulator:
 * - Deterministic seeded 2.4 GHz Wi-Fi AP sweeps + BLE advertisement bursts
 * - Closed-loop Wi-Fi LAN / Coex RF Bench throughput & RTT simulator
 */

export interface SimWifiApDef {
  ssid: string;
  bssid: string;
  ch: number;
  sec: 'none' | 'above' | 'below';
  baseRssi: number;
  auth: string;
}

export interface SimBleAdvDef {
  mac: string;
  addrType: 'public' | 'random';
  name: string;
  baseRssi: number;
  txPwr?: number;
  advType: string;
  svc: string[];
  mfg: string;
}

export const RF_SIM_SEED = 0x34005f11;

export const SIM_WIFI_APS: readonly SimWifiApDef[] = [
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

export const SIM_BLE_DEVS: readonly SimBleAdvDef[] = [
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

export function createSeededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface RfScenarioState {
  mode: 'wifi' | 'ble' | 'coex';
  auto: boolean;
  intervalMs: number;
  scanSeq: number;
  bleCursor: number;
  scanning: boolean;
}

export interface RfBenchSimState {
  active: boolean;
  proto: 'tcp_tx' | 'tcp_rx' | 'udp_echo';
  host: string;
  port: number;
  durationMs: number;
  chunkBytes: number;
  pps: number;
  coex: boolean;
  prevAuto: boolean;
  seq: number;
  totalTicks: number;
  totalBytes: number;
  sumMbps: number;
  peakMbps: number;
  sumRssi: number;
  rttSamples: number[];
  jitterMs: number;
  prevRttMs: number | null;
  sumLossPct: number;
}

export interface WirelessRfControllerState {
  rf: RfScenarioState;
  rfBench: RfBenchSimState;
  rfRand: () => number;
}

export interface WirelessRfCommandContext {
  nowMs: number;
  sampleRateHz: number;
  emitTextLine: (line: string) => void;
}

export interface WirelessRfStepContext {
  tickCount: number;
  tMs: number;
  sampleRateHz: number;
  emitTextLine: (line: string) => void;
}

export function createWirelessRfState(): WirelessRfControllerState {
  return {
    rf: {
      mode: 'coex',
      auto: true,
      intervalMs: 4000,
      scanSeq: 0,
      bleCursor: 0,
      scanning: false,
    },
    rfBench: {
      active: false,
      proto: 'tcp_tx',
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
      rttSamples: [],
      jitterMs: 0,
      prevRttMs: null,
      sumLossPct: 0,
    },
    rfRand: createSeededPrng(RF_SIM_SEED),
  };
}

/**
 * Resets deterministic RF PRNG, scan cursors, and active bench flag in place
 * so live `sim.rf` references stay bound to the controller state.
 */
export function resetWirelessRfState(state: WirelessRfControllerState): void {
  state.rfRand = createSeededPrng(RF_SIM_SEED);
  state.rf.scanSeq = 0;
  state.rf.bleCursor = 0;
  state.rfBench.active = false;
}

function nextFadedRssi(state: WirelessRfControllerState, baseRssi: number): number {
  const delta = Math.round((state.rfRand() - 0.5) * 8); // ±4 dB
  return Math.max(-98, Math.min(-28, baseRssi + delta));
}

function emitRfStatus(
  state: WirelessRfControllerState,
  emitTextLine: (line: string) => void,
  tMs: number,
  scanning: boolean,
): void {
  state.rf.scanning = scanning;
  emitTextLine(
    JSON.stringify({
      rf: 'rf_status',
      mode: state.rf.mode,
      scanning,
      auto: state.rf.auto,
      t_ms: tMs,
    }),
  );
}

function emitWifiSweep(
  state: WirelessRfControllerState,
  emitTextLine: (line: string) => void,
  tMs: number,
): void {
  state.rf.scanSeq += 1;
  const scan = state.rf.scanSeq;
  emitTextLine(JSON.stringify({ rf: 'wifi_scan_start', scan, t_ms: tMs }));
  for (let i = 0; i < SIM_WIFI_APS.length; i++) {
    const ap = SIM_WIFI_APS[i];
    emitTextLine(
      JSON.stringify({
        rf: 'wifi_ap',
        scan,
        ssid: ap.ssid,
        bssid: ap.bssid,
        ch: ap.ch,
        sec: ap.sec,
        rssi: nextFadedRssi(state, ap.baseRssi),
        auth: ap.auth,
        t_ms: tMs + i * 6,
      }),
    );
  }
  emitTextLine(
    JSON.stringify({
      rf: 'wifi_scan_end',
      scan,
      count: SIM_WIFI_APS.length,
      t_ms: tMs + SIM_WIFI_APS.length * 6 + 10,
    }),
  );
}

function emitBleBurst(
  state: WirelessRfControllerState,
  emitTextLine: (line: string) => void,
  tMs: number,
  count: number,
): void {
  for (let i = 0; i < count; i++) {
    const dev = SIM_BLE_DEVS[state.rf.bleCursor % SIM_BLE_DEVS.length];
    state.rf.bleCursor += 1;
    const packet: Record<string, unknown> = {
      rf: 'ble_adv',
      mac: dev.mac,
      addr_type: dev.addrType,
      name: dev.name,
      rssi: nextFadedRssi(state, dev.baseRssi),
      adv_type: dev.advType,
      svc: dev.svc,
      mfg: dev.mfg,
      t_ms: tMs + i * 4,
    };
    if (dev.txPwr !== undefined) {
      packet.tx_pwr = dev.txPwr;
    }
    emitTextLine(JSON.stringify(packet));
  }
}

function finishRfBench(
  state: WirelessRfControllerState,
  sampleRateHz: number,
  emitTextLine: (line: string) => void,
  tMs: number,
  stoppedEarly: boolean,
): void {
  const b = state.rfBench;
  b.active = false;
  state.rf.auto = b.prevAuto;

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
    emitTextLine(
      JSON.stringify({
        rf: 'rf_bench_summary',
        proto: b.proto,
        duration_ms: Math.round((b.seq / sampleRateHz) * 1000),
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

  emitTextLine(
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

function stepRfBench(
  state: WirelessRfControllerState,
  sampleRateHz: number,
  emitTextLine: (line: string) => void,
  tMs: number,
): void {
  const b = state.rfBench;
  b.seq += 1;
  const progress = Math.min(1, b.seq / Math.max(1, b.totalTicks));

  // Realistic walk-away RSSI sweep (-46 dBm -> -78 dBm) so σ_RSSI > 3 dB over 20+ samples
  const rssiWalk = -46 - 30 * progress + Math.sin(progress * Math.PI * 3) * 3.5;
  const rssiNoise = (state.rfRand() - 0.5) * 3.0;
  const rssi = Math.round(Math.max(-92, Math.min(-34, rssiWalk + rssiNoise)));
  const snrNorm = Math.max(0.08, Math.min(1, (rssi + 88) / 44));

  const coexPenalty = b.coex ? 0.66 : 1.0;
  const dtSec = 1 / sampleRateHz;
  let mbps: number;
  let rttMs: number | null = null;
  let rttMinMs: number | null = null;
  let rttP95Ms: number | null = null;
  let jitterMs: number | null = null;
  let lossPct = 0;

  if (b.proto === 'udp_echo') {
    const nominalMbps = (b.pps * b.chunkBytes * 8) / 1_000_000;
    const lossBase = (1 - snrNorm) * 2.2 + (b.coex ? 2.8 : 0.15);
    lossPct = Number(Math.max(0, Math.min(25, lossBase + (state.rfRand() - 0.5) * 0.8)).toFixed(2));
    mbps = Number(Math.max(0.05, nominalMbps * (1 - lossPct / 100) * coexPenalty).toFixed(3));
    const baseRtt = 2.1 + (1 - snrNorm) * 7.5 + (b.coex ? 4.6 : 0);
    rttMs = Number(Math.max(0.8, baseRtt + (state.rfRand() - 0.5) * (b.coex ? 3.8 : 1.1)).toFixed(2));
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
    const noise = (state.rfRand() - 0.5) * 1.4;
    mbps = Number(Math.max(1.2, (3.5 + snrNorm * (peakCap - 3.5)) * coexPenalty + noise).toFixed(2));
    if (b.coex && b.seq % 3 === 0) {
      // Keep BLE activity visible in Split/BLE panels during Coex Stress
      emitBleBurst(state, emitTextLine, tMs + 5, 1);
    }
  }

  const bytes = Math.round((mbps * 1_000_000 * dtSec) / 8);
  b.totalBytes += bytes;
  b.sumMbps += mbps;
  if (mbps > b.peakMbps) b.peakMbps = mbps;
  b.sumRssi += rssi;
  b.sumLossPct += lossPct;

  emitTextLine(
    JSON.stringify({
      rf: 'rf_bench_sample',
      proto: b.proto,
      seq: b.seq,
      mbps,
      rssi,
      ...(rttMs !== null
        ? { rtt_ms: rttMs, rtt_min_ms: rttMinMs, rtt_p95_ms: rttP95Ms, jitter_ms: jitterMs }
        : {}),
      loss_pct: lossPct,
      bytes,
      coex: b.coex,
      t_ms: tMs,
    }),
  );

  if (b.seq >= b.totalTicks) {
    finishRfBench(state, sampleRateHz, emitTextLine, tMs, false);
  }
}

export function applyWirelessRfCommand(
  state: WirelessRfControllerState,
  cmd: Record<string, unknown>,
  ctx: WirelessRfCommandContext,
): void {
  if (typeof cmd.cmd !== 'string') return;
  const { nowMs, sampleRateHz, emitTextLine } = ctx;

  if (cmd.cmd === 'rf_mode') {
    if (cmd.mode === 'wifi' || cmd.mode === 'ble' || cmd.mode === 'coex') {
      state.rf.mode = cmd.mode;
      emitRfStatus(state, emitTextLine, nowMs, false);
      if (cmd.mode === 'ble') {
        emitBleBurst(state, emitTextLine, nowMs, 2);
      } else {
        emitWifiSweep(state, emitTextLine, nowMs);
      }
    }
    return;
  }

  if (cmd.cmd === 'rf_scan_wifi') {
    emitRfStatus(state, emitTextLine, nowMs, true);
    emitWifiSweep(state, emitTextLine, nowMs);
    emitRfStatus(state, emitTextLine, nowMs + 120, false);
    return;
  }

  if (cmd.cmd === 'rf_scan_ble') {
    emitRfStatus(state, emitTextLine, nowMs, true);
    emitBleBurst(state, emitTextLine, nowMs, SIM_BLE_DEVS.length);
    emitRfStatus(state, emitTextLine, nowMs + 150, false);
    return;
  }

  if (cmd.cmd === 'rf_auto') {
    if (typeof cmd.enabled === 'boolean') state.rf.auto = cmd.enabled;
    if (typeof cmd.interval_ms === 'number' && Number.isFinite(cmd.interval_ms)) {
      state.rf.intervalMs = Math.max(2000, Math.min(60_000, Math.round(cmd.interval_ms)));
    }
    emitRfStatus(state, emitTextLine, nowMs, false);
    return;
  }

  if (cmd.cmd === 'rf_bench_wifi') {
    const proto = cmd.proto === 'tcp_rx' || cmd.proto === 'udp_echo' ? cmd.proto : 'tcp_tx';
    const host =
      typeof cmd.host === 'string' && cmd.host.trim() ? cmd.host.trim().slice(0, 63) : '127.0.0.1';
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

    if (!state.rfBench.active) {
      state.rfBench.prevAuto = state.rf.auto;
    }
    state.rf.auto = false;
    state.rfBench = {
      active: true,
      proto,
      host,
      port,
      durationMs,
      chunkBytes,
      pps,
      coex,
      prevAuto: state.rfBench.prevAuto,
      seq: 0,
      totalTicks: Math.max(4, Math.round((durationMs / 1000) * sampleRateHz)),
      totalBytes: 0,
      sumMbps: 0,
      peakMbps: 0,
      sumRssi: 0,
      rttSamples: [],
      jitterMs: 0,
      prevRttMs: null,
      sumLossPct: 0,
    };
    emitTextLine(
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
    emitTextLine(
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
    return;
  }

  if (cmd.cmd === 'rf_bench_stop') {
    if (state.rfBench.active) {
      finishRfBench(state, sampleRateHz, emitTextLine, nowMs, true);
    } else {
      emitTextLine(
        JSON.stringify({
          rf: 'rf_bench_status',
          state: 'idle',
          proto: state.rfBench.proto,
          host: state.rfBench.host,
          port: state.rfBench.port,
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

export function stepWirelessRfScenario(
  state: WirelessRfControllerState,
  ctx: WirelessRfStepContext,
): void {
  const { tickCount, tMs, sampleRateHz, emitTextLine } = ctx;

  if (state.rfBench.active) {
    stepRfBench(state, sampleRateHz, emitTextLine, tMs);
    return;
  }

  if (tickCount === 1) {
    emitRfStatus(state, emitTextLine, tMs, false);
    if (state.rf.mode === 'wifi' || state.rf.mode === 'coex') {
      emitWifiSweep(state, emitTextLine, tMs);
    }
    if (state.rf.mode === 'ble' || state.rf.mode === 'coex') {
      emitBleBurst(state, emitTextLine, tMs + 100, 3);
    }
    return;
  }

  if (!state.rf.auto) return;
  const wifiEveryTicks = Math.max(4, Math.round((state.rf.intervalMs / 1000) * sampleRateHz));
  if ((state.rf.mode === 'wifi' || state.rf.mode === 'coex') && tickCount % wifiEveryTicks === 0) {
    emitWifiSweep(state, emitTextLine, tMs);
  }
  if (state.rf.mode === 'ble' || state.rf.mode === 'coex') {
    emitBleBurst(state, emitTextLine, tMs, 2);
  }
}
