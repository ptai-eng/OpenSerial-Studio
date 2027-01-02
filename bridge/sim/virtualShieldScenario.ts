/**
 * Virtual Shield (Closed-Loop HIL) scenario engine for VirtualMcuSimulator:
 * - Processes `vs_in` button/sensor packets (phys, adc10, adc12, active-low/high)
 * - Drives bargraph LEDs, thermal RGB, 7-seg, LCD pages, servo, and alarm buzzer
 */

export interface VirtualShieldSimState {
  btnPressed: boolean[];
  btnMask: number;
  temp: number;
  hum: number;
  lux: number;
  dist: number;
  p0: number;
  p1: number;
  alarmMuted: boolean;
  page: number;
  ledMask: number;
  servoDeg: number;
  rgb: [number, number, number];
  buzzerFreq: number;
  buzzerOn: boolean;
}

export function createInitialShieldState(): VirtualShieldSimState {
  return {
    btnPressed: [false, false, false, false, false, false, false, false],
    btnMask: 0,
    temp: 25.0,
    hum: 55.0,
    lux: 450,
    dist: 30.0,
    p0: 50,
    p1: 25,
    alarmMuted: false,
    page: 0,
    ledMask: 0x03,
    servoDeg: 90,
    rgb: [24, 180, 140],
    buzzerFreq: 0,
    buzzerOn: false,
  };
}

export function recomputeShieldActuators(s: VirtualShieldSimState): void {
  // Bargraph LEDs (0..3) from proximity + pressed button bit echo (0..7)
  let barMask = 0;
  if (s.dist <= 15) barMask = 0x0f;
  else if (s.dist <= 30) barMask = 0x07;
  else if (s.dist <= 60) barMask = 0x03;
  else if (s.dist <= 120) barMask = 0x01;

  let pressedMask = 0;
  for (let i = 0; i < 8; i++) {
    if (s.btnPressed[i]) pressedMask |= 1 << i;
  }
  s.ledMask = (barMask ^ (pressedMask & 0x0f)) | (pressedMask & 0xf0);

  // Thermal RGB scaled by Potentiometer P1 brightness
  const gain = Math.max(0.15, Math.min(1, s.p1 / 100));
  let baseR = 20;
  let baseG = 200;
  let baseB = 220;
  if (s.temp >= 38) {
    baseR = 255;
    baseG = 56;
    baseB = 48;
  } else if (s.temp >= 28) {
    baseR = 245;
    baseG = 180;
    baseB = 32;
  }
  s.rgb = [
    Math.round(baseR * gain),
    Math.round(baseG * gain),
    Math.round(baseB * gain),
  ];

  // Buzzer prioritizes manual test hold on B3, otherwise over-temp alert (>= 40C)
  if (s.btnPressed[3]) {
    s.buzzerOn = true;
    s.buzzerFreq = 880;
  } else if (s.temp >= 40 && !s.alarmMuted) {
    s.buzzerOn = true;
    s.buzzerFreq = 1200;
  } else {
    s.buzzerOn = false;
    s.buzzerFreq = 0;
  }
}

export function emitShieldFrame(
  s: VirtualShieldSimState,
  emitTextLine: (line: string) => void,
): void {
  let line0 = '';
  let line1 = '';
  let seg7 = s.temp.toFixed(1);

  if (s.page === 0) {
    line0 = `T:${s.temp.toFixed(1)}C H:${Math.round(s.hum)}%`;
    line1 = `D:${Math.round(s.dist)}cm P0:${Math.round(s.p0)}%`;
    seg7 = s.temp.toFixed(1);
  } else if (s.page === 1) {
    line0 = `SRV:${String(s.servoDeg).padStart(3, ' ')}d L:${Math.round(s.lux)}`;
    line1 = `P0:${Math.round(s.p0)}% P1:${Math.round(s.p1)}%`;
    seg7 = `${String(s.servoDeg).padStart(3, ' ')}d`;
  } else {
    line0 = `BTN:0x${s.btnMask.toString(16).toUpperCase().padStart(2, '0')} PG:3`;
    line1 = s.temp >= 40 && !s.alarmMuted ? 'ALARM: OVERTEMP!' : 'HIL: NOMINAL OK';
    seg7 = `${Math.round(s.dist)}.`;
  }

  const vsPayload = {
    vs: {
      lcd: [line0.slice(0, 20), line1.slice(0, 20)],
      led_mask: s.ledMask,
      rgb: s.rgb,
      seg7,
      servo: s.servoDeg,
      buzzer: {
        freq: s.buzzerFreq,
        on: s.buzzerOn,
      },
    },
  };
  emitTextLine(JSON.stringify(vsPayload));
}

export function applyVirtualShieldInput(
  s: VirtualShieldSimState,
  vsIn: Record<string, unknown>,
  emitTextLine: (line: string) => void,
): void {
  let changed = false;

  if (typeof vsIn.mask === 'number' && Number.isFinite(vsIn.mask)) {
    s.btnMask = Math.max(0, Math.min(255, Math.trunc(vsIn.mask)));
    changed = true;
  }

  if (typeof vsIn.btn === 'number' && Number.isFinite(vsIn.btn)) {
    const btnIdx = Math.max(0, Math.min(7, Math.trunc(vsIn.btn)));
    const pol = vsIn.pol === 'low' ? 'low' : 'high';
    const rawLevel = vsIn.state === 1 ? 1 : vsIn.state === 0 ? 0 : null;
    if (rawLevel !== null) {
      const prevPressed = s.btnPressed[btnIdx];
      const nextPressed = pol === 'low' ? rawLevel === 0 : rawLevel === 1;
      s.btnPressed[btnIdx] = nextPressed;
      changed = true;

      // Edge-triggered button actions on MCU
      if (!prevPressed && nextPressed) {
        if (btnIdx === 0) {
          s.page = (s.page + 1) % 3;
        } else if (btnIdx === 1) {
          s.alarmMuted = !s.alarmMuted;
        } else if (btnIdx === 2) {
          s.servoDeg = s.servoDeg >= 180 ? 0 : Math.min(180, s.servoDeg + 30);
        }
      }
    }
  }

  const mode = vsIn.mode === 'adc12' || vsIn.mode === 'adc10' ? vsIn.mode : 'phys';
  const maxCounts = mode === 'adc12' ? 4095 : 1023;
  const vref = mode === 'adc12' ? 3.3 : 5.0;

  if (typeof vsIn.temp === 'number' && Number.isFinite(vsIn.temp)) {
    const physTemp = mode === 'phys' ? vsIn.temp : ((vsIn.temp / maxCounts) * vref) / 0.01;
    s.temp = Math.max(-10, Math.min(150, Number(physTemp.toFixed(1))));
    changed = true;
  }
  if (typeof vsIn.hum === 'number' && Number.isFinite(vsIn.hum)) {
    s.hum = Math.max(0, Math.min(100, Number(vsIn.hum.toFixed(1))));
    changed = true;
  }
  if (typeof vsIn.lux === 'number' && Number.isFinite(vsIn.lux)) {
    const physLux = mode === 'phys' ? vsIn.lux : (vsIn.lux / maxCounts) * 1000;
    s.lux = Math.max(0, Math.min(1000, Math.round(physLux)));
    changed = true;
  }
  if (typeof vsIn.dist === 'number' && Number.isFinite(vsIn.dist)) {
    s.dist = Math.max(2, Math.min(400, Number(vsIn.dist.toFixed(1))));
    changed = true;
  }
  if (typeof vsIn.p0 === 'number' && Number.isFinite(vsIn.p0)) {
    const physP0 = mode === 'phys' ? vsIn.p0 : (vsIn.p0 / maxCounts) * 100;
    s.p0 = Math.max(0, Math.min(100, Number(physP0.toFixed(1))));
    s.servoDeg = Math.round((s.p0 / 100) * 180);
    changed = true;
  }
  if (typeof vsIn.p1 === 'number' && Number.isFinite(vsIn.p1)) {
    const physP1 = mode === 'phys' ? vsIn.p1 : (vsIn.p1 / maxCounts) * 100;
    s.p1 = Math.max(0, Math.min(100, Number(physP1.toFixed(1))));
    changed = true;
  }

  if (changed) {
    recomputeShieldActuators(s);
    emitShieldFrame(s, emitTextLine);
  }
}

export function stepVirtualShieldScenario(
  s: VirtualShieldSimState,
  tickCount: number,
  currentMicros: number,
  emitTextLine: (line: string) => void,
): void {
  emitShieldFrame(s, emitTextLine);
  if (tickCount === 1 || tickCount % 2 === 0) {
    emitTextLine(
      JSON.stringify({
        t_us: currentMicros,
        Temp_C: s.temp,
        Hum_pct: s.hum,
        Lux: s.lux,
        Dist_cm: s.dist,
        Servo_deg: s.servoDeg,
        Pot0_pct: s.p0,
      }),
    );
  }
}
