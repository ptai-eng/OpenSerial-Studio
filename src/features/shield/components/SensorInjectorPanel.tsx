import React, { useEffect, useMemo, useRef } from 'react';
import { Activity, Send, Sliders } from 'lucide-react';
import {
  SENSOR_BOUNDS,
  encodeShieldSensorsPayload,
  evaluateSensorWaveform,
  type SensorChannelId,
  type SensorEncodingMode,
  type SensorWaveform,
  type ShieldSensorValues,
} from '../../../lib/virtualShield';
import { cn } from '../../../lib/utils';

interface SensorInjectorPanelProps {
  sensors: ShieldSensorValues;
  waveforms: Record<SensorChannelId, SensorWaveform>;
  sensorMode: SensorEncodingMode;
  sensorRateHz: number;
  autoStream: boolean;
  isConnected: boolean;
  onSensorModeChange: (mode: SensorEncodingMode) => void;
  onRateChange: (rateHz: number) => void;
  onToggleAutoStream: (enabled: boolean) => void;
  onSensorChange: (channel: SensorChannelId, value: number) => void;
  onSensorsBatchChange: (patch: Partial<ShieldSensorValues>) => void;
  onWaveformChange: (channel: SensorChannelId, waveform: SensorWaveform) => void;
  onScheduleSensors: (
    nextSensors: ShieldSensorValues,
    mode: SensorEncodingMode,
    rateHz: number,
  ) => void;
  onFlushSensorsNow: (sensors: ShieldSensorValues, mode: SensorEncodingMode) => void;
}

const CHANNEL_ORDER: readonly SensorChannelId[] = ['temp', 'hum', 'lux', 'dist', 'p0', 'p1'];
const WAVEFORM_OPTIONS: readonly SensorWaveform[] = ['manual', 'sine', 'ramp', 'step', 'noise'];

export const SensorInjectorPanel: React.FC<SensorInjectorPanelProps> = ({
  sensors,
  waveforms,
  sensorMode,
  sensorRateHz,
  autoStream,
  isConnected,
  onSensorModeChange,
  onRateChange,
  onToggleAutoStream,
  onSensorChange,
  onSensorsBatchChange,
  onWaveformChange,
  onScheduleSensors,
  onFlushSensorsNow,
}) => {
  const sensorsRef = useRef(sensors);
  sensorsRef.current = sensors;

  const waveformsRef = useRef(waveforms);
  waveformsRef.current = waveforms;

  const modeRef = useRef(sensorMode);
  modeRef.current = sensorMode;

  const rateRef = useRef(sensorRateHz);
  rateRef.current = sensorRateHz;

  const encodedPreview = useMemo(
    () => encodeShieldSensorsPayload(sensors, sensorMode),
    [sensors, sensorMode],
  );

  // Continuous 10-20 Hz waveform + telemetry auto-stream loop while enabled & connected
  useEffect(() => {
    if (!autoStream || !isConnected) return;

    const safeRate = Math.max(10, Math.min(20, Math.round(sensorRateHz || 10)));
    const intervalMs = Math.round(1000 / safeRate);

    const timer = setInterval(() => {
      const tSec = performance.now() / 1000;
      const current = sensorsRef.current;
      const wfMap = waveformsRef.current;
      const next: ShieldSensorValues = { ...current };
      let changed = false;

      for (const ch of CHANNEL_ORDER) {
        const wf = wfMap[ch];
        if (wf !== 'manual') {
          const bounds = SENSOR_BOUNDS[ch];
          const sampled = evaluateSensorWaveform(
            wf,
            tSec,
            bounds.min,
            bounds.max,
            current[ch],
            4,
          );
          const rounded =
            bounds.step >= 1 ? Math.round(sampled) : Math.round(sampled * 10) / 10;
          if (rounded !== current[ch]) {
            next[ch] = rounded;
            changed = true;
          }
        }
      }

      if (changed) {
        onSensorsBatchChange(next);
      }
      onScheduleSensors(next, modeRef.current, rateRef.current);
    }, intervalMs);

    return () => clearInterval(timer);
  }, [autoStream, isConnected, sensorRateHz, onSensorsBatchChange, onScheduleSensors]);

  const handleSliderChange = (ch: SensorChannelId, rawVal: number) => {
    onSensorChange(ch, rawVal);
    if (isConnected) {
      const next = { ...sensors, [ch]: rawVal };
      onScheduleSensors(next, sensorMode, sensorRateHz);
    }
  };

  const formatEncodedHint = (ch: SensorChannelId): string => {
    if (sensorMode === 'phys') return '';
    if (ch === 'dist') {
      return `${encodedPreview.echo_us ?? 0} µs`;
    }
    if (ch === 'hum') {
      return `${encodedPreview.hum} %RH`;
    }
    const countVal = encodedPreview[ch];
    return `${countVal} ${sensorMode === 'adc12' ? 'ADC12' : 'ADC10'}`;
  };

  return (
    <section
      aria-label="Virtual sensor and potentiometer injector"
      className="rounded-2xl border border-line bg-surface p-4 flex flex-col gap-3 shadow-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-accent" aria-hidden="true" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-fg">
            Sensor &amp; ADC Injector
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!isConnected}
            onClick={() => onToggleAutoStream(!autoStream)}
            aria-pressed={autoStream}
            className={cn(
              'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-40',
              autoStream
                ? 'border-accent-border bg-accent-dim text-accent-fg'
                : 'border-line bg-surface-2 text-fg-muted hover:text-fg hover:bg-surface-hover',
            )}
            title="Stream sensor frames at selected rate (10–20 Hz)"
          >
            <Activity className="w-3 h-3" aria-hidden="true" />
            {autoStream ? `Streaming ${sensorRateHz}Hz` : 'Auto-Stream'}
          </button>

          <button
            type="button"
            disabled={!isConnected}
            onClick={() => onFlushSensorsNow(sensors, sensorMode)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-accent-border bg-accent-dim text-[11px] font-medium text-accent-fg hover:bg-surface-hover disabled:opacity-40 transition-colors"
            title="Push sensor frame immediately"
          >
            <Send className="w-3 h-3" aria-hidden="true" />
            Push Now
          </button>
        </div>
      </div>

      {/* Encoding mode + stream frequency toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div
          role="group"
          aria-label="Sensor output encoding mode"
          className="inline-flex rounded-lg border border-line bg-inset p-0.5"
        >
          {(['phys', 'adc12', 'adc10'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                onSensorModeChange(m);
                if (isConnected) {
                  onScheduleSensors(sensors, m, sensorRateHz);
                }
              }}
              className={cn(
                'px-2 py-0.5 rounded-md font-mono transition-colors',
                sensorMode === m
                  ? 'bg-accent-dim text-accent-fg font-medium'
                  : 'text-fg-muted hover:text-fg',
              )}
              title={
                m === 'phys'
                  ? 'Physical engineering units'
                  : m === 'adc12'
                    ? '12-bit 0..4095 ADC counts (3.3V) + echo_us'
                    : '10-bit 0..1023 ADC counts (5.0V) + echo_us'
              }
            >
              {m.toUpperCase()}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-fg-muted font-mono">
          <span>Rate</span>
          <select
            aria-label="Sensor TX rate in Hertz"
            value={sensorRateHz}
            onChange={(e) => onRateChange(Number(e.target.value))}
            className="rounded-lg border border-line-strong bg-inset px-2 py-0.5 text-[11px] text-fg focus:outline-none focus:border-accent"
          >
            {[10, 12, 15, 20].map((hz) => (
              <option key={hz} value={hz}>
                {hz} Hz
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* 6 sensor / potentiometer sliders */}
      <div className="space-y-2.5">
        {CHANNEL_ORDER.map((ch) => {
          const bounds = SENSOR_BOUNDS[ch];
          const val = sensors[ch];
          const wf = waveforms[ch];
          const adcHint = formatEncodedHint(ch);

          return (
            <div
              key={ch}
              className="rounded-xl border border-line bg-inset px-3 py-2 flex flex-col gap-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label
                    htmlFor={`shield-sensor-${ch}`}
                    className="text-xs font-medium text-fg"
                  >
                    {bounds.label}
                  </label>
                  <span className="text-[11px] font-mono text-accent-fg">
                    {val} {bounds.unit}
                  </span>
                  {adcHint && (
                    <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-line text-[10px] font-mono text-fg-muted">
                      {adcHint}
                    </span>
                  )}
                </div>

                <select
                  aria-label={`${bounds.label} waveform`}
                  value={wf}
                  onChange={(e) => onWaveformChange(ch, e.target.value as SensorWaveform)}
                  className="rounded-md border border-line-strong bg-surface-2 px-1.5 py-0.5 text-[10px] font-mono text-fg focus:outline-none focus:border-accent"
                >
                  {WAVEFORM_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2.5">
                <input
                  id={`shield-sensor-${ch}`}
                  type="range"
                  min={bounds.min}
                  max={bounds.max}
                  step={bounds.step}
                  value={val}
                  onChange={(e) => handleSliderChange(ch, Number(e.target.value))}
                  className="w-full accent-accent cursor-pointer"
                />
                <input
                  type="number"
                  aria-label={`${bounds.label} numeric value`}
                  min={bounds.min}
                  max={bounds.max}
                  step={bounds.step}
                  value={val}
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    if (Number.isFinite(num)) {
                      handleSliderChange(ch, num);
                    }
                  }}
                  className="w-16 rounded-lg border border-line-strong bg-surface-2 px-1.5 py-0.5 text-right text-[11px] font-mono text-fg focus:outline-none focus:border-accent"
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
