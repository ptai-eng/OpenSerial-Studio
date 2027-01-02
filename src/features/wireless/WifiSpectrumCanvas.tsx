import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RF_NOISE_FLOOR_DBM,
  evaluateWifiSpectralMaskDbm,
  occupiedFreqCenterMhz,
  wifiChannelToFreqMhz,
  type WifiChannelAnalysis,
} from '../../lib/rfAnalytics';
import type { WifiApRecord } from '../../lib/rfParser';
import { useCanvasPalette } from '../../hooks/useCanvasPalette';
import { hashSeriesColor } from '../../lib/theme/canvasPalette';
import { withAlpha } from '../../lib/theme/colorUtils';

interface WifiSpectrumCanvasProps {
  aps: readonly WifiApRecord[];
  analysis: WifiChannelAnalysis;
  selectedBssid: string | null;
  onSelectBssid: (bssid: string | null) => void;
}

const MIN_FREQ_MHZ = 2400;
const MAX_FREQ_MHZ = 2486;
const MIN_DBM = RF_NOISE_FLOOR_DBM; // -100
const MAX_DBM = -20;
const PLOT_PAD = { top: 20, right: 16, bottom: 38, left: 48 } as const;

interface HoverReadout {
  xPx: number;
  yPx: number;
  freqMhz: number;
  nearestCh: number;
  ap: WifiApRecord | null;
}

export const WifiSpectrumCanvas: React.FC<WifiSpectrumCanvasProps> = ({
  aps,
  analysis,
  selectedBssid,
  onSelectBssid,
}) => {
  const palette = useCanvasPalette();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 640, height: 240 });
  const [hover, setHover] = useState<HoverReadout | null>(null);

  // Sort APs so weakest/stale draw first and selected AP draws last on top
  const orderedAps = useMemo(() => {
    const copy = [...aps];
    copy.sort((a, b) => {
      if (a.bssid === selectedBssid) return 1;
      if (b.bssid === selectedBssid) return -1;
      if (a.stale !== b.stale) return a.stale ? -1 : 1;
      return a.rssi - b.rssi;
    });
    return copy;
  }, [aps, selectedBssid]);

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(280, Math.floor(rect.width));
      const h = Math.max(190, Math.floor(rect.height));
      setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };

    update();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const plotW = Math.max(10, size.width - PLOT_PAD.left - PLOT_PAD.right);
  const plotH = Math.max(10, size.height - PLOT_PAD.top - PLOT_PAD.bottom);

  // Event-driven high-DPI draw (redraws only on data/size/selection/hover change)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pad = PLOT_PAD;
    const freqToX = (freqMhz: number) =>
      pad.left + ((freqMhz - MIN_FREQ_MHZ) / (MAX_FREQ_MHZ - MIN_FREQ_MHZ)) * plotW;
    const dbmToY = (dbm: number) => {
      const clamped = Math.max(MIN_DBM, Math.min(MAX_DBM, dbm));
      return pad.top + ((MAX_DBM - clamped) / (MAX_DBM - MIN_DBM)) * plotH;
    };

    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const targetW = Math.floor(size.width * dpr);
    const targetH = Math.floor(size.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);

    // Background
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, size.width, size.height);

    // Plot area subtle fill
    ctx.fillStyle = palette.plot;
    ctx.fillRect(pad.left, pad.top, plotW, plotH);

    // Recommended cleanest channel band highlight (20 MHz wide)
    const bestCenterFreq = wifiChannelToFreqMhz(analysis.bestChannel);
    if (Number.isFinite(bestCenterFreq)) {
      const bandX0 = Math.max(pad.left, freqToX(bestCenterFreq - 10));
      const bandX1 = Math.min(pad.left + plotW, freqToX(bestCenterFreq + 10));
      ctx.fillStyle = withAlpha(palette.accent, 0.08);
      ctx.fillRect(bandX0, pad.top, bandX1 - bandX0, plotH);

      ctx.font = '600 10px "Geist Mono Variable", "JetBrains Mono", monospace';
      ctx.fillStyle = palette.accentFg;
      ctx.textAlign = 'center';
      ctx.fillText(
        `BEST CH ${analysis.bestChannel} (${analysis.bestScore})`,
        (bandX0 + bandX1) / 2,
        pad.top + 12,
      );
    }

    // Horizontal dBm gridlines
    ctx.font = '10px "Geist Mono Variable", "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let dbm = MAX_DBM; dbm >= MIN_DBM; dbm -= 20) {
      const y = dbmToY(dbm);
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = palette.label;
      ctx.fillText(`${dbm}`, pad.left - 8, y);
    }

    // Y-axis unit label
    ctx.save();
    ctx.fillStyle = palette.label;
    ctx.font = '9px "Geist Mono Variable", "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('dBm', 6, pad.top - 8);
    ctx.restore();

    // Vertical markers for active plan channels (1/6/11 or 1/5/9/13)
    const planSet = new Set(analysis.planChannels);
    for (let ch = 1; ch <= 13; ch++) {
      const f = wifiChannelToFreqMhz(ch);
      const x = freqToX(f);
      const isPlan = planSet.has(ch);

      ctx.save();
      ctx.strokeStyle = isPlan ? withAlpha(palette.accent, 0.28) : palette.grid;
      ctx.lineWidth = 1;
      if (isPlan) ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      ctx.restore();

      // Channel ticks
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = isPlan
        ? '600 10px "Geist Mono Variable", "JetBrains Mono", monospace'
        : '10px "Geist Mono Variable", "JetBrains Mono", monospace';
      ctx.fillStyle = isPlan ? palette.accentFg : palette.label;
      ctx.fillText(`${ch}`, x, pad.top + plotH + 6);

      if (ch === 1 || ch === 6 || ch === 11 || ch === 13) {
        ctx.font = '9px "Geist Mono Variable", "JetBrains Mono", monospace';
        ctx.fillStyle = palette.label;
        ctx.fillText(`${f}`, x, pad.top + plotH + 20);
      }
    }

    // Draw AP spectral masks (clipped to plot area)
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    const baseY = dbmToY(MIN_DBM);
    const steps = 48;

    for (let i = 0; i < orderedAps.length; i++) {
      const ap = orderedAps[i];
      const isSelected = ap.bssid === selectedBssid;
      const color = isSelected
        ? palette.accent
        : ap.stale
          ? palette.fgSubtle
          : hashSeriesColor(palette, ap.bssid);
      const centerFreq = occupiedFreqCenterMhz(ap.ch, ap.sec);
      const spanHalf = ap.bw === 40 ? 22 : 12;
      const fStart = centerFreq - spanHalf;
      const fEnd = centerFreq + spanHalf;

      ctx.beginPath();
      ctx.moveTo(freqToX(fStart), baseY);
      for (let s = 0; s <= steps; s++) {
        const f = fStart + ((fEnd - fStart) * s) / steps;
        const dbm = evaluateWifiSpectralMaskDbm(f, ap.ch, ap.sec, ap.rssi, MIN_DBM);
        ctx.lineTo(freqToX(f), dbmToY(dbm));
      }
      ctx.lineTo(freqToX(fEnd), baseY);
      ctx.closePath();

      ctx.fillStyle = withAlpha(color, isSelected ? 0.22 : ap.stale ? 0.06 : 0.12);
      ctx.fill();

      ctx.strokeStyle = withAlpha(color, isSelected ? 1.0 : ap.stale ? 0.45 : 0.88);
      ctx.lineWidth = isSelected ? 2 : 1.25;
      if (ap.stale) ctx.setLineDash([4, 3]);
      else ctx.setLineDash([]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw peak label for selected AP or strong APs (>= -55 dBm)
      if (isSelected || (!ap.stale && ap.rssi >= -55)) {
        const peakX = freqToX(centerFreq);
        const peakY = dbmToY(ap.rssi);
        const label = ap.ssid || '<hidden>';
        ctx.font = isSelected
          ? '600 10px "Geist Mono Variable", "JetBrains Mono", monospace'
          : '10px "Geist Mono Variable", "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = isSelected ? palette.accentFg : withAlpha(palette.fg, 0.88);
        ctx.fillText(label.slice(0, 18), peakX, Math.max(pad.top + 12, peakY - 4));
      }
    }

    // Hover crosshair
    if (hover) {
      ctx.strokeStyle = withAlpha(palette.fg, 0.3);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hover.xPx, pad.top);
      ctx.lineTo(hover.xPx, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      if (hover.ap) {
        const yPeak = dbmToY(
          evaluateWifiSpectralMaskDbm(hover.freqMhz, hover.ap.ch, hover.ap.sec, hover.ap.rssi),
        );
        ctx.fillStyle = palette.accent;
        ctx.beginPath();
        ctx.arc(hover.xPx, yPeak, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // Plot border
    ctx.strokeStyle = palette.axis;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);
  }, [orderedAps, analysis, selectedBssid, size, hover, plotW, plotH, palette]);

  const pickAtClientPoint = (clientX: number, clientY: number): HoverReadout | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const xPx = clientX - rect.left;
    const yPx = clientY - rect.top;
    if (
      xPx < PLOT_PAD.left ||
      xPx > PLOT_PAD.left + plotW ||
      yPx < PLOT_PAD.top ||
      yPx > PLOT_PAD.top + plotH
    ) {
      return null;
    }

    const freqMhz =
      MIN_FREQ_MHZ + ((xPx - PLOT_PAD.left) / plotW) * (MAX_FREQ_MHZ - MIN_FREQ_MHZ);
    const nearestCh = Math.max(1, Math.min(13, Math.round((freqMhz - 2407) / 5)));

    // Find strongest AP envelope present at hovered frequency
    let bestAp: WifiApRecord | null = null;
    let bestLevel = MIN_DBM + 0.5;
    for (let i = 0; i < aps.length; i++) {
      const ap = aps[i];
      const lvl = evaluateWifiSpectralMaskDbm(freqMhz, ap.ch, ap.sec, ap.rssi, MIN_DBM);
      if (lvl > bestLevel) {
        bestLevel = lvl;
        bestAp = ap;
      }
    }

    return { xPx, yPx, freqMhz, nearestCh, ap: bestAp };
  };

  return (
    <div ref={containerRef} className="relative w-full h-full min-h-[210px] select-none">
      <canvas
        ref={canvasRef}
        className="w-full h-full block cursor-crosshair"
        onMouseMove={(e) => setHover(pickAtClientPoint(e.clientX, e.clientY))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const hit = pickAtClientPoint(e.clientX, e.clientY);
          onSelectBssid(hit?.ap ? hit.ap.bssid : null);
        }}
      />

      {hover && (
        <div
          className="pointer-events-none absolute top-2 right-3 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-[11px] font-mono text-fg shadow-pop"
        >
          <span className="text-accent-fg">{hover.freqMhz.toFixed(1)} MHz</span>
          <span className="text-fg-subtle"> · Ch {hover.nearestCh}</span>
          {hover.ap && (
            <>
              <span className="text-fg-subtle"> · </span>
              <span className="text-fg font-semibold">
                {hover.ap.ssid || '<hidden>'}
              </span>
              <span className="text-fg-muted">
                {' '}
                ({hover.ap.rssi} dBm ·{' '}
                {hover.ap.bw === 40
                  ? hover.ap.sec === 'above'
                    ? 'HT40+'
                    : 'HT40-'
                  : 'HT20'}
                )
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
};
