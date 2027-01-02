/**
 * Closed-loop physics & GPU telemetry scenario engines for VirtualMcuSimulator:
 * - `dsp_harmonics` (dual-tone harmonic waveform + vibration)
 * - `pid_motor` (2nd-order discrete-time closed-loop motor controller)
 * - `iot_env` (thermal/humidity/battery plotter stream with fan & relay)
 * - `raymarcher_gpu` (64-core RISC-V binary 8-byte pixel scanline renderer)
 */

import { raymarchPixel, encodeBinaryPixelPacket } from '../../src/lib/framebuffer.ts';

export type TelemetryScenarioKind =
  | 'dsp_harmonics'
  | 'pid_motor'
  | 'iot_env'
  | 'raymarcher_gpu';

export interface DspSimState {
  f1Hz: number;
  f2Hz: number;
  a1: number;
  a2: number;
  dcOffset: number;
  noiseAmp: number;
  f1: number;
}

export interface PidSimState {
  setpointRpm: number;
  currentRpm: number;
  velocity: number;
  integral: number;
  lastError: number;
  kp: number;
  ki: number;
  kd: number;
  rpm: number;
  setpoint: number;
}

export interface IotSimState {
  tempC: number;
  humidityPct: number;
  vbatV: number;
  fanPwm: number;
  relay1: number;
}

export interface GpuSimState {
  width: number;
  height: number;
  rotX: number;
  rotY: number;
  lightIntensity: number;
  currentScanY: number;
  cam_rot_x: number;
  cam_rot_y: number;
}

export interface TelemetryScenariosState {
  dsp: DspSimState;
  pid: PidSimState;
  iot: IotSimState;
  gpu: GpuSimState;
}

export interface TelemetryStepContext {
  dt: number;
  tSec: number;
  currentMicros: number;
}

export interface TelemetryStepResult {
  payloadString: string;
  rawPayloadBytes: Uint8Array | null;
}

export function createDspState(): DspSimState {
  return {
    f1Hz: 4.0,
    f2Hz: 9.5,
    a1: 2.0,
    a2: 0.85,
    dcOffset: 2.5,
    noiseAmp: 0.05,
    get f1() {
      return this.f1Hz;
    },
    set f1(v: number) {
      this.f1Hz = v;
    },
  };
}

export function createPidState(): PidSimState {
  return {
    setpointRpm: 1000.0,
    currentRpm: 0.0,
    velocity: 0.0,
    integral: 0.0,
    lastError: 0.0,
    kp: 0.45,
    ki: 0.08,
    kd: 0.02,
    get rpm() {
      return this.currentRpm;
    },
    set rpm(v: number) {
      this.currentRpm = v;
    },
    get setpoint() {
      return this.setpointRpm;
    },
    set setpoint(v: number) {
      this.setpointRpm = v;
    },
  };
}

export function createIotState(): IotSimState {
  return {
    tempC: 28.5,
    humidityPct: 62.0,
    vbatV: 3.84,
    fanPwm: 0,
    relay1: 0,
  };
}

export function createGpuState(): GpuSimState {
  return {
    width: 160,
    height: 120,
    rotX: 0.0,
    rotY: 0.0,
    lightIntensity: 1.0,
    currentScanY: 0,
    get cam_rot_x() {
      return this.rotX;
    },
    set cam_rot_x(v: number) {
      this.rotX = v;
    },
    get cam_rot_y() {
      return this.rotY;
    },
    set cam_rot_y(v: number) {
      this.rotY = v;
    },
  };
}

/**
 * Applies DSP, PID, IoT, and GPU tuning fields unconditionally onto the live
 * simulator state references (preserving cross-scenario command ergonomics).
 */
export function applyTelemetryScenarioCommand(
  state: TelemetryScenariosState,
  cmd: Record<string, unknown>,
): void {
  // DSP parameters
  if (typeof cmd.f1 === 'number') state.dsp.f1Hz = cmd.f1;
  if (typeof cmd.f1Hz === 'number') state.dsp.f1Hz = cmd.f1Hz;
  if (typeof cmd.f1_hz === 'number') state.dsp.f1Hz = cmd.f1_hz;
  if (typeof cmd.harm_amp === 'number') state.dsp.a2 = cmd.harm_amp;
  if (typeof cmd.noise === 'number') state.dsp.noiseAmp = cmd.noise;
  if (typeof cmd.noise_v === 'number') state.dsp.noiseAmp = cmd.noise_v;

  // PID parameters
  if (typeof cmd.Kp === 'number') state.pid.kp = cmd.Kp;
  if (typeof cmd.kp === 'number') state.pid.kp = cmd.kp;
  if (typeof cmd.Ki === 'number') state.pid.ki = cmd.Ki;
  if (typeof cmd.ki === 'number') state.pid.ki = cmd.ki;
  if (typeof cmd.Kd === 'number') state.pid.kd = cmd.Kd;
  if (typeof cmd.kd === 'number') state.pid.kd = cmd.kd;
  if (typeof cmd.Setpoint_rpm === 'number') state.pid.setpointRpm = cmd.Setpoint_rpm;
  if (typeof cmd.setpoint === 'number') state.pid.setpointRpm = cmd.setpoint;

  // IoT parameters
  if (typeof cmd.FAN_PWM === 'number') state.iot.fanPwm = Math.max(0, Math.min(255, cmd.FAN_PWM));
  if (typeof cmd.RELAY_1 === 'number') state.iot.relay1 = cmd.RELAY_1 ? 1 : 0;

  // GPU Raymarcher parameters
  if (typeof cmd.cam_rot_x === 'number') state.gpu.rotX = cmd.cam_rot_x;
  if (typeof cmd.cam_rot_y === 'number') state.gpu.rotY = cmd.cam_rot_y;
  if (typeof cmd.light_intensity === 'number') state.gpu.lightIntensity = cmd.light_intensity;
  if (typeof cmd.light_val === 'number') state.gpu.lightIntensity = cmd.light_val / 100.0;
}

export function stepTelemetryScenario(
  scenario: TelemetryScenarioKind,
  state: TelemetryScenariosState,
  ctx: TelemetryStepContext,
): TelemetryStepResult {
  const { dt, tSec, currentMicros } = ctx;

  if (scenario === 'dsp_harmonics') {
    const noise = (Math.random() - 0.5) * 2.0 * state.dsp.noiseAmp;
    const sigV =
      state.dsp.dcOffset +
      state.dsp.a1 * Math.sin(2 * Math.PI * state.dsp.f1Hz * tSec) +
      state.dsp.a2 * Math.sin(2 * Math.PI * state.dsp.f2Hz * tSec) +
      noise;

    const vibG = 1.2 * Math.sin(2 * Math.PI * 6.25 * tSec);

    const payload = {
      t_us: currentMicros,
      Signal_V: Number(sigV.toFixed(4)),
      Vibration_g: Number(vibG.toFixed(4)),
    };
    return { payloadString: JSON.stringify(payload), rawPayloadBytes: null };
  }

  if (scenario === 'pid_motor') {
    const error = state.pid.setpointRpm - state.pid.currentRpm;
    state.pid.integral = Math.max(-500, Math.min(500, state.pid.integral + error * dt));
    const derivative = (error - state.pid.lastError) / dt;
    state.pid.lastError = error;

    const pidOutput =
      state.pid.kp * error + state.pid.ki * state.pid.integral + state.pid.kd * derivative;
    state.pid.velocity = 0.85 * state.pid.velocity + 0.15 * pidOutput;
    state.pid.currentRpm = Math.max(0, state.pid.currentRpm + state.pid.velocity * dt * 8.0);
    const currentMa = Math.max(
      40,
      120 + Math.abs(state.pid.velocity) * 1.5 + state.pid.currentRpm * 0.08,
    );

    const payload = {
      t_us: currentMicros,
      Setpoint_rpm: Number(state.pid.setpointRpm.toFixed(1)),
      Rotor_rpm: Number(state.pid.currentRpm.toFixed(1)),
      Current_mA: Number(currentMa.toFixed(1)),
    };
    return { payloadString: JSON.stringify(payload), rawPayloadBytes: null };
  }

  if (scenario === 'raymarcher_gpu') {
    const w = state.gpu.width;
    const h = state.gpu.height;
    const linesPerTick = 2; // Render 2 scanlines per simulation step
    const totalPixels = w * linesPerTick;
    const packetLen = 8; // [0xAA, 0x55, X, Y, R, G, B, CORE_ID]

    const pixelBytes = new Uint8Array(totalPixels * packetLen);
    let byteIdx = 0;

    for (let l = 0; l < linesPerTick; l++) {
      const y = state.gpu.currentScanY;
      state.gpu.currentScanY = (state.gpu.currentScanY + 1) % h;

      for (let x = 0; x < w; x++) {
        const px = raymarchPixel(
          x,
          y,
          w,
          h,
          state.gpu.rotX,
          state.gpu.rotY,
          state.gpu.lightIntensity,
        );

        const pkt = encodeBinaryPixelPacket(px);
        pixelBytes.set(pkt, byteIdx);
        byteIdx += 8;
      }
    }

    const companionJson = {
      t_us: currentMicros,
      GPU_FPS: 24.0,
      Active_Cores: 64,
      Scanline: state.gpu.currentScanY,
    };
    return {
      payloadString: JSON.stringify(companionJson),
      rawPayloadBytes: pixelBytes,
    };
  }

  // IoT Environmental Station (Plotter Key:Value format)
  const cooling = (state.iot.fanPwm / 255.0) * 3.5;
  const targetTemp = 24.0 + Math.sin(tSec * 0.1) * 2.0 - cooling;
  state.iot.tempC = 0.95 * state.iot.tempC + 0.05 * targetTemp;
  state.iot.humidityPct = 58.0 + Math.cos(tSec * 0.08) * 6.0;
  state.iot.vbatV = 3.82 + Math.sin(tSec * 0.02) * 0.08;

  const payloadString = `t_us:${currentMicros},Temp:${state.iot.tempC.toFixed(2)}C,Humidity:${state.iot.humidityPct.toFixed(1)}%,Vbat:${state.iot.vbatV.toFixed(2)}V,FanPwm:${state.iot.fanPwm},Relay:${state.iot.relay1}`;
  return { payloadString, rawPayloadBytes: null };
}
