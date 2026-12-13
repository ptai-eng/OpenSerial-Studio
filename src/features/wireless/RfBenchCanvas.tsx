import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeRssiThroughputCorrelation,
  type WifiScatterPoint,
} from '../../lib/rfBench';
import { useCanvasPalette } from '../../hooks/useCanvasPalette';
import { withAlpha } from '../../lib/theme/colorUtils';

export interface TimeSeriesPoint {
  seq: number;
  primary: number; // Mbps (Wi-Fi) or kB/s (BLE)
  secondary: number | null; // RSSI dBm or RTT ms
}

interface RfBenchCanvasProps {
  mode: 'timeseries' | 'scatter';
  series?: readonly TimeSeriesPoint[];
  primaryLabel?: string;
  primaryUnit?: string;
  secondaryLabel?: string;
  secondaryUnit?: string;
  secondaryIsRssi?: boolean;
  scatterPoints?: readonly WifiScatterPoint[];
  emptyMessage?: string;
}

const PAD = { top: 22, right: 52, bottom: 32, left: 52 } as const;

export const RfBenchCanvas: React.FC<RfBenchCanvasProps> = ({
  mode,
  series = [],
  primaryLabel = 'Throughput',
  primaryUnit = 'Mbps',
  secondaryLabel = 'RSSI',
  secondaryUnit = 'dBm',
  secondaryIsRssi = true,
  scatterPoints = [],
  emptyMessage = 'Run a benchmark to populate live telemetry',
}) => {
  const palette = useCanvasPalette();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 640, height: 220 });

  const corr = useMemo(
    () =>
      computeRssiThroughputCorrelation(
        scatterPoints.map((p) => ({ rssi: p.rssi, mbps: p.mbps })),
      ),
    [scatterPoints],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(240, Math.floor(entry.contentRect.width));
        const h = Math.max(180, Math.floor(entry.contentRect.height));
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const W = size.width;
    const H = size.height;
    const plotW = Math.max(40, W - PAD.left - PAD.right);
    const plotH = Math.max(40, H - PAD.top - PAD.bottom);

    // Canvas background
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, W, H);

    // Plot subtle inset fill
    ctx.fillStyle = palette.plot;
    ctx.fillRect(PAD.left, PAD.top, plotW, plotH);

    // Subtle instrument grid
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const y = Math.round(PAD.top + (plotH * i) / yTicks) + 0.5;
      ctx.beginPath();
      ctx.moveTo(PAD.left, y);
      ctx.lineTo(PAD.left + plotW, y);
      ctx.stroke();
    }
    const xTicks = 5;
    for (let i = 0; i <= xTicks; i++) {
      const x = Math.round(PAD.left + (plotW * i) / xTicks) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, PAD.top);
      ctx.lineTo(x, PAD.top + plotH);
      ctx.stroke();
    }

    // Plot border
    ctx.strokeStyle = palette.axis;
    ctx.strokeRect(PAD.left + 0.5, PAD.top + 0.5, plotW, plotH);

    ctx.font = '10px "Geist Mono Variable", ui-monospace, monospace';

    if (mode === 'timeseries') {
      if (series.length === 0) {
        ctx.fillStyle = palette.label;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(emptyMessage, PAD.left + plotW / 2, PAD.top + plotH / 2);
        return;
      }

      const maxPrimary = Math.max(1, ...series.map((p) => p.primary)) * 1.15;
      const secondaryVals = series
        .map((p) => p.secondary)
        .filter((v): v is number => v !== null && Number.isFinite(v));
      const hasSecondary = secondaryVals.length > 0;
      const secMin = secondaryIsRssi ? -95 : 0;
      const secMax = secondaryIsRssi
        ? -25
        : Math.max(5, ...(secondaryVals.length > 0 ? secondaryVals : [10])) * 1.15;

      const xOf = (idx: number) =>
        series.length === 1
          ? PAD.left + plotW / 2
          : PAD.left + (idx / (series.length - 1)) * plotW;
      const yPrimary = (v: number) =>
        PAD.top + plotH - (Math.max(0, Math.min(maxPrimary, v)) / maxPrimary) * plotH;
      const ySecondary = (v: number) => {
        const norm = (v - secMin) / Math.max(1e-6, secMax - secMin);
        return PAD.top + plotH - Math.max(0, Math.min(1, norm)) * plotH;
      };

      // Left Y-axis ticks (Primary throughput)
      ctx.fillStyle = palette.accentFg;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let i = 0; i <= yTicks; i++) {
        const val = maxPrimary * (1 - i / yTicks);
        const y = PAD.top + (plotH * i) / yTicks;
        ctx.fillText(val >= 100 ? val.toFixed(0) : val.toFixed(1), PAD.left - 6, y);
      }

      // Right Y-axis ticks (Secondary RSSI or RTT — uses warnFg for WCAG AA on light canvas)
      if (hasSecondary) {
        ctx.fillStyle = palette.warnFg;
        ctx.textAlign = 'left';
        for (let i = 0; i <= yTicks; i++) {
          const val = secMax - ((secMax - secMin) * i) / yTicks;
          const y = PAD.top + (plotH * i) / yTicks;
          ctx.fillText(
            secondaryIsRssi ? `${Math.round(val)}` : val.toFixed(1),
            PAD.left + plotW + 6,
            y,
          );
        }
      }

      // X-axis sample labels
      ctx.fillStyle = palette.label;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const firstSeq = series[0].seq;
      const lastSeq = series[series.length - 1].seq;
      ctx.fillText(`#${firstSeq}`, PAD.left, PAD.top + plotH + 8);
      if (series.length > 2) {
        const midSeq = series[Math.floor(series.length / 2)].seq;
        ctx.fillText(`#${midSeq}`, PAD.left + plotW / 2, PAD.top + plotH + 8);
      }
      ctx.fillText(`#${lastSeq}`, PAD.left + plotW, PAD.top + plotH + 8);

      // Filled primary area
      ctx.beginPath();
      ctx.moveTo(xOf(0), PAD.top + plotH);
      for (let i = 0; i < series.length; i++) {
        ctx.lineTo(xOf(i), yPrimary(series[i].primary));
      }
      ctx.lineTo(xOf(series.length - 1), PAD.top + plotH);
      ctx.closePath();
      ctx.fillStyle = withAlpha(palette.accent, 0.13);
      ctx.fill();

      // Primary line
      ctx.beginPath();
      for (let i = 0; i < series.length; i++) {
        const x = xOf(i);
        const y = yPrimary(series[i].primary);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.75;
      ctx.stroke();

      // Secondary dashed line
      if (hasSecondary) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < series.length; i++) {
          const sec = series[i].secondary;
          if (sec === null) {
            started = false;
            continue;
          }
          const x = xOf(i);
          const y = ySecondary(sec);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.strokeStyle = palette.warn;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }

      // Top-left legend
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = palette.accentFg;
      ctx.fillText(`● ${primaryLabel} (${primaryUnit})`, PAD.left + 4, 11);
      if (hasSecondary) {
        ctx.fillStyle = palette.warnFg;
        ctx.fillText(`-- ${secondaryLabel} (${secondaryUnit})`, PAD.left + 160, 11);
      }
      return;
    }

    // Scatter mode: RSSI (X: -95..-30 dBm) vs Throughput (Y: 0..maxMbps)
    if (scatterPoints.length === 0) {
      ctx.fillStyle = palette.label;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(emptyMessage, PAD.left + plotW / 2, PAD.top + plotH / 2);
      return;
    }

    const rssiMin = -95;
    const rssiMax = -30;
    const maxMbps = Math.max(5, ...scatterPoints.map((p) => p.mbps)) * 1.15;
    const xRssi = (rssi: number) =>
      PAD.left + (Math.max(0, Math.min(1, (rssi - rssiMin) / (rssiMax - rssiMin)))) * plotW;
    const yMbps = (mbps: number) =>
      PAD.top + plotH - (Math.max(0, Math.min(maxMbps, mbps)) / maxMbps) * plotH;

    // Y ticks (Mbps)
    ctx.fillStyle = palette.accentFg;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= yTicks; i++) {
      const val = maxMbps * (1 - i / yTicks);
      const y = PAD.top + (plotH * i) / yTicks;
      ctx.fillText(val.toFixed(1), PAD.left - 6, y);
    }

    // X ticks (dBm)
    ctx.fillStyle = palette.label;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= xTicks; i++) {
      const val = Math.round(rssiMin + ((rssiMax - rssiMin) * i) / xTicks);
      const x = PAD.left + (plotW * i) / xTicks;
      ctx.fillText(`${val} dBm`, x, PAD.top + plotH + 8);
    }

    // Optional linear trendline ONLY when Pearson r passes strict statistical guard
    if (corr.reason === 'ok' && corr.r !== null) {
      let sumX = 0;
      let sumY = 0;
      for (const pt of scatterPoints) {
        sumX += pt.rssi;
        sumY += pt.mbps;
      }
      const meanX = sumX / scatterPoints.length;
      const meanY = sumY / scatterPoints.length;
      let sxx = 0;
      let sxy = 0;
      for (const pt of scatterPoints) {
        sxx += (pt.rssi - meanX) ** 2;
        sxy += (pt.rssi - meanX) * (pt.mbps - meanY);
      }
      if (sxx > 1e-6) {
        const slope = sxy / sxx;
        const intercept = meanY - slope * meanX;
        const minPtX = Math.min(...scatterPoints.map((p) => p.rssi));
        const maxPtX = Math.max(...scatterPoints.map((p) => p.rssi));
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = withAlpha(palette.ok, 0.75);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(xRssi(minPtX), yMbps(slope * minPtX + intercept));
        ctx.lineTo(xRssi(maxPtX), yMbps(slope * maxPtX + intercept));
        ctx.stroke();
        ctx.restore();
      }
    }

    // Scatter points: Wi-Fi Only = accent circle, BLE Coex = rose/series[4] diamond
    const coexColor = palette.series[4];
    for (const pt of scatterPoints) {
      const x = xRssi(pt.rssi);
      const y = yMbps(pt.mbps);
      if (pt.coex) {
        ctx.fillStyle = withAlpha(coexColor, 0.88);
        ctx.beginPath();
        ctx.moveTo(x, y - 4);
        ctx.lineTo(x + 4, y);
        ctx.lineTo(x, y + 4);
        ctx.lineTo(x - 4, y);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = withAlpha(palette.accent, 0.85);
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Top legend
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.accentFg;
    ctx.fillText('● Wi-Fi Only (Mbps)', PAD.left + 4, 11);
    ctx.fillStyle = coexColor;
    ctx.fillText('◆ BLE Coex Stress', PAD.left + 152, 11);
  }, [
    mode,
    series,
    primaryLabel,
    primaryUnit,
    secondaryLabel,
    secondaryUnit,
    secondaryIsRssi,
    scatterPoints,
    corr,
    size,
    emptyMessage,
    palette,
  ]);

  return (
    <div ref={containerRef} className="w-full h-[220px] rounded-xl overflow-hidden border border-line bg-canvas-bg">
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
