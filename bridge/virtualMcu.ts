/**
 * Closed-Loop Virtual MCU Simulator for OpenSerial-Studio.
 *
 * Simulates microcontrollers streaming real-time hardware telemetry with microsecond
 * timebase (`t_us`), while responding dynamically to incoming control commands across
 * DSP, PID, IoT, 3D Raymarching GPU, Wireless & RF Lab, and Virtual Shield HIL.
 */

import {
  applyTelemetryScenarioCommand,
  createDspState,
  createGpuState,
  createIotState,
  createPidState,
  stepTelemetryScenario,
  type DspSimState,
  type GpuSimState,
  type IotSimState,
  type PidSimState,
} from './sim/telemetryScenarios.ts';
import {
  applyVirtualShieldInput,
  createInitialShieldState,
  recomputeShieldActuators,
  stepVirtualShieldScenario,
  type VirtualShieldSimState,
} from './sim/virtualShieldScenario.ts';
import {
  applyWirelessRfCommand,
  createWirelessRfState,
  resetWirelessRfState,
  stepWirelessRfScenario,
  type RfScenarioState,
  type WirelessRfControllerState,
} from './sim/wirelessRfScenario.ts';

export type SimulationScenario =
  | 'dsp_harmonics'
  | 'pid_motor'
  | 'iot_env'
  | 'raymarcher_gpu'
  | 'wireless_rf'
  | 'virtual_shield';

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

  // --- Live Scenario States (directly accessible & mutable by callers/tests) ---
  public dsp: DspSimState = createDspState();
  public pid: PidSimState = createPidState();
  public iot: IotSimState = createIotState();
  public gpu: GpuSimState = createGpuState();

  private wirelessRf: WirelessRfControllerState = createWirelessRfState();
  public rf: RfScenarioState = this.wirelessRf.rf;

  public shield: VirtualShieldSimState = createInitialShieldState();

  constructor(
    optionsOrScenario: VirtualMcuOptions | SimulationScenario = 'dsp_harmonics',
    sampleRateHz?: number,
  ) {
    const defaultRate = (sc: SimulationScenario): number =>
      sc === 'dsp_harmonics'
        ? 50
        : sc === 'raymarcher_gpu'
          ? 40
          : sc === 'wireless_rf'
            ? 4
            : sc === 'virtual_shield'
              ? 10
              : 20;

    if (typeof optionsOrScenario === 'string') {
      this.scenario = optionsOrScenario;
      this.sampleRateHz = sampleRateHz ?? defaultRate(this.scenario);
    } else {
      this.scenario = optionsOrScenario.scenario ?? 'dsp_harmonics';
      this.sampleRateHz =
        sampleRateHz ?? optionsOrScenario.sampleRateHz ?? defaultRate(this.scenario);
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
    resetWirelessRfState(this.wirelessRf);
    this.shield = createInitialShieldState();
    recomputeShieldActuators(this.shield);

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
    applyTelemetryScenarioCommand(
      { dsp: this.dsp, pid: this.pid, iot: this.iot, gpu: this.gpu },
      cmd,
    );

    if (this.scenario === 'wireless_rf' && typeof cmd.cmd === 'string') {
      const nowMs = Math.max(0, Math.floor((Date.now() * 1000 - this.baseEpochMicros) / 1000));
      applyWirelessRfCommand(this.wirelessRf, cmd, {
        nowMs,
        sampleRateHz: this.sampleRateHz,
        emitTextLine: (line) => this.emitTextLine(line),
      });
    }

    if (
      this.scenario === 'virtual_shield' &&
      cmd.vs_in !== null &&
      typeof cmd.vs_in === 'object' &&
      !Array.isArray(cmd.vs_in)
    ) {
      applyVirtualShieldInput(this.shield, cmd.vs_in as Record<string, unknown>, (line) =>
        this.emitTextLine(line),
      );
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

  /**
   * Advances simulation physics by one step and emits telemetry frame.
   */
  public step(): void {
    this.tickCount++;
    const dt = 1.0 / this.sampleRateHz;
    const currentMicros = this.baseEpochMicros + Math.floor(this.tickCount * dt * 1000000);
    const tSec = this.tickCount * dt;

    if (this.scenario === 'wireless_rf') {
      stepWirelessRfScenario(this.wirelessRf, {
        tickCount: this.tickCount,
        tMs: Math.floor(tSec * 1000),
        sampleRateHz: this.sampleRateHz,
        emitTextLine: (line) => this.emitTextLine(line),
      });
      return;
    }

    if (this.scenario === 'virtual_shield') {
      stepVirtualShieldScenario(this.shield, this.tickCount, currentMicros, (line) =>
        this.emitTextLine(line),
      );
      return;
    }

    const { payloadString, rawPayloadBytes } = stepTelemetryScenario(
      this.scenario,
      { dsp: this.dsp, pid: this.pid, iot: this.iot, gpu: this.gpu },
      { dt, tSec, currentMicros },
    );
    this.emitTextLine(payloadString, rawPayloadBytes);
  }
}
